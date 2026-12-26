import { createHash, randomUUID } from "node:crypto";
import { mkdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import {
  commands,
  DiagnosticSeverity,
  env,
  ExtensionMode,
  languages,
  Position,
  Range,
  RelativePattern,
  Uri,
  ViewColumn,
  window,
  workspace,
  type Event,
  type ExtensionContext,
  type Webview,
  type WebviewPanel,
  type WebviewView,
  type TextEditor,
  type WebviewViewProvider,
} from "vscode";
import {
  MAX_OBSERVER_BATCH,
  OBSERVER_PROTOCOL_VERSION,
  PROTOCOL_VERSION,
  WEBVIEW_DIAGNOSTIC_CODES,
  createLangChainModelFactory,
  MAX_INSPECTION_CHARS,
  MAX_MESSAGE_CHARS,
  SNAPSHOT_MESSAGE_LIMIT,
  catalogTitle,
  mcpLaunchSummary,
  MAX_KNOWLEDGE_GRAPH_EDGES,
  MAX_KNOWLEDGE_GRAPH_NODES,
  agentToolDefinitions,
  ATTACHMENT_LIMITS,
  BUDGET_RESOURCE_LABELS,
  compactedPromptHistory,
  compactionPrompt,
  CURRENT_FILE_ATTACHMENT_ID,
  decidePermission,
  DEFAULT_PERMISSION_PRESET,
  describeHarnessPreferences,
  estimateTokens,
  MAX_COMPACTION_SUMMARY_CHARS,
  MAX_DROPPED_URIS,
  PERMISSION_PRESETS,
  planCompaction,
  ResourceGovernor,
  SESSION_ONLY_PRESETS,
  shouldCompact,
  type AttachmentRef,
  type EffectiveAttachmentSettings,
  type EffectiveReviewSettings,
  type ReviewHighlight,
  type ReviewState,
  MAX_TOOL_ACTIVITIES,
  runAgentLoop,
  type GrantableOperation,
  type ModelChunk,
  type PermissionPreset,
  type McpServerStatus,
  type ToolActivity,
  type AgentMode,
  runtimeEventSchema,
  webviewMessageSchema,
  type AcceptedEvent,
  type ConversationMessage,
  type EffectiveSettings,
  type Instrumentation,
  type OperationHandle,
  type PromptMessage,
  type RuntimeEvent,
  type WebviewMessage,
} from "@nexa-harness/runtime";
import type {
  ConfigurationService,
  ConfigSnapshot,
} from "./configurationService.js";
import {
  publisherScriptsDir,
  readPublisherScriptFile,
} from "./configurationService.js";
import { pinnedScriptPort, type ScriptToolPort } from "./scriptRunner.js";
import { CommandReview } from "./review/commandReview.js";
import { ScriptToolbox } from "./scriptToolbox.js";
import { SCRIPT_RELEASE_APP, scriptTrustAnchors } from "./scriptTrust.js";
import { AgentWorkspace, type StagedChange } from "./agentTools.js";
import { AgentToolHost, type PendingApprovalContext } from "./agentExecutor.js";
import type { MemoryToolPort } from "./agentExecutor.js";
import { McpManager } from "./mcpManager.js";
import { composeSystemPrompt } from "./systemPrompt.js";
import { MemoryService } from "./memoryService.js";
import { KnowledgeToolService } from "./knowledgeService.js";
import { KnowledgeDiscoveryRunner } from "./knowledgeDiscovery.js";
import {
  KnowledgeSourceStore,
  knowledgeSourceStorePath,
} from "./knowledgeSource.js";
import type { BootstrapTarget } from "./memoryBootstrap.js";
import { Supervisor, supervisorDatabasePath } from "./supervisorAudit.js";
import { PROMPT_VERSIONS_FILENAME, PromptVersions } from "./promptVersions.js";
import {
  mcpCatalogTools,
  TOOL_POLICIES_FILENAME,
  ToolCatalogStore,
  type CatalogTool,
} from "./toolCatalog.js";
import { ApprovalBroker } from "./approvals.js";
import { ReviewController } from "./review/reviewController.js";
import {
  AttachmentList,
  buildAttachmentContext,
  promptHistoryContents,
  samePath,
  serializeAttachmentFiles,
  withAttachmentContext,
  type AttachmentFile,
} from "./attachments.js";
import { runShellCommand } from "./commandRunner.js";
import type { Logger } from "./logging.js";
import type { Observability } from "./observability.js";
import {
  exportFileName,
  formatSessionExport,
  type HistoryExportFormat,
} from "./historyExport.js";
import { createProjectScope } from "./project.js";
import type { ProjectScope } from "./project.js";
import {
  MEMORY_DATABASE,
  openSessionStore,
  SessionStore,
} from "./sessionStore.js";
import type { StoredRunEvent } from "./sessionStore.js";
import { resolveWorkspaceReference } from "./workspaceLinks.js";
import {
  createWorkspaceFile,
  extensionForLanguage,
  extractWorkspaceCodeBlocks,
  readWorkspaceFile,
  statWorkspaceFile,
  validateWorkspaceFileName,
} from "./workspaceFiles.js";

const STREAM_FLUSH_MS = 80;
const OBSERVER_FLUSH_MS = 250;
const OBSERVER_HEALTH_MS = 2_000;
const DIAGNOSTICS_WINDOW_MS = 10_000;
const DIAGNOSTICS_PER_WINDOW = 20;
const PANEL_VIEW_TYPE = "nexa.chatPanel";
const MODEL_FACTORY = createLangChainModelFactory();
// Do not reuse the old marker, which also recorded missing releases as fetched.
const SCRIPTS_FETCHED_CONFIG_KEY = "nexa.scripts.appliedConfigVersion";
const PROPOSED_SCHEME = "nexa-proposed";
/** Proposals kept for "View diff" after their approval is answered; oldest dropped first. */
const MAX_PROPOSALS = 50;
const DEFAULT_REVIEW_SETTINGS: EffectiveReviewSettings = {
  mode: "review",
  view: "inline",
  highlight: "theme",
  revealOnChange: true,
};
const MAX_DIAGNOSTIC_LINES = 200;
const USER_ZONE_DEBOUNCE_MS = 400;
const PROMPT_CONDITION_LABELS: Readonly<Record<string, string>> = {
  always: "Every mode",
  agent: "Agent mode",
  "browser-tools": "Agent mode with browser tools",
  knowledge: "Agent mode with knowledge tools",
};

export type InitialScreen =
  | "chat"
  | "history"
  | "settings"
  | "diagnostics"
  | "knowledge";

type MessageOf<T extends WebviewMessage["type"]> = Extract<
  WebviewMessage,
  { type: T }
>;

const MISSING_SESSION =
  "That conversation is no longer available in this project.";

interface ActiveTurn {
  readonly id: string;
  readonly startedAt: number;
  readonly controller: AbortController;
  readonly done: Promise<void>;
  readonly settle: () => void;
  readonly operation: OperationHandle;
  text: string;
  reasoning: string;
  readonly tools: Map<string, ToolActivity>;
  readonly permissionPreset: PermissionPreset;
}

interface ViewState {
  readonly viewId: string;
  readonly viewKind: "sidebar" | "panel";
  readonly listeners: { dispose(): void }[];
  observer?: ObserverBridge | undefined;
  diagnosticsWindowStart: number;
  diagnosticsCount: number;
  diagnosticsDropped: number;
}

interface ObserverBridge {
  readonly unsubscribe: () => void;
  readonly healthTimer: ReturnType<typeof setInterval>;
  pending: AcceptedEvent[];
  flushTimer: ReturnType<typeof setTimeout> | undefined;
}

type TerminalRunEvent = Extract<
  StoredRunEvent,
  {
    readonly type:
      | "run.cancelled"
      | "run.failed"
      | "tool.decision"
      | "agent.step";
  }
>;

export class ChatHost implements WebviewViewProvider {
  readonly #context: ExtensionContext;
  readonly #configuration: ConfigurationService;
  readonly #logger: Logger;
  readonly #webviews = new Set<Webview>();
  #projectScope: ProjectScope;
  #store: SessionStore;
  #sessionId: string;
  #draft = "";
  #mode: AgentMode = "ask";
  /** A preset chosen for this chat only, or chosen before configuration loaded. */
  #permissionOverride: PermissionPreset | undefined;
  readonly #attachments = new AttachmentList();
  #currentFile:
    | { readonly path: string; readonly bytes: number; readonly fsPath: string }
    | undefined;
  #dismissedCurrentFile: string | undefined;
  #currentFileRefresh: Promise<void> = Promise.resolve();
  readonly #sessionGrants = new Set<GrantableOperation>();
  readonly #approvals = new ApprovalBroker<PendingApprovalContext>();
  /** Staged changes by approval id, so a diff still opens after the approval is answered. */
  readonly #proposals = new Map<string, StagedChange>();
  #review: ReviewController;
  readonly #commandReview: CommandReview;
  readonly #reviewLogger: Logger;
  readonly #toolLogger: Logger;
  readonly #scripts: ScriptToolbox;
  readonly #mcp: McpManager;
  #memory: MemoryService;
  #supervisor: Supervisor | undefined;
  readonly #memoryLogger: Logger;
  readonly #knowledge: KnowledgeToolService;
  readonly #knowledgeDiscovery: KnowledgeDiscoveryRunner;
  readonly #knowledgeLogger: Logger;
  #knowledgeSource: KnowledgeSourceStore;
  /** The chosen Knowledge source folder for the active project, when one is set. */
  #knowledgeSourceRoot: string | undefined;
  readonly #supervisorLogger: Logger;
  #promptVersions: PromptVersions;
  #toolCatalog: ToolCatalogStore;
  #userZoneWatcher: { dispose(): void } | undefined;
  #compacting: Promise<void> | undefined;
  #compactionController: AbortController | undefined;
  #activeTurn: ActiveTurn | undefined;
  #turnStart: Promise<void> | undefined;
  #configurationInitialization: Promise<void> | undefined;
  #projectChange: Promise<void> = Promise.resolve();
  #disposePromise: Promise<void> | undefined;
  #sequence = 0;
  #configStatus: RuntimeEvent | undefined;
  #configReady = false;
  #models = new Map<string, readonly string[]>();
  readonly #views = new Map<Webview, ViewState>();
  readonly #observability: Observability;
  readonly #instrumentation: Instrumentation;
  readonly #webviewLogger: Logger;
  readonly #clientLogger: Logger;
  readonly #historyLogger: Logger;
  readonly #navigationLogger: Logger;
  readonly #workspaceLogger: Logger;
  readonly #configurationLogger: Logger;
  readonly #llmLogger: Logger;
  readonly #onProjectChanged: (root: string | undefined) => void;

  constructor(
    context: ExtensionContext,
    configuration: ConfigurationService,
    observability: Observability,
    projectScope: ProjectScope,
    onProjectChanged: (root: string | undefined) => void,
  ) {
    this.#context = context;
    this.#configuration = configuration;
    this.#observability = observability;
    this.#instrumentation = observability.instrumentation;
    const logger = observability.logging.logger;
    this.#logger = logger.child("harness.chat");
    this.#llmLogger = logger.child("harness.llm");
    this.#webviewLogger = logger.child("extension.webview");
    this.#clientLogger = logger.child("webview.client");
    this.#historyLogger = logger.child("storage.history");
    this.#navigationLogger = logger.child("extension.navigation");
    this.#workspaceLogger = logger.child("extension.workspace");
    this.#configurationLogger = logger.child("extension.configuration");
    this.#toolLogger = logger.child("harness.tools");
    this.#reviewLogger = logger.child("harness.review");
    const anchors = scriptTrustAnchors({
      production: context.extensionMode === ExtensionMode.Production,
      env: process.env,
    });
    this.#scripts = new ScriptToolbox({
      app: SCRIPT_RELEASE_APP,
      extensionVersion: String(context.extension.packageJSON.version),
      publisherDir: publisherScriptsDir(),
      ...(anchors.scriptsDir === undefined
        ? {}
        : { localOverrideDir: anchors.scriptsDir }),
      cacheDir: join(context.globalStorageUri.fsPath, "verified-scripts"),
      state: context.globalState,
      trustedKeys: anchors.trustedKeys,
      revokedKeyIds: anchors.revokedKeyIds,
      minSnapshotVersion: anchors.minSnapshotVersion,
      logger: logger.child("harness.scripts"),
    });
    this.#mcp = new McpManager({
      consent: context.globalState,
      logger: logger.child("harness.mcp"),
      instrumentation: this.#instrumentation,
      onStatus: (servers) =>
        void this.#broadcast({ type: "mcp.status", servers: [...servers] }),
    });
    this.#memoryLogger = logger.child("storage.memory");
    this.#knowledgeLogger = logger.child("storage.knowledge");
    this.#knowledgeSource = new KnowledgeSourceStore(
      knowledgeSourceStorePath(configuration.roots.user),
      this.#knowledgeLogger,
    );
    const knowledgeDefaults = {
      enabled: false,
      userEnabled: false,
      projectEnabled: false,
      captureEnabled: false,
      retrievalEnabled: false,
      searchLimit: 10,
    };
    this.#knowledge = new KnowledgeToolService({
      projectRoot: () => this.#projectScope.root,
      sourceRoot: () => this.#knowledgeSourceRoot,
      mode: () => this.#mode,
      settings: () =>
        this.#configReady
          ? this.#configuration.snapshot.settings.knowledge
          : knowledgeDefaults,
      logger: this.#knowledgeLogger,
      instrumentation: this.#instrumentation,
    });
    this.#knowledgeDiscovery = new KnowledgeDiscoveryRunner({
      logger: logger.child("harness.knowledge.discovery"),
      instrumentation: this.#instrumentation,
      configuration: this.#configuration,
      knowledge: this.#knowledge,
      configReady: () => this.#configReady,
      projectRoot: () => this.#projectScope.root,
      sourceRoot: () => this.#knowledgeSourceRoot,
      workspaceId: () => this.#projectScope.workspaceId,
      store: () => this.#store,
      broadcast: (event) => this.#broadcast(event),
      chatTurnActive: () => this.#activeTurn !== undefined,
    });
    this.#supervisorLogger = logger.child("harness.supervisor");
    this.#memory = this.#createMemory(projectScope);
    const userRoot = configuration.roots.user;
    this.#promptVersions = new PromptVersions(
      userRoot === undefined
        ? undefined
        : join(userRoot, "prompts", PROMPT_VERSIONS_FILENAME),
      this.#configurationLogger,
    );
    this.#toolCatalog = new ToolCatalogStore(
      userRoot === undefined
        ? undefined
        : join(userRoot, "app-config", TOOL_POLICIES_FILENAME),
      this.#toolLogger,
    );
    context.subscriptions.push(
      workspace.registerTextDocumentContentProvider(PROPOSED_SCHEME, {
        provideTextDocumentContent: (uri) => {
          const [approvalId, side] = uri.query.split(":");
          const change =
            this.#approvals.context(approvalId ?? "")?.change ??
            this.#proposals.get(approvalId ?? "");
          if (change === undefined) return "";
          return side === "before" ? change.before : change.after;
        },
      }),
    );
    this.#onProjectChanged = onProjectChanged;
    this.#projectScope = projectScope;
    this.#commandReview = new CommandReview({
      workspaceFolders: () => [
        ...(this.#projectScope.root === undefined
          ? []
          : [this.#projectScope.root]),
        ...(workspace.workspaceFolders ?? []).map(({ uri }) => uri.fsPath),
      ],
      state: context.workspaceState,
      enabled: () => workspace.isTrusted && this.#review.reviewing,
      onChange: () => this.#publishReview(),
      logger: this.#reviewLogger,
    });
    this.#review = this.#createReview(projectScope.root);
    this.#store = this.#openStore(projectScope);
    this.#sessionId = this.#getOrCreateSession();
    context.subscriptions.push(
      window.onDidChangeActiveTextEditor((editor) => {
        this.#queueCurrentFileRefresh(editor);
      }),
      workspace.onDidCloseTextDocument(() => {
        this.#queueCurrentFileRefresh(window.activeTextEditor);
      }),
    );
    this.#queueCurrentFileRefresh(window.activeTextEditor);
    this.#watchUserZone();
    context.subscriptions.push({
      dispose: () => this.#userZoneWatcher?.dispose(),
    });
  }

  /** Adds files chosen from the Explorer or an editor to the shared chat context. */
  async attachUris(uris: readonly Uri[]): Promise<void> {
    try {
      await this.#addAttachments(uris);
    } catch (error) {
      const message = safeErrorMessage(error);
      if (this.#webviews.size === 0) void window.showWarningMessage(message);
      else await this.#broadcast({ type: "action.error", message });
    }
  }

  resolveWebviewView(view: WebviewView): void {
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [Uri.joinPath(this.#context.extensionUri, "media")],
    };
    view.webview.html = this.#html(view.webview, "chat");
    this.#attach(view.webview, view.onDidDispose, "sidebar");
  }

  attachPanel(panel: WebviewPanel, screen: InitialScreen): void {
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [Uri.joinPath(this.#context.extensionUri, "media")],
    };
    panel.webview.html = this.#html(panel.webview, screen);
    this.#attach(panel.webview, panel.onDidDispose, "panel");
  }

  initialize(options: { readonly force?: boolean } = {}): Promise<void> {
    if (this.#configurationInitialization !== undefined) {
      return this.#configurationInitialization;
    }
    const operation = this.#initializeConfiguration(options.force === true);
    this.#configurationInitialization = operation;
    return operation.finally(() => {
      if (this.#configurationInitialization === operation) {
        this.#configurationInitialization = undefined;
      }
    });
  }

  /** "Sync now": applies a newer publisher version without asking, never downgrades. */
  async #syncConfiguration(): Promise<void> {
    await this.initialize({ force: true });
  }

  /**
   * Re-reads the user zone after the user edits a file there. Changes apply
   * from the next turn; an invalid `settings.json` keeps the last good
   * configuration and says why.
   */
  #watchUserZone(): void {
    this.#userZoneWatcher?.dispose();
    this.#userZoneWatcher = undefined;
    const root = this.#configuration.roots.user;
    if (root === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watcher = workspace.createFileSystemWatcher(
      new RelativePattern(Uri.file(root), "**/*"),
    );
    const schedule = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        if (!this.#configReady) return;
        void this.#configuration.refreshUserSettings().then(
          async () => {
            this.#configurationLogger.log("info", "config.user.reloaded");
            await this.#publishConfigState();
          },
          async (error: unknown) => {
            this.#configurationLogger.log("warn", "config.user.invalid");
            await this.#broadcast({
              type: "action.error",
              message: `Your configuration change was not applied: ${safeErrorMessage(error)}`,
            });
          },
        );
      }, USER_ZONE_DEBOUNCE_MS);
    };
    watcher.onDidChange(schedule);
    watcher.onDidCreate(schedule);
    watcher.onDidDelete(schedule);
    this.#userZoneWatcher = {
      dispose: () => {
        watcher.dispose();
        if (timer !== undefined) clearTimeout(timer);
      },
    };
  }

  async #initializeConfiguration(force: boolean): Promise<void> {
    // Set only when the publisher was reachable; the hosted scripts follow the accepted config version.
    let reachableConfigVersion: string | undefined;
    this.#setStatus("syncing", "Syncing publisher configurationâ€¦");
    try {
      const result = await this.#configuration.initialize({ force });
      this.#configReady = true;
      await this.#refreshKnowledgeSourceRoot();
      if (result.canFetchPublisherScripts)
        reachableConfigVersion = result.snapshot.version;
      this.#instrumentation.emit(
        "config.reloaded",
        { configSource: result.source, status: "ready" },
        { source: "extension.configuration" },
      );
      this.#setStatus(
        result.source === "cached" ? "offline" : "ready",
        result.source === "cached"
          ? `Using cached publisher configuration ${result.snapshot.version}.`
          : `Publisher configuration ${result.snapshot.version} is ready.`,
      );
      await this.#publishConfigState();
    } catch (error) {
      this.#configReady = false;
      this.#configurationLogger.log("error", "publisher.config.unavailable");
      this.#instrumentation.emit(
        "config.reloaded",
        { status: "failed", errorCode: "publisher.config.unavailable" },
        { source: "extension.configuration" },
      );
      this.#setStatus("error", safeErrorMessage(error));
      await this.#publishConfigState();
    }
    // Retry missing or failed downloads for the accepted config version.
    if (process.platform === "win32") {
      const state = this.#context.globalState;
      const fetchRemote =
        reachableConfigVersion !== undefined &&
        state.get<string>(SCRIPTS_FETCHED_CONFIG_KEY) !==
          reachableConfigVersion;
      try {
        const outcome = await this.#scripts.refresh(
          fetchRemote ? { remote: readPublisherScriptFile } : {},
        );
        if (fetchRemote && outcome === "applied")
          await state.update(
            SCRIPTS_FETCHED_CONFIG_KEY,
            reachableConfigVersion,
          );
      } catch {
        this.#configurationLogger.log("warn", "scripts.refresh.failed");
      }
    }
  }

  async newSession(): Promise<void> {
    const previousSessionId = this.#sessionId;
    await this.#cancelActiveTurn();
    this.#sessionId = this.#store.createSession(
      this.#projectScope.workspaceId,
    ).id;
    this.#draft = "";
    this.#sequence = 0;
    await this.#resetChatScopedState();
    await this.#publishSnapshot();
    await this.#broadcast({ type: "history.changed" });
    this.#historyLogger.log("info", "history.session.closed", {
      sessionId: previousSessionId,
    });
    // Close the previous chat's log file; this chat's records start a new one.
    await this.#observability.logging.closeLogFile();
    this.#historyLogger.log("info", "history.session.created", {
      sessionId: this.#sessionId,
    });
  }

  /** Reopens a stored conversation in every attached chat surface. */
  async openSession(sessionId: string): Promise<void> {
    await this.#instrumentation.track(
      {
        family: "history.operation",
        source: "storage.history",
        name: "history.session.open",
      },
      async () => {
        if (
          this.#store.getSession(this.#projectScope.workspaceId, sessionId) ===
          undefined
        )
          throw new Error(MISSING_SESSION);
        if (sessionId !== this.#sessionId) {
          await this.#cancelActiveTurn();
          this.#sessionId = sessionId;
          this.#draft = "";
          this.#sequence = 0;
          await this.#resetChatScopedState();
        }
        await this.#publishSnapshot();
      },
    );
    this.#historyLogger.log("info", "history.session.opened", { sessionId });
  }

  async cancelCurrentTurn(): Promise<void> {
    await this.#cancelActiveTurn();
  }

  async changeProjectRoot(root: string | undefined): Promise<void> {
    const operation = this.#projectChange.then(() =>
      this.#applyProjectRoot(root),
    );
    this.#projectChange = operation.catch(() => undefined);
    return operation;
  }

  async dispose(): Promise<void> {
    this.#disposePromise ??= this.#dispose();
    return this.#disposePromise;
  }

  async #applyProjectRoot(root: string | undefined): Promise<void> {
    const scope = createProjectScope(
      root,
      this.#context.globalStorageUri.fsPath,
    );
    if (scope.databasePath === this.#projectScope.databasePath) {
      this.#onProjectChanged(scope.root);
      return;
    }
    await this.#knowledgeDiscovery.cancel();
    await this.#cancelActiveTurn();
    const store = this.#openStore(scope);
    let sessionId: string;
    try {
      sessionId =
        store.latestSession(scope.workspaceId)?.id ??
        store.createSession(scope.workspaceId).id;
      await this.#configuration.changeProjectRoot(scope.root);
    } catch (error) {
      store.close();
      throw error;
    }
    const previousStore = this.#store;
    this.#store = store;
    this.#projectScope = scope;
    const userRoot = this.#configuration.roots.user;
    this.#promptVersions = new PromptVersions(
      userRoot === undefined
        ? undefined
        : join(userRoot, "prompts", PROMPT_VERSIONS_FILENAME),
      this.#configurationLogger,
    );
    this.#toolCatalog = new ToolCatalogStore(
      userRoot === undefined
        ? undefined
        : join(userRoot, "app-config", TOOL_POLICIES_FILENAME),
      this.#toolLogger,
    );
    this.#knowledgeSource = new KnowledgeSourceStore(
      knowledgeSourceStorePath(userRoot),
      this.#knowledgeLogger,
    );
    this.#knowledgeSourceRoot = undefined;
    await this.#refreshKnowledgeSourceRoot();
    this.#watchUserZone();
    this.#permissionOverride = undefined;
    this.#review.dispose();
    this.#review = this.#createReview(scope.root);
    const previousMemory = this.#memory;
    this.#memory = this.#createMemory(scope);
    void previousMemory.dispose();
    void this.#supervisor?.dispose();
    this.#supervisor = undefined;
    this.#sessionId = sessionId;
    this.#draft = "";
    this.#sequence = 0;
    this.#onProjectChanged(scope.root);
    previousStore.close();
    this.#queueCurrentFileRefresh(window.activeTextEditor);
    await this.#resetChatScopedState();
    await this.#publishSnapshot();
    if (this.#configReady) await this.#publishConfigState();
    await this.#broadcast({ type: "history.changed" });
  }

  /**
   * Opens project history, recovering a damaged database by moving it aside.
   * If storage stays unavailable, chat continues with an unsaved in-memory
   * history and the user is told.
   */
  #openStore(scope: ProjectScope): SessionStore {
    try {
      const opened = openSessionStore(scope.databasePath);
      if (opened.recoveredFrom !== undefined) {
        this.#historyLogger.log("warn", "history.database.recovered");
        void window.showWarningMessage(
          "Nexa found a damaged history database and moved it aside. A new, empty history was started; the damaged copy was kept in the same folder.",
        );
      }
      return opened.store;
    } catch {
      this.#historyLogger.log("error", "history.database.unavailable");
      void window.showErrorMessage(
        "Nexa history storage is unavailable. Chat still works, but conversations in this window will not be saved.",
      );
      return new SessionStore(MEMORY_DATABASE);
    }
  }

  async #dispose(): Promise<void> {
    await this.#projectChange;
    await this.#knowledgeDiscovery.cancel();
    await this.#cancelActiveTurn();
    for (const [webview, state] of this.#views) this.#detach(webview, state);
    this.#views.clear();
    this.#webviews.clear();
    this.#review.dispose();
    this.#store.close();
    await this.#mcp.dispose();
    await this.#memory.dispose();
    await this.#supervisor?.dispose();
  }

  /** Project memory lives in the trusted project's `.nexa\data`; user memory in global storage. */
  #createMemory(scope: ProjectScope): MemoryService {
    return new MemoryService({
      projectRoot:
        scope.root !== undefined && workspace.isTrusted
          ? join(dirname(scope.databasePath), "memory")
          : undefined,
      userRoot: join(this.#context.globalStorageUri.fsPath, "memory"),
      logger: this.#memoryLogger,
    });
  }

  /** Change review for a trusted project root; without one, writes apply directly. */
  #createReview(root: string | undefined): ReviewController {
    const controller = new ReviewController({
      root: root !== undefined && workspace.isTrusted ? root : undefined,
      logger: this.#reviewLogger,
      settings: () =>
        this.#configReady
          ? this.#configuration.snapshot.settings.agent.review
          : DEFAULT_REVIEW_SETTINGS,
      saveView: async (view) => {
        if (!this.#configReady)
          throw new Error("Configuration is not ready yet.");
        await this.#configuration.saveReviewView(view);
      },
      publish: (state) => this.#publishReview(state),
    });
    void controller.recoverOrphans();
    return controller;
  }

  /** Staged agent edits plus the review roots and command-observed changes. */
  #reviewState(staged: ReviewState = this.#review.state()): ReviewState {
    return {
      ...staged,
      roots: [...this.#commandReview.rootInfo()],
      commandChanges: [...this.#commandReview.changes()],
    };
  }

  #publishReview(staged?: ReviewState): void {
    void this.#broadcast(this.#reviewState(staged)).catch(() => {
      this.#reviewLogger.log("warn", "review.state.publish.failed");
    });
  }

  /** "Add Folder to Review": a host folder picker, never a webview-supplied path. */
  async addReviewRoot(): Promise<void> {
    const picked = await window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      openLabel: "Review this folder too",
      title: "Add a folder to Nexa's change review",
    });
    const folder = picked?.[0];
    if (folder === undefined) return;
    const added = await this.#commandReview.addRoot(folder.fsPath);
    await (added === undefined
      ? window.showInformationMessage(
          "That folder is already reviewed, or the review already covers the maximum number of folders.",
        )
      : window.showInformationMessage(
          `Nexa will show changes agent commands make in ${added.name} in the Changes tab. This grants no extra permission.`,
        ));
  }

  async #decideCommandChange(
    root: string,
    path: string,
    decision: "keep" | "undo",
  ): Promise<void> {
    if (!this.#commandReview.has(root, path)) return;
    if (decision === "keep") {
      this.#commandReview.keep(root, path);
      return;
    }
    const confirmed = await window.showWarningMessage(
      `Undo the command's change to ${path}?`,
      {
        modal: true,
        detail:
          "Nexa restores the file from the last commit (or removes a new file). Any uncommitted edit the file had before the command is lost too.",
      },
      "Undo change",
    );
    if (confirmed !== "Undo change") return;
    if (!(await this.#commandReview.undo(root, path)))
      void window.showErrorMessage(
        "Nexa could not undo that change. The file was left as it is.",
      );
  }

  async #openCommandChange(root: string, path: string): Promise<void> {
    const absolute = this.#commandReview.absolutePath(root, path);
    if (absolute === undefined) {
      await window.showInformationMessage(
        "That file no longer exists or is outside the reviewed folder.",
      );
      return;
    }
    await window.showTextDocument(Uri.file(absolute), { preview: true });
  }

  /** Command entry points (status bar, CodeLens, keybindings). */
  async showReview(): Promise<void> {
    await commands.executeCommand("nexa.chatView.focus");
    await this.#broadcast({ ...this.#reviewState(), reveal: true });
  }

  async reviewDecideAll(decision: "keep" | "undo"): Promise<void> {
    await this.#review.decideAll(decision);
  }

  async reviewDecideHunk(
    decision: "keep" | "undo",
    path?: unknown,
    hunkId?: unknown,
  ): Promise<void> {
    const target =
      typeof path === "string" && typeof hunkId === "string"
        ? { path, hunkId }
        : this.#review.hunkAtCursor();
    if (target === undefined) {
      await window.showInformationMessage(
        "Place the cursor in an agent change to keep or undo it.",
      );
      return;
    }
    await this.#review.decide(target.path, target.hunkId, decision);
  }

  async reviewNavigate(direction: "next" | "previous"): Promise<void> {
    await this.#review.navigate(direction);
  }

  /** Saves the review highlight colours and repaints open editors. */
  async setReviewHighlight(highlight: ReviewHighlight): Promise<void> {
    if (!this.#configReady) throw new Error("Configuration is not ready yet.");
    await this.#configuration.saveReviewHighlight(highlight);
    this.#review.refreshHighlight();
  }

  /** Keeps or undoes every pending hunk in one file (an argument path or the active editor). */
  async reviewDecideFile(
    decision: "keep" | "undo",
    path?: unknown,
  ): Promise<void> {
    const target =
      typeof path === "string" ? path : this.#review.hunkAtCursor()?.path;
    if (target === undefined) {
      await window.showInformationMessage(
        "Open a file with pending agent changes to keep or undo them.",
      );
      return;
    }
    await this.#review.decide(target, undefined, decision);
  }

  /** "Sync now" from the Command Palette. */
  syncConfiguration(): Promise<void> {
    return this.#syncConfiguration();
  }

  /** Re-sends configuration to every view after a command changed it. */
  refreshConfigState(): Promise<void> {
    return this.#publishConfigState();
  }

  /** The same redacted effective-configuration report as the Config tab's inspector. */
  async inspectConfigurationText(): Promise<string | undefined> {
    const result = await this.#inspectConfiguration(randomUUID());
    return result.type === "config.inspect.result" && result.available
      ? result.text
      : undefined;
  }

  /** Number of tools allowed for the rest of this chat. */
  get sessionGrantCount(): number {
    return this.#sessionGrants.size;
  }

  async resetToolApprovals(): Promise<void> {
    await this.#resetGrants();
    this.#toolLogger.log("info", "agent.grants.revoked");
  }

  /** Drops chats that never got a message (except the open one) and compacts the database. */
  async cleanUpHistory(): Promise<{
    readonly persistent: boolean;
    readonly removedSessions: number;
    readonly beforeBytes: number;
    readonly afterBytes: number;
  }> {
    await this.#projectChange;
    const result = this.#store.cleanUp(
      this.#projectScope.workspaceId,
      this.#sessionId,
    );
    this.#historyLogger.log("info", "history.cleaned", {
      count: result.removedSessions,
    });
    return { persistent: this.#store.persistent, ...result };
  }

  /** Local memory for Command Palette actions; views are refreshed after changes. */
  get memory(): MemoryService {
    return this.#memory;
  }

  /** The conversation shown in the chat views. */
  get currentSessionId(): string {
    return this.#sessionId;
  }

  /** The project's Supervisor, opened on first use. */
  async supervisor(): Promise<Supervisor> {
    await this.#projectChange;
    if (this.#supervisor !== undefined) return this.#supervisor;
    const scope = this.#projectScope;
    const store = this.#store;
    this.#supervisor = new Supervisor({
      databasePath: supervisorDatabasePath(
        scope.databasePath,
        scope.root !== undefined && workspace.isTrusted && store.persistent,
      ),
      workspaceId: scope.workspaceId,
      extensionVersion: String(this.#context.extension.packageJSON.version),
      logger: this.#supervisorLogger,
      sessionIds: (limit) =>
        store
          .searchSessions(scope.workspaceId, { query: "", limit })
          .items.map((session) => session.id),
      syncSessions: () =>
        this.#configReady
          ? this.#configuration.snapshot.settings.supervisor.syncSessions
          : undefined,
      runEvents: (sessionId) => store.listRunEvents(sessionId),
      knowledgeEvents: () => this.#observability.queryKnowledgeEvents(),
      resolveRoute: async () => {
        if (!this.#configReady) return "Nexa configuration is not ready yet.";
        const settings = this.#configuration.snapshot.settings;
        const apiKey = await this.#configuration.getApiKey(
          settings.provider.id,
        );
        if (settings.provider.requiresApiKey && apiKey === undefined)
          return `Set an API key for ${settings.provider.name} in Settings first.`;
        return {
          provider: settings.provider.id,
          model: settings.modelId,
          endpoint: settings.provider.baseUrl,
          apiKey: apiKey ?? "",
        };
      },
      isBusy: () =>
        this.#activeTurn !== undefined ||
        this.#turnStart !== undefined ||
        this.#compacting !== undefined,
    });
    return this.#supervisor;
  }

  /** The bootstrap run-record folder of the trusted project, if any. */
  async memoryBootstrapRunsDir(): Promise<string | undefined> {
    await this.#projectChange;
    if (
      this.#projectScope.root === undefined ||
      !workspace.isTrusted ||
      !this.#memory.hasProjectScope
    )
      return undefined;
    return join(dirname(this.#projectScope.databasePath), "memory-bootstrap");
  }

  /**
   * What Project Memory Bootstrap scans and which model it calls: the trusted
   * project root and the selected provider/model with its stored key.
   */
  async memoryBootstrapTarget(): Promise<
    BootstrapTarget | { readonly error: string }
  > {
    const runsDir = await this.memoryBootstrapRunsDir();
    const root = this.#projectScope.root;
    if (runsDir === undefined || root === undefined)
      return { error: "Project memory needs a trusted project folder." };
    if (!this.#configReady)
      return { error: "Nexa configuration is not ready yet." };
    const settings = this.#configuration.snapshot.settings;
    if (!settings.memory.enabled)
      return { error: "Memory is turned off in Settings." };
    const apiKey = await this.#configuration.getApiKey(settings.provider.id);
    if (settings.provider.requiresApiKey && apiKey === undefined)
      return {
        error: `Set an API key for ${settings.provider.name} in Settings first.`,
      };
    return {
      root,
      runsDir,
      route: {
        provider: settings.provider.id,
        model: settings.modelId,
        endpoint: settings.provider.baseUrl,
        apiKey: apiKey ?? "",
      },
    };
  }

  /** Authored system-prompt versions; the active one applies from the next turn. */
  get promptVersions(): PromptVersions {
    return this.#promptVersions;
  }

  /** The user's per-tool catalog; changes apply to the next tool call. */
  get toolCatalog(): ToolCatalogStore {
    return this.#toolCatalog;
  }

  /** Tools of connected MCP servers, named `serverId/toolName` for the catalog. */
  catalogMcpTools(): readonly CatalogTool[] {
    return mcpCatalogTools(this.#mcp.connectedTools());
  }

  /** Connection state of each configured MCP server (origin only, no credentials). */
  mcpStatuses(): readonly McpServerStatus[] {
    return this.#mcp.statuses();
  }

  /** The active Agent preset and the presets the configuration offers. */
  permissionChoices(): {
    readonly current: PermissionPreset;
    readonly available: readonly PermissionPreset[];
  } {
    return {
      current: this.#permissionPreset,
      available: this.#configReady
        ? this.#configuration.snapshot.settings.agent.permissionPresets
        : PERMISSION_PRESETS,
    };
  }

  selectPermissionPreset(preset: PermissionPreset): Promise<void> {
    return this.#selectPermissionPreset(preset);
  }

  async memoryChanged(): Promise<void> {
    await this.#publishMemoryState(true);
  }

  #attach(
    webview: Webview,
    onDidDispose: Event<void>,
    viewKind: "sidebar" | "panel",
  ): void {
    const viewId = randomUUID();
    this.#webviewLogger.log("debug", "webview.attached", { viewId });
    this.#instrumentation.emit(
      "webview.connected",
      { viewKind, protocolVersion: PROTOCOL_VERSION },
      { source: "extension.webview" },
    );
    this.#webviews.add(webview);
    const state: ViewState = {
      viewId,
      viewKind,
      listeners: [],
      diagnosticsWindowStart: 0,
      diagnosticsCount: 0,
      diagnosticsDropped: 0,
    };
    state.listeners.push(
      webview.onDidReceiveMessage((message: unknown) => {
        void this.#onMessage(webview, message, state);
      }),
      onDidDispose(() => {
        this.#webviewLogger.log("debug", "webview.disposed", { viewId });
        this.#instrumentation.emit(
          "webview.disconnected",
          { viewKind },
          { source: "extension.webview" },
        );
        this.#webviews.delete(webview);
        this.#detach(webview, state);
      }),
    );
    this.#views.set(webview, state);
  }

  #detach(webview: Webview, state: ViewState): void {
    this.#stopObserver(state);
    for (const listener of state.listeners) listener.dispose();
    state.listeners.length = 0;
    this.#views.delete(webview);
  }

  async #onMessage(
    webview: Webview,
    raw: unknown,
    state: ViewState,
  ): Promise<void> {
    const viewId = state.viewId;
    const parsed = webviewMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.#webviewLogger.log("warn", "webview.message.rejected", {
        viewId,
        issueCount: parsed.error.issues.length,
      });
      this.#instrumentation.emit(
        "webview.message.rejected",
        { issueCount: parsed.error.issues.length },
        { source: "extension.webview" },
      );
      return;
    }
    const message = parsed.data;
    try {
      switch (message.type) {
        case "ready":
          await this.#sendSnapshot(webview);
          await this.#sendStatus(webview);
          await this.#post(webview, this.#permissionStateEvent());
          await this.#post(webview, this.#attachmentsStateEvent());
          await this.#post(webview, this.#reviewState());
          await this.#publishConfigState();
          return;
        case "draft.update":
          this.#draft = message.value;
          await this.#broadcast({
            type: "state.draft",
            sessionId: this.#sessionId,
            value: this.#draft,
          });
          return;
        case "chat.send":
          if (message.mode !== undefined && message.mode !== this.#mode) {
            this.#mode = message.mode;
            await this.#broadcast({
              type: "agent.mode.state",
              mode: this.#mode,
            });
          }
          await this.#startTurn(message.text);
          return;
        case "agent.mode.select":
          if (this.#mode !== message.mode) {
            this.#mode = message.mode;
            await this.#broadcast({
              type: "agent.mode.state",
              mode: this.#mode,
            });
          }
          return;
        case "agent.permission.select":
          await this.#selectPermissionPreset(message.preset);
          return;
        case "approval.respond":
          if (!this.#approvals.respond(message.approvalId, message.decision))
            this.#toolLogger.log("info", "approval.response.stale", {
              decision: message.decision,
            });
          return;
        case "approval.diff":
          await this.#showProposedDiff(message.approvalId);
          return;
        case "review.decide":
          await this.#review.decide(
            message.path,
            message.hunkId,
            message.decision,
          );
          return;
        case "review.decideAll":
          await this.#review.decideAll(message.decision);
          return;
        case "review.restore":
          await this.#review.restore(message.path);
          return;
        case "review.open":
          await this.#review.open(message.path, message.hunkId, message.view);
          return;
        case "review.navigate":
          await this.#review.navigate(message.direction);
          return;
        case "review.view.select":
          await this.#review.selectView(message.view);
          break;
        case "review.root.add":
          await this.addReviewRoot();
          break;
        case "review.root.remove":
          await this.#commandReview.removeRoot(message.root);
          break;
        case "review.command.decide":
          await this.#decideCommandChange(
            message.root,
            message.path,
            message.decision,
          );
          break;
        case "review.command.open":
          await this.#openCommandChange(message.root, message.path);
          return;
        case "agent.grants.revoke":
          await this.#resetGrants();
          this.#toolLogger.log("info", "agent.grants.revoked");
          return;
        case "attachments.pick":
          await this.#pickAttachments();
          return;
        case "attachments.add":
          await this.#addAttachments(parseFileUris(message.uris));
          return;
        case "attachments.remove":
          await this.#removeAttachment(message.id);
          return;
        case "workspace.file.create":
          await this.#createFileFromMessage(
            message.messageId,
            message.codeBlockIndex,
          );
          return;
        case "chat.cancel":
          await this.#cancelActiveTurn();
          return;
        case "session.new":
          await this.newSession();
          return;
        case "config.retry":
          await this.initialize();
          return;
        case "config.select":
          await this.#configuration.saveSelection(
            message.providerId,
            message.modelId,
          );
          await this.#publishConfigState();
          return;
        case "config.settings":
          await this.#configuration.saveSettings(message);
          await this.#publishConfigState();
          return;
        case "config.resource.set":
          await this.#configuration.saveResourcePreference(
            message.group,
            message.id,
            message.enabled,
          );
          await this.#publishConfigState();
          return;
        case "config.sync":
          await this.#syncConfiguration();
          return;
        case "config.theme.set":
          await this.#configuration.saveTheme(message.theme);
          await this.#publishConfigState();
          return;
        case "config.file.edit": {
          const path = await this.#configuration.ensureUserFile(
            message.group,
            message.id,
          );
          await window.showTextDocument(Uri.file(path), { preview: false });
          return;
        }
        case "config.file.reset": {
          const answer = await window.showWarningMessage(
            message.id === undefined
              ? "Remove your copy of this configuration file? The publisher version applies again."
              : `Remove your changes to "${message.id}"? The publisher version applies again, or the entry disappears if only you added it.`,
            { modal: true },
            "Reset",
          );
          if (answer !== "Reset") return;
          await this.#configuration.resetUserFile(message.group, message.id);
          await this.#publishConfigState();
          return;
        }
        case "config.folder.open": {
          const root =
            message.zone === "user"
              ? this.#configuration.requireUserRoot()
              : this.#configuration.roots.publisher;
          await mkdir(root, { recursive: true });
          await commands.executeCommand("revealFileInOS", Uri.file(root));
          return;
        }
        case "config.preference.set":
          await this.#configuration.savePreference(message.key, message.value);
          await this.#publishConfigState();
          if (message.key.startsWith("memory."))
            await this.#publishMemoryState();
          return;
        case "context.compact":
          await this.#manualCompact();
          return;
        case "mcp.consent":
          await this.#mcp.setConsent(message.serverId, message.granted);
          return;
        case "mcp.reconnect":
          this.#mcp.reconnect(message.serverId);
          return;
        case "memory.refresh":
          await this.#publishMemoryState(true);
          return;
        case "memory.update":
          await this.#memory.update(
            message.id,
            message.content,
            message.pinned,
          );
          await this.#publishMemoryState(true);
          return;
        case "memory.delete":
          await this.#memory.delete(message.id);
          await this.#publishMemoryState(true);
          return;
        case "memory.clear": {
          const removed = await this.#memory.clear(message.scope);
          this.#memoryLogger.log("info", "memory.cleared", { count: removed });
          await this.#publishMemoryState(true);
          return;
        }
        case "models.refresh":
          await this.#refreshModels(message.providerId);
          return;
        case "provider.key.request":
          await this.#configuration.setApiKey(message.providerId);
          await this.#publishConfigState();
          return;
        case "clipboard.copy":
          await env.clipboard.writeText(message.text);
          return;
        case "observer.subscribe":
          await this.#startObserver(webview, state);
          return;
        case "observer.unsubscribe":
          this.#stopObserver(state);
          return;
        case "diagnostics.log":
          this.#logClientDiagnostic(state, message);
          return;
        case "diagnostics.logs.query":
          await this.#post(
            webview,
            await this.#observability.queryLogs(message),
          );
          return;
        case "history.sessions.query":
          await this.#post(webview, await this.#querySessions(message));
          return;
        case "history.prompts.query":
          await this.#post(webview, await this.#queryPrompts(message));
          return;
        case "history.messages.page":
          await this.#post(webview, await this.#pageMessages(message));
          return;
        case "session.open":
          await this.openSession(message.sessionId);
          return;
        case "session.delete":
          await this.#deleteSession(message.sessionId);
          return;
        case "session.export":
          await this.#exportSession(message.sessionId, message.format);
          return;
        case "prompt.reuse":
          await this.#reusePrompt(message.messageId);
          return;
        case "workspace.open":
          await this.#openWorkspaceReference(state, message);
          return;
        case "config.inspect":
          await this.#post(
            webview,
            await this.#inspectConfiguration(message.requestId),
          );
          return;
        case "knowledge.list":
          await this.#handleKnowledgeList(webview, message);
          return;
        case "knowledge.graph":
          await this.#handleKnowledgeGraph(webview, message);
          return;
        case "knowledge.search":
          await this.#handleKnowledgeSearch(webview, message);
          return;
        case "knowledge.read":
          await this.#handleKnowledgeRead(webview, message);
          return;
        case "knowledge.save":
          await this.#handleKnowledgeSave(webview, message);
          return;
        case "knowledge.discovery.start": {
          const outcome = await this.#knowledgeDiscovery.start(
            message.mode,
            message.target,
            {
              ...(message.budgetMode === undefined
                ? {}
                : { budgetMode: message.budgetMode }),
              ...(message.continuation === undefined
                ? {}
                : {
                    continuation: {
                      ...(message.continuation.extraSteps === undefined
                        ? {}
                        : { extraSteps: message.continuation.extraSteps }),
                      ...(message.continuation.untilComplete === undefined
                        ? {}
                        : {
                            untilComplete: message.continuation.untilComplete,
                          }),
                    },
                  }),
            },
          );
          if (!outcome.ok && outcome.message !== undefined)
            await this.#post(webview, {
              type: "action.error",
              message: outcome.message,
            });
          return;
        }
        case "knowledge.discovery.cancel":
          await this.#knowledgeDiscovery.cancel();
          return;
        case "knowledge.discovery.status": {
          const status = await this.#knowledgeDiscovery.status();
          await this.#post(webview, {
            type: "knowledge.discovery.status.result",
            requestId: message.requestId,
            active: status.active,
            ...(status.progress === undefined
              ? {}
              : { progress: status.progress }),
          });
          return;
        }
        case "knowledge.sourceRoot.status": {
          await this.#refreshKnowledgeSourceRoot();
          await this.#post(webview, {
            ...this.#knowledgeSourceRootEvent(),
            requestId: message.requestId,
          });
          return;
        }
        case "knowledge.sourceRoot.select": {
          await this.#selectKnowledgeSourceRoot();
          return;
        }
        case "knowledge.sourceRoot.clear": {
          await this.#clearKnowledgeSourceRoot();
          return;
        }
        case "knowledge.openFile": {
          const absolute = this.#knowledge.absolutePathFor(
            message.scope,
            message.path,
          );
          if (absolute === undefined)
            throw new Error("That knowledge file path is not valid.");
          await window.showTextDocument(Uri.file(absolute), { preview: false });
          return;
        }
        case "knowledge.fullView":
          await commands.executeCommand("nexa.openKnowledge");
          return;
        case "settings.native.open":
          await commands.executeCommand(
            "workbench.action.openSettings",
            "nexa.",
          );
          return;
      }
    } catch (error) {
      this.#webviewLogger.log("warn", "webview.action.failed", {
        viewId,
      });
      await this.#broadcast({
        type: "action.error",
        message: safeErrorMessage(error),
      });
    }
  }

  /** Reloads the stored Knowledge source folder for the active project. */
  async #refreshKnowledgeSourceRoot(): Promise<void> {
    try {
      this.#knowledgeSourceRoot = await this.#knowledgeSource.sourceRoot();
    } catch {
      this.#knowledgeSourceRoot = undefined;
    }
  }

  /** Source and destination paths the Knowledge tab shows (local webview only). */
  #knowledgeSourceRootEvent(): Extract<
    RuntimeEvent,
    { readonly type: "knowledge.sourceRoot.state" }
  > {
    const defaultRoot = this.#projectScope.root;
    const sourceRoot = this.#knowledgeSourceRoot ?? defaultRoot;
    const projectId = this.#knowledge.uiProjectId();
    const destinationRoot = this.#knowledge.uiDestinationDirectory();
    return {
      type: "knowledge.sourceRoot.state",
      available:
        sourceRoot !== undefined &&
        projectId !== undefined &&
        destinationRoot !== undefined,
      isDefault: this.#knowledgeSourceRoot === undefined,
      ...(sourceRoot === undefined ? {} : { sourceRoot }),
      ...(defaultRoot === undefined ? {} : { defaultRoot }),
      ...(destinationRoot === undefined ? {} : { destinationRoot }),
      ...(projectId === undefined ? {} : { projectId }),
    };
  }

  /** Opens a folder picker and stores the chosen Knowledge source folder. */
  async #selectKnowledgeSourceRoot(): Promise<void> {
    if (!workspace.isTrusted)
      throw new Error(
        "Trust this workspace before choosing a knowledge source folder.",
      );
    if (this.#knowledgeDiscovery.active)
      throw new Error(
        "Wait for the current project knowledge discovery run to finish before changing the source folder.",
      );
    const current = this.#knowledgeSourceRoot ?? this.#projectScope.root;
    const selected = await window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: "Use as knowledge source",
      title: "Select Knowledge Source Folder",
      ...(current === undefined ? {} : { defaultUri: Uri.file(current) }),
    });
    const folder = selected?.[0];
    if (folder === undefined) return;
    let canonical: string;
    try {
      const info = await stat(folder.fsPath);
      if (!info.isDirectory()) throw new Error("not a directory");
      canonical = await realpath(folder.fsPath);
    } catch {
      throw new Error("That folder is not available.");
    }
    await this.#knowledgeSource.set(canonical);
    this.#knowledgeSourceRoot = canonical;
    this.#knowledgeLogger.log("info", "knowledge.source.selected");
    await this.#broadcast(this.#knowledgeSourceRootEvent());
    await this.#broadcast({ type: "knowledge.changed", scope: "both" });
  }

  async #clearKnowledgeSourceRoot(): Promise<void> {
    if (this.#knowledgeDiscovery.active)
      throw new Error(
        "Wait for the current project knowledge discovery run to finish before changing the source folder.",
      );
    await this.#knowledgeSource.clear();
    this.#knowledgeSourceRoot = undefined;
    this.#knowledgeLogger.log("info", "knowledge.source.cleared");
    await this.#broadcast(this.#knowledgeSourceRootEvent());
    await this.#broadcast({ type: "knowledge.changed", scope: "both" });
  }

  /** Why a knowledge scope is unavailable for UI reads, or the effective settings. */
  #knowledgeScopeAvailability(scope: "project" | "user"):
    | {
        readonly ok: true;
        readonly settings: EffectiveSettings["knowledge"];
      }
    | {
        readonly ok: false;
        readonly reason: string;
        readonly message: string;
      } {
    if (!this.#configReady)
      return {
        ok: false,
        reason: "disabled",
        message: "Configuration is not ready yet.",
      };
    const knowledge = this.#configuration.snapshot.settings.knowledge;
    if (!knowledge.enabled || !knowledge.uiEnabled)
      return {
        ok: false,
        reason: "disabled",
        message: "Knowledge is turned off in Config › Knowledge.",
      };
    if (scope === "project") {
      if (!knowledge.projectEnabled)
        return {
          ok: false,
          reason: "scope-disabled",
          message: "Project knowledge is turned off in Config › Knowledge.",
        };
      if (
        !workspace.isTrusted ||
        (this.#knowledgeSourceRoot ?? this.#projectScope.root) === undefined
      )
        return {
          ok: false,
          reason: "scope-disabled",
          message: "Open a trusted project folder to use project knowledge.",
        };
    } else if (!knowledge.userEnabled)
      return {
        ok: false,
        reason: "scope-disabled",
        message: "User knowledge is turned off in Config › Knowledge.",
      };
    return { ok: true, settings: knowledge };
  }

  #sanitizeTags(tags: readonly string[]): string[] {
    return tags
      .filter((tag) => tag.trim() !== "")
      .map((tag) => tag.slice(0, 64))
      .slice(0, 50);
  }

  async #handleKnowledgeList(
    webview: Webview,
    message: MessageOf<"knowledge.list">,
  ): Promise<void> {
    const gate = this.#knowledgeScopeAvailability(message.scope);
    if (!gate.ok) {
      await this.#post(webview, {
        type: "knowledge.list.result",
        requestId: message.requestId,
        scope: message.scope,
        ok: false,
        reason: gate.reason,
        entries: [],
        total: 0,
        truncated: false,
        available: false,
        message: gate.message,
      });
      return;
    }
    const result = await this.#knowledge.list(message.scope);
    await this.#post(webview, {
      type: "knowledge.list.result",
      requestId: message.requestId,
      scope: message.scope,
      ok: result.ok,
      ...(result.reason === undefined ? {} : { reason: result.reason }),
      entries: result.entries.map((entry) => ({
        scope: entry.scope,
        path: entry.path,
        ...(entry.title === undefined
          ? {}
          : { title: entry.title.slice(0, 300) }),
        ...(entry.description === undefined
          ? {}
          : { description: entry.description.slice(0, 1_000) }),
        ...(entry.type === undefined ? {} : { type: entry.type.slice(0, 64) }),
        tags: this.#sanitizeTags(entry.tags),
        bytes: entry.bytes,
        ...(entry.modifiedAt === undefined
          ? {}
          : { modifiedAt: entry.modifiedAt }),
        hasFrontmatter: entry.hasFrontmatter,
        plainMarkdown: entry.plainMarkdown,
      })),
      total: result.total,
      truncated: result.truncated,
      available: true,
      ...(result.ok ? {} : { message: "Knowledge could not be listed." }),
    });
  }

  async #handleKnowledgeGraph(
    webview: Webview,
    message: MessageOf<"knowledge.graph">,
  ): Promise<void> {
    const gate = this.#knowledgeScopeAvailability(message.scope);
    if (!gate.ok) {
      await this.#post(webview, {
        type: "knowledge.graph.result",
        requestId: message.requestId,
        scope: message.scope,
        ok: false,
        reason: gate.reason,
        nodes: [],
        edges: [],
        total: 0,
        truncated: false,
        available: false,
        message: gate.message,
      });
      return;
    }
    const result = await this.#knowledge.graph(message.scope);
    const nodes = result.nodes.slice(0, MAX_KNOWLEDGE_GRAPH_NODES);
    const edges = result.edges.slice(0, MAX_KNOWLEDGE_GRAPH_EDGES);
    await this.#post(webview, {
      type: "knowledge.graph.result",
      requestId: message.requestId,
      scope: message.scope,
      ok: result.ok,
      ...(result.reason === undefined ? {} : { reason: result.reason }),
      nodes: nodes.map((node) => ({
        scope: node.scope,
        path: node.path,
        ...(node.title === undefined
          ? {}
          : { title: node.title.slice(0, 300) }),
        ...(node.type === undefined ? {} : { type: node.type.slice(0, 64) }),
        tags: this.#sanitizeTags(node.tags),
        linksOut: Math.min(node.linksOut, 1_000),
        linksIn: Math.min(node.linksIn, 10_000),
      })),
      edges: edges.map((edge) => ({
        scope: edge.scope,
        source: edge.source,
        target: edge.target,
        broken: edge.broken,
      })),
      total: result.total,
      truncated: result.truncated || nodes.length < result.nodes.length || edges.length < result.edges.length,
      available: true,
      ...(result.ok ? {} : { message: "Knowledge graph could not be built." }),
    });
  }

  async #handleKnowledgeSearch(
    webview: Webview,
    message: MessageOf<"knowledge.search">,
  ): Promise<void> {
    const gate = this.#knowledgeScopeAvailability(message.scope);
    if (!gate.ok) {
      await this.#post(webview, {
        type: "knowledge.search.result",
        requestId: message.requestId,
        scope: message.scope,
        query: message.query,
        ok: false,
        reason: gate.reason,
        hits: [],
        scanned: 0,
        truncated: false,
        message: gate.message,
      });
      return;
    }
    const result = await this.#knowledge.searchForUi({
      query: message.query,
      scope: message.scope,
      type: message.conceptType,
    });
    await this.#post(webview, {
      type: "knowledge.search.result",
      requestId: message.requestId,
      scope: message.scope,
      query: message.query,
      ok: result.ok,
      ...(result.reason === undefined ? {} : { reason: result.reason }),
      hits: result.hits.map((hit) => ({
        scope: hit.scope,
        path: hit.path,
        ...(hit.title === undefined ? {} : { title: hit.title.slice(0, 300) }),
        ...(hit.description === undefined
          ? {}
          : { description: hit.description.slice(0, 1_000) }),
        ...(hit.type === undefined ? {} : { type: hit.type.slice(0, 64) }),
        tags: this.#sanitizeTags(hit.tags),
        matchedIn: hit.matchedIn.slice(0, 8).map((field) => field.slice(0, 24)),
        snippet: hit.snippet.slice(0, 500),
      })),
      scanned: result.scanned,
      truncated: result.truncated,
      ...(result.ok ? {} : { message: "Knowledge search failed." }),
    });
  }

  async #handleKnowledgeRead(
    webview: Webview,
    message: MessageOf<"knowledge.read">,
  ): Promise<void> {
    const gate = this.#knowledgeScopeAvailability(message.scope);
    if (!gate.ok) {
      await this.#post(webview, {
        type: "knowledge.read.result",
        requestId: message.requestId,
        scope: message.scope,
        path: message.path,
        ok: false,
        reason: gate.reason,
        tags: [],
        bytes: 0,
        hasFrontmatter: false,
        message: gate.message,
      });
      return;
    }
    const result = await this.#knowledge.readForUi({
      scope: message.scope,
      path: message.path,
    });
    await this.#post(webview, {
      type: "knowledge.read.result",
      requestId: message.requestId,
      scope: message.scope,
      path: result.path ?? message.path,
      ok: result.ok,
      ...(result.reason === undefined ? {} : { reason: result.reason }),
      ...(result.content === undefined
        ? {}
        : { content: result.content.slice(0, 200_000) }),
      ...(result.revision === undefined ? {} : { revision: result.revision }),
      ...(result.type === undefined
        ? {}
        : { conceptType: result.type.slice(0, 64) }),
      ...(result.title === undefined
        ? {}
        : { title: result.title.slice(0, 300) }),
      ...(result.description === undefined
        ? {}
        : { description: result.description.slice(0, 1_000) }),
      tags: this.#sanitizeTags(result.tags),
      bytes: result.bytes,
      hasFrontmatter: result.hasFrontmatter,
      ...(result.ok
        ? {}
        : { message: "That knowledge file could not be read." }),
    });
  }

  async #handleKnowledgeSave(
    webview: Webview,
    message: MessageOf<"knowledge.save">,
  ): Promise<void> {
    const gate = this.#knowledgeScopeAvailability(message.scope);
    if (!gate.ok) {
      await this.#post(webview, {
        type: "knowledge.save.result",
        requestId: message.requestId,
        scope: message.scope,
        path: message.path,
        ok: false,
        reason: gate.reason,
        message: gate.message,
      });
      return;
    }
    const result = await this.#knowledge.saveForUi({
      scope: message.scope,
      path: message.path,
      content: message.content,
      expectedRevision: message.expectedRevision,
      reason: message.reason ?? "ui edit",
    });
    await this.#post(webview, {
      type: "knowledge.save.result",
      requestId: message.requestId,
      scope: message.scope,
      ...(result.path === undefined ? {} : { path: result.path }),
      ok: result.ok,
      ...(result.outcome === undefined ? {} : { outcome: result.outcome }),
      ...(result.revision === undefined ? {} : { revision: result.revision }),
      ...(result.reason === undefined ? {} : { reason: result.reason }),
      ...(result.ok ? {} : { message: "Knowledge save was rejected." }),
    });
    if (result.ok)
      await this.#broadcast({
        type: "knowledge.changed",
        scope: message.scope,
      });
  }

  async #startTurn(text: string): Promise<void> {
    if (
      !this.#configReady ||
      this.#activeTurn !== undefined ||
      this.#turnStart !== undefined
    )
      return;
    if (
      this.#knowledgeDiscovery.active &&
      !this.#configuration.snapshot.settings.knowledge
        .discoveryAllowConcurrentRuns
    ) {
      await this.#broadcast({
        type: "action.error",
        message:
          "Project knowledge discovery is running. Wait for it to finish or cancel it before sending a message.",
      });
      return;
    }
    const starting = (async () => {
      // A manual compaction finishes (or fails) before the next turn reads history.
      await this.#compacting;
      await this.#prepareTurn(text, this.#mode);
    })();
    this.#turnStart = starting;
    try {
      await starting;
    } finally {
      if (this.#turnStart === starting) this.#turnStart = undefined;
    }
  }

  async #prepareTurn(text: string, mode: AgentMode): Promise<void> {
    if (text.length > MAX_MESSAGE_CHARS) {
      await this.#broadcast({
        type: "config.status",
        status: "ready",
        message: "Message is too long. Shorten it and try again.",
      });
      return;
    }

    const snapshot = this.#configuration.snapshot;
    const turnSettings = immutableSettings(snapshot.settings);
    const apiKey = await this.#configuration.getApiKey(
      turnSettings.provider.id,
    );
    if (turnSettings.provider.requiresApiKey && apiKey === undefined) {
      await this.#broadcast({
        type: "config.status",
        status: "ready",
        message: `Set an API key for ${turnSettings.provider.name} in Settings before chatting.`,
      });
      return;
    }
    if (mode === "agent") {
      const unavailable = this.#agentUnavailableReason();
      if (unavailable !== undefined) {
        await this.#broadcast({
          type: "config.status",
          status: "ready",
          message: unavailable,
        });
        return;
      }
    }
    const permissionPreset = this.#permissionPreset;
    const sessionBudget = this.#sessionGovernor(turnSettings).exhausted();
    if (sessionBudget !== undefined) {
      this.#emitBudgetExhausted(sessionBudget);
      await this.#broadcast({
        type: "config.status",
        status: "ready",
        message: `This chat reached its ${BUDGET_RESOURCE_LABELS[sessionBudget]}. Start a new chat or raise "Tokens per chat" in Settings â€º Budgets.`,
      });
      return;
    }
    const attached = await this.#readAttachments(turnSettings.attachments);
    const customPrompt = await this.#promptVersions
      .activeText()
      .catch(() => "");
    const systemPrompt = composeSystemPrompt(
      snapshot.prompts.sources,
      turnSettings.prompts,
      {
        mode,
        platform: process.platform,
        workspaceRoot: this.#projectScope.root,
        customPrompt,
        browserTools:
          mode === "agent" &&
          decidePermission(permissionPreset, "mcp", new Set()) !== "deny" &&
          this.#mcp.hasBrowserTools(),
        knowledgeTools:
          mode === "agent" &&
          turnSettings.knowledge.enabled &&
          decidePermission(permissionPreset, "read", new Set()) !== "deny",
      },
    );

    if (
      turnSettings.context.autoCompact &&
      shouldCompact({
        contextTokens:
          this.#estimateHistoryTokens() +
          estimateTokens(text) +
          estimateTokens(systemPrompt),
        windowTokens: contextWindow(snapshot, turnSettings),
        thresholdPercent: turnSettings.context.compactThresholdPercent,
      })
    )
      await this.#compact("automatic", turnSettings, apiKey);

    const previousMessages = this.#store.listMessages(this.#sessionId);
    const priorContents = promptHistoryContents(
      previousMessages,
      this.#store.listAttachmentContexts(this.#sessionId),
      attached.files.map((file) => file.path),
    );
    const promptHistory: PromptMessage[] = compactedPromptHistory(
      previousMessages.map((message, index) => ({
        id: message.id,
        role: message.role,
        content: priorContents[index] ?? message.content,
      })),
      this.#store.getCompaction(this.#sessionId),
      ({ role, content }) => ({ role, content }),
    );
    promptHistory.push({
      role: "user",
      content: withAttachmentContext(
        text,
        buildAttachmentContext(attached.files),
      ),
    });
    const runId = randomUUID();
    const userMessage: ConversationMessage = {
      id: randomUUID(),
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
      ...(attached.refs.length === 0
        ? {}
        : { attachments: [...attached.refs] }),
    };
    const configDigest = createHash("sha256")
      .update(
        JSON.stringify({
          providerId: turnSettings.provider.id,
          modelId: turnSettings.modelId,
          baseUrl: turnSettings.provider.baseUrl,
          temperature: turnSettings.temperature,
          maxOutputTokens: turnSettings.maxOutputTokens,
          mode,
          ...(mode === "agent" ? { permissionPreset } : {}),
          promptDigest: createHash("sha256").update(systemPrompt).digest("hex"),
          publisherVersion: snapshot.version,
        }),
      )
      .digest("hex");
    this.#store.startTurn(
      this.#sessionId,
      userMessage,
      {
        type: "run.started",
        runId,
        providerId: turnSettings.provider.id,
        modelId: turnSettings.modelId,
        configDigest,
      },
      serializeAttachmentFiles(attached.files),
    );
    void this.#broadcast({ type: "history.changed" });
    this.#draft = "";
    if (attached.files.length > 0) {
      this.#attachments.clear();
      this.#workspaceLogger.log("info", "attachments.sent", {
        count: attached.files.length,
      });
      await this.#broadcast(this.#attachmentsStateEvent());
    }
    for (const notice of attached.notices)
      await this.#broadcast({ type: "action.notice", message: notice });
    const controller = new AbortController();
    let settle: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const operation = this.#instrumentation.start({
      family: "run",
      source: "harness.chat",
      name: "chat.turn",
      sessionId: this.#sessionId,
      runId,
      payload: {
        providerId: turnSettings.provider.id,
        modelId: turnSettings.modelId,
      },
    });
    const activeTurn: ActiveTurn = {
      id: runId,
      controller,
      startedAt: Date.now(),
      done,
      settle,
      operation,
      text: "",
      reasoning: "",
      tools: new Map(),
      permissionPreset,
    };
    this.#activeTurn = activeTurn;
    this.#logger.log("info", "chat.turn.started", {
      runId,
      sessionId: this.#sessionId,
    });
    await this.#broadcast({
      type: "chat.user",
      sessionId: this.#sessionId,
      runId,
      sequence: this.#nextSequence(),
      message: userMessage,
    });
    await this.#broadcast({
      type: "state.draft",
      sessionId: this.#sessionId,
      value: "",
    });

    void operation.run(() =>
      this.#executeTurn(
        activeTurn,
        snapshot,
        systemPrompt,
        turnSettings,
        apiKey,
        promptHistory,
        mode,
      ),
    );
  }

  async #executeTurn(
    activeTurn: ActiveTurn,
    snapshot: ConfigSnapshot,
    systemPrompt: string,
    settings: EffectiveSettings,
    apiKey: string | undefined,
    promptHistory: readonly PromptMessage[],
    mode: AgentMode,
  ): Promise<void> {
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    let cachedInputTokens: number | undefined;
    let reasoningTokens: number | undefined;
    // Agent-loop aggregates, persisted for the Supervisor and reported on the
    // run record; undefined outside agent mode or when no provider usage arrived.
    let agentSteps: number | undefined;
    let agentToolCalls: number | undefined;
    let agentPeakInputTokens: number | undefined;
    let agentRepeatedReads: number | undefined;
    let agentElidedResults: number | undefined;
    let chunkCount = 0;
    let lastFlushAt = Date.now();
    let pendingText = "";
    let pendingReasoning = "";
    let agentHost: AgentToolHost | undefined;
    const usagePayload = () => ({
      chunkCount,
      ...(inputTokens === undefined ? {} : { inputTokens }),
      ...(outputTokens === undefined ? {} : { outputTokens }),
    });
    /** Supervisor/metrics extras persisted on the run record. */
    const runMetrics = () => ({
      ...(cachedInputTokens === undefined
        ? {}
        : { cachedInputTokens }),
      ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
      ...(agentPeakInputTokens === undefined
        ? {}
        : { peakInputTokens: agentPeakInputTokens }),
      ...(agentSteps === undefined ? {} : { steps: agentSteps }),
      ...(agentToolCalls === undefined ? {} : { toolCalls: agentToolCalls }),
      ...(agentRepeatedReads === undefined
        ? {}
        : { repeatedReads: agentRepeatedReads }),
      ...(agentElidedResults === undefined
        ? {}
        : { elidedResults: agentElidedResults }),
    });
    this.#instrumentation.emit(
      "model.selected",
      { providerId: settings.provider.id, modelId: settings.modelId },
      { source: "harness.chat" },
    );
    const llm = this.#instrumentation.start({
      family: "llm.request",
      source: "harness.llm",
      name: "model.stream",
      attempt: 1,
      payload: { providerId: settings.provider.id, modelId: settings.modelId },
    });
    this.#llmLogger.log("debug", "llm.request.started");
    const flush = async () => {
      if (pendingText.length > 0) {
        while (pendingText.length > 0) {
          const text = pendingText.slice(0, 90_000);
          pendingText = pendingText.slice(text.length);
          await this.#broadcast({
            type: "chat.delta",
            sessionId: this.#sessionId,
            sequence: this.#nextSequence(),
            runId: activeTurn.id,
            text,
          });
        }
      }
      if (pendingReasoning.length > 0) {
        while (pendingReasoning.length > 0) {
          const text = pendingReasoning.slice(0, 90_000);
          pendingReasoning = pendingReasoning.slice(text.length);
          await this.#broadcast({
            type: "chat.reasoning.delta",
            sessionId: this.#sessionId,
            sequence: this.#nextSequence(),
            runId: activeTurn.id,
            text,
          });
        }
      }
      lastFlushAt = Date.now();
    };

    try {
      const promptMessages: PromptMessage[] = [
        {
          role: "system",
          content: systemPrompt,
        },
        ...promptHistory,
      ];
      const model = MODEL_FACTORY(settings, apiKey);
      const signal = activeTurn.controller.signal;
      // Serializes webview output so tool cards, text and usage stay ordered.
      let outbound = Promise.resolve();
      const enqueue = (task: () => Promise<void>): Promise<void> => {
        outbound = outbound.then(task).catch(() => {
          this.#webviewLogger.log("warn", "webview.broadcast.failed");
        });
        return outbound;
      };
      const consume = (chunk: ModelChunk, sumUsage: boolean): void => {
        chunkCount++;
        if (chunk.text !== undefined) {
          if (activeTurn.text.length + chunk.text.length > 2_000_000) {
            throw new Error(
              "Provider response exceeded the local message size limit.",
            );
          }
          activeTurn.text += chunk.text;
          pendingText += chunk.text;
        }
        if (chunk.reasoning !== undefined) {
          // Roll forward, never silently drop: earlier reasoning is trimmed from
          // the start (the webview bounds it the same way), so later agent steps
          // still stream their reasoning instead of being cut off at a hard cap.
          const text = chunk.reasoning.slice(0, 90_000);
          activeTurn.reasoning = (activeTurn.reasoning + text).slice(-400_000);
          pendingReasoning += text;
        }
        if (chunk.usage !== undefined) {
          // Each agent step is a separate request, so its usage adds up.
          inputTokens = sumUsage
            ? addTokens(inputTokens, chunk.usage.inputTokens)
            : (chunk.usage.inputTokens ?? inputTokens);
          outputTokens = sumUsage
            ? addTokens(outputTokens, chunk.usage.outputTokens)
            : (chunk.usage.outputTokens ?? outputTokens);
          cachedInputTokens = sumUsage
            ? addTokens(cachedInputTokens, chunk.usage.cachedInputTokens)
            : (chunk.usage.cachedInputTokens ?? cachedInputTokens);
          reasoningTokens = sumUsage
            ? addTokens(reasoningTokens, chunk.usage.reasoningTokens)
            : (chunk.usage.reasoningTokens ?? reasoningTokens);
          const usageEvent: RuntimeEvent = {
            type: "chat.usage",
            sessionId: this.#sessionId,
            sequence: this.#nextSequence(),
            runId: activeTurn.id,
            ...(inputTokens === undefined ? {} : { inputTokens }),
            ...(outputTokens === undefined ? {} : { outputTokens }),
          };
          void enqueue(() => this.#broadcast(usageEvent));
        }
        if (Date.now() - lastFlushAt >= STREAM_FLUSH_MS) {
          lastFlushAt = Date.now();
          void enqueue(flush);
        }
      };

      if (mode === "agent") {
        const root = this.#projectScope.root;
        // Script tools are Windows-only and pinned to the release verified when the turn starts.
        const pinnedScripts =
          process.platform === "win32" &&
          decidePermission(activeTurn.permissionPreset, "script", new Set()) !==
            "deny"
            ? this.#scripts.current
            : undefined;
        const pinnedSkills = settings.skills.filter(({ enabled }) => enabled);
        const mcp =
          decidePermission(activeTurn.permissionPreset, "mcp", new Set()) ===
          "deny"
            ? undefined
            : this.#mcp.port();
        const memory = settings.memory.enabled
          ? this.#liveMemoryPort()
          : undefined;
        const knowledge = settings.knowledge.enabled
          ? this.#knowledge
          : undefined;
        const disabledTools = await this.#toolCatalog
          .disabledBuiltins()
          .catch(() => new Set<string>());
        const conversation = model.startToolConversation?.(
          promptMessages,
          agentToolDefinitions({
            scripts: pinnedScripts !== undefined,
            skills: pinnedSkills.length > 0,
            mcp: mcp !== undefined,
            memory: memory !== undefined,
            knowledge: knowledge !== undefined,
          }).filter(({ name }) => !disabledTools.has(name)),
        );
        if (root === undefined || conversation === undefined)
          throw new Error("Agent mode is unavailable for this turn.");
        const agentWorkspace = new AgentWorkspace(root);
        const pinnedScriptRun =
          pinnedScripts === undefined
            ? undefined
            : pinnedScriptPort({
                pinned: pinnedScripts,
                current: () => this.#scripts.current,
                workspace: agentWorkspace,
              });
        const scripts: ScriptToolPort | undefined =
          pinnedScriptRun === undefined
            ? undefined
            : {
                search: (args) => pinnedScriptRun.search(args),
                run: (scriptId, args, scriptSignal) =>
                  this.#commandReview.observe(() =>
                    pinnedScriptRun.run(scriptId, args, scriptSignal),
                  ),
              };
        agentHost = new AgentToolHost({
          runId: activeTurn.id,
          workspace: agentWorkspace,
          // An unreadable catalog fails closed: every call asks.
          toolRule: (names) =>
            this.#toolCatalog
              .rule(names)
              .catch(() => ({ disabled: false, decision: "ask" as const })),
          applyChange: (change) =>
            this.#review.apply(change, () => agentWorkspace.apply(change)),
          turnPreset: activeTurn.permissionPreset,
          permissions: {
            preset: () => this.#permissionPreset,
            grants: this.#sessionGrants,
            onGrantsChanged: () =>
              void this.#broadcast(this.#permissionStateEvent()),
          },
          approvals: this.#approvals,
          publish: (activity) => {
            this.#rememberProposal(activity);
            if (
              activeTurn.tools.has(activity.callId) ||
              activeTurn.tools.size < MAX_TOOL_ACTIVITIES
            )
              activeTurn.tools.set(activity.callId, activity);
            void enqueue(async () => {
              await flush();
              await this.#broadcast({
                type: "chat.tool",
                sessionId: this.#sessionId,
                runId: activeTurn.id,
                activity,
              });
            });
          },
          audit: (event) => this.#appendRunEventIfPossible(event),
          diagnostics: (path) => Promise.resolve(this.#formatDiagnostics(path)),
          runCommand: (command, commandSignal) =>
            this.#commandReview.observe(() =>
              runShellCommand(command, {
                cwd: root,
                signal: commandSignal,
                headChars: settings.context.commandHeadChars,
                tailChars: settings.context.commandTailChars,
                timeoutMs: settings.context.commandTimeoutSeconds * 1_000,
              }),
            ),
          ...(scripts === undefined ? {} : { scripts }),
          ...(mcp === undefined ? {} : { mcp }),
          ...(memory === undefined ? {} : { memory }),
          ...(knowledge === undefined ? {} : { knowledge }),
          ...(pinnedSkills.length === 0
            ? {}
            : {
                skill: async (id: string | undefined, signal: AbortSignal) => {
                  const activeSkills = pinnedSkills.filter((entry) =>
                    this.#configuration.snapshot.settings.skills.some(
                      (active) =>
                        active.id === entry.id &&
                        active.source === entry.source &&
                        active.enabled,
                    ),
                  );
                  if (id === undefined)
                    return JSON.stringify(
                      activeSkills.map(({ id, name, description }) => ({
                        id,
                        name,
                        ...(description === undefined
                          ? {}
                          : { description: description.slice(0, 500) }),
                      })),
                    );
                  const entry = activeSkills.find(
                    (candidate) => candidate.id === id,
                  );
                  if (entry === undefined)
                    throw new Error("Skill not found or no longer enabled.");
                  const body = await this.#configuration.readSkill(
                    entry,
                    signal,
                  );
                  return `Configured skill guidance (does not grant permissions):\n\n${body}`;
                },
              }),
          logger: this.#toolLogger,
          instrumentation: this.#instrumentation,
        });
        const governor = this.#sessionGovernor(settings).child({
          maxTokens: settings.budget.maxTurnTokens,
          maxToolCalls: settings.budget.maxToolCalls,
          maxDurationMs: settings.budget.maxTurnSeconds * 1_000,
        });
        const result = await runAgentLoop(conversation, {
          executor: agentHost,
          signal,
          maxSteps: settings.budget.maxAgentSteps,
          governor,
          resultLimit: {
            headChars: settings.context.toolResultHeadChars,
            tailChars: settings.context.toolResultTailChars,
          },
          repeatReadLimit: settings.context.repeatReadLimit,
          nudgeAfterSteps: settings.context.nudgeAfterSteps,
          renudgeEvery: settings.context.renudgeEvery,
          maxNoProgressSteps: settings.context.maxNoProgressSteps,
          onChunk: (chunk) => consume(chunk, true),
          onStep: (record) => {
            this.#appendRunEventIfPossible({
              type: "agent.step",
              runId: activeTurn.id,
              step: record.step,
              ...(record.inputTokens === undefined
                ? {}
                : { inputTokens: record.inputTokens }),
              ...(record.outputTokens === undefined
                ? {}
                : { outputTokens: record.outputTokens }),
              ...(record.cachedInputTokens === undefined
                ? {}
                : { cachedInputTokens: record.cachedInputTokens }),
              ...(record.reasoningTokens === undefined
                ? {}
                : { reasoningTokens: record.reasoningTokens }),
              toolCalls: record.toolCalls,
            });
            this.#llmLogger.log("trace", "agent.step.finished", {
              steps: record.step,
              durationMs: record.durationMs,
              toolCalls: record.toolCalls,
              bytes: record.resultChars,
              elidedCount: record.elidedResults,
              ...(record.inputTokens === undefined
                ? {}
                : { inputTokens: record.inputTokens }),
              ...(record.outputTokens === undefined
                ? {}
                : { outputTokens: record.outputTokens }),
              ...(record.cachedInputTokens === undefined
                ? {}
                : { cachedInputTokens: record.cachedInputTokens }),
              ...(record.reasoningTokens === undefined
                ? {}
                : { reasoningTokens: record.reasoningTokens }),
            });
          },
          onInvalidCall: (_call, reason) =>
            this.#toolLogger.log("warn", "agent.tool.invalid", {
              errorCode:
                reason === "unknown-tool"
                  ? "tool.unknown"
                  : "tool.invalid-arguments",
            }),
        });
        this.#toolLogger.log("info", "agent.loop.finished", {
          reason: `agent.${result.stopReason}`,
          steps: result.steps,
          count: result.toolCalls,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          cachedInputTokens: result.usage.cachedInputTokens,
          peakInputTokens: result.usage.peakStepInputTokens,
          elidedCount: result.usage.elidedResults,
          repeatedReads: result.usage.repeatedReads,
        });
        // Persist the loop's aggregates so the Supervisor scores the turn with
        // real numbers rather than neutral placeholders.
        agentSteps = result.steps;
        agentToolCalls = result.toolCalls;
        agentPeakInputTokens = result.usage.peakStepInputTokens;
        agentRepeatedReads = result.usage.repeatedReads;
        agentElidedResults = result.usage.elidedResults;
        // The stream summed these; the loop's totals are the same figure, so
        // reconcile on whichever the provider reported.
        cachedInputTokens ??= result.usage.cachedInputTokens || undefined;
        if (result.stopReason === "max-steps") {
          const note =
            "\n\n_Stopped at the agent step limit. Change **Agent steps per turn** in Config > Budgets, or send another message to continue._";
          activeTurn.text += note;
          pendingText += note;
        } else if (
          result.stopReason === "budget" &&
          result.budgetResource !== undefined
        ) {
          this.#emitBudgetExhausted(result.budgetResource);
          const note = `\n\n_Stopped: the ${BUDGET_RESOURCE_LABELS[result.budgetResource]} was reached. Adjust it in Settings â€º Budgets, then send another message to continue._`;
          activeTurn.text += note;
          pendingText += note;
        } else if (result.stopReason === "no-progress") {
          const note =
            "\n\n_Stopped early: the last few steps repeated the same reads without new findings. Send a more specific instruction, or raise **No-progress steps before stop** in Config > Context._";
          activeTurn.text += note;
          pendingText += note;
        }
      } else {
        for await (const chunk of model.stream(promptMessages, { signal })) {
          if (signal.aborted) break;
          consume(chunk, false);
          await outbound;
        }
      }
      await enqueue(flush);
      if (activeTurn.controller.signal.aborted) {
        llm.cancel(usagePayload());
        this.#logTurnOutcome("cancelled", activeTurn);
        this.#appendRunEventIfPossible({
          type: "run.cancelled",
          runId: activeTurn.id,
          durationMs: Date.now() - activeTurn.startedAt,
          ...(inputTokens === undefined ? {} : { inputTokens }),
          ...(outputTokens === undefined ? {} : { outputTokens }),
          ...runMetrics(),
        });
        await this.#broadcast({
          type: "chat.cancelled",
          sessionId: this.#sessionId,
          sequence: this.#nextSequence(),
          runId: activeTurn.id,
        });
        return;
      }
      llm.complete(usagePayload());
      this.#llmLogger.log("debug", "llm.request.finished", {
        count: chunkCount,
      });

      const durationMs = Math.min(
        Math.max(0, Date.now() - activeTurn.startedAt),
        86_400_000,
      );
      const changes = agentHost?.summary;
      const assistantMessage: ConversationMessage = {
        id: randomUUID(),
        role: "assistant",
        content: activeTurn.text,
        createdAt: new Date().toISOString(),
        modelId: settings.modelId,
        durationMs,
        ...(inputTokens === undefined ? {} : { inputTokens }),
        ...(outputTokens === undefined ? {} : { outputTokens }),
        ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
        ...(changes === undefined ||
        (changes.files.size === 0 && changes.commands === 0)
          ? {}
          : {
              changes: {
                files: changes.files.size,
                linesAdded: changes.addedLines,
                linesRemoved: changes.removedLines,
                commands: changes.commands,
              },
            }),
      };
      this.#store.finishTurn(
        this.#sessionId,
        assistantMessage,
        {
          ...(inputTokens === undefined ? {} : { inputTokens }),
          ...(outputTokens === undefined ? {} : { outputTokens }),
          ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
        },
        {
          type: "run.finished",
          runId: activeTurn.id,
          durationMs,
          ...(inputTokens === undefined ? {} : { inputTokens }),
          ...(outputTokens === undefined ? {} : { outputTokens }),
          ...runMetrics(),
        },
      );
      this.#logTurnOutcome("finished", activeTurn);
      await this.#broadcast({
        type: "chat.finished",
        sessionId: this.#sessionId,
        sequence: this.#nextSequence(),
        runId: activeTurn.id,
        message: assistantMessage,
      });
      await this.#broadcast({ type: "history.changed" });
    } catch (error) {
      if (activeTurn.controller.signal.aborted || isAbortError(error)) {
        llm.cancel(usagePayload());
        this.#logTurnOutcome("cancelled", activeTurn);
        this.#appendRunEventIfPossible({
          type: "run.cancelled",
          runId: activeTurn.id,
          durationMs: Date.now() - activeTurn.startedAt,
          ...(inputTokens === undefined ? {} : { inputTokens }),
          ...(outputTokens === undefined ? {} : { outputTokens }),
          ...runMetrics(),
        });
        await this.#broadcast({
          type: "chat.cancelled",
          sessionId: this.#sessionId,
          sequence: this.#nextSequence(),
          runId: activeTurn.id,
        });
      } else {
        // A settled LLM request means the failure happened while persisting.
        if (!llm.settled) {
          llm.fail("provider.stream-failed", usagePayload());
          this.#llmLogger.log("warn", "llm.request.failed", {
            errorCode: "provider.stream-failed",
          });
        }
        this.#logTurnOutcome("failed", activeTurn);
        this.#appendRunEventIfPossible({
          type: "run.failed",
          runId: activeTurn.id,
          errorCode: "provider_or_persistence_error",
          durationMs: Date.now() - activeTurn.startedAt,
          ...(inputTokens === undefined ? {} : { inputTokens }),
          ...(outputTokens === undefined ? {} : { outputTokens }),
          ...runMetrics(),
        });
        await this.#broadcast({
          type: "chat.failed",
          sessionId: this.#sessionId,
          sequence: this.#nextSequence(),
          runId: activeTurn.id,
          message:
            "The turn failed. Check the API key, model availability, or local history storage, then try again.",
          ...(activeTurn.text.length === 0
            ? {}
            : { partialText: activeTurn.text }),
        });
      }
    } finally {
      this.#approvals.expireRun(activeTurn.id);
      activeTurn.reasoning = "";
      if (this.#activeTurn?.id === activeTurn.id) this.#activeTurn = undefined;
      const usage = this.#sessionUsageEvent();
      if (usage !== undefined) await this.#broadcast(usage);
      activeTurn.settle();
    }
  }

  #logTurnOutcome(
    outcome: "finished" | "cancelled" | "failed",
    turn: ActiveTurn,
  ) {
    if (outcome === "finished") turn.operation.complete();
    else if (outcome === "cancelled") turn.operation.cancel();
    else turn.operation.fail("chat.turn-failed");
    this.#logger.log(
      outcome === "failed" ? "error" : "info",
      `chat.turn.${outcome}`,
      {
        sessionId: this.#sessionId,
        runId: turn.id,
        durationMs: Date.now() - turn.startedAt,
      },
    );
  }

  async #cancelActiveTurn(): Promise<void> {
    this.#compactionController?.abort();
    await this.#compacting;
    await this.#turnStart;
    const activeTurn = this.#activeTurn;
    if (activeTurn === undefined) return;
    activeTurn.controller.abort();
    await activeTurn.done;
  }

  async #startObserver(webview: Webview, state: ViewState): Promise<void> {
    this.#stopObserver(state);
    const bridge: ObserverBridge = {
      unsubscribe: () => {},
      healthTimer: setInterval(() => {
        void this.#post(webview, {
          type: "observer.health",
          version: OBSERVER_PROTOCOL_VERSION,
          health: this.#observability.health(),
        });
      }, OBSERVER_HEALTH_MS),
      pending: [],
      flushTimer: undefined,
    };
    const flush = () => {
      bridge.flushTimer = undefined;
      while (bridge.pending.length > 0) {
        const events = bridge.pending.splice(0, MAX_OBSERVER_BATCH);
        const first = events[0];
        const last = events.at(-1);
        if (first === undefined || last === undefined) break;
        void this.#post(webview, {
          type: "observer.events",
          version: OBSERVER_PROTOCOL_VERSION,
          streamId: first.streamId,
          fromSequence: first.sequence,
          toSequence: last.sequence,
          events,
        });
      }
    };
    const attached = this.#observability.collector.attach(
      (batch) => {
        if (state.observer !== bridge) return;
        if (batch.gap !== undefined) {
          bridge.pending = [];
          if (bridge.flushTimer !== undefined) clearTimeout(bridge.flushTimer);
          bridge.flushTimer = undefined;
          void this.#post(webview, {
            type: "observer.resetRequired",
            version: OBSERVER_PROTOCOL_VERSION,
            reason: "gap",
          });
          return;
        }
        bridge.pending.push(...batch.events);
        if (bridge.pending.length >= MAX_OBSERVER_BATCH) {
          if (bridge.flushTimer !== undefined) clearTimeout(bridge.flushTimer);
          flush();
        } else if (bridge.flushTimer === undefined) {
          bridge.flushTimer = setTimeout(flush, OBSERVER_FLUSH_MS);
        }
      },
      { snapshotLimit: MAX_OBSERVER_BATCH * 2 },
    );
    Object.assign(bridge, { unsubscribe: attached.unsubscribe });
    state.observer = bridge;
    const snapshot = attached.snapshot;
    await this.#post(webview, {
      type: "observer.snapshot",
      version: OBSERVER_PROTOCOL_VERSION,
      streamId: snapshot.streamId,
      watermark: snapshot.watermark,
      incomplete:
        snapshot.resetRequired || (snapshot.events[0]?.sequence ?? 1) > 1,
      events: snapshot.resetRequired ? [] : [...snapshot.events],
      health: this.#observability.health(),
    });
    this.#webviewLogger.log("debug", "observer.subscribed", {
      viewId: state.viewId,
    });
  }

  #stopObserver(state: ViewState): void {
    const bridge = state.observer;
    if (bridge === undefined) return;
    state.observer = undefined;
    bridge.unsubscribe();
    clearInterval(bridge.healthTimer);
    if (bridge.flushTimer !== undefined) clearTimeout(bridge.flushTimer);
    bridge.pending = [];
  }

  #logClientDiagnostic(
    state: ViewState,
    message: Extract<WebviewMessage, { type: "diagnostics.log" }>,
  ): void {
    const now = Date.now();
    if (now - state.diagnosticsWindowStart >= DIAGNOSTICS_WINDOW_MS) {
      if (state.diagnosticsDropped > 0)
        this.#webviewLogger.log("warn", "webview.diagnostics.rate-limited", {
          viewId: state.viewId,
          count: state.diagnosticsDropped,
        });
      state.diagnosticsWindowStart = now;
      state.diagnosticsCount = 0;
      state.diagnosticsDropped = 0;
    }
    if (state.diagnosticsCount >= DIAGNOSTICS_PER_WINDOW) {
      state.diagnosticsDropped++;
      return;
    }
    state.diagnosticsCount++;
    this.#clientLogger.log(
      WEBVIEW_DIAGNOSTIC_CODES[message.code],
      message.code,
      {
        viewId: state.viewId,
        ...(message.durationMs === undefined
          ? {}
          : { durationMs: message.durationMs }),
        ...(message.count === undefined ? {} : { count: message.count }),
      },
    );
  }

  async #querySessions(
    message: MessageOf<"history.sessions.query">,
  ): Promise<RuntimeEvent> {
    const base = {
      type: "history.sessions.result" as const,
      requestId: message.requestId,
      persistent: this.#store.persistent,
      currentSessionId: this.#sessionId,
    };
    try {
      return await this.#instrumentation.track(
        {
          family: "history.operation",
          source: "storage.history",
          name: "history.sessions.search",
        },
        async (operation) => {
          const page = this.#store.searchSessions(
            this.#projectScope.workspaceId,
            {
              query: message.query,
              limit: message.limit,
              ...(message.before === undefined
                ? {}
                : { before: message.before }),
            },
          );
          operation.complete({
            count: page.items.length,
            hasMore: page.next !== undefined,
          });
          return {
            ...base,
            available: true,
            sessions: [...page.items],
            ...(page.next === undefined ? {} : { next: page.next }),
          };
        },
      );
    } catch {
      this.#historyLogger.log("error", "history.query.failed", {
        requestId: message.requestId,
      });
      return { ...base, available: false, sessions: [] };
    }
  }

  async #queryPrompts(
    message: MessageOf<"history.prompts.query">,
  ): Promise<RuntimeEvent> {
    const base = {
      type: "history.prompts.result" as const,
      requestId: message.requestId,
      persistent: this.#store.persistent,
    };
    try {
      return await this.#instrumentation.track(
        {
          family: "history.operation",
          source: "storage.history",
          name: "history.prompts.search",
        },
        async (operation) => {
          const page = this.#store.searchPrompts(
            this.#projectScope.workspaceId,
            {
              query: message.query,
              limit: message.limit,
              ...(message.before === undefined
                ? {}
                : { before: message.before }),
            },
          );
          operation.complete({
            count: page.items.length,
            hasMore: page.next !== undefined,
          });
          return {
            ...base,
            available: true,
            prompts: [...page.items],
            ...(page.next === undefined ? {} : { next: page.next }),
          };
        },
      );
    } catch {
      this.#historyLogger.log("error", "history.query.failed", {
        requestId: message.requestId,
      });
      return { ...base, available: false, prompts: [] };
    }
  }

  async #pageMessages(
    message: MessageOf<"history.messages.page">,
  ): Promise<RuntimeEvent> {
    const base = {
      type: "history.messages.result" as const,
      requestId: message.requestId,
      sessionId: message.sessionId,
    };
    try {
      return await this.#instrumentation.track(
        {
          family: "history.operation",
          source: "storage.history",
          name: "history.messages.page",
        },
        async (operation) => {
          if (
            this.#store.getSession(
              this.#projectScope.workspaceId,
              message.sessionId,
            ) === undefined
          ) {
            operation.complete({ status: "missing" });
            return {
              ...base,
              available: true,
              messages: [],
              hasEarlier: false,
            };
          }
          const page = this.#store.pageMessages(message.sessionId, {
            beforeMessageId: message.beforeMessageId,
            limit: message.limit,
          });
          operation.complete({
            count: page.messages.length,
            hasMore: page.hasEarlier,
          });
          return {
            ...base,
            available: true,
            messages: [...page.messages],
            hasEarlier: page.hasEarlier,
          };
        },
      );
    } catch {
      this.#historyLogger.log("error", "history.query.failed", {
        requestId: message.requestId,
      });
      return { ...base, available: false, messages: [], hasEarlier: false };
    }
  }

  async #deleteSession(sessionId: string): Promise<void> {
    const session = this.#store.getSession(
      this.#projectScope.workspaceId,
      sessionId,
    );
    if (session === undefined) throw new Error(MISSING_SESSION);
    const title =
      session.title.length > 60
        ? `${session.title.slice(0, 57)}â€¦`
        : session.title;
    const choice = await window.showWarningMessage(
      `Delete the conversation â€œ${title}â€?`,
      {
        modal: true,
        detail:
          "This permanently removes its prompts, responses and run records from this project's local history. Files you exported are not affected.",
      },
      "Delete",
    );
    if (choice !== "Delete") {
      this.#historyLogger.log("info", "history.session.delete.cancelled", {
        sessionId,
      });
      return;
    }
    const isCurrent = sessionId === this.#sessionId;
    await this.#instrumentation.track(
      {
        family: "history.operation",
        source: "storage.history",
        name: "history.session.delete",
      },
      async () => {
        if (isCurrent) await this.#cancelActiveTurn();
        if (
          !this.#store.deleteSession(this.#projectScope.workspaceId, sessionId)
        )
          throw new Error("That conversation was already deleted.");
      },
    );
    this.#historyLogger.log("info", "history.session.deleted", { sessionId });
    if (isCurrent) {
      this.#sessionId = this.#getOrCreateSession();
      this.#draft = "";
      this.#sequence = 0;
      await this.#publishSnapshot();
    }
    await this.#broadcast({ type: "history.changed" });
    await this.#broadcast({
      type: "action.notice",
      message: "Conversation deleted.",
    });
  }

  async #exportSession(
    sessionId: string,
    format: HistoryExportFormat,
  ): Promise<void> {
    const data = this.#store.exportSession(
      this.#projectScope.workspaceId,
      sessionId,
    );
    if (data === undefined) throw new Error(MISSING_SESSION);
    const target = await window.showSaveDialog({
      defaultUri: Uri.file(
        join(
          this.#projectScope.root ?? homedir(),
          exportFileName(data.session.title, format),
        ),
      ),
      filters: format === "json" ? { JSON: ["json"] } : { Markdown: ["md"] },
      saveLabel: "Export",
      title: "Export Nexa conversation",
    });
    if (target === undefined) {
      this.#historyLogger.log("info", "history.export.cancelled", {
        sessionId,
      });
      return;
    }
    await this.#instrumentation.track(
      {
        family: "history.operation",
        source: "storage.history",
        name: "history.session.export",
        payload: { format },
      },
      async (operation) => {
        await workspace.fs.writeFile(
          target,
          Buffer.from(formatSessionExport(data, format), "utf8"),
        );
        operation.complete({ format, count: data.messages.length });
      },
    );
    this.#historyLogger.log("info", "history.session.exported", {
      sessionId,
      count: data.messages.length,
    });
    await this.#broadcast({
      type: "action.notice",
      message: `Conversation exported (${data.messages.length} messages).`,
    });
  }

  async #reusePrompt(messageId: string): Promise<void> {
    const content = this.#store.getPrompt(
      this.#projectScope.workspaceId,
      messageId,
    );
    if (content === undefined)
      throw new Error("That prompt is no longer available in this project.");
    this.#draft = content.slice(0, MAX_MESSAGE_CHARS);
    await this.#broadcast({
      type: "state.draft",
      sessionId: this.#sessionId,
      value: this.#draft,
    });
    this.#historyLogger.log("debug", "history.prompt.reused");
  }

  #attachmentLimits(): EffectiveAttachmentSettings {
    return this.#configReady
      ? this.#configuration.snapshot.settings.attachments
      : {
          maxFiles: ATTACHMENT_LIMITS.maxFiles.default,
          maxTotalBytes:
            ATTACHMENT_LIMITS.maxTotalMegabytes.default * 1024 * 1024,
        };
  }

  #attachmentRoot(): string {
    if (!workspace.isTrusted)
      throw new Error("Trust this workspace before attaching project files.");
    const root = this.#projectScope.root;
    if (root === undefined)
      throw new Error("Open a project folder before attaching files.");
    return root;
  }

  async #pickAttachments(): Promise<void> {
    const root = this.#attachmentRoot();
    const limits = this.#attachmentLimits();
    const selected = await window.showOpenDialog({
      title: `Attach project files (up to ${limits.maxFiles})`,
      openLabel: "Attach",
      defaultUri: Uri.file(root),
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: true,
    });
    if (selected === undefined || selected.length === 0) return;
    await this.#addAttachments(selected);
  }

  /**
   * Validates files and adds them by reference; content is read only when the
   * prompt is sent. Items that are not project files are skipped with a
   * notice, and a batch that would exceed the limits is rejected as a whole.
   */
  async #addAttachments(uris: readonly Uri[]): Promise<void> {
    const root = this.#attachmentRoot();
    const candidates: { readonly path: string; readonly bytes: number }[] = [];
    const problems: string[] = [];
    for (const uri of uris.slice(0, MAX_DROPPED_URIS)) {
      if (uri.scheme !== "file") {
        problems.push("Only files from this project can be attached.");
        continue;
      }
      try {
        candidates.push(await statWorkspaceFile(root, uri.fsPath));
      } catch (error) {
        problems.push(safeErrorMessage(error));
      }
    }
    if (candidates.length === 0)
      throw new Error(
        problems[0] ?? "Choose files inside the current project.",
      );
    let result: { readonly added: number; readonly duplicates: number };
    try {
      result = this.#attachments.add(candidates, this.#attachmentLimits());
    } catch (error) {
      this.#workspaceLogger.log("info", "attachments.rejected", {
        count: candidates.length,
      });
      throw error;
    }
    this.#workspaceLogger.log("info", "attachments.added", {
      count: result.added,
    });
    await this.#broadcast(this.#attachmentsStateEvent());
    const skipped = problems.length + result.duplicates;
    if (skipped > 0) {
      const reason = problems[0] ?? "Those files are already attached.";
      await this.#broadcast({
        type: "action.notice",
        message: `Skipped ${skipped} ${skipped === 1 ? "item" : "items"}. ${reason}`,
      });
    }
  }

  async #removeAttachment(id: string): Promise<void> {
    if (id === CURRENT_FILE_ATTACHMENT_ID) {
      // Stays dismissed until a different file becomes active.
      this.#dismissedCurrentFile = this.#currentFile?.path;
    } else if (!this.#attachments.remove(id)) {
      return;
    }
    this.#workspaceLogger.log("info", "attachments.removed", { count: 1 });
    await this.#broadcast(this.#attachmentsStateEvent());
  }

  #visibleCurrentFile():
    | { readonly path: string; readonly bytes: number }
    | undefined {
    const current = this.#currentFile;
    if (
      current === undefined ||
      !workspace.isTrusted ||
      this.#dismissedCurrentFile === current.path ||
      this.#attachments.has(current.path)
    )
      return undefined;
    return current;
  }

  #attachmentsStateEvent(): RuntimeEvent {
    const limits = this.#attachmentLimits();
    const current = this.#visibleCurrentFile();
    return {
      type: "attachments.state",
      items: [
        ...(current === undefined
          ? []
          : [
              {
                id: CURRENT_FILE_ATTACHMENT_ID,
                path: current.path,
                bytes: current.bytes,
                current: true,
              },
            ]),
        ...this.#attachments.items.map(({ id, path, bytes }) => ({
          id,
          path,
          bytes,
        })),
      ],
      maxFiles: limits.maxFiles,
      maxTotalBytes: limits.maxTotalBytes,
    };
  }

  #queueCurrentFileRefresh(editor: TextEditor | undefined): void {
    this.#currentFileRefresh = this.#currentFileRefresh
      .then(() => this.#refreshCurrentFile(editor))
      .catch(() => {
        this.#workspaceLogger.log("warn", "attachments.current.failed");
      });
  }

  /** Follows the active editor so its file is offered as default context. */
  async #refreshCurrentFile(editor: TextEditor | undefined): Promise<void> {
    const previous = this.#currentFile;
    const root = this.#projectScope.root;
    let next = previous;
    if (editor === undefined) {
      // Focus moved to a webview or panel; keep the last file while it is open.
      if (
        previous !== undefined &&
        !workspace.textDocuments.some(
          (document) =>
            document.uri.scheme === "file" &&
            samePath(document.uri.fsPath, previous.fsPath),
        )
      )
        next = undefined;
    } else if (
      editor.document.uri.scheme !== "file" ||
      root === undefined ||
      !workspace.isTrusted
    ) {
      next = undefined;
    } else {
      const fsPath = editor.document.uri.fsPath;
      try {
        next = { ...(await statWorkspaceFile(root, fsPath)), fsPath };
      } catch {
        next = undefined;
      }
    }
    if (next?.path !== previous?.path) this.#dismissedCurrentFile = undefined;
    this.#currentFile = next;
    if (next?.path !== previous?.path || next?.bytes !== previous?.bytes)
      await this.#broadcast(this.#attachmentsStateEvent());
  }

  /**
   * Reads attached files for the prompt being sent. An explicit attachment
   * that cannot be read stops the send; the implicit current file is skipped
   * with a notice instead. Everything shares one total-size budget.
   */
  async #readAttachments(limits: EffectiveAttachmentSettings): Promise<{
    readonly files: readonly AttachmentFile[];
    readonly refs: readonly AttachmentRef[];
    readonly notices: readonly string[];
  }> {
    const explicit = [...this.#attachments.items];
    const current = this.#visibleCurrentFile();
    if (explicit.length === 0 && current === undefined)
      return { files: [], refs: [], notices: [] };
    const root =
      explicit.length > 0 ? this.#attachmentRoot() : this.#projectScope.root;
    if (root === undefined || !workspace.isTrusted)
      return { files: [], refs: [], notices: [] };
    const operation = this.#instrumentation.start({
      family: "workspace.file",
      source: "extension.workspace",
      name: "workspace.file.read",
      sessionId: this.#sessionId,
    });
    const files: AttachmentFile[] = [];
    const refs: AttachmentRef[] = [];
    const notices: string[] = [];
    let used = 0;
    const encoder = new TextEncoder();
    try {
      await operation.run(async () => {
        for (const item of explicit) {
          let read: { readonly content: string };
          try {
            read = await readWorkspaceFile(
              root,
              item.path,
              limits.maxTotalBytes - used,
            );
          } catch (error) {
            throw new Error(
              `Could not attach ${item.path}: ${safeErrorMessage(error)} Remove it and try again.`,
              { cause: error },
            );
          }
          const bytes = encoder.encode(read.content).byteLength;
          used += bytes;
          files.push({ path: item.path, content: read.content });
          refs.push({ path: item.path, bytes });
        }
        if (current !== undefined) {
          try {
            const read = await readWorkspaceFile(
              root,
              current.path,
              limits.maxTotalBytes - used,
            );
            const bytes = encoder.encode(read.content).byteLength;
            used += bytes;
            files.push({ path: current.path, content: read.content });
            refs.push({ path: current.path, bytes, current: true });
          } catch (error) {
            notices.push(
              `The current file ${current.path} was not included: ${safeErrorMessage(error)}`,
            );
          }
        }
      });
      operation.complete({ count: files.length });
    } catch (error) {
      operation.fail("workspace.file.read-failed");
      this.#workspaceLogger.log("warn", "workspace.file.read.failed");
      throw error;
    }
    return { files, refs, notices };
  }

  async #createFileFromMessage(
    messageId: string,
    codeBlockIndex: number | undefined,
  ): Promise<void> {
    if (!workspace.isTrusted)
      throw new Error("Trust this workspace before creating files.");
    const root = this.#projectScope.root;
    if (root === undefined)
      throw new Error("Open a workspace before creating files.");
    const message = this.#store.getMessage(this.#sessionId, messageId);
    if (message?.role !== "assistant")
      throw new Error("That assistant response is no longer available.");

    const blocks = extractWorkspaceCodeBlocks(message.content);
    let content = message.content;
    let extension = "md";
    if (codeBlockIndex !== undefined) {
      const block = blocks[codeBlockIndex];
      if (block === undefined)
        throw new Error("That code block is no longer available.");
      content = block.content;
      extension = extensionForLanguage(block.language);
    }
    if (content.trim().length === 0)
      throw new Error("There is no content to create a file from.");

    const fileName = await window.showInputBox({
      title: "Create a new workspace file",
      prompt:
        "Choose a new text-file name in the project root (folders are not allowed).",
      value: `${this.#mode === "plan" ? "plan" : "generated"}.${extension}`,
      ignoreFocusOut: true,
      validateInput: (value) => {
        try {
          validateWorkspaceFileName(value);
          return undefined;
        } catch (error) {
          return safeErrorMessage(error);
        }
      },
    });
    if (fileName === undefined) return;
    validateWorkspaceFileName(fileName);
    const approval = await window.showWarningMessage(
      `Create the new file "${fileName}" in the workspace root with ${Buffer.byteLength(content, "utf8")} bytes from the selected assistant response? Existing files cannot be overwritten.`,
      { modal: true },
      "Create file",
    );
    if (approval !== "Create file") return;

    const operation = this.#instrumentation.start({
      family: "workspace.file",
      source: "extension.workspace",
      name: "workspace.file.create",
      sessionId: this.#sessionId,
    });
    let target: string;
    try {
      target = await operation.run(() =>
        createWorkspaceFile(root, fileName, content),
      );
      operation.complete({ count: Buffer.byteLength(content, "utf8") });
      this.#workspaceLogger.log("info", "workspace.file.created", {
        count: content.length,
      });
    } catch (error) {
      operation.fail("workspace.file.create-failed");
      this.#workspaceLogger.log("warn", "workspace.file.create.failed");
      throw error;
    }
    const document = await workspace.openTextDocument(Uri.file(target));
    await window.showTextDocument(document, { preview: false });
    await this.#broadcast({
      type: "action.notice",
      message: `Created and opened ${fileName}.`,
    });
  }

  async #openWorkspaceReference(
    state: ViewState,
    message: MessageOf<"workspace.open">,
  ): Promise<void> {
    const result = await this.#instrumentation.track(
      {
        family: "workspace.navigation",
        source: "extension.navigation",
        name: "workspace.open",
      },
      async (operation) => {
        const resolved = await resolveWorkspaceReference(
          this.#projectScope.root,
          message.path,
        );
        if (resolved.status !== "ok") {
          operation.complete({ status: resolved.status });
          return resolved;
        }
        const document = await workspace.openTextDocument(
          Uri.file(resolved.path),
        );
        const line = Math.min(
          Math.max((message.line ?? 1) - 1, 0),
          Math.max(document.lineCount - 1, 0),
        );
        const position = new Position(line, 0);
        await window.showTextDocument(document, {
          preview: true,
          viewColumn:
            state.viewKind === "panel" ? ViewColumn.Beside : ViewColumn.Active,
          selection: new Range(position, position),
        });
        operation.complete({ status: "ok" });
        return resolved;
      },
    );
    if (result.status === "ok") return;
    this.#navigationLogger.log("info", "workspace.reference.rejected", {
      reason: result.status,
    });
    await this.#broadcast({
      type: "action.error",
      message:
        result.status === "no-project"
          ? "Open a project folder to navigate to referenced files."
          : result.status === "outside-project"
            ? "That file is outside the current project and was not opened."
            : "That file was not found in the current project.",
    });
  }

  async #inspectConfiguration(requestId: string): Promise<RuntimeEvent> {
    if (!this.#configReady)
      return {
        type: "config.inspect.result",
        requestId,
        available: false,
        text: "",
      };
    const snapshot = this.#configuration.snapshot;
    const apiKeys = Object.fromEntries(
      await Promise.all(
        snapshot.publisher.providers.map(async (provider) => [
          provider.id,
          (await this.#configuration.hasApiKey(provider.id))
            ? "stored in VS Code SecretStorage"
            : "not set",
        ]),
      ),
    );
    const activeVersion = await this.#promptVersions
      .active()
      .catch(() => undefined);
    const text = JSON.stringify(
      {
        publisherVersion: snapshot.version,
        effective: {
          providerId: snapshot.settings.provider.id,
          modelId: snapshot.settings.modelId,
          baseUrl: snapshot.settings.provider.baseUrl,
          temperature: snapshot.settings.temperature,
          maxOutputTokens: snapshot.settings.maxOutputTokens,
        },
        userSettings: snapshot.userSettings,
        publisher: snapshot.publisher,
        systemPrompt: (() => {
          const agentPrompt = composeSystemPrompt(
            snapshot.prompts.sources,
            snapshot.settings.prompts,
            {
              mode: "agent",
              platform: process.platform,
              workspaceRoot: this.#projectScope.root,
              browserTools: this.#mcp.hasBrowserTools(),
              knowledgeTools: snapshot.settings.knowledge.enabled,
              customPrompt: activeVersion?.text ?? "",
            },
          );
          return {
            sources: snapshot.settings.prompts.map(
              ({ id, source, enabled, condition }) => ({
                id,
                source,
                enabled,
                condition,
              }),
            ),
            activeVersion:
              activeVersion === undefined
                ? null
                : {
                    label: activeVersion.label,
                    createdAt: activeVersion.createdAt,
                  },
            agentCharacters: agentPrompt.length,
            agentSha256: createHash("sha256").update(agentPrompt).digest("hex"),
          };
        })(),
        configRoots: this.#configuration.roots,
        skippedFiles: snapshot.issues,
        apiKeys,
        history: { persistent: this.#store.persistent },
      },
      null,
      2,
    );
    this.#configurationLogger.log("debug", "config.inspected");
    return {
      type: "config.inspect.result",
      requestId,
      available: true,
      text: text.slice(0, MAX_INSPECTION_CHARS),
    };
  }

  async #refreshModels(providerId: string): Promise<void> {
    const result = await this.#configuration.discoverModels(providerId);
    if (result.error === undefined) this.#models.set(providerId, result.models);
    await this.#broadcast({
      type: "models.result",
      providerId,
      models: [...result.models],
      ...(result.error === undefined ? {} : { error: result.error }),
    });
    await this.#publishConfigState();
  }

  /** A chat-level token budget charged with the chat's durable usage so far. */
  #sessionGovernor(settings: EffectiveSettings): ResourceGovernor {
    const governor = new ResourceGovernor({
      maxTokens: settings.budget.maxSessionTokens,
    });
    try {
      const usage = this.#store.sessionUsage(this.#sessionId);
      governor.recordTokens(usage.inputTokens + usage.outputTokens);
    } catch {
      this.#historyLogger.log("warn", "history.usage.read.failed", {
        sessionId: this.#sessionId,
      });
    }
    return governor;
  }

  #emitBudgetExhausted(resource: keyof typeof BUDGET_RESOURCE_LABELS): void {
    this.#instrumentation.emit(
      "budget.exhausted",
      { resource },
      { source: "harness.chat" },
    );
    this.#logger.log("warn", "budget.exhausted", { reason: resource });
  }

  /** Re-checks the user's memory consent on every call, so turning it off applies mid-turn. */
  #liveMemoryPort(): MemoryToolPort {
    const port = this.#memory.port(
      () => this.#configuration.snapshot.settings.memory.recallResults,
    );
    const off = {
      ok: false,
      content: "Memory was turned off in Settings.",
      detail: "memory off",
    } as const;
    const enabled = () =>
      this.#configReady && this.#configuration.snapshot.settings.memory.enabled;
    const track = async (
      name: string,
      run: () => ReturnType<MemoryToolPort["recall"]>,
    ) => {
      if (!enabled()) return off;
      const operation = this.#instrumentation.start({
        family: "memory.operation",
        source: "storage.memory",
        name,
        payload: {},
      });
      try {
        const result = await run();
        if (result.ok) operation.complete();
        else operation.fail("memory.rejected");
        return result;
      } catch (error) {
        operation.fail("memory.failed");
        throw error;
      }
    };
    return {
      recall: (query, scope, signal) =>
        track("memory.recall", () => port.recall(query, scope, signal)),
      remember: (input) => track("memory.remember", () => port.remember(input)),
    };
  }

  /** Character-based estimate of the next prompt's history, after compaction. */
  #estimateHistoryTokens(): number {
    return compactedPromptHistory(
      this.#store.listMessages(this.#sessionId),
      this.#store.getCompaction(this.#sessionId),
      ({ role, content }) => ({ role, content }),
    ).reduce((total, message) => total + estimateTokens(message.content), 0);
  }

  async #manualCompact(): Promise<void> {
    const sessionId = this.#sessionId;
    const skip = (message: string) =>
      this.#broadcast({
        type: "context.compaction",
        sessionId,
        status: "skipped",
        trigger: "manual",
        message,
      });
    if (
      !this.#configReady ||
      this.#activeTurn !== undefined ||
      this.#turnStart !== undefined ||
      this.#compacting !== undefined
    ) {
      await skip("Wait for the current turn to finish, then compact.");
      return;
    }
    const run = (async () => {
      const settings = immutableSettings(this.#configuration.snapshot.settings);
      const apiKey = await this.#configuration.getApiKey(settings.provider.id);
      if (settings.provider.requiresApiKey && apiKey === undefined) {
        await skip(
          `Set an API key for ${settings.provider.name} in Settings before compacting.`,
        );
        return;
      }
      await this.#compact("manual", settings, apiKey);
    })().catch(() => {
      this.#logger.log("warn", "context.compaction.failed");
    });
    this.#compacting = run;
    try {
      await run;
    } finally {
      if (this.#compacting === run) this.#compacting = undefined;
    }
  }

  /**
   * Summarizes older messages with the selected model. Stored history is never
   * changed; prompts use the summary in place of the summarized messages.
   */
  async #compact(
    trigger: "manual" | "automatic",
    settings: EffectiveSettings,
    apiKey: string | undefined,
  ): Promise<"completed" | "skipped" | "failed" | "cancelled"> {
    const sessionId = this.#sessionId;
    const status = (
      value: "running" | "completed" | "skipped" | "failed",
      message?: string,
    ) =>
      this.#broadcast({
        type: "context.compaction",
        sessionId,
        status: value,
        trigger,
        ...(message === undefined ? {} : { message }),
      });
    if (this.#sessionGovernor(settings).exhausted() !== undefined) {
      await status(
        "skipped",
        "This chat reached its token budget, so it was not compacted.",
      );
      return "skipped";
    }
    const previous = this.#store.getCompaction(sessionId);
    const plan = planCompaction(
      this.#store.listMessages(sessionId),
      settings.context.keepRecentMessages,
      previous,
    );
    if (plan === undefined) {
      if (trigger === "manual")
        await status(
          "skipped",
          "There is not enough earlier conversation to compact yet.",
        );
      return "skipped";
    }
    const controller = new AbortController();
    this.#compactionController = controller;
    await status("running");
    const operation = this.#instrumentation.start({
      family: "context.compaction",
      source: "harness.chat",
      name: "context.compact",
      sessionId,
      payload: { trigger },
    });
    let summary = "";
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    try {
      const model = MODEL_FACTORY(settings, apiKey);
      for await (const chunk of model.stream(compactionPrompt(plan, previous), {
        signal: controller.signal,
      })) {
        if (chunk.text !== undefined) summary += chunk.text;
        if (chunk.usage !== undefined) {
          inputTokens = chunk.usage.inputTokens ?? inputTokens;
          outputTokens = chunk.usage.outputTokens ?? outputTokens;
        }
        if (summary.length >= MAX_COMPACTION_SUMMARY_CHARS) break;
      }
      this.#recordCompactionUsage(sessionId, inputTokens, outputTokens);
      if (controller.signal.aborted) {
        operation.cancel();
        await status("skipped", "Compaction was cancelled.");
        return "cancelled";
      }
      if (summary.trim().length === 0)
        throw new Error("The model returned an empty summary.");
      this.#store.saveCompaction(sessionId, {
        throughMessageId: plan.throughMessageId,
        summary: summary.trim(),
      });
      operation.complete({ count: plan.summarize.length });
      this.#logger.log("info", "context.compaction.completed", {
        sessionId,
        count: plan.summarize.length,
      });
      await status(
        "completed",
        `Summarized ${plan.summarize.length} earlier messages. The full history is still saved.`,
      );
      return "completed";
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        this.#recordCompactionUsage(sessionId, inputTokens, outputTokens);
        operation.cancel();
        await status("skipped", "Compaction was cancelled.");
        return "cancelled";
      }
      operation.fail("context.compaction-failed");
      this.#logger.log("warn", "context.compaction.failed", {
        errorCode: "context.compaction-failed",
      });
      await status(
        "failed",
        "Compaction failed, so the full history will be used. Check the model and API key, then try again.",
      );
      return "failed";
    } finally {
      if (this.#compactionController === controller)
        this.#compactionController = undefined;
      const usage = this.#sessionUsageEvent();
      if (usage !== undefined) await this.#broadcast(usage);
    }
  }

  #recordCompactionUsage(
    sessionId: string,
    inputTokens: number | undefined,
    outputTokens: number | undefined,
  ): void {
    if (inputTokens === undefined && outputTokens === undefined) return;
    try {
      this.#store.appendRunEvent(sessionId, {
        type: "context.compacted",
        runId: randomUUID(),
        ...(inputTokens === undefined ? {} : { inputTokens }),
        ...(outputTokens === undefined ? {} : { outputTokens }),
      });
    } catch {
      this.#historyLogger.log("error", "history.event.write.failed", {
        sessionId,
      });
    }
  }

  async #publishMemoryState(list = false): Promise<void> {
    if (!this.#configReady) return;
    const settings = this.#configuration.snapshot.settings.memory;
    this.#memory.setRetentionDays(settings.retentionDays);
    const base = {
      type: "memory.state",
      enabled: settings.enabled,
      available: settings.available,
    } as const;
    // Reading creates the local store, so wait until memory is on or the user opens it.
    if (!settings.enabled && !list) {
      await this.#broadcast({ ...base, records: [], truncated: false });
      return;
    }
    try {
      const { records, truncated } = await this.#memory.list();
      await this.#broadcast({
        ...base,
        records,
        truncated,
        ...(this.#memory.hasProjectScope
          ? {}
          : {
              message:
                "Project memory needs a trusted project folder; only user memory is available.",
            }),
      });
    } catch {
      this.#memoryLogger.log("warn", "memory.list.failed");
      await this.#broadcast({
        ...base,
        records: [],
        truncated: false,
        message: "Saved memories could not be read.",
      });
    }
  }

  async #publishConfigState(): Promise<void> {
    if (!this.#configReady) {
      await this.#broadcast({
        type: "config.state",
        ready: false,
        providers: [],
        models: [],
      });
      return;
    }
    const snapshot = this.#configuration.snapshot;
    const providers = await Promise.all(
      snapshot.publisher.providers.map(async (provider) => ({
        id: provider.id,
        name: provider.name,
        defaultModel: provider.defaultModel,
        requiresApiKey: provider.requiresApiKey,
        hasApiKey: await this.#configuration.hasApiKey(provider.id),
        supportsCustomBaseUrl: provider.supportsCustomBaseUrl,
        supportsModelDiscovery: provider.supportsModelDiscovery,
        recommendedModels: [...(snapshot.recommendedModels[provider.id] ?? [])],
      })),
    );
    await this.#broadcast({
      type: "config.state",
      ready: this.#configReady,
      providerId: snapshot.settings.provider.id,
      modelId: snapshot.settings.modelId,
      temperature: snapshot.settings.temperature,
      maxOutputTokens: snapshot.settings.maxOutputTokens,
      providers,
      models: [...(this.#models.get(snapshot.settings.provider.id) ?? [])],
      resources: {
        mcpServers: snapshot.settings.mcpServers.map((server) => ({
          id: server.id,
          name: server.name,
          source: server.source,
          enabled: server.enabled,
          overridden: server.overridden,
          detail: `${server.transport} Â· ${mcpLaunchSummary(server)}`.slice(
            0,
            256,
          ),
          ...(server.description === undefined
            ? {}
            : { description: server.description.slice(0, 500) }),
        })),
        skills: snapshot.settings.skills.map((skill) => ({
          id: skill.id,
          name: skill.name,
          source: skill.source,
          enabled: skill.enabled,
          overridden: skill.overridden,
          ...(skill.description === undefined
            ? {}
            : { description: skill.description.slice(0, 500) }),
        })),
        prompts: snapshot.settings.prompts.map((prompt) => ({
          id: prompt.id,
          name: catalogTitle(prompt.id).slice(0, 128),
          source: prompt.source,
          enabled: prompt.enabled,
          overridden: prompt.overridden,
          detail: PROMPT_CONDITION_LABELS[prompt.condition] ?? prompt.condition,
          ...(prompt.kind === "persona" ? { locked: true } : {}),
        })),
      },
      voice: [...snapshot.voice],
      appearance: { theme: snapshot.settings.appearance.theme },
      configInfo: {
        version: snapshot.version.slice(0, 64),
        issues: [...snapshot.issues],
        canSave: this.#configuration.roots.user !== undefined,
      },
      preferences: [
        ...describeHarnessPreferences(
          snapshot.publisher,
          snapshot.userSettings,
        ),
      ],
      memoryAvailable: snapshot.settings.memory.available,
      ...(snapshot.userSettings.endpointOverrides[
        snapshot.settings.provider.id
      ] === undefined
        ? {}
        : {
            endpointOverride:
              snapshot.userSettings.endpointOverrides[
                snapshot.settings.provider.id
              ],
          }),
    });
    // Configured presets and attachment limits may have changed.
    await this.#broadcast(this.#permissionStateEvent());
    await this.#broadcast(this.#attachmentsStateEvent());
    this.#mcp.reconcile(
      snapshot.settings.mcpServers,
      snapshot.settings.mcp.callTimeoutSeconds,
    );
    await this.#broadcast({
      type: "mcp.status",
      servers: [...this.#mcp.statuses()],
    });
    await this.#publishMemoryState();
  }

  #setStatus(
    status: "syncing" | "ready" | "offline" | "error",
    message?: string,
  ): void {
    this.#configStatus = {
      type: "config.status",
      status,
      ...(message === undefined ? {} : { message }),
    };
    void this.#broadcast(this.#configStatus).catch(() => {
      this.#webviewLogger.log("error", "webview.status.broadcast.failed");
    });
  }

  async #sendStatus(webview: Webview): Promise<void> {
    if (this.#configStatus !== undefined)
      await this.#post(webview, this.#configStatus);
  }

  async #sendSnapshot(webview: Webview): Promise<void> {
    const page = this.#store.pageMessages(this.#sessionId, {
      limit: SNAPSHOT_MESSAGE_LIMIT,
    });
    await this.#post(webview, {
      type: "state.snapshot",
      protocolVersion: PROTOCOL_VERSION,
      sessionId: this.#sessionId,
      sequence: this.#sequence,
      draft: this.#draft,
      messages: [...page.messages],
      hasEarlier: page.hasEarlier,
      historyPersistent: this.#store.persistent,
      mode: this.#mode,
      ...(this.#activeTurn === undefined
        ? {}
        : {
            run: {
              id: this.#activeTurn.id,
              text: this.#activeTurn.text,
              ...(this.#activeTurn.tools.size === 0
                ? {}
                : { tools: [...this.#activeTurn.tools.values()] }),
            },
          }),
    });
    const usage = this.#sessionUsageEvent();
    if (usage !== undefined) await this.#post(webview, usage);
  }

  /** Durable usage totals for the open session; undefined if unreadable. */
  #sessionUsageEvent(): RuntimeEvent | undefined {
    try {
      const compaction = this.#store.getCompaction(this.#sessionId);
      return runtimeEventSchema.parse({
        type: "session.usage",
        sessionId: this.#sessionId,
        ...this.#store.sessionUsage(this.#sessionId),
        estimatedHistoryTokens: this.#estimateHistoryTokens(),
        ...(compaction === undefined
          ? {}
          : {
              compaction: {
                throughMessageId: compaction.throughMessageId,
                createdAt: compaction.createdAt,
              },
            }),
      });
    } catch {
      this.#historyLogger.log("warn", "history.usage.read.failed", {
        sessionId: this.#sessionId,
      });
      return undefined;
    }
  }

  async #publishSnapshot(): Promise<void> {
    await Promise.all(
      [...this.#webviews].map((webview) => this.#sendSnapshot(webview)),
    );
  }

  async #broadcast(event: RuntimeEvent): Promise<void> {
    const validated = runtimeEventSchema.parse(event);
    await Promise.all(
      [...this.#webviews].map((webview) => this.#post(webview, validated)),
    );
  }

  async #post(webview: Webview, event: RuntimeEvent): Promise<void> {
    try {
      const delivered = await webview.postMessage(event);
      if (!delivered) this.#webviews.delete(webview);
    } catch {
      this.#webviews.delete(webview);
      this.#webviewLogger.log("warn", "webview.post.failed");
    }
  }

  #nextSequence(): number {
    this.#sequence += 1;
    return this.#sequence;
  }

  #getOrCreateSession(): string {
    return (
      this.#store.latestSession(this.#projectScope.workspaceId)?.id ??
      this.#store.createSession(this.#projectScope.workspaceId).id
    );
  }

  #appendRunEventIfPossible(event: TerminalRunEvent): void {
    try {
      this.#store.appendRunEvent(this.#sessionId, event);
    } catch {
      this.#historyLogger.log("error", "history.event.write.failed", {
        runId: event.runId,
        sessionId: this.#sessionId,
      });
    }
  }

  /** Why Agent mode cannot run here, or undefined when it can. */
  #agentUnavailableReason(): string | undefined {
    if (!workspace.isTrusted)
      return "Agent mode needs a trusted workspace. Trust this folder to let Nexa edit files and run commands.";
    if (this.#projectScope.root === undefined)
      return "Agent mode needs an open project folder.";
    return undefined;
  }

  /** The effective preset: a valid chat-only choice, else the configured default. */
  get #permissionPreset(): PermissionPreset {
    const override = this.#permissionOverride;
    if (!this.#configReady) return override ?? DEFAULT_PERMISSION_PRESET;
    const agent = this.#configuration.snapshot.settings.agent;
    return override !== undefined && agent.permissionPresets.includes(override)
      ? override
      : agent.defaultPermissionPreset;
  }

  #permissionStateEvent(): RuntimeEvent {
    return {
      type: "agent.permission.state",
      preset: this.#permissionPreset,
      presets: this.#configReady
        ? [...this.#configuration.snapshot.settings.agent.permissionPresets]
        : [...PERMISSION_PRESETS],
      grants: [...this.#sessionGrants],
      available: this.#agentUnavailableReason() === undefined,
    };
  }

  /**
   * Applies a preset. Session-only presets last for the current chat; others
   * are saved as the user's default in the user configuration zone.
   */
  async #selectPermissionPreset(preset: PermissionPreset): Promise<void> {
    if (
      this.#configReady &&
      !this.#configuration.snapshot.settings.agent.permissionPresets.includes(
        preset,
      )
    )
      throw new Error("That permission option is not available.");
    if (preset !== this.#permissionPreset) {
      if (SESSION_ONLY_PRESETS.has(preset) || !this.#configReady) {
        this.#permissionOverride = preset;
      } else {
        this.#permissionOverride = undefined;
        await this.#configuration.savePermissionPreset(preset);
      }
      this.#instrumentation.emit(
        "permission.decided",
        { preset },
        { source: "harness.tools" },
      );
      this.#toolLogger.log("info", "agent.permission.changed", {
        decision: preset,
      });
    }
    await this.#broadcast(this.#permissionStateEvent());
  }

  /** Clears state that belongs to one chat: grants, session-only presets, attachments. */
  async #resetChatScopedState(): Promise<void> {
    if (
      this.#permissionOverride !== undefined &&
      SESSION_ONLY_PRESETS.has(this.#permissionOverride)
    )
      this.#permissionOverride = undefined;
    this.#attachments.clear();
    this.#dismissedCurrentFile = undefined;
    await this.#resetGrants();
    await this.#broadcast(this.#attachmentsStateEvent());
  }

  async #resetGrants(): Promise<void> {
    this.#sessionGrants.clear();
    await this.#broadcast(this.#permissionStateEvent());
  }

  #rememberProposal(activity: ToolActivity): void {
    const id = activity.approval?.id;
    if (id === undefined || this.#proposals.has(id)) return;
    const change = this.#approvals.context(id)?.change;
    if (change === undefined) return;
    this.#proposals.set(id, change);
    while (this.#proposals.size > MAX_PROPOSALS) {
      const oldest = this.#proposals.keys().next().value;
      if (oldest === undefined) break;
      this.#proposals.delete(oldest);
    }
  }

  /**
   * Shows a proposed change against the content it was staged from (not the
   * file as it is now), so the diff is exactly what the agent proposed and
   * still opens after the approval has been answered.
   */
  async #showProposedDiff(approvalId: string): Promise<void> {
    const change =
      this.#approvals.context(approvalId)?.change ??
      this.#proposals.get(approvalId);
    if (change === undefined) {
      await this.#broadcast({
        type: "action.error",
        message: "That proposed change is no longer available.",
      });
      return;
    }
    if (!this.#proposals.has(approvalId))
      this.#proposals.set(approvalId, change);
    const path = `/${change.target.relative.replace(/\\/gu, "/")}`;
    const side = (name: "before" | "after" | "empty") =>
      Uri.from({
        scheme: PROPOSED_SCHEME,
        path,
        query: `${approvalId}:${name}`,
      });
    const verb =
      change.kind === "create"
        ? "create"
        : change.kind === "delete"
          ? "delete"
          : "edit";
    await commands.executeCommand(
      "vscode.diff",
      change.kind === "create" ? side("empty") : side("before"),
      change.kind === "delete" ? side("empty") : side("after"),
      `${change.target.relative} (proposed ${verb})`,
      { preview: true, viewColumn: ViewColumn.Active },
    );
    this.#toolLogger.log("debug", "approval.diff.opened");
  }

  /** Workspace problems as bounded "path:line severity message" lines. */
  #formatDiagnostics(relativePath: string | undefined): string {
    const root = this.#projectScope.root;
    if (root === undefined) return "No project is open.";
    const lines: string[] = [];
    const entries =
      relativePath === undefined
        ? languages.getDiagnostics()
        : ([
            [
              Uri.file(join(root, relativePath)),
              languages.getDiagnostics(Uri.file(join(root, relativePath))),
            ],
          ] as const);
    for (const [uri, diagnostics] of entries) {
      const path = relative(root, uri.fsPath);
      if (path.startsWith("..") || /^[a-z]:/iu.test(path)) continue;
      for (const diagnostic of diagnostics) {
        if (lines.length >= MAX_DIAGNOSTIC_LINES) break;
        lines.push(
          `${path}:${diagnostic.range.start.line + 1} ${severityName(diagnostic.severity)} ${diagnostic.message.replace(/\s+/gu, " ").slice(0, 300)}`,
        );
      }
    }
    return lines.length === 0 ? "No problems reported." : lines.join("\n");
  }

  #html(webview: Webview, initialScreen: InitialScreen): string {
    const mediaRoot = Uri.joinPath(this.#context.extensionUri, "media");
    const scriptUri = webview.asWebviewUri(Uri.joinPath(mediaRoot, "app.js"));
    const styleUri = webview.asWebviewUri(Uri.joinPath(mediaRoot, "app.css"));
    const nonce = randomUUID().replaceAll("-", "");
    return `<!DOCTYPE html>
<html lang="en" data-initial-screen="${initialScreen}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource}; font-src ${webview.cspSource}; worker-src ${webview.cspSource} blob:; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${styleUri}">
  <title>Nexa Harness</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

export function createChatPanel(
  host: ChatHost,
  context: ExtensionContext,
  screen: InitialScreen,
): WebviewPanel {
  const panel = window.createWebviewPanel(
    PANEL_VIEW_TYPE,
    PANEL_TITLES[screen],
    ViewColumn.One,
    { enableScripts: true, retainContextWhenHidden: true },
  );
  host.attachPanel(panel, screen);
  context.subscriptions.push(panel);
  return panel;
}

const PANEL_TITLES: Readonly<Record<InitialScreen, string>> = {
  chat: "Nexa Chat",
  history: "Nexa History",
  settings: "Nexa Settings",
  diagnostics: "Nexa Diagnostics",
  knowledge: "Nexa Knowledge",
};

function immutableSettings(settings: EffectiveSettings): EffectiveSettings {
  return Object.freeze({
    ...settings,
    provider: Object.freeze({ ...settings.provider }),
  });
}

/** The publisher-declared window for the selected model; unknown models skip auto-compaction. */
function contextWindow(
  snapshot: ConfigSnapshot,
  settings: EffectiveSettings,
): number | undefined {
  return snapshot.recommendedModels[settings.provider.id]?.find(
    (model) => model.id === settings.modelId,
  )?.contextWindowTokens;
}

function addTokens(
  total: number | undefined,
  value: number | undefined,
): number | undefined {
  return value === undefined ? total : (total ?? 0) + value;
}

function severityName(severity: DiagnosticSeverity): string {
  switch (severity) {
    case DiagnosticSeverity.Error:
      return "error";
    case DiagnosticSeverity.Warning:
      return "warning";
    case DiagnosticSeverity.Information:
      return "info";
    default:
      return "hint";
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Unknown error.";
  return message.slice(0, 1_500);
}

/** Parses dropped URI strings, ignoring malformed entries. */
function parseFileUris(values: readonly string[]): Uri[] {
  const uris: Uri[] = [];
  for (const value of values) {
    try {
      uris.push(Uri.parse(value.trim(), true));
    } catch {
      // Skip entries that are not valid URIs.
    }
  }
  return uris;
}
