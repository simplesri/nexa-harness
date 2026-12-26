import { homedir } from "node:os";
import { join } from "node:path";
import {
  KnowledgeService,
  formatKnowledgeReadResult,
  formatKnowledgeSaveResult,
  formatKnowledgeSearchResult,
  knowledgeTelemetryRecord,
  resolveKnowledgeLocation,
  type KnowledgeGraphResult,
  type KnowledgeListResult,
  type KnowledgeReadResult,
  type KnowledgeSaveResult,
  type KnowledgeScope,
  type KnowledgeSearchResult,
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
  /**
   * The Knowledge tab's chosen source folder (the code base discovery scans and
   * whose project scope the tab shows). Undefined means the active project root.
   */
  readonly sourceRoot?: () => string | undefined;
  /** The current chat mode; Ask and Plan may create knowledge but never update it. */
  readonly mode: () => AgentMode;
  readonly settings: () => KnowledgeSettingsLike;
  readonly logger: Logger;
  readonly instrumentation: Instrumentation;
  readonly now?: () => number;
}

export type KnowledgeTelemetrySource = "agent" | "ui";

type KnowledgeServiceEventType =
  | "knowledge.search"
  | "knowledge.read"
  | "knowledge.save"
  | "knowledge.error"
  | "knowledge.ui.open"
  | "knowledge.ui.document.edit"
  | "knowledge.ui.document.save"
  | "knowledge.ui.refresh";

const DEFAULT_APP_HOME = () => join(homedir(), ".nexa");

/**
 * Adapts the shared NexaCommons OKF knowledge service to the harness tool
 * port and the Knowledge tab's document service.
 *
 * Knowledge lives under `%USERPROFILE%\.nexa\knowledge\{user,projects\<projectId>}`
 * — never in the project folder and never in the publisher-synced config tree.
 * Each call re-reads settings and the active project, so disabling retrieval or
 * saving applies mid-turn and a project switch changes the bound project id.
 * Events carry counts, sizes, timings and outcome only — never file content.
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

  /** Stable project id of the active trusted project, or undefined without one. */
  projectId(): string | undefined {
    const projectRoot = this.#options.projectRoot();
    return projectRoot === undefined ? undefined : projectIdOf(projectRoot);
  }

  /**
   * Project id the Knowledge tab works with: the chosen source folder's project
   * when one is selected, otherwise the active project. The agent's own
   * knowledge tools always use the active project ({@link projectId}).
   */
  uiProjectId(): string | undefined {
    const sourceRoot = this.#options.sourceRoot?.();
    return sourceRoot === undefined
      ? this.projectId()
      : projectIdOf(sourceRoot);
  }

  /** The Knowledge tab's project knowledge folder (`<root>/projects/<id>`). */
  uiDestinationDirectory(): string | undefined {
    const projectId = this.uiProjectId();
    return projectId === undefined
      ? undefined
      : join(this.root, "projects", projectId);
  }

  #serviceFor(source: KnowledgeTelemetrySource): KnowledgeService {
    return source === "ui"
      ? this.#service({ projectId: this.uiProjectId() })
      : this.#service();
  }

  #service(override?: {
    readonly root?: string;
    readonly projectId?: string | undefined;
  }): KnowledgeService {
    const settings = this.#options.settings();
    const projectId =
      override !== undefined && "projectId" in override
        ? override.projectId
        : this.projectId();
    return new KnowledgeService({
      root: override?.root ?? this.root,
      ...(projectId === undefined ? {} : { projectId }),
      config: {
        enabled: settings.enabled,
        userKnowledgeEnabled: settings.userEnabled,
        projectKnowledgeEnabled: settings.projectEnabled,
        captureEnabled: settings.captureEnabled,
        retrievalEnabled: settings.retrievalEnabled,
        searchLimit: settings.searchLimit,
        root: override?.root ?? this.root,
      },
    });
  }

  /**
   * A service bound to one project root and project id, so a discovery run
   * cannot write into a project that became active while it was running.
   */
  boundService(projectRoot: string): KnowledgeService {
    return this.#service({
      projectId: projectIdOf(projectRoot),
    });
  }

  /** Absolute location of an authorized scope file, or undefined when invalid. */
  absolutePathFor(scope: KnowledgeScope, path: string): string | undefined {
    const location = resolveKnowledgeLocation(
      this.root,
      scope,
      this.uiProjectId(),
      path,
    );
    if (location === undefined) return undefined;
    return join(location.directory, ...location.segments);
  }

  #emit(
    type: KnowledgeServiceEventType,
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
    const level =
      type === "knowledge.error" || type === "knowledge.ui.document.edit"
        ? "warn"
        : "info";
    const code = (value: unknown): string | undefined =>
      typeof value === "string" && /^[a-z][a-z0-9._-]{0,95}$/u.test(value)
        ? value
        : undefined;
    const fields: Record<string, string | number> = {};
    if (typeof payload["scope"] === "string") fields["operation"] = payload["scope"];
    if (typeof payload["bytes"] === "number") fields["count"] = payload["bytes"];
    if (typeof payload["durationMs"] === "number")
      fields["durationMs"] = payload["durationMs"];
    const source = code(payload["source"]);
    if (source !== undefined) fields["reason"] = source;
    const outcome = code(payload["outcome"]);
    if (outcome !== undefined) fields["reason"] = outcome;
    const errorCode = code(payload["errorCode"]);
    if (errorCode !== undefined) fields["errorCode"] = errorCode;
    this.#options.logger.log(level, type, fields);
  }

  async #searchInternal(
    input: {
      readonly query: string;
      readonly scope: "project" | "user" | "both";
      readonly type: string | undefined;
      readonly limit?: number | undefined;
    },
    source: KnowledgeTelemetrySource,
  ): Promise<KnowledgeSearchResult> {
    const started = this.#now();
    const finish = (
      partial: Partial<KnowledgeSearchResult> & { readonly ok: boolean },
    ): KnowledgeSearchResult => ({
      reason: undefined,
      hits: [],
      scanned: 0,
      truncated: false,
      durationMs: Math.max(0, Math.round(this.#now() - started)),
      engine: "none",
      ...partial,
    });
    try {
      const result = await this.#serviceFor(source).search({
        query: input.query,
        scope: input.scope,
        ...(input.type === undefined ? {} : { type: input.type }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      });
      this.#emit("knowledge.search", {
        operation: "search",
        scope: input.scope,
        matches: result.hits.length,
        durationMs: result.durationMs,
        status: result.ok ? "ok" : (result.reason ?? "failed"),
        source,
        ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
      });
      return result;
    } catch {
      this.#emit("knowledge.error", {
        operation: "search",
        scope: input.scope,
        durationMs: Math.max(0, Math.round(this.#now() - started)),
        status: "failed",
        source,
        errorCode: "knowledge.search.exception",
      });
      return finish({ ok: false, reason: "io-error" });
    }
  }

  async #readInternal(
    input: {
      readonly scope: "project" | "user";
      readonly path: string;
      readonly maxBytes: number | undefined;
    },
    source: KnowledgeTelemetrySource,
  ): Promise<KnowledgeReadResult> {
    const started = this.#now();
    const fail = (
      reason: KnowledgeReadResult["reason"],
    ): KnowledgeReadResult => ({
      ok: false,
      reason,
      scope: input.scope satisfies KnowledgeScope,
      path: input.path,
      content: undefined,
      bytes: 0,
      estimatedTokens: 0,
      revision: undefined,
      type: undefined,
      title: undefined,
      description: undefined,
      tags: [],
      hasFrontmatter: false,
      durationMs: Math.max(0, Math.round(this.#now() - started)),
    });
    try {
      const result = await this.#serviceFor(source).read({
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
        durationMs: result.durationMs,
        status: result.ok ? "ok" : (result.reason ?? "failed"),
        source,
        ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
      });
      if (source === "ui")
        this.#emit("knowledge.ui.open", {
          operation: "open",
          scope: input.scope,
          fileId: input.path,
          durationMs: result.durationMs,
          status: result.ok ? "ok" : (result.reason ?? "failed"),
          source,
          ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
        });
      return result;
    } catch {
      this.#emit("knowledge.error", {
        operation: "read",
        scope: input.scope,
        fileId: input.path,
        durationMs: Math.max(0, Math.round(this.#now() - started)),
        status: "failed",
        source,
        errorCode: "knowledge.read.exception",
      });
      return fail("io-error");
    }
  }

  async #saveInternal(
    input: {
      readonly scope: "project" | "user";
      readonly path: string;
      readonly content: string;
      readonly expectedRevision: string | undefined;
      readonly reason: string | undefined;
      readonly createOnly: boolean;
    },
    source: KnowledgeTelemetrySource,
  ): Promise<KnowledgeSaveResult> {
    const started = this.#now();
    const fail = (reason: KnowledgeSaveResult["reason"]): KnowledgeSaveResult => ({
      ok: false,
      reason,
      outcome: undefined,
      scope: input.scope satisfies KnowledgeScope,
      path: input.path,
      revision: undefined,
      bytes: 0,
      durationMs: Math.max(0, Math.round(this.#now() - started)),
    });
    try {
      const result = await this.#serviceFor(source).save({
        scope: input.scope,
        path: input.path,
        content: input.content,
        ...(input.expectedRevision === undefined
          ? {}
          : { expectedRevision: input.expectedRevision }),
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...(input.createOnly ? { createOnly: true } : {}),
      });
      this.#emit("knowledge.save", {
        operation: "save",
        scope: input.scope,
        fileId: input.path,
        outcome: result.ok
          ? (result.outcome ?? "no-op")
          : (result.reason ?? "failed"),
        bytes: result.bytes,
        durationMs: result.durationMs,
        status: result.ok ? "ok" : "rejected",
        source,
        ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
      });
      if (source === "ui") {
        if (input.expectedRevision !== undefined)
          this.#emit("knowledge.ui.document.edit", {
            operation: "edit",
            scope: input.scope,
            fileId: input.path,
            outcome: result.ok
              ? (result.outcome ?? "no-op")
              : (result.reason ?? "failed"),
            status: result.ok ? "ok" : "rejected",
            durationMs: result.durationMs,
            source,
            ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
          });
        this.#emit("knowledge.ui.document.save", {
          operation: "save",
          scope: input.scope,
          fileId: input.path,
          bytes: result.bytes,
          outcome: result.ok
            ? (result.outcome ?? "no-op")
            : (result.reason ?? "failed"),
          status: result.ok ? "ok" : "rejected",
          durationMs: result.durationMs,
          source,
          ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
        });
      }
      return result;
    } catch {
      this.#emit("knowledge.error", {
        operation: "save",
        scope: input.scope,
        fileId: input.path,
        durationMs: Math.max(0, Math.round(this.#now() - started)),
        status: "failed",
        source,
        errorCode: "knowledge.save.exception",
      });
      return fail("io-error");
    }
  }

  /** Lists one scope's Markdown metadata for the Knowledge tab; never needs an LLM. */
  async list(scope: KnowledgeScope): Promise<KnowledgeListResult> {
    const started = this.#now();
    try {
      const result = await this.#serviceFor("ui").list({ scope });
      this.#emit("knowledge.ui.refresh", {
        operation: "list",
        scope,
        count: result.entries.length,
        durationMs: result.durationMs,
        status: result.ok ? "ok" : (result.reason ?? "failed"),
        source: "ui",
        ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
      });
      return result;
    } catch {
      const durationMs = Math.max(0, Math.round(this.#now() - started));
      this.#emit("knowledge.error", {
        operation: "list",
        scope,
        durationMs,
        status: "failed",
        source: "ui",
        errorCode: "knowledge.list.exception",
      });
      return {
        ok: false,
        reason: "io-error",
        scope,
        entries: [],
        total: 0,
        truncated: false,
        durationMs,
      };
    }
  }

  /**
   * Derives one scope's OKF link graph for the Knowledge tab: nodes are the
   * scope notes, edges are their internal Markdown links (broken links kept
   * and flagged). Reads through the same contained boundary as `list`;
   * nothing is persisted or indexed.
   */
  async graph(scope: KnowledgeScope): Promise<KnowledgeGraphResult> {
    const started = this.#now();
    try {
      const result = await this.#serviceFor("ui").graph({ scope });
      this.#emit("knowledge.ui.refresh", {
        operation: "graph",
        scope,
        count: result.nodes.length,
        durationMs: result.durationMs,
        status: result.ok ? "ok" : (result.reason ?? "failed"),
        source: "ui",
        ...(result.ok ? {} : { errorCode: result.reason ?? "failed" }),
      });
      return result;
    } catch {
      const durationMs = Math.max(0, Math.round(this.#now() - started));
      this.#emit("knowledge.error", {
        operation: "graph",
        scope,
        durationMs,
        status: "failed",
        source: "ui",
        errorCode: "knowledge.graph.exception",
      });
      return {
        ok: false,
        reason: "io-error",
        scope,
        nodes: [],
        edges: [],
        total: 0,
        truncated: false,
        durationMs,
      };
    }
  }

  /** Raw search for the Knowledge tab. */
  async searchForUi(input: {
    readonly query: string;
    readonly scope: KnowledgeScope;
    readonly type: string | undefined;
    readonly limit?: number | undefined;
  }): Promise<KnowledgeSearchResult> {
    return this.#searchInternal(input, "ui");
  }

  /** Raw read for the Knowledge tab. */
  async readForUi(input: {
    readonly scope: KnowledgeScope;
    readonly path: string;
  }): Promise<KnowledgeReadResult> {
    return this.#readInternal(
      { scope: input.scope, path: input.path, maxBytes: undefined },
      "ui",
    );
  }

  /** Raw save for the Knowledge tab; user edits may update existing files in any mode. */
  async saveForUi(input: {
    readonly scope: KnowledgeScope;
    readonly path: string;
    readonly content: string;
    readonly expectedRevision: string | undefined;
    readonly reason: string | undefined;
  }): Promise<KnowledgeSaveResult> {
    return this.#saveInternal(
      { ...input, scope: input.scope, createOnly: false },
      "ui",
    );
  }

  async search(input: {
    readonly query: string;
    readonly scope: "project" | "user" | "both";
    readonly type: string | undefined;
    readonly limit: number | undefined;
  }): Promise<PortResult> {
    const result = await this.#searchInternal(input, "agent");
    return {
      ok: result.ok,
      content: formatKnowledgeSearchResult(result, input.query),
      detail: result.ok
        ? `${result.hits.length} of ${result.scanned} files via ${result.engine}`
        : `knowledge ${result.reason ?? "failed"}`,
    };
  }

  async read(input: {
    readonly scope: "project" | "user";
    readonly path: string;
    readonly maxBytes: number | undefined;
  }): Promise<PortResult> {
    const result = await this.#readInternal(input, "agent");
    return {
      ok: result.ok,
      content: formatKnowledgeReadResult(result),
      detail: result.ok
        ? `${result.bytes} bytes`
        : `knowledge ${result.reason ?? "failed"}`,
    };
  }

  async save(input: {
    readonly scope: "project" | "user";
    readonly path: string;
    readonly content: string;
    readonly expectedRevision: string | undefined;
    readonly reason: string | undefined;
  }): Promise<PortResult> {
    const createOnly = this.#options.mode() !== "agent";
    const result = await this.#saveInternal({ ...input, createOnly }, "agent");
    return {
      ok: result.ok,
      content: formatKnowledgeSaveResult(result),
      detail: result.ok
        ? `${result.outcome ?? "saved"} ${input.path}`
        : `knowledge ${result.reason ?? "rejected"}`,
    };
  }
}
