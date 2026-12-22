import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
  EVENT_PAYLOAD_KEYS,
  EVENT_REGISTRY,
  EVENT_SCHEMA_VERSION,
  OPERATION_FAMILIES,
  eventPayloadSchema,
  type EventEnvelope,
  type EventPayload,
  type OperationFamily,
  type StandaloneEventType,
} from "./events.js";

export interface CorrelationContext {
  readonly hostSessionId: string;
  readonly sessionId?: string;
  readonly runId?: string;
  readonly operationId?: string;
  readonly parentOperationId?: string;
}

export interface OperationSpec {
  readonly family: OperationFamily;
  readonly source: string;
  readonly name: string;
  readonly sessionId?: string;
  readonly runId?: string;
  readonly attempt?: number;
  readonly payload?: EventPayload;
}

export interface OperationHandle {
  readonly operationId: string;
  readonly context: CorrelationContext;
  readonly settled: boolean;
  run<T>(fn: () => T): T;
  progress(payload: EventPayload): void;
  waiting(reason: string): void;
  resumed(): void;
  linkFrom(fromOperationId: string, relation: OperationRelation): void;
  complete(payload?: EventPayload): void;
  fail(errorCode: string, payload?: EventPayload): void;
  cancel(payload?: EventPayload): void;
}

export type OperationRelation =
  | "depends-on"
  | "retry-of"
  | "caused-by"
  | "spawns"
  | "resumes";

export interface EmitOptions {
  readonly source: string;
  readonly operationId?: string;
}

export interface Instrumentation {
  readonly producerId: string;
  readonly hostSessionId: string;
  start(spec: OperationSpec): OperationHandle;
  track<T>(
    spec: OperationSpec,
    fn: (operation: OperationHandle) => Promise<T>,
  ): Promise<T>;
  emit(
    type: StandaloneEventType,
    payload: EventPayload,
    options: EmitOptions,
  ): void;
  currentContext(): CorrelationContext | undefined;
  faults(): number;
}

export interface InstrumentationOptions {
  readonly hostSessionId: string;
  readonly publish: (envelope: EventEnvelope) => unknown;
  readonly producerId?: string;
  readonly now?: () => Date;
}

const payloadKeys = new Set<string>(EVENT_PAYLOAD_KEYS);

export function sanitizeEventPayload(payload: unknown): EventPayload {
  if (typeof payload !== "object" || payload === null) return {};
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!payloadKeys.has(key)) continue;
    const parsed = eventPayloadSchema.safeParse({ [key]: value });
    if (parsed.success) safe[key] = value;
  }
  return safe as EventPayload;
}

/**
 * Producer-side instrumentation. Context is scoped with AsyncLocalStorage so
 * parallel branches never share a mutable "current run". Telemetry faults are
 * counted and isolated; they never change the instrumented work's result.
 */
export function createInstrumentation(
  options: InstrumentationOptions,
): Instrumentation {
  const storage = new AsyncLocalStorage<CorrelationContext>();
  const producerId = options.producerId ?? randomUUID();
  const now = options.now ?? (() => new Date());
  let producerSequence = 0;
  let faults = 0;
  let publishing = false;

  function publish(
    type: string,
    source: string,
    context: CorrelationContext,
    extra: Partial<EventEnvelope>,
    payload: EventPayload | undefined,
  ): void {
    const registration = EVENT_REGISTRY[type];
    // Guards against a consumer publishing synchronously from within publish.
    if (registration === undefined || publishing) {
      faults++;
      return;
    }
    publishing = true;
    try {
      options.publish({
        schemaVersion: EVENT_SCHEMA_VERSION,
        eventId: randomUUID(),
        type,
        category: registration.category,
        timestamp: now().toISOString(),
        producerId,
        producerSequence: ++producerSequence,
        source,
        hostSessionId: options.hostSessionId,
        ...(context.sessionId === undefined
          ? {}
          : { sessionId: context.sessionId }),
        ...(context.runId === undefined ? {} : { runId: context.runId }),
        ...(context.operationId === undefined
          ? {}
          : { operationId: context.operationId }),
        ...(context.parentOperationId === undefined
          ? {}
          : { parentOperationId: context.parentOperationId }),
        ...extra,
        payload: sanitizeEventPayload(payload),
      });
    } catch {
      faults++;
    } finally {
      publishing = false;
    }
  }

  function start(spec: OperationSpec): OperationHandle {
    const parent = storage.getStore();
    const operationId = randomUUID();
    const sessionId = spec.sessionId ?? parent?.sessionId;
    const runId = spec.runId ?? parent?.runId;
    const context: CorrelationContext = Object.freeze({
      hostSessionId: options.hostSessionId,
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(runId === undefined ? {} : { runId }),
      operationId,
      ...(parent?.operationId === undefined
        ? {}
        : { parentOperationId: parent.operationId }),
    });
    const operationKind = OPERATION_FAMILIES[spec.family];
    const descriptor: Partial<EventEnvelope> = {
      operationKind,
      operationName: spec.name,
      ...(spec.attempt === undefined ? {} : { attempt: spec.attempt }),
    };
    const startedAt = performance.now();
    let settled = false;
    const finish = (
      phase: "completed" | "failed" | "cancelled",
      payload: EventPayload,
    ) => {
      if (settled) return;
      settled = true;
      publish(`${spec.family}.${phase}`, spec.source, context, descriptor, {
        ...payload,
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      });
    };
    publish(
      `${spec.family}.started`,
      spec.source,
      context,
      descriptor,
      spec.payload,
    );
    return {
      operationId,
      context,
      get settled() {
        return settled;
      },
      run: (fn) => storage.run(context, fn),
      progress: (payload) =>
        publish("operation.progress", spec.source, context, {}, payload),
      waiting: (reason) =>
        publish("operation.waiting", spec.source, context, {}, { reason }),
      resumed: () => publish("operation.resumed", spec.source, context, {}, {}),
      linkFrom: (fromOperationId, relation) =>
        publish(
          "operation.linked",
          spec.source,
          context,
          {},
          { fromOperationId, toOperationId: operationId, relation },
        ),
      complete: (payload = {}) =>
        finish("completed", { status: "completed", ...payload }),
      fail: (errorCode, payload = {}) =>
        finish("failed", { status: "failed", ...payload, errorCode }),
      cancel: (payload = {}) =>
        finish("cancelled", { status: "cancelled", ...payload }),
    };
  }

  return {
    producerId,
    hostSessionId: options.hostSessionId,
    start,
    async track(spec, fn) {
      const operation = start(spec);
      try {
        const result = await operation.run(() => fn(operation));
        operation.complete();
        return result;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError")
          operation.cancel();
        else operation.fail("exception");
        throw error;
      }
    },
    emit(type, payload, emitOptions) {
      const current = storage.getStore() ?? {
        hostSessionId: options.hostSessionId,
      };
      publish(
        type,
        emitOptions.source,
        emitOptions.operationId === undefined
          ? current
          : { ...current, operationId: emitOptions.operationId },
        {},
        payload,
      );
    },
    currentContext: () => storage.getStore(),
    faults: () => faults,
  };
}
