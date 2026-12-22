import { randomUUID } from "node:crypto";
import {
  appendFile,
  lstat,
  mkdir,
  readdir,
  realpath,
  unlink,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import pino from "pino";
import {
  DEFAULT_LOGGING_CONFIG,
  DIAGNOSTIC_CODE_PATTERN,
  LOG_SEVERITY,
  MODULE_PATTERN,
  acceptsRecord,
  sanitizeLogFields,
  withDiagnosticsOverride,
  type CorrelationContext,
  type LogFields,
  type LogLevel,
  type LogSinkId,
  type LogThreshold,
  type LoggingConfig,
  type SinkHealth,
} from "@nexa-harness/runtime";
import type { DatabaseLocation, DatabaseSink } from "./databaseSink.js";

export type { LogFields, LogLevel, LogThreshold } from "@nexa-harness/runtime";

export interface LogLocation {
  readonly root: string;
  readonly project: boolean;
}

export interface Logger {
  readonly module: string;
  log(level: LogLevel, code: string, fields?: LogFields): void;
  child(module: string): Logger;
  isLevelEnabled(level: LogLevel): boolean;
}

export interface LogOutput {
  trace(value: string): void;
  debug(value: string): void;
  info(value: string): void;
  warn(value: string): void;
  error(value: string): void;
}

export type OutputChannelId = "extension" | "runtime";

export interface LoggingServiceOptions {
  readonly outputs: Readonly<Record<OutputChannelId, LogOutput>>;
  readonly editorThreshold: (channel: OutputChannelId) => LogThreshold;
  readonly location: LogLocation | undefined;
  readonly hostSessionId?: string;
  readonly config?: LoggingConfig;
  readonly consoleWrite?: (line: string) => void;
  readonly context?: () => CorrelationContext | undefined;
  readonly database?: DatabaseSink;
  readonly onSinkHealthChange?: (health: SinkHealth) => void;
  readonly fileQueueLimit?: number;
  readonly now?: () => Date;
}

const MIB = 1024 * 1024;
const FILE_RETRY_MS = 30_000;
const SINKS = ["file", "database", "console", "output"] as const;
const LOG_FILE_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:\.\d{3})?Z-nexa-[0-9a-f-]{36}-\d{4}\.jsonl$/u;
const INVALID_MODULE = "extension.invalid-module";
const INVALID_CODE = "diagnostic.invalid-code";

/** Resolves `<root>\.nexa\log` and rejects directories redirected outside it. */
export async function prepareLogDirectory(
  location: LogLocation,
): Promise<string> {
  if (!location.project) {
    await mkdir(location.root, { recursive: true, mode: 0o700 });
    return location.root;
  }
  const root = await realpath(location.root);
  let directory = root;
  for (const part of [".nexa", "log"]) {
    const candidate = join(directory, part);
    await mkdir(candidate, { recursive: true, mode: 0o700 });
    const actual = await realpath(candidate);
    const offset = relative(root, actual);
    if (
      offset === "" ||
      offset === ".." ||
      offset.startsWith(`..${sep}`) ||
      isAbsolute(offset)
    )
      throw new Error("Nexa diagnostic directory leaves the project root.");
    directory = actual;
  }
  return directory;
}

export function logFileName(
  start: Date,
  instanceId: string,
  segment: number,
): string {
  return `${start.toISOString().replaceAll(":", "-")}-nexa-${instanceId}-${String(segment).padStart(4, "0")}.jsonl`;
}

/** Deletes only Nexa segment files, by age and count, never the active one. */
export async function pruneLogFiles(
  directory: string,
  options: {
    readonly retentionDays: number;
    readonly maxFiles: number;
    readonly active?: string;
    readonly now?: number;
  },
): Promise<number> {
  const now = options.now ?? Date.now();
  const candidates: { name: string; mtimeMs: number }[] = [];
  for (const name of await readdir(directory)) {
    if (!LOG_FILE_PATTERN.test(name)) continue;
    const stats = await lstat(join(directory, name));
    if (stats.isFile()) candidates.push({ name, mtimeMs: stats.mtimeMs });
  }
  candidates.sort((left, right) => right.name.localeCompare(left.name));
  let removed = 0;
  let kept = options.active === undefined ? 0 : 1;
  for (const candidate of candidates) {
    if (candidate.name === options.active) continue;
    const expired =
      now - candidate.mtimeMs > options.retentionDays * 86_400_000;
    if (expired || kept >= options.maxFiles) {
      await unlink(join(directory, candidate.name)).then(
        () => removed++,
        () => undefined,
      );
    } else {
      kept++;
    }
  }
  return removed;
}

function locationKey(location: LogLocation): string {
  return `${location.project ? "project" : "host"}:${location.root}`;
}

interface FileItem {
  readonly line: string;
  readonly location: LogLocation;
}

/** Queue marker: finish the current file; the next record opens a new one. */
const CLOSE_FILE = Symbol("close-file");

/** Bounded asynchronous JSONL writer with segment rotation and retention. */
class FileSink {
  readonly #limit: number;
  readonly #warn: (message: string) => void;
  readonly #onHealth: (health: SinkHealth) => void;
  readonly #now: () => Date;
  #config: LoggingConfig["sinks"]["file"];
  #retentionDays: number;
  #queue: (FileItem | typeof CLOSE_FILE)[] = [];
  #writing: Promise<void> | undefined;
  #activeKey: string | undefined;
  #activeDirectory: string | undefined;
  #activeFile: string | undefined;
  #instanceId = randomUUID();
  #start = new Date(0);
  #segment = 0;
  #bytes = 0;
  #accepted = 0;
  #dropped = 0;
  #reportedDrops = 0;
  #state: SinkHealth["state"] = "ok";
  #lastErrorCode: string | undefined;
  #retryAt = 0;
  #closed = false;

  constructor(
    config: LoggingConfig,
    queueLimit: number,
    warn: (message: string) => void,
    onHealth: (health: SinkHealth) => void,
    now: () => Date,
  ) {
    this.#config = config.sinks.file;
    this.#retentionDays = config.retentionDays;
    this.#limit = queueLimit;
    this.#warn = warn;
    this.#onHealth = onHealth;
    this.#now = now;
  }

  get activeFile(): string | undefined {
    return this.#activeFile;
  }

  configure(config: LoggingConfig): void {
    this.#config = config.sinks.file;
    this.#retentionDays = config.retentionDays;
  }

  write(line: string, location: LogLocation): void {
    if (this.#closed) return;
    if (Date.now() < this.#retryAt || this.#queue.length >= this.#limit) {
      this.#dropped++;
      return;
    }
    this.#queue.push({ line, location });
    this.#schedule();
  }

  health(): SinkHealth {
    return {
      id: "file",
      state: this.#config.enabled ? this.#state : "disabled",
      accepted: this.#accepted,
      dropped: this.#dropped,
      queueDepth: this.#queue.filter((item) => item !== CLOSE_FILE).length,
      ...(this.#lastErrorCode === undefined
        ? {}
        : { lastErrorCode: this.#lastErrorCode }),
    };
  }

  /**
   * Closes the current log file: records already queued are written to it,
   * and the next record starts a new date-prefixed file. Resolves once the
   * earlier records are flushed or the deadline passes; never throws.
   */
  async closeCurrentFile(deadlineMs: number): Promise<string | undefined> {
    if (this.#closed) return undefined;
    this.#queue.push(CLOSE_FILE);
    this.#schedule();
    await this.#flush(deadlineMs);
    const closed = this.#activeFile;
    return this.#activeKey === undefined ? closed : undefined;
  }

  async #flush(deadlineMs: number): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        (async () => {
          while (this.#writing !== undefined) await this.#writing;
        })(),
        new Promise<void>((resolve) => {
          timeout = setTimeout(() => {
            this.#warn("Nexa diagnostic file flush reached its deadline.");
            resolve();
          }, deadlineMs);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  async dispose(deadlineMs: number): Promise<void> {
    try {
      await this.#flush(deadlineMs);
    } finally {
      this.#closed = true;
      this.#dropped += this.#queue.filter((item) => item !== CLOSE_FILE).length;
      this.#queue = [];
    }
  }

  #schedule(): void {
    if (this.#writing !== undefined || this.#queue.length === 0) return;
    this.#writing = this.#drain().finally(() => {
      this.#writing = undefined;
      this.#schedule();
    });
  }

  async #drain(): Promise<void> {
    try {
      while (this.#queue.length > 0) {
        const item = this.#queue.shift();
        if (item === undefined) break;
        if (item === CLOSE_FILE) {
          // Forget the active file so the next record gets a new start time,
          // instance ID and segment 1, i.e. a new file name.
          this.#activeKey = undefined;
          continue;
        }
        const key = locationKey(item.location);
        if (key !== this.#activeKey) {
          this.#activeKey = key;
          this.#activeDirectory = undefined;
          this.#instanceId = randomUUID();
          this.#start = this.#now();
          this.#segment = 0;
          this.#bytes = 0;
        }
        const length = Buffer.byteLength(item.line);
        const maxBytes = this.#config.maxFileMiB * MIB;
        if (length > maxBytes) {
          this.#dropped++;
          continue;
        }
        let rotated = false;
        if (this.#segment === 0 || this.#bytes + length > maxBytes) {
          this.#segment++;
          this.#bytes = 0;
          rotated = true;
        }
        this.#activeDirectory ??= await prepareLogDirectory(item.location);
        const name = logFileName(this.#start, this.#instanceId, this.#segment);
        const target = join(this.#activeDirectory, name);
        if (rotated) await writeFile(target, item.line, { mode: 0o600 });
        else await appendFile(target, item.line);
        this.#activeFile = name;
        this.#bytes += length;
        this.#accepted++;
        if (rotated)
          await pruneLogFiles(this.#activeDirectory, {
            retentionDays: this.#retentionDays,
            maxFiles: this.#config.maxFiles,
            active: name,
          }).catch(() => 0);
      }
      this.#setState("ok");
    } catch {
      this.#dropped += this.#queue.length + 1;
      this.#queue = [];
      this.#activeDirectory = undefined;
      // Start a fresh segment after a potentially partial write.
      this.#bytes = Number.POSITIVE_INFINITY;
      this.#retryAt = Date.now() + FILE_RETRY_MS;
      this.#setState("degraded", "file.write.failed");
    } finally {
      if (this.#dropped > this.#reportedDrops) {
        this.#warn(
          `Nexa diagnostic file sink dropped ${this.#dropped - this.#reportedDrops} records.`,
        );
        this.#reportedDrops = this.#dropped;
      }
    }
  }

  #setState(state: SinkHealth["state"], errorCode?: string): void {
    if (errorCode !== undefined) this.#lastErrorCode = errorCode;
    if (state === this.#state) return;
    this.#state = state;
    this.#warn(
      state === "ok"
        ? "Nexa diagnostic file sink recovered."
        : "Nexa diagnostic file sink unavailable.",
    );
    this.#onHealth(this.health());
  }
}

/**
 * Scoped, Pino-serialized logger with independent per-sink and per-module
 * thresholds. Records are sanitized once at the boundary and routed to each
 * sink that accepts them; sink failures never reach the caller.
 */
export function createLoggingService(options: LoggingServiceOptions) {
  const hostSessionId = options.hostSessionId ?? randomUUID();
  const producerId = randomUUID();
  const now = options.now ?? (() => new Date());
  const consoleWrite =
    options.consoleWrite ?? ((line: string) => process.stderr.write(line));
  let baseConfig = options.config ?? DEFAULT_LOGGING_CONFIG;
  let override: LogThreshold | undefined;
  let config = baseConfig;
  let location = options.location;
  let closed = false;
  const counters = {
    console: { accepted: 0, dropped: 0 },
    output: { accepted: 0, dropped: 0 },
  };
  const notifyHealth = (health: SinkHealth) => {
    try {
      options.onSinkHealthChange?.(health);
    } catch {
      // Observers cannot break logging.
    }
  };
  const fileSink = new FileSink(
    config,
    options.fileQueueLimit ?? 1_000,
    (message) => options.outputs.extension.warn(message),
    notifyHealth,
    now,
  );
  const directories = new Map<string, Promise<string>>();
  const databaseLocation = (current: LogLocation): DatabaseLocation => {
    const key = locationKey(current);
    return {
      key,
      directory: () => {
        let pending = directories.get(key);
        if (pending === undefined) {
          pending = prepareLogDirectory(current);
          directories.set(key, pending);
          pending.catch(() => directories.delete(key));
        }
        return pending;
      },
    };
  };
  let captured = "";
  const serializer = pino(
    {
      level: "trace",
      base: null,
      timestamp: false,
      messageKey: "code",
    },
    {
      write(line: string) {
        captured = line;
      },
    },
  );

  const channelFor = (module: string): OutputChannelId =>
    module === "harness" || module.startsWith("harness.")
      ? "runtime"
      : "extension";

  const sinkAccepts = (sink: LogSinkId, module: string, level: LogLevel) => {
    switch (sink) {
      case "file":
        return (
          location !== undefined && acceptsRecord(config, sink, module, level)
        );
      case "database":
        return (
          location !== undefined &&
          options.database !== undefined &&
          acceptsRecord(config, sink, module, level)
        );
      case "console":
        return acceptsRecord(config, sink, module, level);
      case "output":
        return acceptsRecord(
          config,
          sink,
          module,
          level,
          options.editorThreshold(channelFor(module)),
        );
    }
  };

  function emit(
    module: string,
    level: LogLevel,
    code: string,
    raw: LogFields | undefined,
  ): void {
    if (closed) return;
    const targets = SINKS.filter((sink) => sinkAccepts(sink, module, level));
    if (targets.length === 0) return;
    const context = options.context?.();
    const correlation = sanitizeLogFields({
      sessionId: context?.sessionId,
      runId: context?.runId,
      operationId: context?.operationId,
    });
    const attrs: LogFields = { ...correlation, ...sanitizeLogFields(raw) };
    const time = now().toISOString();
    const logId = randomUUID();
    const safeCode = DIAGNOSTIC_CODE_PATTERN.test(code) ? code : INVALID_CODE;
    for (const sink of targets) {
      try {
        switch (sink) {
          case "file":
            if (location === undefined) break;
            serializer[level](
              {
                schemaVersion: 1,
                time,
                logId,
                service: "nexa-harness",
                hostSessionId,
                producerId,
                module,
                levelName: level,
                ...attrs,
              },
              safeCode,
            );
            fileSink.write(captured, location);
            break;
          case "database":
            if (location === undefined || options.database === undefined) break;
            options.database.writeLog(databaseLocation(location), {
              logId,
              timeMs: Date.parse(time),
              level: LOG_SEVERITY[level],
              module,
              producerId,
              hostSessionId,
              ...(attrs.sessionId === undefined
                ? {}
                : { sessionId: attrs.sessionId }),
              ...(attrs.runId === undefined ? {} : { runId: attrs.runId }),
              ...(attrs.operationId === undefined
                ? {}
                : { operationId: attrs.operationId }),
              ...(attrs.eventId === undefined
                ? {}
                : { eventId: attrs.eventId }),
              code: safeCode,
              attrsJson: JSON.stringify(attrs),
            });
            break;
          case "console":
            consoleWrite(
              `${time} ${level.toUpperCase()} ${module} ${safeCode} ${JSON.stringify(attrs)}\n`,
            );
            counters.console.accepted++;
            break;
          case "output":
            options.outputs[channelFor(module)][
              level === "fatal" ? "error" : level
            ](`${module} ${safeCode} ${JSON.stringify({ logId, ...attrs })}`);
            counters.output.accepted++;
            break;
        }
      } catch {
        if (sink === "console" || sink === "output") counters[sink].dropped++;
      }
    }
  }

  function scoped(requested: string): Logger {
    const module = MODULE_PATTERN.test(requested) ? requested : INVALID_MODULE;
    return {
      module,
      child: scoped,
      isLevelEnabled: (level) =>
        !closed && SINKS.some((sink) => sinkAccepts(sink, module, level)),
      log: (level, code, fields) => emit(module, level, code, fields),
    };
  }

  const apply = () => {
    config = withDiagnosticsOverride(baseConfig, override);
    fileSink.configure(config);
    options.database?.configure({
      logRetentionDays: config.retentionDays,
      eventRetentionDays: config.events.retentionDays,
      maxMiB: config.sinks.database.maxMiB,
    });
  };
  apply();

  const counterHealth = (
    id: "console" | "output",
    enabled: boolean,
  ): SinkHealth => ({
    id,
    state: enabled ? "ok" : "disabled",
    accepted: counters[id].accepted,
    dropped: counters[id].dropped,
    queueDepth: 0,
  });

  return {
    hostSessionId,
    producerId,
    logger: scoped("extension.activation"),
    scoped,
    get config(): LoggingConfig {
      return config;
    },
    get override(): LogThreshold | undefined {
      return override;
    },
    setConfig(next: LoggingConfig): void {
      baseConfig = next;
      apply();
    },
    setOverride(level: LogThreshold | undefined): void {
      override = level;
      apply();
    },
    setLocation(next: LogLocation | undefined): void {
      location = next;
    },
    get location(): LogLocation | undefined {
      return location;
    },
    databaseLocation(): DatabaseLocation | undefined {
      return location === undefined ? undefined : databaseLocation(location);
    },
    logDirectory(): Promise<string | undefined> {
      return location === undefined
        ? Promise.resolve(undefined)
        : databaseLocation(location).directory();
    },
    activeLogFile(): string | undefined {
      return fileSink.activeFile;
    },
    /**
     * Finishes the current JSONL file (flushing records queued before the
     * call) so later records go to a new date-prefixed file. Returns the
     * closed file name when one was open.
     */
    closeLogFile(deadlineMs = 2_000): Promise<string | undefined> {
      return closed
        ? Promise.resolve(undefined)
        : fileSink.closeCurrentFile(deadlineMs);
    },
    health(): SinkHealth[] {
      const disabled = (id: "file" | "database"): SinkHealth => ({
        id,
        state: "disabled",
        accepted: 0,
        dropped: 0,
        queueDepth: 0,
      });
      const database = options.database?.health() ?? disabled("database");
      return [
        counterHealth("console", config.sinks.console.enabled),
        location === undefined ? disabled("file") : fileSink.health(),
        location === undefined || !config.sinks.database.enabled
          ? { ...database, state: "disabled" }
          : database,
        counterHealth("output", config.sinks.output.enabled),
      ];
    },
    async dispose(deadlineMs = 3_000): Promise<void> {
      closed = true;
      await fileSink.dispose(deadlineMs);
    },
  };
}

export type LoggingService = ReturnType<typeof createLoggingService>;
