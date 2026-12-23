import { z } from "zod";
import { DIAGNOSTIC_CODE_PATTERN, MODULE_PATTERN } from "./levels.js";

export const EVENT_SCHEMA_VERSION = 1;
export const MAX_EVENT_BYTES = 16_384;

export const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const SAFE_STRING_PATTERN = /^[A-Za-z0-9 ._:/@+-]{0,128}$/u;

export const uuidSchema = z.string().regex(UUID_PATTERN);

export const OPERATION_KINDS = [
  "run",
  "agent",
  "context",
  "llm",
  "tool",
  "storage",
  "extension",
  "webview",
] as const;
export type OperationKind = (typeof OPERATION_KINDS)[number];

export const EVENT_CATEGORIES = [
  "lifecycle",
  "decision",
  "dependency",
  "resource",
  "approval",
  "diagnostic-summary",
  "system",
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

export const OPERATION_PHASES = [
  "started",
  "completed",
  "failed",
  "cancelled",
] as const;
export type OperationPhase = (typeof OPERATION_PHASES)[number];

/** Timed operation families; each emits `<family>.<phase>`. */
export const OPERATION_FAMILIES = {
  run: "run",
  "llm.request": "llm",
  "extension.activation": "extension",
  "extension.command": "extension",
  "history.operation": "storage",
  "workspace.navigation": "extension",
  "workspace.file": "extension",
  "tool.call": "tool",
  "agent.run": "agent",
  "mcp.connection": "tool",
  "context.compaction": "context",
  "memory.operation": "storage",
} as const satisfies Record<string, OperationKind>;
export type OperationFamily = keyof typeof OPERATION_FAMILIES;

const STANDALONE_EVENTS = {
  "operation.progress": "lifecycle",
  "operation.waiting": "lifecycle",
  "operation.resumed": "lifecycle",
  "operation.skipped": "lifecycle",
  "operation.linked": "dependency",
  "model.selected": "decision",
  "approval.requested": "approval",
  "approval.decided": "approval",
  "permission.decided": "decision",
  "config.reloaded": "system",
  "budget.exhausted": "resource",
  "mcp.consent.changed": "decision",
  "webview.connected": "system",
  "webview.disconnected": "system",
  "webview.message.rejected": "system",
  "observability.gap": "system",
  "observability.sink.degraded": "system",
  "observability.sink.recovered": "system",
} as const satisfies Record<string, EventCategory>;

export type StandaloneEventType = keyof typeof STANDALONE_EVENTS;
export type OperationEventType = `${OperationFamily}.${OperationPhase}`;
export type RegisteredEventType = StandaloneEventType | OperationEventType;

export interface EventRegistration {
  readonly category: EventCategory;
  readonly family?: OperationFamily;
  readonly phase?: OperationPhase;
}

export const EVENT_REGISTRY: Readonly<Record<string, EventRegistration>> =
  Object.freeze({
    ...Object.fromEntries(
      (Object.keys(OPERATION_FAMILIES) as OperationFamily[]).flatMap((family) =>
        OPERATION_PHASES.map((phase): [string, EventRegistration] => [
          `${family}.${phase}`,
          { category: "lifecycle", family, phase },
        ]),
      ),
    ),
    ...Object.fromEntries(
      Object.entries(STANDALONE_EVENTS).map(
        ([type, category]): [string, EventRegistration] => [type, { category }],
      ),
    ),
  });

export function isRegisteredEventType(
  type: string,
): type is RegisteredEventType {
  return Object.hasOwn(EVENT_REGISTRY, type);
}

/** Only these payload keys can leave a producer; values must be scalar. */
export const EVENT_PAYLOAD_KEYS = [
  "status",
  "errorCode",
  "reason",
  "durationMs",
  "providerId",
  "modelId",
  "attempt",
  "inputTokens",
  "outputTokens",
  "chunkCount",
  "commandId",
  "messageType",
  "protocolVersion",
  "issueCount",
  "revision",
  "sinkId",
  "droppedCount",
  "fromSequence",
  "toSequence",
  "relation",
  "fromOperationId",
  "toOperationId",
  "viewKind",
  "count",
  "completed",
  "total",
  "configSource",
  "format",
  "hasMore",
  "toolName",
  "operation",
  "decision",
  "preset",
  "resource",
  "trigger",
  "scope",
] as const;
export type EventPayloadKey = (typeof EVENT_PAYLOAD_KEYS)[number];

const payloadValueSchema = z.union([
  z.string().regex(SAFE_STRING_PATTERN),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
export type EventPayloadValue = z.infer<typeof payloadValueSchema>;
export const eventPayloadSchema = z.partialRecord(
  z.enum(EVENT_PAYLOAD_KEYS),
  payloadValueSchema,
);
export type EventPayload = z.infer<typeof eventPayloadSchema>;

export const eventEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(EVENT_SCHEMA_VERSION),
    eventId: uuidSchema,
    type: z.string().regex(DIAGNOSTIC_CODE_PATTERN),
    category: z.enum(EVENT_CATEGORIES),
    timestamp: z.string().datetime(),
    producerId: uuidSchema,
    producerSequence: z.number().int().positive(),
    source: z.string().regex(MODULE_PATTERN),
    hostSessionId: uuidSchema,
    sessionId: uuidSchema.optional(),
    runId: uuidSchema.optional(),
    operationId: uuidSchema.optional(),
    parentOperationId: uuidSchema.optional(),
    operationKind: z.enum(OPERATION_KINDS).optional(),
    operationName: z.string().regex(SAFE_STRING_PATTERN).min(1).optional(),
    attempt: z.number().int().min(1).max(100).optional(),
    payload: eventPayloadSchema,
  })
  .strict();
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

export const acceptedEventSchema = eventEnvelopeSchema
  .extend({
    streamId: uuidSchema,
    sequence: z.number().int().positive(),
    receivedAt: z.string().datetime(),
  })
  .strict();
export type AcceptedEvent = z.infer<typeof acceptedEventSchema>;

const counter = z.number().int().nonnegative();
export const sinkHealthSchema = z
  .object({
    id: z.enum(["console", "file", "database", "output", "events"]),
    state: z.enum(["ok", "degraded", "disabled"]),
    accepted: counter,
    dropped: counter,
    queueDepth: counter,
    lastErrorCode: z.string().regex(DIAGNOSTIC_CODE_PATTERN).optional(),
  })
  .strict();
export type SinkHealth = z.infer<typeof sinkHealthSchema>;

export const collectorHealthSchema = z
  .object({
    streamId: uuidSchema,
    accepted: counter,
    duplicates: counter,
    conflicts: counter,
    rejected: counter,
    gaps: counter,
    earliestSequence: counter,
    latestSequence: counter,
    subscribers: counter,
  })
  .strict();
export type CollectorHealth = z.infer<typeof collectorHealthSchema>;

export const observabilityHealthSchema = z
  .object({
    capturing: z.boolean(),
    logLocation: z.enum(["project", "host", "unavailable"]),
    collector: collectorHealthSchema,
    sinks: z.array(sinkHealthSchema).max(8),
  })
  .strict();
export type ObservabilityHealth = z.infer<typeof observabilityHealthSchema>;

/** Allowlisted structured log attributes shared by every sink and reader. */
export const LOG_FIELD_KEYS = [
  "operationId",
  "sessionId",
  "runId",
  "viewId",
  "eventId",
  "requestId",
  "durationMs",
  "issueCount",
  "count",
  "droppedCount",
  "steps",
  "inputTokens",
  "outputTokens",
  "cachedInputTokens",
  "peakInputTokens",
  "elidedCount",
  "errorCode",
  "reason",
  "messageType",
  "toolName",
  "operation",
  "decision",
] as const;
export type LogFieldKey = (typeof LOG_FIELD_KEYS)[number];
const LOG_ID_FIELDS = new Set<string>([
  "operationId",
  "sessionId",
  "runId",
  "viewId",
  "eventId",
  "requestId",
]);
const LOG_COUNT_FIELDS = new Set<string>([
  "durationMs",
  "issueCount",
  "count",
  "droppedCount",
  "steps",
  "inputTokens",
  "outputTokens",
  "cachedInputTokens",
  "peakInputTokens",
  "elidedCount",
]);

export type LogFields = Partial<
  Record<
    "operationId" | "sessionId" | "runId" | "viewId" | "eventId" | "requestId",
    string
  > &
    Record<
      | "durationMs"
      | "issueCount"
      | "count"
      | "droppedCount"
      | "steps"
      | "inputTokens"
      | "outputTokens"
      | "cachedInputTokens"
      | "peakInputTokens"
      | "elidedCount",
      number
    > &
    Record<
      | "errorCode"
      | "reason"
      | "messageType"
      | "toolName"
      | "operation"
      | "decision",
      string
    >
>;

/** Drops every field outside the allowlist or with an unsafe value shape. */
export function sanitizeLogFields(fields: unknown): LogFields {
  if (typeof fields !== "object" || fields === null) return {};
  const safe: Record<string, string | number> = {};
  for (const key of LOG_FIELD_KEYS) {
    const value = (fields as Record<string, unknown>)[key];
    if (LOG_ID_FIELDS.has(key)) {
      if (typeof value === "string" && UUID_PATTERN.test(value))
        safe[key] = value;
    } else if (LOG_COUNT_FIELDS.has(key)) {
      if (
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value >= 0
      )
        safe[key] = value;
    } else if (
      typeof value === "string" &&
      DIAGNOSTIC_CODE_PATTERN.test(value)
    ) {
      safe[key] = value;
    }
  }
  return safe as LogFields;
}

export const logRecordViewSchema = z
  .object({
    logId: uuidSchema,
    time: z.string().datetime(),
    level: z.number().int().min(10).max(60),
    module: z.string().regex(MODULE_PATTERN),
    code: z.string().regex(DIAGNOSTIC_CODE_PATTERN),
    attrs: z.partialRecord(
      z.enum(LOG_FIELD_KEYS),
      z.union([z.string().max(128), z.number().int().nonnegative()]),
    ),
  })
  .strict();
export type LogRecordView = z.infer<typeof logRecordViewSchema>;

/**
 * Browser diagnostics are an allowlist: the host, not the webview, decides
 * the severity and module of each code.
 */
export const WEBVIEW_DIAGNOSTIC_CODES = {
  "webview.error.unhandled": "error",
  "webview.error.rejection": "error",
  "webview.error.render": "error",
  "webview.bridge.invalid": "warn",
  "webview.render.ready": "debug",
  "webview.inspector.opened": "info",
} as const;
export type WebviewDiagnosticCode = keyof typeof WEBVIEW_DIAGNOSTIC_CODES;
