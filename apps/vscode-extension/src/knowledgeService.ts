import { homedir } from "node:os";
import { join } from "node:path";
import {
  KnowledgeService,
  formatKnowledgeReadResult,
  formatKnowledgeSaveResult,
  formatKnowledgeSearchResult,
  knowledgeTelemetryRecord,
  type KnowledgeScope,
} from "@nexa-commons/sdk/knowledge";
import { projectIdOf } from "@nexa-commons/sdk/memory";
import type { AgentMode, Instrumentation } from "@nexa-harness/runtime";
import type { KnowledgeToolPort, PortResult } from "./agentExecutor.js";
import type { Logger } from "./logging.js";

/** The harness knowledge settings this adapter reads (runtime `settings.knowledge`). */
export interface KnowledgeSettingsLike {
  readonly enabled: boolean;
  readonly userEnabled: boolean;
  readonly projectEnabled: boolean;
  readonly captureEnabled: boolean;
  readonly retrievalEnabled: boolean;
  readonly searchLimit: number;
}

export interface KnowledgeServiceOptions {
  /** Root of the app data folder; knowledge lives at `<appHome>/knowledge`. Defaults to `~/.nexa`. */
  readonly appHome?: string;
  /** The active trusted project root, or undefined when none is open. */
  readonly projectRoot: () => string | undefined;
  /** The current chat mode; Ask and Plan may create knowledge but never update it. */
  readonly mode: () => AgentMode;
  readonly settings: () => KnowledgeSettingsLike;
  readonly logger: Logger;
  readonly instrumentation: Instrumentation;
  readonly now?: () => number;
}

const DEFAULT_APP_HOME = () => join(homedir(), ".nexa");

/**
 * Adapts the shared NexaCommons OKF knowledge service to the harness tool port.
 *
 * Knowledge lives under `%USERPROFILE%\.nexa\knowledge\{user,projects\<projectId>}`
 * â€” never in the project folder and never in the publisher-synced config tree.
 * Each call re-reads settings and the active project, so disabling retrieval or
 * saving applies mid-turn and a project switch changes the bound project id.
 * Events carry counts, sizes, timings and outcome only â€” never file content.
 */
export class KnowledgeToolService implements KnowledgeToolPort {
  readonly #options: KnowledgeServiceOptions;
  readonly #now: () => number;

  constructor(options: KnowledgeServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  get root(): string {
    return join(this.#options.appHome ?? DEFAULT_APP_HOME(), "knowledge");
  }

  #service(): KnowledgeService {
    const settings = this.#options.settings();
    const projectRoot = this.#options.projectRoot();
    return new KnowledgeService({
      root: this.root,
      ...(projectRoot === undefined
        ? {}
        : { projectId: projectIdOf(projectRoot) }),
      config: {
        enabled: settings.enabled,
        userKnowledgeEnabled: settings.userEnabled,
        projectKnowledgeEnabled: settings.projectEnabled,
        captureEnabled: settings.captureEnabled,
        retrievalEnabled: settings.retrievalEnabled,
        searchLimit: settings.searchLimit,
        root: this.root,
      },
    });
  }

  #emit(
    type:
      | "knowledge.search"
      | "knowledge.read"
      | "knowledge.save"
      | "knowledge.error",
    payload: Readonly<Record<string, unknown>>,
  ): void {
    this.#options.instrumentation.emit(
      type,
      knowledgeTelemetryRecord(payload) as Record<
        string,
        string | number | boolean
      >,
      { source: "storage.knowledge" },
    );
    const level = type === "knowledge.error" ? "warn" : "info";
    this.#options.logger.log(level, type, {
      ...(typeof payload["scope"] === "string"
        ? { operation: payload["scope"] }
        : {}),
      ...(typeof payload["bytes"] === "number"
        ? { count: payload["bytes"] }
        : {}),
      ...(typeof payload["durationMs"] === "number"
        ? { durationMs: payload["durationMs"] }
        : {}),
      ...(typeof payload["outcome"] === "string" &&
      /^[a-z][a-z0-9._-]{0,95}$/u.test(payload["outcome"])
        ? { reason: payload["outcome"] }
        : {}),
      ...(typeof payload["errorCode"] === "string" &&
      /^[a-z][a-z0-9._-]{0,95}$/u.test(payload["errorCode"])
        ? { errorCode: payload["errorCode"] }
        : {}),
    });
  }

  async search(input: {
    readonly query: string;
    readonly scope: "project" | "user" | "both";
    readonly type: string | undefined;
    readonly limit: number | undefined;
  }): Promise<PortResult> {
    const started = this.#now();
    try {
      const result = await this.#service().search({
        query: input.query,
        scope: input.scope,
        ...(input.type === undefined ? {} : { type: input.type }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      });
      this.#emit("knowledge.search", {
        operation: "search",
        scope: input.scope,
        matches: result.hits.length,
        durationMs: Math.max(0, Math.round(this.#now() - started)),
        status: result.ok ? "ok" : (result.reason ?? "failed"),
        ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
      });
      return {
        ok: result.ok,
        content: formatKnowledgeSearchResult(result, input.query),
        detail: result.ok
          ? `${result.hits.length} of ${result.scanned} files via ${result.engine}`
          : `knowledge ${result.reason ?? "failed"}`,
      };
    } catch {
      this.#emit("knowledge.error", {
        operation: "search",
        scope: input.scope,
        durationMs: Math.max(0, Math.round(this.#now() - started)),
        status: "failed",
        errorCode: "knowledge.search.exception",
      });
      return {
        ok: false,
        content: "Knowledge search failed unexpectedly.",
        detail: "knowledge search failed",
      };
    }
  }

  async read(input: {
    readonly scope: "project" | "user";
    readonly path: string;
    readonly maxBytes: number | undefined;
  }): Promise<PortResult> {
    const started = this.#now();
    try {
      const result = await this.#service().read({
        scope: input.scope satisfies KnowledgeScope,
        path: input.path,
        ...(input.maxBytes === undefined ? {} : { maxBytes: input.maxBytes }),
      });
      this.#emit("knowledge.read", {
        operation: "read",
        scope: input.scope,
        fileId: input.path,
        bytes: result.bytes,
        estimatedTokens: result.estimatedTokens,
        durationMs: Math.max(0, Math.round(this.#now() - started)),
        status: result.ok ? "ok" : (result.reason ?? "failed"),
        ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
      });
      return {
        ok: result.ok,
        content: formatKnowledgeReadResult(result),
        detail: result.ok
          ? `${result.bytes} bytes`
          : `knowledge ${result.reason ?? "failed"}`,
      };
    } catch {
      this.#emit("knowledge.error", {
        operation: "read",
        scope: input.scope,
        fileId: input.path,
        durationMs: Math.max(0, Math.round(this.#now() - started)),
        status: "failed",
        errorCode: "knowledge.read.exception",
      });
      return {
        ok: false,
        content: "Knowledge read failed unexpectedly.",
        detail: "knowledge read failed",
      };
    }
  }

  async save(input: {
    readonly scope: "project" | "user";
    readonly path: string;
    readonly content: string;
    readonly expectedRevision: string | undefined;
    readonly reason: string | undefined;
  }): Promise<PortResult> {
    const started = this.#now();
    const createOnly = this.#options.mode() !== "agent";
    try {
      const result = await this.#service().save({
        scope: input.scope,
        path: input.path,
        content: input.content,
        ...(input.expectedRevision === undefined
          ? {}
          : { expectedRevision: input.expectedRevision }),
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...(createOnly ? { createOnly: true } : {}),
      });
      this.#emit("knowledge.save", {
        operation: "save",
        scope: input.scope,
        fileId: input.path,
        outcome: result.ok
          ? (result.outcome ?? "no-op")
          : (result.reason ?? "failed"),
        bytes: result.bytes,
        durationMs: Math.max(0, Math.round(this.#now() - started)),
        status: result.ok ? "ok" : "rejected",
        ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
      });
      return {
        ok: result.ok,
        content: formatKnowledgeSaveResult(result),
        detail: result.ok
          ? `${result.outcome ?? "saved"} ${input.path}`
          : `knowledge ${result.reason ?? "rejected"}`,
      };
    } catch {
      this.#emit("knowledge.error", {
        operation: "save",
        scope: input.scope,
        fileId: input.path,
        durationMs: Math.max(0, Math.round(this.#now() - started)),
        status: "failed",
        errorCode: "knowledge.save.exception",
      });
      return {
        ok: false,
        content: "Knowledge save failed unexpectedly.",
        detail: "knowledge save failed",
      };
    }
  }
}
