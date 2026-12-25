import {
  UUID_PATTERN,
  collectorHealthSchema,
  defineEventCatalog,
  uuidSchema,
  type AcceptedExecutionEvent,
  type EventRegistration as CatalogEventRegistration,
  type ExecutionEventEnvelope,
  type OperationKind,
  type OperationPhase,
  type EventCategory,
} from "@nexa-commons/sdk/execution-events";
import { z } from "zod";
import { DIAGNOSTIC_CODE_PATTERN, MODULE_PATTERN } from "./levels.js";

// The envelope, collector, projection and instrumentation are shared with
// other harnesses through @nexa-commons/sdk/execution-events; this module
// owns only Nexa Harness's catalog (families, events, payload allowlist) and
// keeps the names the extension and webview already import.
export {
  EVENT_CATEGORIES,
  OPERATION_KINDS,
  OPERATION_PHASES,
  UUID_PATTERN,
  collectorHealthSchema,
  uuidSchema,
  type CollectorHealth,
  type EventCategory,
  type EventPayloadValue,
  type OperationKind,
  type OperationPhase,
} from "@nexa-commons/sdk/execution-events";

export const EVENT_SCHEMA_VERSION = 1;
export const MAX_EVENT_BYTES = 16_384;

/** ISO-8601 build timestamp; safe, content-free build metadata for logs. */
const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/u;
/** Dotted numeric version; safe, content-free config/build metadata for logs. */
const VERSION_PATTERN = /^\d+(?:\.\d+){1,3}$/u;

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

/** Harness standalone events; the commons core events are added by the catalog. */
const STANDALONE_EVENTS = {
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
  "observability.sink.degraded": "system",
  "observability.sink.recovered": "system",
  "knowledge.search": "resource",
  "knowledge.read": "resource",
  "knowledge.save": "resource",
  "knowledge.error": "system",
  "knowledge.discovery.requested": "decision",
  "knowledge.discovery.started": "lifecycle",
  "knowledge.discovery.progress": "resource",
  "knowledge.discovery.completed": "lifecycle",
  "knowledge.discovery.cancelled": "lifecycle",
  "knowledge.discovery.failed": "system",
  "knowledge.ui.open": "resource",
  "knowledge.ui.document.edit": "resource",
  "knowledge.ui.document.save": "resource",
  "knowledge.ui.refresh": "resource",
} as const satisfies Record<string, EventCategory>;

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
  "fileId",
  "outcome",
  "matches",
  "bytes",
  "estimatedTokens",
  "source",
  "mode",
  "stage",
  "plannedTopics",
  "completedTopics",
  "examinedFiles",
  "created",
  "updated",
  "unchanged",
  "failed",
  "elapsedMs",
  "target",
  "projectId",
  "steps",
  "toolCalls",
  "segment",
] as const;
export type EventPayloadKey = (typeof EVENT_PAYLOAD_KEYS)[number];

export const EVENT_CATALOG = defineEventCatalog({
  operationFamilies: OPERATION_FAMILIES,
  standaloneEvents: STANDALONE_EVENTS,
  payloadKeys: EVENT_PAYLOAD_KEYS,
  sourcePattern: MODULE_PATTERN,
  typePattern: DIAGNOSTIC_CODE_PATTERN,
  maxEventBytes: MAX_EVENT_BYTES,
});

export type StandaloneEventType = keyof typeof EVENT_CATALOG.standaloneEvents;
export type OperationEventType = `${OperationFamily}.${OperationPhase}`;
export type RegisteredEventType = StandaloneEventType | OperationEventType;
export type EventRegistration = CatalogEventRegistration<OperationFamily>;

export const EVENT_REGISTRY: Readonly<Record<string, EventRegistration>> =
  EVENT_CATALOG.registry;

export function isRegisteredEventType(
  type: string,
): type is RegisteredEventType {
  return EVENT_CATALOG.isRegistered(type);
}

export const eventPayloadSchema = EVENT_CATALOG.payloadSchema;
export type EventPayload = z.infer<typeof eventPayloadSchema>;
export const eventEnvelopeSchema = EVENT_CATALOG.envelopeSchema;
export type EventEnvelope = ExecutionEventEnvelope<EventPayloadKey>;
export const acceptedEventSchema = EVENT_CATALOG.acceptedSchema;
export type AcceptedEvent = AcceptedExecutionEvent<EventPayloadKey>;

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
  "reasoningTokens",
  "peakInputTokens",
  "elidedCount",
  "repeatedReads",
  "errorCode",
  "reason",
  "messageType",
  "toolName",
  "operation",
  "decision",
  "scope",
  "outcome",
  "fileId",
  "bytes",
  "estimatedTokens",
  "matches",
  "source",
  "mode",
  "stage",
  "plannedTopics",
  "completedTopics",
  "examinedFiles",
  "created",
  "updated",
  "unchanged",
  "failed",
  "elapsedMs",
  "projectId",
  "toolCalls",
  "segment",
  "buildTime",
  "version",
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
  "reasoningTokens",
  "peakInputTokens",
  "elidedCount",
  "repeatedReads",
  "plannedTopics",
  "completedTopics",
  "examinedFiles",
  "created",
  "updated",
  "unchanged",
  "failed",
  "elapsedMs",
  "toolCalls",
  "segment",
  "bytes",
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
      | "reasoningTokens"
      | "peakInputTokens"
      | "elidedCount"
      | "repeatedReads"
      | "plannedTopics"
      | "completedTopics"
      | "examinedFiles"
      | "created"
      | "updated"
      | "unchanged"
      | "failed"
      | "elapsedMs"
      | "toolCalls"
      | "segment"
      | "bytes",
      number
    > &
    Record<
      | "errorCode"
      | "reason"
      | "messageType"
      | "toolName"
      | "operation"
      | "decision"
      | "source"
      | "mode"
      | "stage"
      | "projectId"
      | "buildTime"
      | "version",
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
      (key === "buildTime"
        ? ISO_TIMESTAMP_PATTERN.test(value)
        : key === "version"
          ? VERSION_PATTERN.test(value)
          : DIAGNOSTIC_CODE_PATTERN.test(value))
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
