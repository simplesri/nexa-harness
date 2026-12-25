import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { AcceptedEvent, SinkHealth } from "@nexa-harness/runtime";
import type {
  WorkerEventQuery,
  WorkerEventRow,
  WorkerEventRecord,
  WorkerLogQuery,
  WorkerLogRecord,
  WorkerLogRow,
  WorkerRequest,
  WorkerResponse,
} from "./observabilityWorker.js";

export interface DatabaseLocation {
  readonly key: string;
  readonly directory: () => Promise<string>;
}

export interface DatabaseRetention {
  readonly logRetentionDays: number;
  readonly eventRetentionDays: number;
  readonly maxMiB: number;
}

export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  on(event: "message", listener: (message: WorkerResponse) => void): unknown;
  on(event: "error" | "exit", listener: (value: unknown) => void): unknown;
  terminate(): Promise<number>;
}

export interface DatabaseSinkOptions {
  readonly workerPath: string;
  readonly createWorker?: (path: string) => WorkerLike;
  readonly maxQueue?: number;
  readonly batchSize?: number;
  readonly flushMs?: number;
  readonly requestTimeoutMs?: number;
  readonly onHealthChange?: (health: SinkHealth) => void;
}

type QueueItem =
  | {
      readonly kind: "log";
      readonly location: DatabaseLocation;
      readonly record: WorkerLogRecord;
    }
  | {
      readonly kind: "event";
      readonly location: DatabaseLocation;
      readonly record: WorkerEventRecord;
    };

const DATABASE_FILE = "observability.sqlite";
const MAX_BACKOFF_MS = 30_000;

export function toWorkerEvent(event: AcceptedEvent): WorkerEventRecord {
  return {
    eventId: event.eventId,
    streamId: event.streamId,
    sequence: event.sequence,
    producerId: event.producerId,
    producerSequence: event.producerSequence,
    timeMs: Date.parse(event.timestamp),
    receivedMs: Date.parse(event.receivedAt),
    hostSessionId: event.hostSessionId,
    ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
    ...(event.runId === undefined ? {} : { runId: event.runId }),
    ...(event.operationId === undefined
      ? {}
      : { operationId: event.operationId }),
    ...(event.parentOperationId === undefined
      ? {}
      : { parentOperationId: event.parentOperationId }),
    type: event.type,
    category: event.category,
    source: event.source,
    envelopeJson: JSON.stringify(event),
  };
}

/**
 * Single-writer SQLite sink. Producers only enqueue; one serialized loop
 * batches into the worker. Failures degrade visibly with bounded backoff and
 * are never logged back into this sink.
 */
export class DatabaseSink {
  readonly #options: Required<
    Omit<DatabaseSinkOptions, "onHealthChange" | "createWorker">
  > &
    Pick<DatabaseSinkOptions, "onHealthChange">;
  readonly #createWorker: (path: string) => WorkerLike;
  #retention: DatabaseRetention = {
    logRetentionDays: 14,
    eventRetentionDays: 7,
    maxMiB: 200,
  };
  #queue: QueueItem[] = [];
  #worker: WorkerLike | undefined;
  #openKey: string | undefined;
  #requestId = 0;
  readonly #pending = new Map<
    number,
    {
      resolve: (response: WorkerResponse) => void;
      reject: (error: Error) => void;
    }
  >();
  #chain: Promise<void> = Promise.resolve();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #flushing = false;
  #closed = false;
  #accepted = 0;
  #dropped = 0;
  #conflicts = 0;
  #state: SinkHealth["state"] = "ok";
  #lastErrorCode: string | undefined;
  #backoffMs = 0;
  #retryAt = 0;

  constructor(options: DatabaseSinkOptions) {
    this.#options = {
      workerPath: options.workerPath,
      maxQueue: options.maxQueue ?? 10_000,
      batchSize: options.batchSize ?? 200,
      flushMs: options.flushMs ?? 100,
      requestTimeoutMs: options.requestTimeoutMs ?? 10_000,
      ...(options.onHealthChange === undefined
        ? {}
        : { onHealthChange: options.onHealthChange }),
    };
    this.#createWorker =
      options.createWorker ??
      ((path) => new Worker(path) as unknown as WorkerLike);
  }

  configure(retention: DatabaseRetention): void {
    const changed =
      retention.logRetentionDays !== this.#retention.logRetentionDays ||
      retention.eventRetentionDays !== this.#retention.eventRetentionDays ||
      retention.maxMiB !== this.#retention.maxMiB;
    this.#retention = retention;
    // Reopen so the worker picks up new retention limits.
    if (changed) this.#openKey = undefined;
  }

  writeLog(location: DatabaseLocation, record: WorkerLogRecord): void {
    this.#enqueue({ kind: "log", location, record });
  }

  writeEvent(location: DatabaseLocation, event: AcceptedEvent): void {
    this.#enqueue({ kind: "event", location, record: toWorkerEvent(event) });
  }

  health(): SinkHealth {
    return {
      id: "database",
      state: this.#state,
      accepted: this.#accepted,
      dropped: this.#dropped,
      queueDepth: this.#queue.length,
      ...(this.#lastErrorCode === undefined
        ? {}
        : { lastErrorCode: this.#lastErrorCode }),
    };
  }

  conflicts(): number {
    return this.#conflicts;
  }

  /** Flushes queued records first so a page reflects what was accepted. */
  async query(
    location: DatabaseLocation,
    query: WorkerLogQuery,
  ): Promise<readonly WorkerLogRow[] | undefined> {
    if (this.#closed) return undefined;
    await this.flush();
    let rows: readonly WorkerLogRow[] | undefined;
    await this.#serialize(async () => {
      try {
        await this.#ensureOpen(location);
        const response = await this.#request({
          type: "query",
          requestId: 0,
          query,
        });
        rows = response.ok ? (response.rows ?? []) : undefined;
      } catch {
        rows = undefined;
      }
    });
    return rows;
  }

  /** Queries persisted execution events by type after flushing the queue. */
  async queryEvents(
    location: DatabaseLocation,
    query: WorkerEventQuery,
  ): Promise<readonly WorkerEventRow[] | undefined> {
    if (this.#closed) return undefined;
    await this.flush();
    let events: readonly WorkerEventRow[] | undefined;
    await this.#serialize(async () => {
      try {
        await this.#ensureOpen(location);
        const response = await this.#request({
          type: "queryEvents",
          requestId: 0,
          query,
        });
        events = response.ok ? (response.events ?? []) : undefined;
      } catch {
        events = undefined;
      }
    });
    return events;
  }

  flush(): Promise<void> {
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    return this.#serialize(() => this.#drain(true));
  }

  async dispose(deadlineMs = 3_000): Promise<void> {
    if (this.#closed) return;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"timeout">((resolve) => {
      timeout = setTimeout(() => resolve("timeout"), deadlineMs);
    });
    try {
      const outcome = await Promise.race([
        this.flush().then(() =>
          this.#serialize(async () => {
            if (this.#worker !== undefined)
              await this.#request({ type: "close", requestId: 0 });
          }),
        ),
        deadline,
      ]);
      if (outcome === "timeout") this.#dropped += this.#queue.length;
    } catch {
      // Shutdown is best effort; drops are counted below.
    } finally {
      clearTimeout(timeout);
      this.#closed = true;
      this.#queue = [];
      const worker = this.#worker;
      this.#worker = undefined;
      this.#failPending("database.closed");
      await worker?.terminate().catch(() => 0);
    }
  }

  #enqueue(item: QueueItem): void {
    if (this.#closed) return;
    if (this.#queue.length >= this.#options.maxQueue) {
      this.#dropped++;
      this.#setState("degraded", "database.queue.full");
      return;
    }
    this.#queue.push(item);
    if (this.#queue.length >= this.#options.batchSize) {
      void this.flush();
    } else if (this.#timer === undefined) {
      this.#timer = setTimeout(() => {
        this.#timer = undefined;
        void this.#serialize(() => this.#drain(false));
      }, this.#options.flushMs);
    }
  }

  #serialize(task: () => Promise<void>): Promise<void> {
    const next = this.#chain.then(task, task);
    this.#chain = next.catch(() => undefined);
    return next;
  }

  async #drain(force: boolean): Promise<void> {
    if (this.#flushing) return;
    this.#flushing = true;
    try {
      while (this.#queue.length > 0 && !this.#closed) {
        if (!force && Date.now() < this.#retryAt) {
          this.#timer ??= setTimeout(() => {
            this.#timer = undefined;
            void this.#serialize(() => this.#drain(false));
          }, this.#retryAt - Date.now());
          return;
        }
        const first = this.#queue[0];
        if (first === undefined) return;
        const batch: QueueItem[] = [];
        while (
          batch.length < this.#options.batchSize &&
          this.#queue[0]?.location.key === first.location.key
        ) {
          const item = this.#queue.shift();
          if (item !== undefined) batch.push(item);
        }
        try {
          await this.#ensureOpen(first.location);
          const response = await this.#request({
            type: "write",
            requestId: 0,
            logs: batch.flatMap((item) =>
              item.kind === "log" ? [item.record] : [],
            ),
            events: batch.flatMap((item) =>
              item.kind === "event" ? [item.record] : [],
            ),
          });
          if (!response.ok) throw new SinkError(response.errorCode);
          this.#accepted += batch.length;
          this.#conflicts += response.skipped ?? 0;
          this.#backoffMs = 0;
          this.#retryAt = 0;
          this.#setState("ok");
        } catch (error) {
          this.#dropped += batch.length;
          this.#openKey = undefined;
          this.#backoffMs = Math.min(
            MAX_BACKOFF_MS,
            Math.max(1_000, this.#backoffMs * 2),
          );
          this.#retryAt = Date.now() + this.#backoffMs;
          this.#setState(
            "degraded",
            error instanceof SinkError ? error.code : "database.write.failed",
          );
          if (force) return;
        }
      }
    } finally {
      this.#flushing = false;
    }
  }

  async #ensureOpen(location: DatabaseLocation): Promise<void> {
    if (this.#openKey === location.key && this.#worker !== undefined) return;
    const directory = await location.directory();
    const response = await this.#request({
      type: "open",
      requestId: 0,
      path: join(directory, DATABASE_FILE),
      logRetentionDays: this.#retention.logRetentionDays,
      eventRetentionDays: this.#retention.eventRetentionDays,
      maxBytes: this.#retention.maxMiB * 1024 * 1024,
    });
    if (!response.ok) throw new SinkError(response.errorCode);
    this.#openKey = location.key;
  }

  #request(request: WorkerRequest): Promise<WorkerResponse> {
    const worker = this.#ensureWorker();
    const requestId = ++this.#requestId;
    return new Promise<WorkerResponse>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pending.delete(requestId);
        reject(new SinkError("database.timeout"));
      }, this.#options.requestTimeoutMs);
      this.#pending.set(requestId, {
        resolve: (response) => {
          clearTimeout(timeout);
          resolve(response);
        },
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      });
      worker.postMessage({ ...request, requestId });
    });
  }

  #ensureWorker(): WorkerLike {
    if (this.#worker !== undefined) return this.#worker;
    const worker = this.#createWorker(this.#options.workerPath);
    worker.on("message", (response: WorkerResponse) => {
      const pending = this.#pending.get(response.requestId);
      this.#pending.delete(response.requestId);
      pending?.resolve(response);
    });
    const lost = () => {
      if (this.#worker !== worker) return;
      this.#worker = undefined;
      this.#openKey = undefined;
      this.#failPending("database.worker.exited");
      if (!this.#closed) this.#setState("degraded", "database.worker.exited");
    };
    worker.on("error", lost);
    worker.on("exit", lost);
    this.#worker = worker;
    return worker;
  }

  #failPending(code: string): void {
    for (const pending of this.#pending.values())
      pending.reject(new SinkError(code));
    this.#pending.clear();
  }

  #setState(state: SinkHealth["state"], errorCode?: string): void {
    if (errorCode !== undefined) this.#lastErrorCode = errorCode;
    if (state === this.#state) return;
    this.#state = state;
    try {
      this.#options.onHealthChange?.(this.health());
    } catch {
      // Health observers cannot break the writer.
    }
  }
}

class SinkError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
