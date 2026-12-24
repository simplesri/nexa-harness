import {
  batchCountFor,
  deleteBootstrapRun,
  discoverBootstrapSources,
  extractCandidates,
  readBootstrapRun,
  readGitHistory,
  resolveMemoryBootstrapConfig,
  tokensOfBytes,
  validateCandidates,
  writeBootstrapRun,
  type BootstrapRun,
  type BootstrapSource,
  type MemoryBootstrapConfig,
  type ScanProfile,
} from "@nexa-commons/sdk/memory/bootstrap";
import type { AnalystRoute } from "@nexa-commons/sdk/supervisor";
import type { MemoryService } from "./memoryService.js";

/** The bootstrap run record's partition; matches the project memory partition. */
export const BOOTSTRAP_SCOPE_ID = "workspace";

/** The profiles offered by the command, smallest first. */
export const SCAN_PROFILES: readonly ScanProfile[] = [
  "light",
  "standard",
  "deep",
  "exhaustive",
];

export interface BootstrapTarget {
  /** The trusted project root that is scanned. */
  readonly root: string;
  /** `<project>\.nexa\data\memory-bootstrap`: the content-free run record. */
  readonly runsDir: string;
  /** The selected provider and model, with its key from SecretStorage. */
  readonly route: AnalystRoute;
}

export interface BootstrapPlan {
  readonly config: MemoryBootstrapConfig;
  readonly sources: readonly BootstrapSource[];
  readonly partial: boolean;
  readonly inputTokens: number;
  readonly batches: number;
}

export type BootstrapOutcome =
  | {
      readonly status: "ok";
      readonly saved: number;
      readonly rejected: number;
      readonly duplicates: number;
      readonly failedBatches: number;
      readonly inputTokens: number;
      readonly outputTokens: number;
    }
  | { readonly status: "failed"; readonly error: string }
  | { readonly status: "cancelled" };

export interface BootstrapHooks {
  readonly onProgress?: (message: string) => void;
  readonly isCancelled?: () => boolean;
  readonly fetchImpl?: typeof fetch;
  /** Test seam for `git log`. */
  readonly runGit?: () => Promise<string>;
}

/** Reads the project's sources (and Git history) and estimates the run's input. */
export async function planMemoryBootstrap(
  root: string,
  profile: ScanProfile,
  hooks: BootstrapHooks = {},
): Promise<BootstrapPlan> {
  const config = resolveMemoryBootstrapConfig({ scanProfile: profile }, {});
  const discovered = await discoverBootstrapSources(
    root,
    {
      maxFiles: config.maxFiles,
      maxFileBytes: config.maxFileBytes,
      maxInputTokens: config.maxInputTokens,
      maxDepth: 16,
    },
    undefined,
    hooks.onProgress,
  );
  const sources = [...discovered.sources];
  if (config.includeGitHistory) {
    const history = await readGitHistory(root, {
      maxCommits: config.gitHistoryCommits,
      maxTokens: Math.max(1_000, Math.floor(config.batchInputTokens / 2)),
      ...(hooks.runGit === undefined ? {} : { runGit: hooks.runGit }),
    });
    if (history !== undefined) sources.push(history);
  }
  const inputTokens = sources.reduce(
    (total, source) => total + tokensOfBytes(source.bytes),
    0,
  );
  return {
    config,
    sources,
    partial: discovered.partial,
    inputTokens,
    batches: batchCountFor(inputTokens, config.batchInputTokens),
  };
}

/**
 * Extracts facts over the user's own model route, validates them against the
 * sources actually read and existing project memory, then saves them. The run
 * record is written only after the facts are saved.
 */
export async function runMemoryBootstrap(
  target: BootstrapTarget,
  plan: BootstrapPlan,
  memory: MemoryService,
  hooks: BootstrapHooks = {},
  now: () => number = Date.now,
): Promise<BootstrapOutcome> {
  if (plan.sources.length === 0)
    return { status: "failed", error: "No readable project files were found." };
  const extracted = await extractCandidates(target.route, plan.sources, {
    maxCandidates: plan.config.maxCandidates,
    batchInputTokens: plan.config.batchInputTokens,
    ...(hooks.onProgress === undefined ? {} : { onProgress: hooks.onProgress }),
    ...(hooks.isCancelled === undefined
      ? {}
      : { isCancelled: hooks.isCancelled }),
    ...(hooks.fetchImpl === undefined ? {} : { fetchImpl: hooks.fetchImpl }),
  });
  if (hooks.isCancelled?.() === true) return { status: "cancelled" };
  if (extracted.status === "failed")
    return extracted.error === "cancelled"
      ? { status: "cancelled" }
      : { status: "failed", error: extracted.error };
  const { result } = extracted;
  const validated = validateCandidates(result.candidates, {
    allowedPaths: new Set(plan.sources.map((source) => source.path)),
    existing: await memory.projectRecords(),
    maxCandidates: plan.config.maxCandidates,
  });
  const fingerprints = new Map(
    plan.sources.map((source) => [source.path, source.fingerprint]),
  );
  const saved = await memory.saveBootstrapFacts(
    validated.accepted,
    fingerprints,
  );
  const grounded = new Set<string>();
  for (const fact of validated.accepted) {
    const fingerprint =
      fact.sourcePath === undefined
        ? undefined
        : fingerprints.get(fact.sourcePath);
    if (fingerprint !== undefined) grounded.add(fingerprint);
  }
  writeBootstrapRun(
    {
      scopeId: BOOTSTRAP_SCOPE_ID,
      lastRunAt: new Date(now()).toISOString(),
      filesExamined: plan.sources.length,
      accepted: saved,
      skipped: validated.rejected + validated.duplicates,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      sourceFingerprints: [...grounded],
    },
    target.runsDir,
  );
  return {
    status: "ok",
    saved,
    rejected: validated.rejected,
    duplicates: validated.duplicates,
    failedBatches: result.failures.length,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  };
}

/** The last completed run, or `undefined` when the project was never bootstrapped. */
export function lastMemoryBootstrap(runsDir: string): BootstrapRun | undefined {
  return readBootstrapRun(BOOTSTRAP_SCOPE_ID, runsDir);
}

/** Removes bootstrap facts (unpinned) and the run record; other memories stay. */
export async function resetMemoryBootstrap(
  runsDir: string,
  memory: MemoryService,
): Promise<number> {
  const removed = await memory.clearBootstrap();
  deleteBootstrapRun(BOOTSTRAP_SCOPE_ID, runsDir);
  return removed;
}
