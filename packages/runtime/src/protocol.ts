import { z } from "zod";
import {
  WEBVIEW_DIAGNOSTIC_CODES,
  acceptedEventSchema,
  logRecordViewSchema,
  observabilityHealthSchema,
  uuidSchema,
  type WebviewDiagnosticCode,
} from "./observability/events.js";
import { SETTING_LIMITS } from "./settings.js";

export * from "./observability/events.js";
export * from "./observability/levels.js";
export * from "./observability/projection.js";
export * from "./settings.js";

export const PROTOCOL_VERSION = 1;
export const OBSERVER_PROTOCOL_VERSION = 1;
export const MAX_OBSERVER_BATCH = 500;
export const MAX_LOG_PAGE = 200;
export const MAX_HISTORY_PAGE = 50;
export const MAX_MESSAGE_PAGE = 100;
export const SNAPSHOT_MESSAGE_LIMIT = 100;
export const MAX_HISTORY_QUERY_CHARS = 200;
export const MAX_PROMPT_PREVIEW_CHARS = 500;
export const MAX_SESSION_TITLE_CHARS = 200;
export const MAX_INSPECTION_CHARS = 200_000;
export const MAX_WORKSPACE_FILE_CHARS = 1_000_000;

export const AGENT_MODES = ["ask", "plan"] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

const diagnosticCodes = Object.keys(WEBVIEW_DIAGNOSTIC_CODES) as [
  WebviewDiagnosticCode,
  ...WebviewDiagnosticCode[],
];
const logCursorSchema = z
  .object({ time: z.string().datetime(), logId: uuidSchema })
  .strict();
export const MAX_MESSAGE_CHARS = 100_000;

const idSchema = z.string().min(1).max(128);
const modelSchema = z.string().min(1).max(256);

export const conversationMessageSchema = z
  .object({
    id: idSchema,
    role: z.enum(["user", "assistant"]),
    content: z.string().max(2_000_000),
    createdAt: z.string().datetime(),
    modelId: modelSchema.optional(),
    /** Assistant turns only: wall-clock time from request to final reply. */
    durationMs: z.number().int().nonnegative().max(86_400_000).optional(),
    inputTokens: z.number().int().nonnegative().max(1e12).optional(),
    outputTokens: z.number().int().nonnegative().max(1e12).optional(),
  })
  .strict();

export type ConversationMessage = z.infer<typeof conversationMessageSchema>;

const tokenCountSchema = z.number().int().nonnegative().max(1e12);

/**
 * Provider-reported token accounting for the open conversation. `inputTokens`
 * and `outputTokens` are spend summed across every turn that reported usage
 * (including cancelled/failed turns); turns that reported nothing are counted
 * separately rather than guessed. `context` is occupancy: the last completed
 * request's input plus output, i.e. roughly what the next request re-sends.
 */
export const sessionUsageSchema = z
  .object({
    type: z.literal("session.usage"),
    sessionId: idSchema,
    inputTokens: tokenCountSchema,
    outputTokens: tokenCountSchema,
    reportedTurns: z.number().int().nonnegative(),
    unreportedTurns: z.number().int().nonnegative(),
    context: z
      .object({
        tokens: tokenCountSchema,
        providerId: idSchema,
        modelId: modelSchema,
      })
      .strict()
      .optional(),
  })
  .strict();

export type SessionUsage = Omit<
  z.infer<typeof sessionUsageSchema>,
  "type" | "sessionId"
>;

const historyQuerySchema = z.string().max(MAX_HISTORY_QUERY_CHARS);
const sessionCursorSchema = z
  .object({ updatedAt: z.string().datetime(), id: idSchema })
  .strict();
const promptCursorSchema = z
  .object({ createdAt: z.string().datetime(), id: idSchema })
  .strict();

export const historySessionSchema = z
  .object({
    id: idSchema,
    title: z.string().max(MAX_SESSION_TITLE_CHARS),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    messageCount: z.number().int().nonnegative(),
  })
  .strict();
export type HistorySession = z.infer<typeof historySessionSchema>;

export const historyPromptSchema = z
  .object({
    messageId: idSchema,
    sessionId: idSchema,
    sessionTitle: z.string().max(MAX_SESSION_TITLE_CHARS),
    preview: z.string().max(MAX_PROMPT_PREVIEW_CHARS),
    truncated: z.boolean(),
    createdAt: z.string().datetime(),
  })
  .strict();
export type HistoryPrompt = z.infer<typeof historyPromptSchema>;
export type SessionCursor = z.infer<typeof sessionCursorSchema>;
export type PromptCursor = z.infer<typeof promptCursorSchema>;

export const webviewMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("ready"),
      protocolVersion: z.literal(PROTOCOL_VERSION),
    })
    .strict(),
  z
    .object({
      type: z.literal("draft.update"),
      value: z.string().max(MAX_MESSAGE_CHARS),
    })
    .strict(),
  z
    .object({
      type: z.literal("chat.send"),
      text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
      mode: z.enum(AGENT_MODES).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("agent.mode.select"),
      mode: z.enum(AGENT_MODES),
    })
    .strict(),
  z.object({ type: z.literal("workspace.file.attach") }).strict(),
  z
    .object({
      type: z.literal("workspace.file.create"),
      messageId: idSchema,
      codeBlockIndex: z.number().int().min(0).max(19).optional(),
    })
    .strict(),
  z.object({ type: z.literal("chat.cancel") }).strict(),
  z.object({ type: z.literal("session.new") }).strict(),
  z.object({ type: z.literal("config.retry") }).strict(),
  z
    .object({
      type: z.literal("config.select"),
      providerId: idSchema,
      modelId: modelSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("config.settings"),
      temperature: z
        .number()
        .min(SETTING_LIMITS.temperature.min)
        .max(SETTING_LIMITS.temperature.max),
      maxOutputTokens: z
        .number()
        .int()
        .min(SETTING_LIMITS.maxOutputTokens.min)
        .max(SETTING_LIMITS.maxOutputTokens.max),
      endpointOverride: z.string().max(2_048),
    })
    .strict(),
  z
    .object({ type: z.literal("models.refresh"), providerId: idSchema })
    .strict(),
  z
    .object({ type: z.literal("provider.key.request"), providerId: idSchema })
    .strict(),
  z
    .object({
      type: z.literal("clipboard.copy"),
      text: z.string().max(2_000_000),
    })
    .strict(),
  z
    .object({
      type: z.literal("observer.subscribe"),
      version: z.literal(OBSERVER_PROTOCOL_VERSION),
    })
    .strict(),
  z.object({ type: z.literal("observer.unsubscribe") }).strict(),
  z
    .object({
      type: z.literal("diagnostics.log"),
      version: z.literal(OBSERVER_PROTOCOL_VERSION),
      code: z.enum(diagnosticCodes),
      durationMs: z.number().int().nonnegative().max(86_400_000).optional(),
      count: z.number().int().nonnegative().max(1_000_000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("diagnostics.logs.query"),
      requestId: uuidSchema,
      minLevel: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]),
      modulePrefix: z
        .string()
        .regex(/^[a-z][a-z0-9-]{0,31}(?:\.[a-z0-9-]{1,32}){0,6}$/u)
        .optional(),
      runId: uuidSchema.optional(),
      before: logCursorSchema.optional(),
      limit: z.number().int().min(1).max(MAX_LOG_PAGE),
    })
    .strict(),
  z
    .object({
      type: z.literal("history.sessions.query"),
      requestId: uuidSchema,
      query: historyQuerySchema,
      before: sessionCursorSchema.optional(),
      limit: z.number().int().min(1).max(MAX_HISTORY_PAGE),
    })
    .strict(),
  z
    .object({
      type: z.literal("history.prompts.query"),
      requestId: uuidSchema,
      query: historyQuerySchema,
      before: promptCursorSchema.optional(),
      limit: z.number().int().min(1).max(MAX_HISTORY_PAGE),
    })
    .strict(),
  z
    .object({
      type: z.literal("history.messages.page"),
      requestId: uuidSchema,
      sessionId: idSchema,
      beforeMessageId: idSchema,
      limit: z.number().int().min(1).max(MAX_MESSAGE_PAGE),
    })
    .strict(),
  z.object({ type: z.literal("session.open"), sessionId: idSchema }).strict(),
  z.object({ type: z.literal("session.delete"), sessionId: idSchema }).strict(),
  z
    .object({
      type: z.literal("session.export"),
      sessionId: idSchema,
      format: z.enum(["markdown", "json"]),
    })
    .strict(),
  z.object({ type: z.literal("prompt.reuse"), messageId: idSchema }).strict(),
  z
    .object({
      type: z.literal("workspace.open"),
      path: z.string().min(1).max(1_024),
      line: z.number().int().min(1).max(10_000_000).optional(),
    })
    .strict(),
  z
    .object({ type: z.literal("config.inspect"), requestId: uuidSchema })
    .strict(),
  z.object({ type: z.literal("settings.native.open") }).strict(),
]);

export type WebviewMessage = z.infer<typeof webviewMessageSchema>;

export const runtimeEventSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("agent.mode.state"),
      mode: z.enum(AGENT_MODES),
    })
    .strict(),
  z
    .object({
      type: z.literal("state.snapshot"),
      protocolVersion: z.literal(PROTOCOL_VERSION),
      sessionId: idSchema,
      sequence: z.number().int().nonnegative(),
      draft: z.string().max(MAX_MESSAGE_CHARS),
      messages: z.array(conversationMessageSchema).max(2_000),
      hasEarlier: z.boolean().optional(),
      historyPersistent: z.boolean().optional(),
      mode: z.enum(AGENT_MODES).optional(),
      run: z
        .object({ id: idSchema, text: z.string().max(2_000_000) })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("state.draft"),
      sessionId: idSchema,
      value: z.string().max(MAX_MESSAGE_CHARS),
    })
    .strict(),
  z
    .object({
      type: z.literal("chat.user"),
      sessionId: idSchema,
      runId: idSchema,
      sequence: z.number().int().nonnegative(),
      message: conversationMessageSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("chat.delta"),
      sessionId: idSchema,
      sequence: z.number().int().nonnegative(),
      runId: idSchema,
      text: z.string().max(MAX_MESSAGE_CHARS),
    })
    .strict(),
  z
    .object({
      type: z.literal("chat.reasoning.delta"),
      sessionId: idSchema,
      sequence: z.number().int().nonnegative(),
      runId: idSchema,
      text: z.string().max(MAX_MESSAGE_CHARS),
    })
    .strict(),
  z
    .object({
      type: z.literal("chat.usage"),
      sessionId: idSchema,
      sequence: z.number().int().nonnegative(),
      runId: idSchema,
      inputTokens: z.number().int().nonnegative().optional(),
      outputTokens: z.number().int().nonnegative().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("chat.finished"),
      sessionId: idSchema,
      sequence: z.number().int().nonnegative(),
      runId: idSchema,
      message: conversationMessageSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("chat.failed"),
      sessionId: idSchema,
      sequence: z.number().int().nonnegative(),
      runId: idSchema,
      message: z.string().min(1).max(2_000),
      partialText: z.string().max(2_000_000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("chat.cancelled"),
      sessionId: idSchema,
      sequence: z.number().int().nonnegative(),
      runId: idSchema,
    })
    .strict(),
  sessionUsageSchema,
  z
    .object({
      type: z.literal("config.state"),
      ready: z.boolean(),
      providerId: idSchema.optional(),
      modelId: modelSchema.optional(),
      temperature: z
        .number()
        .min(SETTING_LIMITS.temperature.min)
        .max(SETTING_LIMITS.temperature.max)
        .optional(),
      maxOutputTokens: z
        .number()
        .int()
        .min(SETTING_LIMITS.maxOutputTokens.min)
        .max(SETTING_LIMITS.maxOutputTokens.max)
        .optional(),
      providers: z
        .array(
          z
            .object({
              id: idSchema,
              name: z.string().min(1).max(128),
              defaultModel: modelSchema,
              requiresApiKey: z.boolean(),
              hasApiKey: z.boolean(),
              supportsCustomBaseUrl: z.boolean(),
              supportsModelDiscovery: z.boolean(),
              recommendedModels: z
                .array(
                  z
                    .object({
                      id: modelSchema,
                      displayName: z.string().min(1).max(128),
                      contextWindowTokens: z
                        .number()
                        .int()
                        .positive()
                        .max(100_000_000)
                        .optional(),
                    })
                    .strict(),
                )
                .max(500),
            })
            .strict(),
        )
        .max(50),
      models: z.array(modelSchema).max(500),
      endpointOverride: z.string().max(2_048).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("config.status"),
      status: z.enum(["syncing", "ready", "offline", "error"]),
      message: z.string().max(2_000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("action.error"),
      message: z.string().min(1).max(2_000),
    })
    .strict(),
  z
    .object({
      type: z.literal("action.notice"),
      message: z.string().min(1).max(2_000),
    })
    .strict(),
  z
    .object({
      type: z.literal("models.result"),
      providerId: idSchema,
      models: z.array(modelSchema).max(500),
      error: z.string().max(2_000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("observer.snapshot"),
      version: z.literal(OBSERVER_PROTOCOL_VERSION),
      streamId: uuidSchema,
      watermark: z.number().int().nonnegative(),
      incomplete: z.boolean(),
      events: z.array(acceptedEventSchema).max(MAX_OBSERVER_BATCH * 2),
      health: observabilityHealthSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("observer.events"),
      version: z.literal(OBSERVER_PROTOCOL_VERSION),
      streamId: uuidSchema,
      fromSequence: z.number().int().positive(),
      toSequence: z.number().int().positive(),
      events: z.array(acceptedEventSchema).min(1).max(MAX_OBSERVER_BATCH),
    })
    .strict(),
  z
    .object({
      type: z.literal("observer.resetRequired"),
      version: z.literal(OBSERVER_PROTOCOL_VERSION),
      reason: z.enum(["gap", "stream-changed", "ring-overflow"]),
    })
    .strict(),
  z
    .object({
      type: z.literal("observer.health"),
      version: z.literal(OBSERVER_PROTOCOL_VERSION),
      health: observabilityHealthSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("diagnostics.logs.result"),
      requestId: uuidSchema,
      available: z.boolean(),
      records: z.array(logRecordViewSchema).max(MAX_LOG_PAGE),
      next: logCursorSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("history.sessions.result"),
      requestId: uuidSchema,
      available: z.boolean(),
      persistent: z.boolean(),
      currentSessionId: idSchema,
      sessions: z.array(historySessionSchema).max(MAX_HISTORY_PAGE),
      next: sessionCursorSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("history.prompts.result"),
      requestId: uuidSchema,
      available: z.boolean(),
      persistent: z.boolean(),
      prompts: z.array(historyPromptSchema).max(MAX_HISTORY_PAGE),
      next: promptCursorSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("history.messages.result"),
      requestId: uuidSchema,
      sessionId: idSchema,
      available: z.boolean(),
      messages: z.array(conversationMessageSchema).max(MAX_MESSAGE_PAGE),
      hasEarlier: z.boolean(),
    })
    .strict(),
  z.object({ type: z.literal("history.changed") }).strict(),
  z
    .object({
      type: z.literal("config.inspect.result"),
      requestId: uuidSchema,
      available: z.boolean(),
      text: z.string().max(MAX_INSPECTION_CHARS),
    })
    .strict(),
]);

export type RuntimeEvent = z.infer<typeof runtimeEventSchema>;
