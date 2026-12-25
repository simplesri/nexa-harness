import { z } from "zod";
import {
  applyPreference,
  describePreferences,
  preferenceSectionSchema,
  validatePreference,
  type NumberPreferenceSpec,
  type PreferenceDescriptor,
  type PreferenceSource,
  type PreferenceView,
} from "@nexa-commons/sdk/config/policy";

/**
 * Publisher-tunable harness preferences (context, budgets, memory, MCP).
 * Code owns the bounds; the publisher zone supplies defaults and the user zone
 * overrides them. Memory consent (`memory.enabled`) is user-zone only. The
 * precedence/validation engine is shared from NexaCommons `config/policy`.
 */
export const HARNESS_SECTIONS = [
  "context",
  "budget",
  "memory",
  "mcp",
  "knowledge",
  "supervisor",
] as const;
export type HarnessSection = (typeof HARNESS_SECTIONS)[number];

export type HarnessPreferenceDescriptor = PreferenceDescriptor<
  HarnessPreferenceKey,
  HarnessSection
>;

const num = (min: number, max: number, def: number): NumberPreferenceSpec => ({
  kind: "number",
  min,
  max,
  default: def,
});

export const DEFAULT_AGENT_STEPS = 24;
export const DEFAULT_SUPERVISOR_SYNC_SESSIONS = 200;

export const HARNESS_PREFERENCE_KEYS = [
  "context.autoCompact",
  "context.compactThresholdPercent",
  "context.keepRecentMessages",
  "context.toolResultHeadChars",
  "context.toolResultTailChars",
  "context.repeatReadLimit",
  "context.nudgeAfterSteps",
  "context.renudgeEvery",
  "context.maxNoProgressSteps",
  "context.commandHeadChars",
  "context.commandTailChars",
  "context.commandTimeoutSeconds",
  "budget.maxTurnSeconds",
  "budget.maxAgentSteps",
  "budget.maxToolCalls",
  "budget.maxTurnTokens",
  "budget.maxSessionTokens",
  "memory.enabled",
  "memory.retentionDays",
  "memory.recallResults",
  "mcp.callTimeoutSeconds",
  "knowledge.enabled",
  "knowledge.userEnabled",
  "knowledge.projectEnabled",
  "knowledge.captureEnabled",
  "knowledge.retrievalEnabled",
  "knowledge.searchLimit",
  "knowledge.discoveryEnabled",
  "knowledge.discoveryDefaultMode",
  "knowledge.discoveryAnalyzeTechnical",
  "knowledge.discoveryAnalyzeDomain",
  "knowledge.discoveryIncludeSourceReferences",
  "knowledge.discoveryUpdateExistingKnowledge",
  "knowledge.discoveryAllowConcurrentRuns",
  "knowledge.discoveryMaxAgentSteps",
  "knowledge.discoveryMaxToolCalls",
  "knowledge.discoveryMaxTurnTokens",
  "knowledge.discoveryMaxTurnSeconds",
  "knowledge.uiEnabled",
  "knowledge.uiDefaultScope",
  "knowledge.uiShowFullViewAction",
  "knowledge.uiShowProgress",
  "supervisor.syncSessions",
] as const;
export type HarnessPreferenceKey = (typeof HARNESS_PREFERENCE_KEYS)[number];

/** Default action for Build/Sync Project Knowledge. */
export const KNOWLEDGE_DISCOVERY_DEFAULT_SETTING_OPTIONS = [
  "auto",
  "full",
  "targeted",
  "refresh",
] as const;
export type KnowledgeDiscoveryDefaultSetting =
  (typeof KNOWLEDGE_DISCOVERY_DEFAULT_SETTING_OPTIONS)[number];
export const KNOWLEDGE_UI_SCOPE_OPTIONS = ["project", "user"] as const;
export type KnowledgeUiScopeSetting =
  (typeof KNOWLEDGE_UI_SCOPE_OPTIONS)[number];

export const HARNESS_PREFERENCE_DESCRIPTORS: readonly HarnessPreferenceDescriptor[] =
  [
    {
      key: "context.autoCompact",
      section: "context",
      field: "autoCompact",
      label: "Compact automatically",
      description:
        "Summarize older messages before a turn when the context nears the model window. The original history is kept.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "context.compactThresholdPercent",
      section: "context",
      field: "compactThresholdPercent",
      label: "Compaction threshold (%)",
      description: "Context occupancy that triggers automatic compaction.",
      spec: num(50, 95, 80),
    },
    {
      key: "context.keepRecentMessages",
      section: "context",
      field: "keepRecentMessages",
      label: "Recent messages kept verbatim",
      description: "Messages that are never summarized by compaction.",
      spec: num(2, 40, 6),
    },
    {
      key: "context.toolResultHeadChars",
      section: "context",
      field: "toolResultHeadChars",
      label: "Tool result head (chars)",
      description:
        "Characters kept from the start of one tool result before its middle is elided.",
      spec: num(500, 50_000, 16_000),
    },
    {
      key: "context.toolResultTailChars",
      section: "context",
      field: "toolResultTailChars",
      label: "Tool result tail (chars)",
      description:
        "Characters kept from the end of one tool result. Keeping the tail preserves build and test summaries that head-only truncation would drop.",
      spec: num(0, 50_000, 4_000),
    },
    {
      key: "context.repeatReadLimit",
      section: "context",
      field: "repeatReadLimit",
      label: "Repeated reads before skip",
      description:
        "An identical read/search repeated beyond this many times in one turn is replaced by an 'unchanged' note instead of re-sending the result. 0 keeps every read.",
      spec: num(0, 10, 1),
    },
    {
      key: "context.nudgeAfterSteps",
      section: "context",
      field: "nudgeAfterSteps",
      label: "Steps before a no-edit nudge",
      description:
        "Steps without a successful file change before the agent is reminded to commit or report. 0 disables the reminder.",
      spec: num(0, 100, 8),
    },
    {
      key: "context.renudgeEvery",
      section: "context",
      field: "renudgeEvery",
      label: "Steps between nudges",
      description:
        "Steps between repeated no-edit reminders while the agent still has not changed a file.",
      spec: num(1, 50, 6),
    },
    {
      key: "context.maxNoProgressSteps",
      section: "context",
      field: "maxNoProgressSteps",
      label: "No-progress steps before stop",
      description:
        "Consecutive steps with no forward progress (a stuck read loop) before the turn stops early with its partial findings. 0 disables the stop.",
      spec: num(0, 50, 3),
    },
    {
      key: "context.commandHeadChars",
      section: "context",
      field: "commandHeadChars",
      label: "Command output head (chars)",
      description:
        "Characters kept from the start of a run_command result before its middle is elided.",
      spec: num(100, 500_000, 48_000),
    },
    {
      key: "context.commandTailChars",
      section: "context",
      field: "commandTailChars",
      label: "Command output tail (chars)",
      description:
        "Characters kept from the end of a run_command result, where build and test summaries appear.",
      spec: num(0, 100_000, 16_000),
    },
    {
      key: "context.commandTimeoutSeconds",
      section: "context",
      field: "commandTimeoutSeconds",
      label: "Command timeout (seconds)",
      description:
        "Wall-clock seconds before a run_command is stopped. The command runs in PowerShell on Windows; its process tree is killed at the limit.",
      spec: num(5, 600, 120),
    },
    {
      key: "budget.maxTurnSeconds",
      section: "budget",
      field: "maxTurnSeconds",
      label: "Turn time limit (seconds)",
      description: "An Agent turn stops cleanly when this time is used.",
      spec: num(30, 7_200, 1_800),
    },
    {
      key: "budget.maxAgentSteps",
      section: "budget",
      field: "maxAgentSteps",
      label: "Agent steps per turn",
      description:
        "Maximum model rounds in an Agent turn or Project Knowledge Discovery run. A round can make multiple tool calls.",
      spec: num(1, 200, DEFAULT_AGENT_STEPS),
    },
    {
      key: "budget.maxToolCalls",
      section: "budget",
      field: "maxToolCalls",
      label: "Tool calls per turn",
      description: "Maximum tool calls, including MCP calls, in one turn.",
      spec: num(1, 200, 60),
    },
    {
      key: "budget.maxTurnTokens",
      section: "budget",
      field: "maxTurnTokens",
      label: "Tokens per turn",
      description:
        "Provider-reported input and output tokens one turn may use. Unreported usage is disclosed, not guessed.",
      spec: num(1_000, 50_000_000, 2_000_000),
    },
    {
      key: "budget.maxSessionTokens",
      section: "budget",
      field: "maxSessionTokens",
      label: "Tokens per chat",
      description:
        "Parent budget shared by every turn in the chat, including compaction.",
      spec: num(10_000, 500_000_000, 20_000_000),
    },
    {
      key: "memory.enabled",
      section: "memory",
      field: "enabled",
      label: "Use local memory",
      description:
        "Your consent for the agent to recall and (with approval) save memories on this computer. Nothing is uploaded.",
      spec: { kind: "boolean", default: false, userOnly: true },
    },
    {
      key: "memory.retentionDays",
      section: "memory",
      field: "retentionDays",
      label: "Retention (days)",
      description: "Unpinned memories older than this are deleted.",
      spec: num(1, 3_650, 180),
    },
    {
      key: "memory.recallResults",
      section: "memory",
      field: "recallResults",
      label: "Memories per recall",
      description: "Maximum memories returned to the agent per recall.",
      spec: num(1, 20, 5),
    },
    {
      key: "mcp.callTimeoutSeconds",
      section: "mcp",
      field: "callTimeoutSeconds",
      label: "MCP call timeout (seconds)",
      description: "How long one MCP tool call may run.",
      spec: num(5, 600, 120),
    },
    {
      key: "knowledge.enabled",
      section: "knowledge",
      field: "enabled",
      label: "Use OKF knowledge",
      description:
        "Persistent Markdown knowledge under your .nexa folder that the agent can search, read and (with approval) save. Nothing is uploaded.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.userEnabled",
      section: "knowledge",
      field: "userEnabled",
      label: "User knowledge",
      description:
        "Share general knowledge and explicit preferences across your trusted workspaces.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.projectEnabled",
      section: "knowledge",
      field: "projectEnabled",
      label: "Project knowledge",
      description:
        "Keep technical and domain knowledge for the active project under its stable project id.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.captureEnabled",
      section: "knowledge",
      field: "captureEnabled",
      label: "Allow saving knowledge",
      description:
        "Let the agent create or update knowledge files. Saving still follows the tool catalog and permission preset.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.retrievalEnabled",
      section: "knowledge",
      field: "retrievalEnabled",
      label: "Allow searching knowledge",
      description: "Let the agent search and read knowledge files.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.searchLimit",
      section: "knowledge",
      field: "searchLimit",
      label: "Knowledge results per search",
      description: "Maximum knowledge files returned to the agent per search.",
      spec: num(1, 50, 10),
    },
    {
      key: "knowledge.discoveryEnabled",
      section: "knowledge",
      field: "discoveryEnabled",
      label: "Allow project knowledge discovery",
      description:
        "Let the Build / Sync Project Knowledge action analyze the active project with the configured model and save project-scope OKF notes.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.discoveryDefaultMode",
      section: "knowledge",
      field: "discoveryDefaultMode",
      label: "Default discovery mode",
      description:
        "Action offered by Build / Sync Project Knowledge. Auto runs full discovery for a project with no notes and sync (refresh) otherwise.",
      spec: {
        kind: "choice",
        options: [...KNOWLEDGE_DISCOVERY_DEFAULT_SETTING_OPTIONS],
        default: "auto",
      },
    },
    {
      key: "knowledge.discoveryAnalyzeTechnical",
      section: "knowledge",
      field: "discoveryAnalyzeTechnical",
      label: "Analyze technical aspects",
      description:
        "Include architecture, dependencies, configuration, data and integration behavior in discovery.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.discoveryAnalyzeDomain",
      section: "knowledge",
      field: "discoveryAnalyzeDomain",
      label: "Analyze domain aspects",
      description:
        "Include user-facing features, business rules, validation, processing, errors and auditing in discovery.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.discoveryIncludeSourceReferences",
      section: "knowledge",
      field: "discoveryIncludeSourceReferences",
      label: "Include source references",
      description:
        "Ask discovery notes to cite actual source paths and symbols where useful.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.discoveryUpdateExistingKnowledge",
      section: "knowledge",
      field: "discoveryUpdateExistingKnowledge",
      label: "Update existing notes",
      description:
        "Allow discovery to revise existing project notes instead of only creating new ones. Unrelated content is preserved.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.discoveryAllowConcurrentRuns",
      section: "knowledge",
      field: "discoveryAllowConcurrentRuns",
      label: "Allow concurrent discovery runs",
      description:
        "Permit more than one discovery run for the same project at a time. Off by default.",
      spec: { kind: "boolean", default: false },
    },
    {
      key: "knowledge.discoveryMaxAgentSteps",
      section: "knowledge",
      field: "discoveryMaxAgentSteps",
      label: "Discovery agent steps",
      description:
        "Dedicated model-round limit for Project Knowledge Discovery. Used only by discovery runs; regular Agent turns keep their own step limit.",
      spec: num(1, 1_000, 150),
    },
    {
      key: "knowledge.discoveryMaxToolCalls",
      section: "knowledge",
      field: "discoveryMaxToolCalls",
      label: "Discovery tool calls",
      description:
        "Dedicated tool-call limit for Project Knowledge Discovery. Used only by discovery runs; regular Agent turns keep their own limit.",
      spec: num(1, 5_000, 400),
    },
    {
      key: "knowledge.discoveryMaxTurnTokens",
      section: "knowledge",
      field: "discoveryMaxTurnTokens",
      label: "Discovery tokens per run segment",
      description:
        "Dedicated provider-reported token limit for one Project Knowledge Discovery run segment. Regular Agent turn and chat budgets are unchanged.",
      spec: num(10_000, 500_000_000, 12_000_000),
    },
    {
      key: "knowledge.discoveryMaxTurnSeconds",
      section: "knowledge",
      field: "discoveryMaxTurnSeconds",
      label: "Discovery time limit (seconds)",
      description:
        "Dedicated wall-clock limit for one Project Knowledge Discovery run segment. Regular Agent turn limits are unchanged.",
      spec: num(30, 86_400, 14_400),
    },
    {
      key: "knowledge.uiEnabled",
      section: "knowledge",
      field: "uiEnabled",
      label: "Show the Knowledge tab",
      description:
        "Browse, search, read and edit user and project knowledge files in the application.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.uiDefaultScope",
      section: "knowledge",
      field: "uiDefaultScope",
      label: "Default Knowledge scope",
      description:
        "Scope the Knowledge tab opens with: the active project or your user notes.",
      spec: {
        kind: "choice",
        options: [...KNOWLEDGE_UI_SCOPE_OPTIONS],
        default: "project",
      },
    },
    {
      key: "knowledge.uiShowFullViewAction",
      section: "knowledge",
      field: "uiShowFullViewAction",
      label: "Show Open full view",
      description: "Offer the editor-area full view from the Knowledge tab.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "knowledge.uiShowProgress",
      section: "knowledge",
      field: "uiShowProgress",
      label: "Show discovery progress",
      description:
        "Show live stage, counts and elapsed time while discovery or synchronization runs.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "supervisor.syncSessions",
      section: "supervisor",
      field: "syncSessions",
      label: "Conversations scanned per report",
      description:
        "How many of the project's newest conversations a Supervisor report or re-score reads. Higher values cover more history and take longer.",
      spec: num(10, 2_000, DEFAULT_SUPERVISOR_SYNC_SESSIONS),
    },
  ];

function descriptor(key: HarnessPreferenceKey): HarnessPreferenceDescriptor {
  const found = HARNESS_PREFERENCE_DESCRIPTORS.find((item) => item.key === key);
  if (found === undefined) throw new Error(`Unknown preference ${key}`);
  return found;
}

function sectionSchema(section: HarnessSection, zone: "publisher" | "user") {
  return preferenceSectionSchema(
    HARNESS_PREFERENCE_DESCRIPTORS,
    section,
    zone,
    section === "memory" && zone === "publisher"
      ? { available: z.boolean().optional() }
      : {},
  );
}

export const harnessPublisherFields = Object.fromEntries(
  HARNESS_SECTIONS.map((section) => [
    section,
    sectionSchema(section, "publisher"),
  ]),
) as Record<HarnessSection, ReturnType<typeof sectionSchema>>;
export const harnessUserFields = Object.fromEntries(
  HARNESS_SECTIONS.map((section) => [section, sectionSchema(section, "user")]),
) as Record<HarnessSection, ReturnType<typeof sectionSchema>>;

type ZoneValues = Partial<
  Record<HarnessSection, Record<string, unknown> | undefined>
>;

export interface EffectiveHarnessSettings {
  readonly context: {
    readonly autoCompact: boolean;
    readonly compactThresholdPercent: number;
    readonly keepRecentMessages: number;
    readonly toolResultHeadChars: number;
    readonly toolResultTailChars: number;
    readonly repeatReadLimit: number;
    readonly nudgeAfterSteps: number;
    readonly renudgeEvery: number;
    readonly maxNoProgressSteps: number;
    readonly commandHeadChars: number;
    readonly commandTailChars: number;
    readonly commandTimeoutSeconds: number;
  };
  readonly budget: {
    readonly maxTurnSeconds: number;
    readonly maxAgentSteps: number;
    readonly maxToolCalls: number;
    readonly maxTurnTokens: number;
    readonly maxSessionTokens: number;
  };
  readonly memory: {
    /** Publisher offers memory; memory stays off unless the user also consents. */
    readonly available: boolean;
    readonly enabled: boolean;
    readonly retentionDays: number;
    readonly recallResults: number;
  };
  readonly mcp: { readonly callTimeoutSeconds: number };
  readonly knowledge: {
    readonly enabled: boolean;
    readonly userEnabled: boolean;
    readonly projectEnabled: boolean;
    readonly captureEnabled: boolean;
    readonly retrievalEnabled: boolean;
    readonly searchLimit: number;
    readonly discoveryEnabled: boolean;
    readonly discoveryDefaultMode: KnowledgeDiscoveryDefaultSetting;
    readonly discoveryAnalyzeTechnical: boolean;
    readonly discoveryAnalyzeDomain: boolean;
    readonly discoveryIncludeSourceReferences: boolean;
    readonly discoveryUpdateExistingKnowledge: boolean;
    readonly discoveryAllowConcurrentRuns: boolean;
    readonly discoveryMaxAgentSteps: number;
    readonly discoveryMaxToolCalls: number;
    readonly discoveryMaxTurnTokens: number;
    readonly discoveryMaxTurnSeconds: number;
    readonly uiEnabled: boolean;
    readonly uiDefaultScope: KnowledgeUiScopeSetting;
    readonly uiShowFullViewAction: boolean;
    readonly uiShowProgress: boolean;
  };
  readonly supervisor: { readonly syncSessions: number };
}

export type HarnessPreferenceSource = PreferenceSource;

export type HarnessPreferenceView = PreferenceView<HarnessPreferenceKey>;

export function describeHarnessPreferences(
  publisher: ZoneValues | undefined,
  user: ZoneValues | undefined,
): readonly HarnessPreferenceView[] {
  return describePreferences(HARNESS_PREFERENCE_DESCRIPTORS, publisher, user);
}

export function resolveHarnessSettings(
  publisher: ZoneValues | undefined,
  user: ZoneValues | undefined,
): EffectiveHarnessSettings {
  const values = new Map(
    describeHarnessPreferences(publisher, user).map(({ key, value }) => [
      key,
      value,
    ]),
  );
  const n = (key: HarnessPreferenceKey) => values.get(key) as number;
  const b = (key: HarnessPreferenceKey) => values.get(key) as boolean;
  const s = (key: HarnessPreferenceKey) => values.get(key) as string;
  const available = publisher?.memory?.["available"] !== false;
  return {
    context: {
      autoCompact: b("context.autoCompact"),
      compactThresholdPercent: n("context.compactThresholdPercent"),
      keepRecentMessages: n("context.keepRecentMessages"),
      toolResultHeadChars: n("context.toolResultHeadChars"),
      toolResultTailChars: n("context.toolResultTailChars"),
      repeatReadLimit: n("context.repeatReadLimit"),
      nudgeAfterSteps: n("context.nudgeAfterSteps"),
      renudgeEvery: n("context.renudgeEvery"),
      maxNoProgressSteps: n("context.maxNoProgressSteps"),
      commandHeadChars: n("context.commandHeadChars"),
      commandTailChars: n("context.commandTailChars"),
      commandTimeoutSeconds: n("context.commandTimeoutSeconds"),
    },
    budget: {
      maxTurnSeconds: n("budget.maxTurnSeconds"),
      maxAgentSteps: n("budget.maxAgentSteps"),
      maxToolCalls: n("budget.maxToolCalls"),
      maxTurnTokens: n("budget.maxTurnTokens"),
      maxSessionTokens: n("budget.maxSessionTokens"),
    },
    memory: {
      available,
      enabled: available && b("memory.enabled"),
      retentionDays: n("memory.retentionDays"),
      recallResults: n("memory.recallResults"),
    },
    mcp: { callTimeoutSeconds: n("mcp.callTimeoutSeconds") },
    knowledge: {
      enabled: b("knowledge.enabled"),
      userEnabled: b("knowledge.userEnabled"),
      projectEnabled: b("knowledge.projectEnabled"),
      captureEnabled: b("knowledge.captureEnabled"),
      retrievalEnabled: b("knowledge.retrievalEnabled"),
      searchLimit: n("knowledge.searchLimit"),
      discoveryEnabled: b("knowledge.discoveryEnabled"),
      discoveryDefaultMode: s(
        "knowledge.discoveryDefaultMode",
      ) as KnowledgeDiscoveryDefaultSetting,
      discoveryAnalyzeTechnical: b("knowledge.discoveryAnalyzeTechnical"),
      discoveryAnalyzeDomain: b("knowledge.discoveryAnalyzeDomain"),
      discoveryIncludeSourceReferences: b(
        "knowledge.discoveryIncludeSourceReferences",
      ),
      discoveryUpdateExistingKnowledge: b(
        "knowledge.discoveryUpdateExistingKnowledge",
      ),
      discoveryAllowConcurrentRuns: b("knowledge.discoveryAllowConcurrentRuns"),
      discoveryMaxAgentSteps: n("knowledge.discoveryMaxAgentSteps"),
      discoveryMaxToolCalls: n("knowledge.discoveryMaxToolCalls"),
      discoveryMaxTurnTokens: n("knowledge.discoveryMaxTurnTokens"),
      discoveryMaxTurnSeconds: n("knowledge.discoveryMaxTurnSeconds"),
      uiEnabled: b("knowledge.uiEnabled"),
      uiDefaultScope: s("knowledge.uiDefaultScope") as KnowledgeUiScopeSetting,
      uiShowFullViewAction: b("knowledge.uiShowFullViewAction"),
      uiShowProgress: b("knowledge.uiShowProgress"),
    },
    supervisor: { syncSessions: n("supervisor.syncSessions") },
  };
}

/** Validates one preference value; `null` clears the user override. */
export function validateHarnessPreference(
  key: HarnessPreferenceKey,
  value: number | boolean | string | null,
): number | boolean | string | null {
  return validatePreference(descriptor(key), value);
}

/** Returns a copy of the user zone with one preference set or cleared. */
export function applyHarnessPreference<T extends ZoneValues>(
  user: T,
  key: HarnessPreferenceKey,
  value: number | boolean | string | null,
): T {
  return applyPreference(user, descriptor(key), value);
}
