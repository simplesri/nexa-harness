import type { KnowledgeDiscoveryMode } from "@nexa-commons/sdk/knowledge";

/** Per-run-segment limits for Project Knowledge Discovery. */
export interface KnowledgeDiscoveryBudget {
  readonly maxSteps: number;
  readonly maxToolCalls: number;
  readonly maxTokens: number;
  readonly maxSeconds: number;
}

export type KnowledgeDiscoveryBudgetMode = "knowledge" | "standard";

export interface DiscoveryBudgetSettings {
  readonly budget: {
    readonly maxAgentSteps: number;
    readonly maxToolCalls: number;
    readonly maxTurnTokens: number;
    readonly maxTurnSeconds: number;
  };
  readonly knowledge: {
    readonly discoveryMaxAgentSteps: number;
    readonly discoveryMaxToolCalls: number;
    readonly discoveryMaxTurnTokens: number;
    readonly discoveryMaxTurnSeconds: number;
  };
}

export const MAX_AUTO_CONTINUE_SEGMENTS = 8;
export const MAX_CHECKPOINT_SUMMARY_CHARS = 6_000;
export const MAX_CHECKPOINT_FILE_ENTRIES = 200;

/**
 * Discovery defaults to dedicated knowledge limits (large enough for a full
 * code-base pass) without changing regular Agent turn budgets. The user may
 * still choose the regular limits for a single run.
 */
export function resolveDiscoveryBudget(
  settings: DiscoveryBudgetSettings,
  mode: KnowledgeDiscoveryBudgetMode,
): KnowledgeDiscoveryBudget {
  if (mode === "standard")
    return {
      maxSteps: settings.budget.maxAgentSteps,
      maxToolCalls: settings.budget.maxToolCalls,
      maxTokens: settings.budget.maxTurnTokens,
      maxSeconds: settings.budget.maxTurnSeconds,
    };
  return {
    maxSteps: settings.knowledge.discoveryMaxAgentSteps,
    maxToolCalls: settings.knowledge.discoveryMaxToolCalls,
    maxTokens: settings.knowledge.discoveryMaxTurnTokens,
    maxSeconds: settings.knowledge.discoveryMaxTurnSeconds,
  };
}

/** A user continuation for "another N steps" keeps the base token/time caps. */
export function applyContinuationBudget(
  base: KnowledgeDiscoveryBudget,
  extraSteps: number,
): KnowledgeDiscoveryBudget {
  const steps = Math.max(1, Math.min(1_000, Math.floor(extraSteps)));
  return {
    ...base,
    maxSteps: steps,
    maxToolCalls: Math.min(base.maxToolCalls, Math.max(20, steps * 3)),
  };
}

/**
 * Bounded allowance for the flush pass that turns what was already scanned
 * into OKF notes and a continuation summary. It runs after the segment's
 * main governor is exhausted, with fresh small limits.
 */
export function flushBudget(
  base: KnowledgeDiscoveryBudget,
  kind: "limit" | "cancelled",
): KnowledgeDiscoveryBudget {
  const tokenShare = Math.max(
    120_000,
    Math.min(600_000, Math.floor(base.maxTokens * 0.1)),
  );
  return {
    maxSteps: kind === "cancelled" ? 2 : 3,
    maxToolCalls: kind === "cancelled" ? 4 : 6,
    maxTokens: tokenShare,
    maxSeconds: kind === "cancelled" ? 60 : 120,
  };
}

export interface KnowledgeDiscoveryCheckpoint {
  readonly version: 1;
  readonly projectId: string;
  readonly runId: string;
  readonly sessionId: string;
  readonly mode: KnowledgeDiscoveryMode;
  readonly target?: string;
  readonly updatedAt: string;
  readonly summary: string;
  readonly examinedFiles: readonly string[];
  readonly counts: {
    readonly examinedFiles: number;
    readonly created: number;
    readonly updated: number;
    readonly unchanged: number;
    readonly failed: number;
  };
  readonly segments: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

const MODES: readonly KnowledgeDiscoveryMode[] = [
  "full",
  "targeted",
  "refresh",
];

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Accepts only a well-formed checkpoint; anything else is ignored as absent. */
export function parseCheckpoint(
  input: unknown,
): KnowledgeDiscoveryCheckpoint | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return undefined;
  const value = input as Record<string, unknown>;
  const counts = value["counts"];
  if (
    value["version"] !== 1 ||
    typeof value["projectId"] !== "string" ||
    typeof value["runId"] !== "string" ||
    typeof value["sessionId"] !== "string" ||
    typeof value["mode"] !== "string" ||
    !MODES.includes(value["mode"] as KnowledgeDiscoveryMode) ||
    typeof value["updatedAt"] !== "string" ||
    typeof value["summary"] !== "string" ||
    !Array.isArray(value["examinedFiles"]) ||
    !isCount(value["segments"]) ||
    typeof counts !== "object" ||
    counts === null ||
    Array.isArray(counts)
  )
    return undefined;
  const countRecord = counts as Record<string, unknown>;
  const countKeys = [
    "examinedFiles",
    "created",
    "updated",
    "unchanged",
    "failed",
  ];
  if (countKeys.some((key) => !isCount(countRecord[key]))) return undefined;
  const target = value["target"];
  if (target !== undefined && typeof target !== "string") return undefined;
  const files = value["examinedFiles"]
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.slice(0, 400))
    .slice(0, MAX_CHECKPOINT_FILE_ENTRIES);
  const inputTokens = value["inputTokens"];
  const outputTokens = value["outputTokens"];
  return {
    version: 1,
    projectId: value["projectId"],
    runId: value["runId"],
    sessionId: value["sessionId"],
    mode: value["mode"] as KnowledgeDiscoveryMode,
    ...(target === undefined ? {} : { target }),
    updatedAt: value["updatedAt"],
    summary: value["summary"].slice(0, MAX_CHECKPOINT_SUMMARY_CHARS),
    examinedFiles: files,
    counts: {
      examinedFiles: countRecord["examinedFiles"] as number,
      created: countRecord["created"] as number,
      updated: countRecord["updated"] as number,
      unchanged: countRecord["unchanged"] as number,
      failed: countRecord["failed"] as number,
    },
    segments: value["segments"],
    ...(isCount(inputTokens) ? { inputTokens } : {}),
    ...(isCount(outputTokens) ? { outputTokens } : {}),
  };
}

/** Instruction for the bounded salvage pass after a budget stop or cancel. */
export function buildFlushPrompt(reason: "limit" | "cancelled"): string {
  const why =
    reason === "cancelled"
      ? "The user cancelled this run."
      : "This run reached its configured budget or step limit.";
  return [
    "# Save findings and continuation summary",
    "",
    why,
    "Do not call read_file, list_directory or search_text now. Use only knowledge_search, knowledge_read and knowledge_save.",
    "Call knowledge_save for the most valuable durable OKF findings you have already established from the material you examined; follow the project-knowledge-discovery skill's curation policy. You may check an existing note with knowledge_search/knowledge_read before updating it.",
    "If some scanned material is too uncertain or incomplete for an OKF note, do not invent facts.",
    "After saving, reply with a concise plain-text continuation summary (no code fence) that lists: topics already saved, important findings not yet saved, and remaining topics/files to examine. A later run uses this summary to continue without rescanning. Keep it under 400 words.",
  ].join("\n");
}

/** Seeds a continuation run with the saved summary instead of rescanning. */
export function buildContinuationPrompt(
  checkpoint: KnowledgeDiscoveryCheckpoint,
  options: { readonly extraSteps?: number; readonly untilComplete?: boolean },
): string {
  const files = checkpoint.examinedFiles.slice(0, 120);
  const lines = [
    "# Continue from saved discovery checkpoint",
    "",
    "This is a continuation of an earlier Project Knowledge Discovery run for the same project.",
    "Do not restart from scratch or rescan everything. Use the summary and already examined files below, check existing project notes, and continue where the previous run stopped.",
    options.extraSteps === undefined
      ? "Continue until the discovery work is complete, or until the configured segment budget stops the run again."
      : `You have ${options.extraSteps} additional agent step${options.extraSteps === 1 ? "" : "s"} for this continuation. Focus on the remaining topics and save notes as you finish each topic.`,
    "",
    "Previous run summary (model-written, may be incomplete):",
    checkpoint.summary.slice(0, MAX_CHECKPOINT_SUMMARY_CHARS) ||
      "(no summary was produced)",
    "",
    `Counts so far: examined ${checkpoint.counts.examinedFiles} files; created ${checkpoint.counts.created} notes; updated ${checkpoint.counts.updated}; unchanged ${checkpoint.counts.unchanged}; failed ${checkpoint.counts.failed}.`,
  ];
  if (files.length > 0) {
    lines.push(
      "",
      `Files already examined (${checkpoint.examinedFiles.length} total; avoid re-reading unless you must verify a specific fact):`,
      ...files.map((file) => `- ${file}`),
    );
  }
  return lines.join("\n");
}
