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
import { HARNESS_PREFERENCE_KEYS } from "./harnessSettings.js";
import { REVIEW_MODES, REVIEW_VIEWS } from "./configuration.js";
import { themeSchema } from "@nexa-commons/sdk/theme";
import {
  GRANTABLE_OPERATIONS,
  PERMISSION_PRESETS,
  TOOL_OPERATIONS,
} from "./permissions.js";

export * from "./observability/events.js";
export * from "./observability/levels.js";
export * from "./observability/projection.js";
export * from "./permissions.js";
export * from "./settings.js";
export {
  DEFAULT_THEME,
  THEMES,
  THEME_OPTIONS,
  isTheme,
  themeCustomProperties,
  type Theme,
  type ThemeOption,
} from "@nexa-commons/sdk/theme";
export {
  HARNESS_PREFERENCE_DESCRIPTORS,
  HARNESS_SECTIONS,
  type HarnessPreferenceDescriptor,
  type HarnessPreferenceKey,
  type HarnessSection,
} from "./harnessSettings.js";

export const PROTOCOL_VERSION = 1;
export const RESOURCE_SETTING_GROUPS = [
  "mcpServers",
  "skills",
  "prompts",
] as const;
export type ResourceSettingGroup = (typeof RESOURCE_SETTING_GROUPS)[number];
/** Configuration files the Config tab can open in the user zone or reset. */
export const CONFIG_FILE_GROUPS = [
  "prompts",
  "skills",
  "mcpServers",
  "models",
  "voice",
  "settings",
] as const;
export type ConfigFileGroup = (typeof CONFIG_FILE_GROUPS)[number];
const resourceSettingIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);
const resourceSettingViewSchema = z
  .object({
    id: resourceSettingIdSchema,
    name: z.string().min(1).max(128),
    source: z.enum(["publisher", "user"]),
    enabled: z.boolean(),
    description: z.string().max(500).optional(),
    /** A user file replaced the publisher entry with the same id. */
    overridden: z.boolean().optional(),
    /** Launch summary, condition or mode, shown as secondary text. */
    detail: z.string().max(256).optional(),
    /** The entry cannot be turned off (the prompt persona). */
    locked: z.boolean().optional(),
  })
  .strict();
export type ResourceSettingView = z.infer<typeof resourceSettingViewSchema>;

const voiceProviderViewSchema = z
  .object({
    id: z.string().min(1).max(64),
    label: z.string().min(1).max(128),
    mode: z.enum(["offline", "cloud"]),
    capabilities: z.array(z.enum(["stt", "tts"])).max(2),
    enabled: z.boolean(),
    source: z.enum(["publisher", "user"]),
    overridden: z.boolean(),
  })
  .strict();
export type VoiceProviderView = z.infer<typeof voiceProviderViewSchema>;

const configIssueSchema = z
  .object({
    zone: z.enum(["publisher", "user"]),
    /** Path relative to the zone root. */
    file: z.string().min(1).max(256),
    message: z.string().min(1).max(500),
  })
  .strict();
export type ConfigIssue = z.infer<typeof configIssueSchema>;

export const MAX_MEMORY_VIEW_RECORDS = 500;
export const MAX_MEMORY_CONTENT_CHARS = 2_000;
export const MEMORY_SCOPES = ["project", "user"] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];
export const MEMORY_CATEGORIES = [
  "preference",
  "architecture-decision",
  "constraint",
  "convention",
  "troubleshooting-lesson",
] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];
const memoryIdSchema = z.string().min(1).max(128);

const preferenceViewSchema = z
  .object({
    key: z.enum(HARNESS_PREFERENCE_KEYS),
    value: z.union([z.number(), z.boolean(), z.string().max(64)]),
    source: z.enum(["user", "publisher", "default"]),
  })
  .strict();
export type PreferenceView = z.infer<typeof preferenceViewSchema>;

export const MCP_SERVER_STATES = [
  "disabled",
  "needs-consent",
  "connecting",
  "connected",
  "failed",
] as const;
export type McpServerState = (typeof MCP_SERVER_STATES)[number];
const mcpServerStatusSchema = z
  .object({
    id: resourceSettingIdSchema,
    name: z.string().min(1).max(128),
    /** Origin only; never credentials, path or query. */
    origin: z.string().max(256),
    state: z.enum(MCP_SERVER_STATES),
    consented: z.boolean(),
    toolCount: z.number().int().nonnegative().max(10_000),
    message: z.string().max(500).optional(),
  })
  .strict();
export type McpServerStatus = z.infer<typeof mcpServerStatusSchema>;

const memoryRecordViewSchema = z
  .object({
    id: memoryIdSchema,
    scope: z.enum(MEMORY_SCOPES),
    category: z.enum(MEMORY_CATEGORIES),
    content: z.string().max(MAX_MEMORY_CONTENT_CHARS),
    pinned: z.boolean(),
    source: z.string().max(128),
    createdAt: z.string().max(64),
    updatedAt: z.string().max(64),
  })
  .strict();
export type MemoryRecordView = z.infer<typeof memoryRecordViewSchema>;

export const COMPACTION_STATUSES = [
  "running",
  "completed",
  "skipped",
  "failed",
] as const;
export type CompactionStatus = (typeof COMPACTION_STATUSES)[number];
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

export const AGENT_MODES = ["ask", "plan", "agent"] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

export const TOOL_ACTIVITY_STATUSES = [
  "running",
  "awaiting-approval",
  "succeeded",
  "failed",
  "rejected",
  "denied",
] as const;
export type ToolActivityStatus = (typeof TOOL_ACTIVITY_STATUSES)[number];
export const MAX_TOOL_TARGET_CHARS = 2_000;
export const MAX_TOOL_ACTIVITIES = 200;

export const toolActivitySchema = z
  .object({
    callId: z.string().min(1).max(128),
    tool: z.string().regex(/^[a-z][a-z_]{0,63}$/u),
    operation: z.enum(TOOL_OPERATIONS),
    /** Relative path or command text shown to the user; never logged. */
    target: z.string().max(MAX_TOOL_TARGET_CHARS),
    status: z.enum(TOOL_ACTIVITY_STATUSES),
    detail: z.string().max(2_000).optional(),
    approval: z
      .object({
        id: uuidSchema,
        canGrantSession: z.boolean(),
        hasDiff: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ToolActivity = z.infer<typeof toolActivitySchema>;

export const REVIEW_DECISIONS = ["keep", "undo"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];
export const REVIEW_FILE_KINDS = ["create", "modify", "delete"] as const;
export const REVIEW_HUNK_DECISIONS = ["pending", "kept", "undone"] as const;
export const MAX_REVIEW_FILES = 200;
export const MAX_REVIEW_HUNKS = 300;
export const MAX_REVIEW_HUNK_LINES = 400;
export const MAX_REVIEW_LINE_CHARS = 2_000;

const reviewPathSchema = z.string().min(1).max(1_024);
const reviewHunkIdSchema = z.string().regex(/^h[0-9]{1,6}$/u);
const lineNumberSchema = z.number().int().min(1).max(10_000_000);

/** One diff row of a pending change; shown in the UI only, never logged or persisted. */
export const reviewDiffLineSchema = z
  .object({
    kind: z.enum(["context", "added", "removed"]),
    text: z.string().max(MAX_REVIEW_LINE_CHARS),
    before: lineNumberSchema.optional(),
    after: lineNumberSchema.optional(),
  })
  .strict();
export type ReviewDiffLine = z.infer<typeof reviewDiffLineSchema>;

export const reviewHunkSchema = z
  .object({
    id: reviewHunkIdSchema,
    decision: z.enum(REVIEW_HUNK_DECISIONS),
    /** First changed line in the file as it is now; 1-based. */
    line: lineNumberSchema,
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
    lines: z.array(reviewDiffLineSchema).max(MAX_REVIEW_HUNK_LINES),
    truncated: z.boolean(),
  })
  .strict();
export type ReviewHunk = z.infer<typeof reviewHunkSchema>;

export const reviewFileSchema = z
  .object({
    path: reviewPathSchema,
    kind: z.enum(REVIEW_FILE_KINDS),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
    hunks: z.array(reviewHunkSchema).max(MAX_REVIEW_HUNKS),
    /** Why the file can no longer be undone cleanly; the user may restore anyway. */
    conflict: z.string().max(500).optional(),
    binary: z.boolean().optional(),
  })
  .strict();
export type ReviewFile = z.infer<typeof reviewFileSchema>;

export const reviewOutcomeSchema = z
  .object({
    status: z.enum(["kept", "undone", "conflict", "restored"]),
    files: z.number().int().nonnegative(),
    message: z.string().max(500).optional(),
  })
  .strict();
export type ReviewOutcome = z.infer<typeof reviewOutcomeSchema>;

export const MAX_REVIEW_ROOTS = 20;
const reviewRootNameSchema = z.string().min(1).max(200);

/** A folder the review covers, by its unique display name; paths stay on the host. */
export const reviewRootSchema = z
  .object({
    name: reviewRootNameSchema,
    kind: z.enum(["workspace", "external"]),
  })
  .strict();
export type ReviewRootInfo = z.infer<typeof reviewRootSchema>;

/** A file an agent command changed, observed through git in one review root. */
export const commandChangeSchema = z
  .object({
    root: reviewRootNameSchema,
    path: reviewPathSchema,
    kind: z.enum(["create", "modify", "delete", "rename"]),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
    previousPath: reviewPathSchema.optional(),
  })
  .strict();
export type CommandChange = z.infer<typeof commandChangeSchema>;

export const reviewStateSchema = z
  .object({
    type: z.literal("review.state"),
    files: z.array(reviewFileSchema).max(MAX_REVIEW_FILES),
    view: z.enum(REVIEW_VIEWS),
    mode: z.enum(REVIEW_MODES),
    /** False when there is no trusted project to review changes in. */
    available: z.boolean(),
    /** Path and hunk the editor cursor last moved to, for highlighting. */
    cursor: z
      .object({ path: reviewPathSchema, hunkId: reviewHunkIdSchema })
      .strict()
      .optional(),
    outcome: reviewOutcomeSchema.optional(),
    /** Asks views to switch to the Changes tab (status bar or command). */
    reveal: z.boolean().optional(),
    /** Folders watched for changes made by agent commands. */
    roots: z.array(reviewRootSchema).max(MAX_REVIEW_ROOTS).optional(),
    commandChanges: z
      .array(commandChangeSchema)
      .max(MAX_REVIEW_FILES)
      .optional(),
  })
  .strict();
export type ReviewState = z.infer<typeof reviewStateSchema>;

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

export const MAX_ATTACHMENT_ITEMS = 60;
export const MAX_DROPPED_URIS = 100;
/** Identifier of the implicit attachment that follows the active editor. */
export const CURRENT_FILE_ATTACHMENT_ID = "current-file";

/** Reference to an attached workspace file; content is read only when sent. */
export const attachmentRefSchema = z
  .object({
    path: z.string().min(1).max(1_024),
    bytes: z.number().int().nonnegative().max(1e10),
    /** True when this is the active editor file added implicitly. */
    current: z.boolean().optional(),
  })
  .strict();
export type AttachmentRef = z.infer<typeof attachmentRefSchema>;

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
    /** Portion of inputTokens the provider served from its prompt cache (cheaper). */
    cachedInputTokens: z.number().int().nonnegative().max(1e12).optional(),
    /** User turns only: files whose content was sent with this prompt. */
    attachments: z
      .array(attachmentRefSchema)
      .max(MAX_ATTACHMENT_ITEMS)
      .optional(),
    /** Agent turns only: counts of applied changes, never paths or content. */
    changes: z
      .object({
        files: z.number().int().nonnegative().max(100_000),
        linesAdded: z.number().int().nonnegative().max(1e9),
        linesRemoved: z.number().int().nonnegative().max(1e9),
        commands: z.number().int().nonnegative().max(100_000),
      })
      .strict()
      .optional(),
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
    cachedInputTokens: tokenCountSchema,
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
    /** Character-based estimate of the next prompt history; never provider-reported. */
    estimatedHistoryTokens: tokenCountSchema.optional(),
    /** Present when older messages are replaced by a summary in prompts. */
    compaction: z
      .object({
        throughMessageId: idSchema,
        createdAt: z.string().datetime(),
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

export const KNOWLEDGE_SCOPES = ["project", "user"] as const;
export type KnowledgeScopeView = (typeof KNOWLEDGE_SCOPES)[number];
export const KNOWLEDGE_SEARCH_SCOPES = ["project", "user", "both"] as const;
export type KnowledgeSearchScopeView = (typeof KNOWLEDGE_SEARCH_SCOPES)[number];
export const KNOWLEDGE_DISCOVERY_MODES = [
  "full",
  "targeted",
  "refresh",
] as const;
export type KnowledgeDiscoveryModeView =
  (typeof KNOWLEDGE_DISCOVERY_MODES)[number];
export const KNOWLEDGE_DISCOVERY_STATES = [
  "starting",
  "running",
  "cancelling",
  "completed",
  "partial",
  "cancelled",
  "failed",
] as const;
export type KnowledgeDiscoveryStateView =
  (typeof KNOWLEDGE_DISCOVERY_STATES)[number];
export const KNOWLEDGE_DISCOVERY_STAGES = [
  "inventory",
  "planning",
  "analysis",
  "saving",
  "finalizing",
] as const;
export type KnowledgeDiscoveryStageView =
  (typeof KNOWLEDGE_DISCOVERY_STAGES)[number];
export const KNOWLEDGE_DISCOVERY_BUDGET_MODES = [
  "knowledge",
  "standard",
] as const;
export type KnowledgeDiscoveryBudgetModeView =
  (typeof KNOWLEDGE_DISCOVERY_BUDGET_MODES)[number];
export const KNOWLEDGE_SAVE_OUTCOMES = ["created", "updated", "no-op"] as const;
export const MAX_KNOWLEDGE_PATH_CHARS = 1_024;
export const MAX_KNOWLEDGE_SOURCE_PATH_CHARS = 4_096;
export const MAX_KNOWLEDGE_CONTENT_CHARS = 200_000;
export const MAX_KNOWLEDGE_QUERY_CHARS = 256;
export const MAX_KNOWLEDGE_TARGET_CHARS = 200;
export const MAX_KNOWLEDGE_LIST_ENTRIES = 1_000;
export const MAX_KNOWLEDGE_SEARCH_HITS = 50;
export const MAX_KNOWLEDGE_GRAPH_NODES = 500;
export const MAX_KNOWLEDGE_GRAPH_EDGES = 2_000;
const knowledgePathSchema = z.string().min(1).max(MAX_KNOWLEDGE_PATH_CHARS);
const knowledgeTagsSchema = z.array(z.string().min(1).max(64)).max(50);

export const knowledgeListEntrySchema = z
  .object({
    scope: z.enum(KNOWLEDGE_SCOPES),
    path: knowledgePathSchema,
    title: z.string().max(300).optional(),
    description: z.string().max(1_000).optional(),
    type: z.string().max(64).optional(),
    tags: knowledgeTagsSchema,
    bytes: z.number().int().nonnegative(),
    modifiedAt: z.string().max(64).optional(),
    hasFrontmatter: z.boolean(),
    plainMarkdown: z.boolean(),
  })
  .strict();
export type KnowledgeListEntryView = z.infer<typeof knowledgeListEntrySchema>;

export const knowledgeSearchHitSchema = z
  .object({
    scope: z.enum(KNOWLEDGE_SCOPES),
    path: knowledgePathSchema,
    title: z.string().max(300).optional(),
    description: z.string().max(1_000).optional(),
    type: z.string().max(64).optional(),
    tags: knowledgeTagsSchema,
    matchedIn: z.array(z.string().max(24)).max(8),
    snippet: z.string().max(500),
  })
  .strict();
export type KnowledgeSearchHitView = z.infer<typeof knowledgeSearchHitSchema>;

/** One note in the Knowledge tab link graph; derived on demand, never stored. */
export const knowledgeGraphNodeSchema = z
  .object({
    scope: z.enum(KNOWLEDGE_SCOPES),
    path: knowledgePathSchema,
    title: z.string().max(300).optional(),
    type: z.string().max(64).optional(),
    tags: knowledgeTagsSchema,
    linksOut: z.number().int().nonnegative().max(1_000),
    linksIn: z.number().int().nonnegative().max(10_000),
  })
  .strict();
export type KnowledgeGraphNodeView = z.infer<typeof knowledgeGraphNodeSchema>;

/** One internal Markdown link edge; `broken` when no note exists at target. */
export const knowledgeGraphEdgeSchema = z
  .object({
    scope: z.enum(KNOWLEDGE_SCOPES),
    source: knowledgePathSchema,
    target: knowledgePathSchema,
    broken: z.boolean(),
  })
  .strict();
export type KnowledgeGraphEdgeView = z.infer<typeof knowledgeGraphEdgeSchema>;

export const knowledgeDiscoveryProgressSchema = z
  .object({
    runId: idSchema,
    taskId: idSchema,
    sessionId: idSchema.optional(),
    projectId: z.string().min(1).max(64),
    mode: z.enum(KNOWLEDGE_DISCOVERY_MODES),
    state: z.enum(KNOWLEDGE_DISCOVERY_STATES),
    stage: z.enum(KNOWLEDGE_DISCOVERY_STAGES),
    currentTopic: z.string().max(200).optional(),
    plannedTopics: z.number().int().nonnegative().max(1_000).optional(),
    completedTopics: z.number().int().nonnegative().max(1_000),
    examinedFiles: z.number().int().nonnegative().max(1_000_000),
    created: z.number().int().nonnegative().max(10_000),
    updated: z.number().int().nonnegative().max(10_000),
    unchanged: z.number().int().nonnegative().max(10_000),
    failed: z.number().int().nonnegative().max(10_000),
    elapsedMs: z.number().int().nonnegative().max(86_400_000),
    message: z.string().max(500).optional(),
    inputTokens: z.number().int().nonnegative().max(10_000_000_000).optional(),
    outputTokens: z.number().int().nonnegative().max(10_000_000_000).optional(),
    steps: z.number().int().nonnegative().max(1_000_000).optional(),
    toolCalls: z.number().int().nonnegative().max(1_000_000).optional(),
    segment: z.number().int().nonnegative().max(1_000).optional(),
    budgetMode: z.enum(KNOWLEDGE_DISCOVERY_BUDGET_MODES).optional(),
    maxSteps: z.number().int().nonnegative().max(1_000_000).optional(),
    maxToolCalls: z.number().int().nonnegative().max(1_000_000).optional(),
    maxTokens: z.number().int().nonnegative().max(10_000_000_000).optional(),
    maxSeconds: z.number().int().nonnegative().max(86_400).optional(),
    continuable: z.boolean().optional(),
  })
  .strict();
export type KnowledgeDiscoveryProgressView = z.infer<
  typeof knowledgeDiscoveryProgressSchema
>;

/**
 * Where the Knowledge tab's project scope reads and writes: the chosen source
 * folder (the code base discovery scans) and the project knowledge folder that
 * corresponds to it. `isDefault` is true while the active project folder is the
 * source. Paths never enter logs or telemetry; this event only reaches the
 * local webview.
 */
export const knowledgeSourceRootStateSchema = z
  .object({
    available: z.boolean(),
    isDefault: z.boolean(),
    sourceRoot: z.string().min(1).max(MAX_KNOWLEDGE_SOURCE_PATH_CHARS).optional(),
    defaultRoot: z.string().min(1).max(MAX_KNOWLEDGE_SOURCE_PATH_CHARS).optional(),
    destinationRoot: z
      .string()
      .min(1)
      .max(MAX_KNOWLEDGE_SOURCE_PATH_CHARS)
      .optional(),
    projectId: z.string().min(1).max(64).optional(),
    message: z.string().max(500).optional(),
  })
  .strict();
export type KnowledgeSourceRootState = z.infer<
  typeof knowledgeSourceRootStateSchema
>;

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
  z.object({ type: z.literal("attachments.pick") }).strict(),
  z
    .object({
      type: z.literal("attachments.add"),
      uris: z.array(z.string().min(1).max(4_096)).min(1).max(MAX_DROPPED_URIS),
    })
    .strict(),
  z.object({ type: z.literal("attachments.remove"), id: idSchema }).strict(),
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
  /** User-initiated sync: pulls the publisher folder even when the version looks current. */
  z.object({ type: z.literal("config.sync") }).strict(),
  z
    .object({ type: z.literal("config.theme.set"), theme: themeSchema })
    .strict(),
  z
    .object({
      type: z.literal("config.file.edit"),
      group: z.enum(CONFIG_FILE_GROUPS),
      id: resourceSettingIdSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("config.file.reset"),
      group: z.enum(CONFIG_FILE_GROUPS),
      id: resourceSettingIdSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("config.folder.open"),
      zone: z.enum(["publisher", "user"]),
    })
    .strict(),
  z
    .object({
      type: z.literal("config.resource.set"),
      group: z.enum(RESOURCE_SETTING_GROUPS),
      id: resourceSettingIdSchema,
      enabled: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("config.preference.set"),
      key: z.enum(HARNESS_PREFERENCE_KEYS),
      /** `null` clears the user override and falls back to publisher or default. */
      value: z.union([z.number(), z.boolean(), z.string().max(64), z.null()]),
    })
    .strict(),
  z.object({ type: z.literal("context.compact") }).strict(),
  z
    .object({
      type: z.literal("mcp.consent"),
      serverId: resourceSettingIdSchema,
      granted: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp.reconnect"),
      serverId: resourceSettingIdSchema,
    })
    .strict(),
  z.object({ type: z.literal("memory.refresh") }).strict(),
  z
    .object({
      type: z.literal("memory.update"),
      id: memoryIdSchema,
      content: z.string().trim().min(1).max(MAX_MEMORY_CONTENT_CHARS),
      pinned: z.boolean(),
    })
    .strict(),
  z.object({ type: z.literal("memory.delete"), id: memoryIdSchema }).strict(),
  z
    .object({ type: z.literal("memory.clear"), scope: z.enum(MEMORY_SCOPES) })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.list"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.graph"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.search"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
      query: z.string().trim().min(1).max(MAX_KNOWLEDGE_QUERY_CHARS),
      conceptType: z.string().min(1).max(64).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.read"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
      path: knowledgePathSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.save"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
      path: knowledgePathSchema,
      content: z.string().min(1).max(MAX_KNOWLEDGE_CONTENT_CHARS),
      expectedRevision: z.string().max(128).optional(),
      reason: z.string().max(200).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.discovery.start"),
      requestId: uuidSchema,
      mode: z.enum(KNOWLEDGE_DISCOVERY_MODES),
      target: z
        .string()
        .trim()
        .min(1)
        .max(MAX_KNOWLEDGE_TARGET_CHARS)
        .optional(),
      budgetMode: z.enum(KNOWLEDGE_DISCOVERY_BUDGET_MODES).optional(),
      continuation: z
        .object({
          extraSteps: z.number().int().min(1).max(1_000).optional(),
          untilComplete: z.boolean().optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z.object({ type: z.literal("knowledge.discovery.cancel") }).strict(),
  z
    .object({
      type: z.literal("knowledge.discovery.status"),
      requestId: uuidSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.sourceRoot.status"),
      requestId: uuidSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.sourceRoot.select"),
      requestId: uuidSchema,
    })
    .strict(),
  z.object({ type: z.literal("knowledge.sourceRoot.clear") }).strict(),
  z
    .object({
      type: z.literal("knowledge.openFile"),
      scope: z.enum(KNOWLEDGE_SCOPES),
      path: knowledgePathSchema,
    })
    .strict(),
  z.object({ type: z.literal("knowledge.fullView") }).strict(),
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
  z
    .object({
      type: z.literal("agent.permission.select"),
      preset: z.enum(PERMISSION_PRESETS),
    })
    .strict(),
  z
    .object({
      type: z.literal("approval.respond"),
      approvalId: uuidSchema,
      decision: z.enum(["approve", "approve-session", "reject"]),
    })
    .strict(),
  z
    .object({ type: z.literal("approval.diff"), approvalId: uuidSchema })
    .strict(),
  z.object({ type: z.literal("agent.grants.revoke") }).strict(),
  z
    .object({
      type: z.literal("review.decide"),
      path: reviewPathSchema,
      /** Absent decides every pending change in the file. */
      hunkId: reviewHunkIdSchema.optional(),
      decision: z.enum(REVIEW_DECISIONS),
    })
    .strict(),
  z
    .object({
      type: z.literal("review.decideAll"),
      decision: z.enum(REVIEW_DECISIONS),
    })
    .strict(),
  z
    .object({ type: z.literal("review.restore"), path: reviewPathSchema })
    .strict(),
  z
    .object({
      type: z.literal("review.open"),
      path: reviewPathSchema,
      hunkId: reviewHunkIdSchema.optional(),
      view: z.enum(REVIEW_VIEWS).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("review.navigate"),
      direction: z.enum(["next", "previous"]),
    })
    .strict(),
  z
    .object({
      type: z.literal("review.view.select"),
      view: z.enum(REVIEW_VIEWS),
    })
    .strict(),
  /** Opens the host folder picker; the webview never supplies a path. */
  z.object({ type: z.literal("review.root.add") }).strict(),
  z
    .object({
      type: z.literal("review.root.remove"),
      root: reviewRootNameSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("review.command.decide"),
      root: reviewRootNameSchema,
      path: reviewPathSchema,
      decision: z.enum(REVIEW_DECISIONS),
    })
    .strict(),
  z
    .object({
      type: z.literal("review.command.open"),
      root: reviewRootNameSchema,
      path: reviewPathSchema,
    })
    .strict(),
]);

export type WebviewMessage = z.infer<typeof webviewMessageSchema>;

export const runtimeEventSchema = z.discriminatedUnion("type", [
  reviewStateSchema,
  z
    .object({
      type: z.literal("agent.mode.state"),
      mode: z.enum(AGENT_MODES),
    })
    .strict(),
  z
    .object({
      type: z.literal("agent.permission.state"),
      preset: z.enum(PERMISSION_PRESETS),
      /** Presets the effective configuration offers, in display order. */
      presets: z
        .array(z.enum(PERMISSION_PRESETS))
        .min(1)
        .max(PERMISSION_PRESETS.length),
      grants: z
        .array(z.enum(GRANTABLE_OPERATIONS))
        .max(GRANTABLE_OPERATIONS.length),
      /** False when Agent mode cannot run (no trusted project root). */
      available: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("attachments.state"),
      items: z
        .array(attachmentRefSchema.extend({ id: idSchema }).strict())
        .max(MAX_ATTACHMENT_ITEMS),
      maxFiles: z.number().int().positive(),
      maxTotalBytes: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      type: z.literal("chat.tool"),
      sessionId: idSchema,
      runId: idSchema,
      activity: toolActivitySchema,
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
        .object({
          id: idSchema,
          text: z.string().max(2_000_000),
          tools: z
            .array(toolActivitySchema)
            .max(MAX_TOOL_ACTIVITIES)
            .optional(),
        })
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
                      source: z.enum(["publisher", "user"]).optional(),
                    })
                    .strict(),
                )
                .max(500),
            })
            .strict(),
        )
        .max(50),
      models: z.array(modelSchema).max(500),
      resources: z
        .object({
          mcpServers: z.array(resourceSettingViewSchema).max(128),
          skills: z.array(resourceSettingViewSchema).max(128),
          prompts: z.array(resourceSettingViewSchema).max(64).optional(),
        })
        .strict()
        .optional(),
      voice: z.array(voiceProviderViewSchema).max(32).optional(),
      appearance: z.object({ theme: themeSchema }).strict().optional(),
      /** Publisher configuration version and files the loader skipped. */
      configInfo: z
        .object({
          version: z.string().min(1).max(64),
          issues: z.array(configIssueSchema).max(50),
          canSave: z.boolean().optional(),
        })
        .strict()
        .optional(),
      preferences: z.array(preferenceViewSchema).max(64).optional(),
      /** Publisher offers memory; the user must still turn it on. */
      memoryAvailable: z.boolean().optional(),
      endpointOverride: z.string().max(2_048).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp.status"),
      servers: z.array(mcpServerStatusSchema).max(128),
    })
    .strict(),
  z
    .object({
      type: z.literal("memory.state"),
      enabled: z.boolean(),
      available: z.boolean(),
      records: z.array(memoryRecordViewSchema).max(MAX_MEMORY_VIEW_RECORDS),
      truncated: z.boolean(),
      message: z.string().max(500).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("context.compaction"),
      sessionId: idSchema,
      status: z.enum(COMPACTION_STATUSES),
      trigger: z.enum(["manual", "automatic"]),
      message: z.string().max(500).optional(),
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
  z
    .object({
      type: z.literal("knowledge.list.result"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
      ok: z.boolean(),
      reason: z.string().max(64).optional(),
      entries: z
        .array(knowledgeListEntrySchema)
        .max(MAX_KNOWLEDGE_LIST_ENTRIES),
      total: z.number().int().nonnegative(),
      truncated: z.boolean(),
      available: z.boolean(),
      message: z.string().max(500).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.graph.result"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
      ok: z.boolean(),
      reason: z.string().max(64).optional(),
      nodes: z
        .array(knowledgeGraphNodeSchema)
        .max(MAX_KNOWLEDGE_GRAPH_NODES),
      edges: z
        .array(knowledgeGraphEdgeSchema)
        .max(MAX_KNOWLEDGE_GRAPH_EDGES),
      total: z.number().int().nonnegative(),
      truncated: z.boolean(),
      available: z.boolean(),
      message: z.string().max(500).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.search.result"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
      query: z.string().max(MAX_KNOWLEDGE_QUERY_CHARS),
      ok: z.boolean(),
      reason: z.string().max(64).optional(),
      hits: z.array(knowledgeSearchHitSchema).max(MAX_KNOWLEDGE_SEARCH_HITS),
      scanned: z.number().int().nonnegative(),
      truncated: z.boolean(),
      message: z.string().max(500).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.read.result"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
      path: knowledgePathSchema,
      ok: z.boolean(),
      reason: z.string().max(64).optional(),
      content: z.string().max(MAX_KNOWLEDGE_CONTENT_CHARS).optional(),
      revision: z.string().max(128).optional(),
      conceptType: z.string().max(64).optional(),
      title: z.string().max(300).optional(),
      description: z.string().max(1_000).optional(),
      tags: knowledgeTagsSchema,
      bytes: z.number().int().nonnegative(),
      hasFrontmatter: z.boolean(),
      message: z.string().max(500).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.save.result"),
      requestId: uuidSchema,
      scope: z.enum(KNOWLEDGE_SCOPES),
      path: knowledgePathSchema.optional(),
      ok: z.boolean(),
      outcome: z.enum(KNOWLEDGE_SAVE_OUTCOMES).optional(),
      revision: z.string().max(128).optional(),
      reason: z.string().max(64).optional(),
      message: z.string().max(500).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.discovery.state"),
      progress: knowledgeDiscoveryProgressSchema,
      active: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.discovery.reasoning"),
      runId: idSchema,
      text: z.string().max(MAX_MESSAGE_CHARS),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.discovery.status.result"),
      requestId: uuidSchema,
      active: z.boolean(),
      progress: knowledgeDiscoveryProgressSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("knowledge.sourceRoot.state"),
      requestId: uuidSchema.optional(),
    })
    .extend(knowledgeSourceRootStateSchema.shape)
    .strict(),
  z
    .object({
      type: z.literal("knowledge.changed"),
      scope: z.enum(["project", "user", "both"]),
    })
    .strict(),
]);

export type RuntimeEvent = z.infer<typeof runtimeEventSchema>;
