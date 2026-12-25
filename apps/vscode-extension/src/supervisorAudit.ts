import { dirname, join } from "node:path";
import type {
  Analysis,
  AnalystRoute,
  AuditEvent,
  ShellClass,
  ToolFailureKind,
  TurnAudit,
} from "@nexa-commons/sdk/supervisor";
import { AuditService } from "@nexa-commons/sdk/supervisor/service";
import {
  summarizeKnowledgeMetrics,
  type KnowledgeTelemetryRecordInput,
} from "@nexa-commons/sdk/knowledge";
import type { Logger } from "./logging.js";
import type { StoredEvent } from "./sessionStore.js";

/** Conversations a project-wide sync reads when no setting is supplied. */
const DEFAULT_SYNC_SESSIONS = 200;

export interface SupervisorOptions {
  /** From {@link supervisorDatabasePath}. */
  readonly databasePath: string;
  /** The project's opaque workspace id (never a path). */
  readonly workspaceId: string;
  readonly extensionVersion: string;
  readonly logger: Logger;
  /** The project's conversations, newest first. */
  readonly sessionIds: (limit: number) => readonly string[];
  /** The configured `supervisor.syncSessions`, read at each project-wide sync; undefined before configuration is ready. */
  readonly syncSessions?: () => number | undefined;
  readonly runEvents: (sessionId: string) => readonly StoredEvent[];
  /** The selected provider/model and key, or why the analyst cannot run. */
  readonly resolveRoute: () => Promise<AnalystRoute | string>;
  readonly isBusy: () => boolean;
  readonly fetchImpl?: typeof fetch;
  /** Knowledge telemetry records for the Supervisor knowledge section. */
  readonly knowledgeEvents?: () => Promise<
    readonly KnowledgeTelemetryRecordInput[]
  >;
}

/**
 * The project's Supervisor: scores ended turns from history into
 * `supervisor.db` on demand, runs the analyst when asked, re-scores and
 * reports. Observe-only: nothing here changes code, settings or permissions.
 */
export class Supervisor {
  readonly #service: AuditService;
  readonly #options: SupervisorOptions;

  constructor(options: SupervisorOptions) {
    this.#options = options;
    const { logger } = options;
    this.#service = new AuditService({
      path: options.databasePath,
      workspace: options.workspaceId,
      extensionVersion: options.extensionVersion,
      // Metrics mode: the analyst runs only when the user asks.
      settings: () => ({ mode: "metrics" }),
      log: (level, event, metadata) =>
        logger.log(level, `supervisor.${event}`, metadata),
      resolveAnalyst: () => options.resolveRoute(),
      isBusy: options.isBusy,
      ...(options.fetchImpl === undefined
        ? {}
        : { fetchImpl: options.fetchImpl }),
    });
  }

  /** Scores ended turns that are not stored yet; returns how many were added. */
  async sync(sessionIds: readonly string[]): Promise<number> {
    const known = new Set(
      (this.#service.recentTurns() ?? []).map((turn) => turn.runId),
    );
    const pending: Promise<void>[] = [];
    for (const sessionId of sessionIds)
      for (const { runId, audit } of turnAuditsFromRunEvents(
        this.#options.runEvents(sessionId),
      ))
        if (!known.has(runId))
          pending.push(
            this.#service.record({
              runId,
              sessionId,
              audit,
              pluginPreferences: undefined,
            }),
          );
    await Promise.all(pending);
    return pending.length;
  }

  /** Analyzes one conversation with the analyst; undefined when it has no ended turns. */
  async analyze(sessionId: string): Promise<Analysis | undefined> {
    await this.sync([sessionId]);
    return this.#service.analyze(sessionId);
  }

  /** Adds current-version eval results to older stored turns. */
  async rescore(): Promise<{
    readonly added: number;
    readonly rescored: number;
  }> {
    const added = await this.sync(this.#projectSessions());
    return { added, rescored: this.#service.rescore() };
  }

  /** The configuration-comparison report plus a knowledge summary; undefined with nothing to report. */
  async report(): Promise<string | undefined> {
    await this.sync(this.#projectSessions());
    const base = this.#service.report();
    const knowledge = await this.#knowledgeReport();
    const parts = [base, knowledge].filter(
      (part): part is string => part !== undefined && part !== "",
    );
    return parts.length === 0 ? undefined : parts.join("\n\n");
  }

  async #knowledgeReport(): Promise<string | undefined> {
    const provider = this.#options.knowledgeEvents;
    if (provider === undefined) return undefined;
    let events: readonly KnowledgeTelemetryRecordInput[];
    try {
      events = await provider();
    } catch {
      return undefined;
    }
    if (events.length === 0) return undefined;
    const summary = summarizeKnowledgeMetrics(events);
    const discovery = summary.discovery;
    const last = discovery.last;
    const lines = [
      "## Knowledge and discovery",
      "",
      `- Discovery runs: started ${discovery.started}, completed ${discovery.completed}, partial ${discovery.partial}, cancelled ${discovery.cancelled}, failed ${discovery.failed}.`,
    ];
    if (discovery.averageDurationMs !== undefined)
      lines.push(
        `- Discovery duration: average ${discovery.averageDurationMs} ms${discovery.p95DurationMs === undefined ? "" : `, p95 ${discovery.p95DurationMs} ms`}.`,
      );
    if (last !== undefined)
      lines.push(
        `- Last run: ${last.state ?? "unknown"} (${last.mode ?? "unknown"}) — examined ${last.examinedFiles} files, created ${last.created}, updated ${last.updated}, unchanged ${last.unchanged}, failed ${last.failed}${last.durationMs === undefined ? "" : `, ${last.durationMs} ms`}. Coverage is limited to what the run reported; unexamined areas are not counted.`,
      );
    lines.push(
      `- Knowledge tools: search ${summary.search.count} (${summary.search.matches} matches, ${summary.search.errors} errors), read ${summary.read.count} (${summary.read.errors} errors, ${summary.read.bytes} bytes), save ${summary.save.count} (${summary.save.created} created, ${summary.save.updated} updated, ${summary.save.unchanged} unchanged, ${summary.save.rejected} rejected).`,
      `- Knowledge UI: ${summary.ui.opened} opened, ${summary.ui.saved} saved, ${summary.ui.refreshed} refreshes.`,
    );
    return lines.join("\n");
  }

  /** Deletes every Supervisor record of this project; history is untouched. */
  clear(): void {
    this.#service.clear();
  }

  dispose(): Promise<void> {
    return this.#service.dispose();
  }

  #projectSessions(): readonly string[] {
    return this.#options.sessionIds(
      this.#options.syncSessions?.() ?? DEFAULT_SYNC_SESSIONS,
    );
  }
}

/**
 * Supervisor input built from Nexa's durable run records.
 *
 * History keeps a content-free record of every turn (model, usage, duration,
 * outcome and each tool decision); this maps it to the commons `TurnAudit`
 * shape so `AuditService` can score turns without a second collector. Agent
 * runs also persist their per-turn aggregates (steps, cache and reasoning
 * tokens, peak input) and per-tool argument/result hashes and result sizes, so
 * evals that need them (runaway-turn, cache-regression, duplicate-discovery,
 * context-churn) see real numbers. Facts a record still does not carry (shell
 * classes, spill flags, per-step LLM calls) stay neutral rather than being
 * invented.
 */

export interface RunAudit {
  readonly runId: string;
  readonly audit: TurnAudit;
}

/** `<project>\.nexa\data\supervisor.db`, or in-memory with no trusted project. */
export function supervisorDatabasePath(
  historyDatabasePath: string,
  trustedProject: boolean,
): string {
  return trustedProject
    ? join(dirname(historyDatabasePath), "supervisor.db")
    : ":memory:";
}

const FAILURES: Readonly<Record<string, ToolFailureKind>> = {
  rejected: "rejected",
  denied: "policy",
  failed: "error",
};

const SHELL_CLASSES: ReadonlySet<string> = new Set([
  "test",
  "build",
  "lint",
  "typecheck",
  "other",
]);

/** Validates a persisted shell class; anything unknown is treated as absent. */
function shellClassOf(value: unknown): ShellClass | undefined {
  return typeof value === "string" && SHELL_CLASSES.has(value)
    ? (value as ShellClass)
    : undefined;
}

/** Decisions that mean the user was asked; `allow` and `deny` never ask. */
const UNPROMPTED = new Set(["allow", "deny"]);

const END_NAMES: Readonly<Record<string, string>> = {
  "run.finished": "completed",
  "run.cancelled": "cancelled",
  "run.failed": "error",
};

/** Every ended run in one conversation's records, in order. Running turns are skipped. */
export function turnAuditsFromRunEvents(
  events: readonly StoredEvent[],
): readonly RunAudit[] {
  const runs = new Map<string, StoredEvent[]>();
  for (const event of events) {
    const list = runs.get(event.runId);
    if (list === undefined) runs.set(event.runId, [event]);
    else list.push(event);
  }
  const audits: RunAudit[] = [];
  for (const [runId, records] of runs) {
    const audit = auditOf(records);
    if (audit !== undefined) audits.push({ runId, audit });
  }
  return audits;
}

function auditOf(records: readonly StoredEvent[]): TurnAudit | undefined {
  const started = records.find((record) => record.type === "run.started");
  const end = records.find((record) => END_NAMES[record.type] !== undefined);
  if (started === undefined || end === undefined) return undefined;
  const startedAt = timeOf(started);
  const meta = end.metadata;
  const duration = numberOf(meta["durationMs"]);
  const endedAt =
    duration === undefined ? timeOf(end) : startedAt + Math.max(0, duration);
  const provider = stringOf(started.metadata["providerId"]) ?? "unknown";
  const model = stringOf(started.metadata["modelId"]) ?? "unknown";
  const digest = stringOf(started.metadata["configDigest"]) ?? "";
  const events: AuditEvent[] = [];
  for (const record of records) {
    if (record.type !== "tool.decision") continue;
    const callId = stringOf(record.metadata["callId"]) ?? `s${record.sequence}`;
    const toolName = stringOf(record.metadata["toolName"]) ?? "tool";
    const decision = stringOf(record.metadata["decision"]) ?? "";
    const status = stringOf(record.metadata["status"]) ?? "";
    const time = timeOf(record);
    if (decision !== "" && !UNPROMPTED.has(decision))
      events.push({
        localId: `a${record.sequence}`,
        kind: "approval",
        name: toolName,
        turn: 1,
        time,
        facts: {
          type: "approval",
          toolName,
          callId,
          outcome: decision,
          outsideWorkspace: false,
        },
      });
    const failure = FAILURES[status];
    const argsHash =
      stringOf(record.metadata["argsHash"]) ??
      // Unique per call when history predates argument hashing, so evals that
      // need it report n/a rather than inventing a repeat.
      callId;
    const resultHash =
      stringOf(record.metadata["resultHash"]) ?? callId;
    const shellClass = shellClassOf(record.metadata["shellClass"]);
    events.push({
      localId: `s${record.sequence}`,
      kind: "tool",
      name: toolName,
      turn: 1,
      time,
      ok: status === "succeeded",
      facts: {
        type: "tool",
        callId,
        argsHash,
        resultHash,
        resultBytes: numberOf(record.metadata["resultChars"]) ?? 0,
        spilled: false,
        ...(failure === undefined ? {} : { failure }),
        ...(shellClass === undefined
          ? {}
          : {
              shell: {
                class: shellClass,
                exitCode: numberOf(record.metadata["shellExitCode"]) ?? null,
                timedOut: numberOf(record.metadata["shellTimedOut"]) === 1,
              },
            }),
      },
    });
  }
  const endName = END_NAMES[end.type] ?? "stopped";
  const stepRecords = records.filter((record) => record.type === "agent.step");
  if (stepRecords.length > 0) {
    // One `llm` event per model request, so cache-hit and reasoning ratios are
    // per-request and `llm.calls` equals the true step count (unblocks
    // `runaway-turn`). Content-free: sizes only.
    stepRecords.forEach((step, index) => {
      const stepMeta = step.metadata;
      events.push({
        localId: `s${step.sequence}-llm`,
        kind: "llm",
        name: "chat",
        turn: 1,
        time: timeOf(step),
        ok: true,
        facts: {
          type: "llm",
          provider,
          usage: {
            inputTokens: numberOf(stepMeta["inputTokens"]) ?? 0,
            outputTokens: numberOf(stepMeta["outputTokens"]) ?? 0,
            cacheReadTokens: numberOf(stepMeta["cachedInputTokens"]) ?? 0,
            cacheWriteTokens: 0,
            reasoningTokens: numberOf(stepMeta["reasoningTokens"]) ?? 0,
          },
          interrupted:
            endName === "cancelled" && index === stepRecords.length - 1,
          requestedTools: (numberOf(stepMeta["toolCalls"]) ?? 0) > 0,
          claims: [],
        },
      });
    });
  } else {
    // Ask/Plan, or a record predating per-step capture: one turn-level sum.
    events.push({
      localId: `s${end.sequence}-llm`,
      kind: "llm",
      name: "chat",
      turn: 1,
      time: endedAt,
      ok: endName !== "error",
      facts: {
        type: "llm",
        provider,
        usage: {
          inputTokens: numberOf(meta["inputTokens"]) ?? 0,
          outputTokens: numberOf(meta["outputTokens"]) ?? 0,
          cacheReadTokens: numberOf(meta["cachedInputTokens"]) ?? 0,
          cacheWriteTokens: 0,
          reasoningTokens: numberOf(meta["reasoningTokens"]) ?? 0,
        },
        interrupted: endName === "cancelled",
        requestedTools: events.some((event) => event.kind === "tool"),
        claims: [],
      },
    });
  }
  const errorCode = stringOf(meta["errorCode"]);
  events.push({
    localId: `s${end.sequence}`,
    kind: "turn",
    name: endName,
    turn: 1,
    time: endedAt,
    ok: endName === "completed",
    facts: {
      type: "turn",
      reason: endName,
      steps: numberOf(meta["steps"]) ?? 1,
      ...(errorCode === undefined ? {} : { errorCode }),
    },
  });
  return {
    events,
    startedAt,
    endedAt,
    config: {
      provider,
      model,
      systemHash: digest,
      toolsHash: digest,
      toolCount: 0,
    },
    collectorErrors: 0,
  };
}

function timeOf(record: StoredEvent): number {
  const time = Date.parse(record.createdAt);
  return Number.isFinite(time) ? time : 0;
}

function numberOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}
