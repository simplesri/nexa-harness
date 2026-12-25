import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import {
  PROTOCOL_VERSION,
  AGENT_MODES,
  MAX_MESSAGE_CHARS,
  MAX_MESSAGE_PAGE,
  NUMERIC_SETTING_DESCRIPTORS,
  matchesSettingSearch,
  validateNumericSetting,
  type ConversationMessage,
  type AgentMode,
  type NumericSettingKey,
  type PermissionPreset,
  type GrantableOperation,
  type RuntimeEvent,
  type SessionUsage,
  type ToolActivity,
  type ReviewState,
  type McpServerStatus,
  PERMISSION_PRESETS,
  PERMISSION_PRESET_DESCRIPTIONS,
  PERMISSION_PRESET_LABELS,
  themeCustomProperties,
} from "@nexa-harness/runtime/protocol";
import {
  AttachmentChips,
  SentAttachments,
  droppedUris,
  type AttachmentsState,
} from "./Attachments.js";
import { send, subscribe } from "./bridge.js";
import {
  ChangesPanel,
  ReviewPathsContext,
  pendingCount,
  reviewPaths,
} from "./ChangesPanel.js";
import { Diagnostics } from "./Diagnostics.js";
import { History } from "./History.js";
import {
  HARNESS_SECTIONS,
  HarnessSettings,
  ResetFileActions,
  visibleHarnessSections,
} from "./HarnessSettings.js";
import { ConfigOverview, useHighContrast } from "./ConfigOverview.js";
import { KnowledgePanel } from "./KnowledgePanel.js";
import { MessageContent } from "./MessageContent.js";
import {
  CopyButton,
  ReasoningBlock,
  ReplyContent,
  ToolActivityList,
} from "./TurnParts.js";
import { turnSummary } from "./turnSummary.js";
import { UsageStrip } from "./UsageStrip.js";
import type {
  ConfigurationState,
  MemoryState,
  ModelOption,
  ProviderOption,
} from "./types.js";

interface ActiveRun {
  readonly id: string;
  readonly text: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

/**
 * Provider reasoning and agent tool activity kept in webview memory only,
 * keyed by run and linked to the reply it produced. Bounded so long sessions
 * cannot grow it unboundedly.
 */
interface TransientReasoning {
  readonly byRun: Readonly<Record<string, string>>;
  readonly runOfMessage: Readonly<Record<string, string>>;
  readonly toolsByRun: Readonly<Record<string, readonly ToolActivity[]>>;
}

const EMPTY_TRANSIENT: TransientReasoning = {
  byRun: {},
  runOfMessage: {},
  toolsByRun: {},
};

const MAX_REASONING_RUNS = 50;
const MAX_REASONING_CHARS = 400_000;

function pruneRuns<T>(
  record: Readonly<Record<string, T>>,
  runId: string,
  value: T,
): Record<string, T> {
  const next = { ...record };
  delete next[runId];
  next[runId] = value;
  const runs = Object.keys(next);
  for (const stale of runs.slice(
    0,
    Math.max(0, runs.length - MAX_REASONING_RUNS),
  ))
    delete next[stale];
  return next;
}

function appendReasoning(
  current: TransientReasoning,
  runId: string,
  text: string,
): TransientReasoning {
  return {
    ...current,
    byRun: pruneRuns(
      current.byRun,
      runId,
      ((current.byRun[runId] ?? "") + text).slice(-MAX_REASONING_CHARS),
    ),
  };
}

function upsertTools(
  current: TransientReasoning,
  runId: string,
  activities: readonly ToolActivity[],
): TransientReasoning {
  const merged = [...(current.toolsByRun[runId] ?? [])];
  for (const activity of activities) {
    const index = merged.findIndex((item) => item.callId === activity.callId);
    if (index === -1) merged.push(activity);
    else merged[index] = activity;
  }
  return {
    ...current,
    toolsByRun: pruneRuns(current.toolsByRun, runId, merged),
  };
}

function linkReasoning(
  current: TransientReasoning,
  runId: string,
  messageId: string,
): TransientReasoning {
  if (
    current.byRun[runId] === undefined &&
    current.toolsByRun[runId] === undefined
  )
    return current;
  return {
    ...current,
    runOfMessage: { ...current.runOfMessage, [messageId]: runId },
  };
}

interface PermissionState {
  readonly preset: PermissionPreset;
  readonly presets: readonly PermissionPreset[];
  readonly grants: readonly GrantableOperation[];
  readonly available: boolean;
}

const MODE_LABELS: Readonly<Record<AgentMode, string>> = {
  ask: "Ask",
  plan: "Plan",
  agent: "Agent",
};

interface AppProps {
  readonly initialScreen: string;
}

type Screen = "chat" | "history" | "knowledge" | "settings" | "diagnostics" | "changes";

const SCREENS: readonly Screen[] = [
  "chat",
  "history",
  "knowledge",
  "settings",
  "diagnostics",
  "changes",
];

const SETTING_SECTIONS = {
  model: ["Provider", "Model", "API key", "refresh models", "discovery"],
  endpoint: ["OpenAI-compatible API endpoint", "base URL", "server", "local"],
  advanced: [
    "App config",
    "app-config",
    "Advanced",
    "settings.json",
    "effective configuration",
    "inspect",
    "reset",
  ],
} as const;

export function App({ initialScreen }: AppProps) {
  const [screen, setScreen] = useState<Screen>(
    SCREENS.find((item) => item === initialScreen) ?? "chat",
  );
  const [sessionId, setSessionId] = useState("");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<readonly ConversationMessage[]>([]);
  const [run, setRun] = useState<ActiveRun>();
  const [reasoning, setReasoning] =
    useState<TransientReasoning>(EMPTY_TRANSIENT);
  const [mode, setMode] = useState<AgentMode>("ask");
  const [permission, setPermission] = useState<PermissionState>({
    preset: "ask-tools",
    presets: PERMISSION_PRESETS,
    grants: [],
    available: false,
  });
  const [attachments, setAttachments] = useState<AttachmentsState>({
    items: [],
    maxFiles: 6,
    maxTotalBytes: 10 * 1024 * 1024,
  });
  const [dragActive, setDragActive] = useState(false);
  const [usage, setUsage] = useState<SessionUsage>();
  const [review, setReview] = useState<ReviewState>();
  const [config, setConfig] = useState<ConfigurationState>({
    ready: false,
    providers: [],
    models: [],
  });
  const [configStatus, setConfigStatus] = useState(
    "Loading publisher configuration…",
  );
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [hasEarlier, setHasEarlier] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [historyPersistent, setHistoryPersistent] = useState(true);
  const [settingsQuery, setSettingsQuery] = useState("");
  const [inspection, setInspection] = useState<string>();
  const [temperature, setTemperature] = useState("");
  const [maxOutputTokens, setMaxOutputTokens] = useState("");
  const [endpointOverride, setEndpointOverride] = useState("");
  const [mcpStatus, setMcpStatus] = useState<readonly McpServerStatus[]>([]);
  const [memory, setMemory] = useState<MemoryState>();
  const [compacting, setCompacting] = useState(false);
  const draftRef = useRef(draft);
  const sessionIdRef = useRef(sessionId);
  const sequenceRef = useRef(0);
  const timelineRef = useRef<HTMLElement>(null);
  const earlierRequestRef = useRef<string>(undefined);
  const inspectRequestRef = useRef<string>(undefined);
  const skipScrollRef = useRef(false);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    const stop = subscribe((event) => {
      if (event.type === "history.messages.result") {
        if (event.requestId !== earlierRequestRef.current) return;
        earlierRequestRef.current = undefined;
        setLoadingEarlier(false);
        if (event.sessionId !== sessionIdRef.current) return;
        skipScrollRef.current = true;
        setHasEarlier(event.available && event.hasEarlier);
        setMessages((previous) => {
          const known = new Set(previous.map((message) => message.id));
          return [
            ...event.messages.filter((message) => !known.has(message.id)),
            ...previous,
          ];
        });
        return;
      }
      if (event.type === "mcp.status") {
        setMcpStatus(event.servers);
        return;
      }
      if (event.type === "memory.state") {
        setMemory({
          enabled: event.enabled,
          available: event.available,
          records: event.records,
          truncated: event.truncated,
          message: event.message,
        });
        return;
      }
      if (event.type === "context.compaction") {
        if (sessionIdRef.current && event.sessionId !== sessionIdRef.current)
          return;
        setCompacting(event.status === "running");
        if (event.status === "failed") setError(event.message ?? "");
        else if (event.status !== "running" && event.message !== undefined)
          setNotice(event.message);
        return;
      }
      if (event.type === "config.inspect.result") {
        if (event.requestId !== inspectRequestRef.current) return;
        inspectRequestRef.current = undefined;
        setInspection(
          event.available ? event.text : "Configuration is not available yet.",
        );
        return;
      }
      if (event.type === "state.snapshot") {
        earlierRequestRef.current = undefined;
        setLoadingEarlier(false);
        setHasEarlier(event.hasEarlier ?? false);
        setHistoryPersistent(event.historyPersistent ?? true);
        sessionIdRef.current = event.sessionId;
        sequenceRef.current = event.sequence;
      } else if (
        "sessionId" in event &&
        sessionIdRef.current &&
        event.sessionId !== sessionIdRef.current
      ) {
        return;
      } else if ("sequence" in event) {
        if (event.sequence <= sequenceRef.current) return;
        sequenceRef.current = event.sequence;
      }
      handleEvent(event, {
        setSessionId,
        setDraft,
        setMessages,
        setRun,
        setReasoning,
        setConfig,
        setConfigStatus,
        setError,
        setNotice,
        setTemperature,
        setMaxOutputTokens,
        setEndpointOverride,
        setMode,
        setPermission,
        setAttachments,
        setUsage,
        setReview: (state) => {
          setReview(state);
          if (state.reveal === true) setScreen("changes");
        },
      });
    });
    send({ type: "ready", protocolVersion: PROTOCOL_VERSION });
    return stop;
  }, []);

  const liveReasoning =
    run === undefined ? "" : (reasoning.byRun[run.id] ?? "");
  const reviewPending =
    pendingCount(review) + (review?.commandChanges?.length ?? 0);
  const pathsInReview = useMemo(() => reviewPaths(review), [review]);

  useEffect(() => {
    if (skipScrollRef.current) {
      skipScrollRef.current = false;
      return;
    }
    const timeline = timelineRef.current;
    if (timeline !== null) timeline.scrollTop = timeline.scrollHeight;
  }, [messages, run?.text, liveReasoning]);

  const selectedProvider = config.providers.find(
    (provider) => provider.id === config.providerId,
  );
  const selectedModels = modelOptions(
    selectedProvider,
    config.models,
    config.modelId,
  );

  function updateDraft(value: string) {
    setDraft(value);
    send({ type: "draft.update", value });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draftRef.current.trim();
    if (text.length === 0 || !config.ready || run !== undefined) return;
    send({ type: "chat.send", text, mode });
  }

  function dropFiles(data: DataTransfer) {
    const dropped = droppedUris(data);
    if (dropped.uris.length > 0) {
      send({ type: "attachments.add", uris: [...dropped.uris] });
    } else if (dropped.hadFiles) {
      setNotice(
        "Drag files from the VS Code Explorer or editor tabs while holding Shift, or use the paperclip to choose files.",
      );
    }
  }

  const numericValues: Record<NumericSettingKey, string> = {
    temperature,
    maxOutputTokens,
  };
  const numericSetters: Record<NumericSettingKey, (value: string) => void> = {
    temperature: setTemperature,
    maxOutputTokens: setMaxOutputTokens,
  };
  const visibleNumeric = NUMERIC_SETTING_DESCRIPTORS.filter((descriptor) =>
    matchesSettingSearch(settingsQuery, [
      descriptor.label,
      descriptor.description,
      ...descriptor.keywords,
    ]),
  );
  const showModelSection = matchesSettingSearch(
    settingsQuery,
    SETTING_SECTIONS.model,
  );
  const showEndpoint =
    selectedProvider?.supportsCustomBaseUrl === true &&
    matchesSettingSearch(settingsQuery, SETTING_SECTIONS.endpoint);
  const visibleHarness = visibleHarnessSections(settingsQuery, config);
  const showModelForm =
    showModelSection || showEndpoint || visibleNumeric.length > 0;
  const showAdvanced = matchesSettingSearch(
    settingsQuery,
    SETTING_SECTIONS.advanced,
  );
  const jumpTargets = [
    ...(showModelForm ? [{ id: "model", title: "Model" }] : []),
    ...HARNESS_SECTIONS.filter(({ id }) => visibleHarness.includes(id)),
    ...(showAdvanced ? [{ id: "app-config", title: "App config" }] : []),
  ];
  const noSettingsMatch =
    !showModelForm && !showAdvanced && visibleHarness.length === 0;
  const highContrast = useHighContrast();
  const themeStyle = useMemo(
    () =>
      themeCustomProperties(config.appearance?.theme, {
        highContrast,
      }) as CSSProperties,
    [config.appearance?.theme, highContrast],
  );

  function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = {
      temperature: Number(temperature),
      maxOutputTokens: Number(maxOutputTokens),
    };
    for (const descriptor of NUMERIC_SETTING_DESCRIPTORS) {
      const problem = validateNumericSetting(
        descriptor,
        parsed[descriptor.key],
      );
      if (problem !== undefined) {
        setError(problem);
        return;
      }
    }
    setError("");
    send({
      type: "config.settings",
      temperature: parsed.temperature,
      maxOutputTokens: parsed.maxOutputTokens,
      endpointOverride,
    });
  }

  function inspectConfiguration() {
    const requestId = crypto.randomUUID();
    inspectRequestRef.current = requestId;
    setInspection("Loading…");
    send({ type: "config.inspect", requestId });
  }

  /** New chat always returns to the Chat tab with a clean view; the host saves and opens the session. */
  function startNewChat() {
    setScreen("chat");
    setError("");
    setNotice("");
    setReasoning(EMPTY_TRANSIENT);
    send({ type: "session.new" });
  }

  function loadEarlier() {
    const first = messages[0];
    if (first === undefined || loadingEarlier) return;
    const requestId = crypto.randomUUID();
    earlierRequestRef.current = requestId;
    setLoadingEarlier(true);
    send({
      type: "history.messages.page",
      requestId,
      sessionId,
      beforeMessageId: first.id,
      limit: MAX_MESSAGE_PAGE,
    });
  }

  return (
    <ReviewPathsContext.Provider value={pathsInReview}>
      <main
        className={
          Object.keys(themeStyle).length > 0
            ? "app-shell theme-named"
            : "app-shell"
        }
        style={themeStyle}
      >
        <header className="toolbar">
          <div className="toolbar-row">
            <div className="brand">
              <span className="brand-mark" aria-hidden="true">
                N
              </span>
              <strong>Nexa Harness</strong>
            </div>
            <button className="quiet-button" onClick={startNewChat}>
              New chat
            </button>
          </div>
          <nav aria-label="Main navigation">
            <button
              className={screen === "chat" ? "nav-button active" : "nav-button"}
              onClick={() => setScreen("chat")}
            >
              Chat
            </button>
            <button
              className={
                screen === "history" ? "nav-button active" : "nav-button"
              }
              onClick={() => setScreen("history")}
            >
              History
            </button>
            <button
              className={
                screen === "knowledge" ? "nav-button active" : "nav-button"
              }
              onClick={() => setScreen("knowledge")}
            >
              Knowledge
            </button>
            <button
              className={
                screen === "settings" ? "nav-button active" : "nav-button"
              }
              onClick={() => setScreen("settings")}
            >
              Config
            </button>
            <button
              className={
                screen === "diagnostics" ? "nav-button active" : "nav-button"
              }
              onClick={() => setScreen("diagnostics")}
            >
              Diagnostics
            </button>
            {(reviewPending > 0 || screen === "changes") && (
              <button
                className={
                  screen === "changes" ? "nav-button active" : "nav-button"
                }
                aria-label={`Changes, ${reviewPending} awaiting review`}
                onClick={() => setScreen("changes")}
              >
                Changes
                {reviewPending > 0 && (
                  <span className="nav-badge" aria-hidden="true">
                    {reviewPending}
                  </span>
                )}
              </button>
            )}
          </nav>
        </header>

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        {notice && (
          <div className="notice-banner" role="status">
            <span>{notice}</span>
            <button
              className="text-button"
              aria-label="Dismiss notice"
              onClick={() => setNotice("")}
            >
              Dismiss
            </button>
          </div>
        )}

        {screen === "settings" ? (
          <section className="settings-panel" aria-labelledby="settings-title">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Configuration</p>
                <h1 id="settings-title">Config</h1>
                <p>
                  Publisher defaults combined with your own config files; yours
                  take precedence. Changes apply to the next turn.
                </p>
              </div>
            </div>
            <ConfigOverview config={config} />
            <div className="settings-tools">
              <label className="history-search">
                <span className="sr-only">Search configuration</span>
                <input
                  type="search"
                  aria-label="Search configuration"
                  placeholder="Search configuration…"
                  value={settingsQuery}
                  onChange={(event) =>
                    setSettingsQuery(event.currentTarget.value)
                  }
                />
              </label>
              <button
                type="button"
                className="secondary-button"
                onClick={() => send({ type: "settings.native.open" })}
              >
                Open VS Code settings
              </button>
            </div>
            {jumpTargets.length > 1 && (
              <nav className="config-jump" aria-label="Config sections">
                {jumpTargets.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    className="config-jump-button"
                    onClick={() =>
                      document
                        .getElementById(`config-${target.id}`)
                        ?.scrollIntoView({ block: "start", behavior: "smooth" })
                    }
                  >
                    {target.title}
                  </button>
                ))}
              </nav>
            )}
            <fieldset
              disabled={config.configInfo?.canSave === false}
              style={{ display: "contents" }}
            >
              {showModelForm && (
                <form
                  id="config-model"
                  className="settings-form config-card"
                  aria-labelledby="config-model-title"
                  onSubmit={saveSettings}
                >
                  <h2 id="config-model-title" className="card-title">
                    Model
                  </h2>
                  {showModelSection && (
                    <>
                      <div className="settings-grid">
                        <label>
                          Provider
                          <select
                            aria-label="Provider"
                            value={config.providerId ?? ""}
                            disabled={!config.ready}
                            onChange={(event) => {
                              const provider = config.providers.find(
                                (item) => item.id === event.currentTarget.value,
                              );
                              if (provider !== undefined) {
                                send({
                                  type: "config.select",
                                  providerId: provider.id,
                                  modelId: provider.defaultModel,
                                });
                              }
                            }}
                          >
                            {config.providers.map((provider) => (
                              <option key={provider.id} value={provider.id}>
                                {provider.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Model
                          <select
                            aria-label="Model"
                            value={config.modelId ?? ""}
                            disabled={
                              !config.ready || selectedModels.length === 0
                            }
                            onChange={(event) => {
                              if (config.providerId !== undefined) {
                                send({
                                  type: "config.select",
                                  providerId: config.providerId,
                                  modelId: event.currentTarget.value,
                                });
                              }
                            }}
                          >
                            {selectedModels.map((model) => (
                              <option key={model.id} value={model.id}>
                                {model.displayName === model.id
                                  ? model.id
                                  : `${model.displayName} (${model.id})`}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="inline-actions">
                        {selectedProvider?.supportsModelDiscovery && (
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={!config.ready}
                            onClick={() =>
                              send({
                                type: "models.refresh",
                                providerId: selectedProvider.id,
                              })
                            }
                          >
                            Refresh models
                          </button>
                        )}
                        {selectedProvider?.requiresApiKey && (
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() =>
                              send({
                                type: "provider.key.request",
                                providerId: selectedProvider.id,
                              })
                            }
                          >
                            {selectedProvider.hasApiKey
                              ? "Replace API key"
                              : "Set API key"}
                          </button>
                        )}
                        {selectedProvider?.requiresApiKey && (
                          <span className="field-hint">
                            {selectedProvider.hasApiKey
                              ? "API key saved securely"
                              : "API key not set"}
                          </span>
                        )}
                      </div>
                    </>
                  )}
                  {visibleNumeric.length > 0 && (
                    <div className="settings-grid">
                      {visibleNumeric.map((descriptor) => (
                        <label key={descriptor.key}>
                          {descriptor.label}
                          <input
                            aria-label={descriptor.label}
                            inputMode={
                              descriptor.integer ? "numeric" : "decimal"
                            }
                            type="number"
                            min={descriptor.min}
                            max={descriptor.max}
                            step={descriptor.step}
                            value={numericValues[descriptor.key]}
                            onChange={(event) =>
                              numericSetters[descriptor.key](
                                event.currentTarget.value,
                              )
                            }
                          />
                          <span className="field-hint">
                            {descriptor.description} Range{" "}
                            {descriptor.min.toLocaleString("en-US")}–
                            {descriptor.max.toLocaleString("en-US")}.
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                  {showEndpoint && (
                    <label>
                      OpenAI-compatible API endpoint
                      <input
                        aria-label="OpenAI-compatible API endpoint"
                        type="url"
                        placeholder="Leave blank to use the publisher default"
                        value={endpointOverride}
                        onChange={(event) =>
                          setEndpointOverride(event.currentTarget.value)
                        }
                      />
                      <span className="field-hint">
                        Use HTTPS, or HTTP on localhost. API keys are sent to
                        this endpoint.
                      </span>
                    </label>
                  )}
                  <div className="form-footer">
                    <button
                      className="primary-button"
                      type="submit"
                      disabled={!config.ready}
                    >
                      Save settings
                    </button>
                    <span className="field-hint">
                      Providers come from the publisher configuration.
                    </span>
                  </div>
                </form>
              )}
              {config.ready && (
                <HarnessSettings
                  config={config}
                  mcp={mcpStatus}
                  memory={memory}
                  query={settingsQuery}
                />
              )}
              {showAdvanced && (
                <section
                  id="config-app-config"
                  className="settings-form config-card"
                  aria-labelledby="config-app-config-title"
                >
                  <h2 id="config-app-config-title" className="card-title">
                    App config
                  </h2>
                  <p className="field-hint">
                    The publisher&apos;s app-config sets providers, defaults and
                    limits. Your settings.json overrides it and holds the
                    choices made on this screen; editing it directly is
                    optional, and an invalid file is reported above and ignored.
                  </p>
                  <ResetFileActions
                    group="settings"
                    editLabel="Edit settings.json"
                    resetLabel="Reset all my settings…"
                    disabled={!config.ready}
                  />
                  <details
                    className="inspection"
                    onToggle={(event) => {
                      if (event.currentTarget.open && inspection === undefined)
                        inspectConfiguration();
                    }}
                  >
                    <summary>Effective configuration (read-only)</summary>
                    <p className="field-hint">
                      The values the runtime will use, including publisher
                      defaults and your overrides. API keys are never shown.
                    </p>
                    <button
                      type="button"
                      className="text-button"
                      onClick={inspectConfiguration}
                    >
                      Refresh
                    </button>
                    <pre aria-label="Effective configuration">{inspection}</pre>
                  </details>
                </section>
              )}
              {noSettingsMatch && (
                <p className="field-hint">Nothing matches your search.</p>
              )}
            </fieldset>
          </section>
        ) : screen === "diagnostics" ? (
          <Diagnostics />
        ) : screen === "changes" ? (
          <ChangesPanel state={review} />
        ) : screen === "history" ? (
          <History onOpenChat={() => setScreen("chat")} />
        ) : screen === "knowledge" ? (
          <KnowledgePanel
            config={config}
            full={initialScreen === "knowledge"}
          />
        ) : (
          <>
            <section
              className="timeline"
              aria-label="Conversation"
              ref={timelineRef}
            >
              {messages.length === 0 && run === undefined ? (
                <div className="empty-state">
                  <div className="empty-icon brand-mark" aria-hidden="true">
                    N
                  </div>
                  <h1>What are you working on?</h1>
                  <p>
                    Ask a question or plan a change. The file open in your
                    editor is included by default; attach more with the
                    paperclip, by dragging them here with Shift held, or with
                    “Attach to Nexa” in the Explorer.
                  </p>
                  {!config.ready && (
                    <p className="field-hint">
                      Chat becomes available after publisher configuration is
                      ready.
                    </p>
                  )}
                </div>
              ) : (
                <div className="message-list">
                  {!historyPersistent && (
                    <p className="field-hint" role="note">
                      History storage is unavailable; this conversation will not
                      be saved.
                    </p>
                  )}
                  {hasEarlier && (
                    <button
                      className="secondary-button load-earlier"
                      disabled={loadingEarlier}
                      onClick={loadEarlier}
                    >
                      {loadingEarlier ? "Loading…" : "Load earlier messages"}
                    </button>
                  )}
                  {messages.map((message) => {
                    const runId = reasoning.runOfMessage[message.id];
                    return (
                      <Message
                        key={message.id}
                        message={message}
                        reasoning={
                          runId === undefined
                            ? undefined
                            : reasoning.byRun[runId]
                        }
                        tools={
                          runId === undefined
                            ? undefined
                            : reasoning.toolsByRun[runId]
                        }
                      />
                    );
                  })}
                  {run && (
                    <article
                      className="message assistant-message"
                      aria-label="Assistant response"
                    >
                      <div className="section-header">
                        <span className="message-role">Nexa</span>
                        <CopyButton text={run.text} label="Copy reply" />
                      </div>
                      {liveReasoning && (
                        <ReasoningBlock text={liveReasoning} streaming />
                      )}
                      <ToolActivityList
                        activities={reasoning.toolsByRun[run.id] ?? []}
                      />
                      {run.text ? (
                        <ReplyContent text={run.text} />
                      ) : (
                        <div className="message-content">
                          <span className="typing-indicator">Thinking…</span>
                        </div>
                      )}
                      {(run.inputTokens !== undefined ||
                        run.outputTokens !== undefined) && (
                        <div className="usage-label">
                          {run.inputTokens ?? "?"} input ·{" "}
                          {run.outputTokens ?? "?"} output tokens
                        </div>
                      )}
                    </article>
                  )}
                </div>
              )}
            </section>

            <form
              className={dragActive ? "composer drop-active" : "composer"}
              onSubmit={submit}
              onDragOver={(event) => {
                if (!config.ready || run !== undefined) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
                setDragActive(true);
              }}
              onDragLeave={(event) => {
                if (
                  !event.currentTarget.contains(
                    event.relatedTarget as Node | null,
                  )
                )
                  setDragActive(false);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragActive(false);
                if (!config.ready || run !== undefined) return;
                dropFiles(event.dataTransfer);
              }}
            >
              <AttachmentChips
                state={attachments}
                disabled={run !== undefined}
                onRemove={(id) => send({ type: "attachments.remove", id })}
              />
              <label className="sr-only" htmlFor="chat-draft">
                Message
              </label>
              <textarea
                id="chat-draft"
                placeholder={
                  config.ready
                    ? "Message Nexa Harness… (Enter to send, Shift+Enter for a new line)"
                    : "Waiting for publisher configuration…"
                }
                value={draft}
                disabled={!config.ready}
                maxLength={MAX_MESSAGE_CHARS}
                rows={3}
                onChange={(event) => updateDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <div className="composer-footer">
                <div className="composer-tools">
                  <select
                    aria-label="Agent mode"
                    value={mode}
                    disabled={run !== undefined}
                    onChange={(event) => {
                      const selected = AGENT_MODES.find(
                        (item) => item === event.currentTarget.value,
                      );
                      if (selected === undefined) return;
                      setMode(selected);
                      send({ type: "agent.mode.select", mode: selected });
                    }}
                  >
                    {AGENT_MODES.map((item) => (
                      <option
                        key={item}
                        value={item}
                        disabled={item === "agent" && !permission.available}
                      >
                        {MODE_LABELS[item]}
                      </option>
                    ))}
                  </select>
                  {mode === "agent" && (
                    <select
                      aria-label="Agent permissions"
                      title={PERMISSION_PRESET_DESCRIPTIONS[permission.preset]}
                      className={
                        permission.preset === "unrestricted" ||
                        permission.preset === "session-unrestricted"
                          ? "permission-select unrestricted"
                          : "permission-select"
                      }
                      value={permission.preset}
                      disabled={run !== undefined}
                      onChange={(event) => {
                        const preset = permission.presets.find(
                          (item) => item === event.currentTarget.value,
                        );
                        if (preset !== undefined)
                          send({ type: "agent.permission.select", preset });
                      }}
                    >
                      {permission.presets.map((item) => (
                        <option
                          key={item}
                          value={item}
                          title={PERMISSION_PRESET_DESCRIPTIONS[item]}
                        >
                          {PERMISSION_PRESET_LABELS[item]}
                        </option>
                      ))}
                    </select>
                  )}
                  {mode === "agent" && permission.grants.length > 0 && (
                    <button
                      className="text-button"
                      type="button"
                      title={`Allowed for this chat: ${permission.grants.join(", ")}`}
                      onClick={() => send({ type: "agent.grants.revoke" })}
                    >
                      Revoke chat grants
                    </button>
                  )}
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="Attach files"
                    title={`Attach files (up to ${attachments.maxFiles})`}
                    disabled={!config.ready || run !== undefined}
                    onClick={() => send({ type: "attachments.pick" })}
                  >
                    <PaperclipIcon />
                  </button>
                </div>
                {run ? (
                  <button
                    className="stop-button"
                    type="button"
                    onClick={() => send({ type: "chat.cancel" })}
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    className="send-button"
                    type="submit"
                    title="Send (Enter) · Shift+Enter for a new line"
                    disabled={!config.ready || draft.trim().length === 0}
                  >
                    Send
                  </button>
                )}
              </div>
              {mode === "agent" &&
                (permission.preset === "unrestricted" ||
                  permission.preset === "session-unrestricted") && (
                  <p className="permission-warning" role="note">
                    {PERMISSION_PRESET_DESCRIPTIONS[permission.preset]} Commands
                    are not sandboxed.
                  </p>
                )}
            </form>
          </>
        )}

        <footer className="status-bar" role="status" aria-live="polite">
          <span
            className={config.ready ? "status-dot ready" : "status-dot"}
            aria-hidden="true"
          />
          <span className="status-text">
            {config.ready ? "Ready" : configStatus}
          </span>
          {!config.ready && (
            <button
              className="text-button"
              onClick={() => send({ type: "config.retry" })}
            >
              Retry
            </button>
          )}
          <span className="build-info" title="Webview build">
            Build {NEXA_BUILD_NUMBER} · {BUILD_TIME_LABEL}
          </span>
        </footer>
        {screen === "chat" && (
          <section className="model-strip" aria-label="Current model">
            <span className="eyebrow">MODEL</span>
            <strong>{selectedProvider?.name ?? "Provider unavailable"}</strong>
            <span className="model-name">
              {config.modelId ?? "Waiting for configuration"}
            </span>
            <button
              className="text-button"
              onClick={() => setScreen("settings")}
            >
              Change
            </button>
            <UsageStrip
              providerId={config.providerId}
              usage={usage}
              contextWindowTokens={
                selectedModels.find((model) => model.id === config.modelId)
                  ?.contextWindowTokens
              }
              {...(run === undefined
                ? {}
                : {
                    live: {
                      ...(run.inputTokens === undefined
                        ? {}
                        : { inputTokens: run.inputTokens }),
                      ...(run.outputTokens === undefined
                        ? {}
                        : { outputTokens: run.outputTokens }),
                    },
                  })}
            />
            {messages.length > 0 && (
              <button
                className="text-button"
                disabled={!config.ready || run !== undefined || compacting}
                title="Summarize older messages in future prompts. The saved history is not changed."
                onClick={() => send({ type: "context.compact" })}
              >
                {compacting ? "Compacting…" : "Compact"}
              </button>
            )}
          </section>
        )}
      </main>
    </ReviewPathsContext.Provider>
  );
}

const NEXA_BUILD_NUMBER = __NEXA_BUILD_NUMBER__;
const BUILD_TIME_LABEL = new Date(__NEXA_BUILD_TIME__).toLocaleString();

function PaperclipIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}

function modelOptions(
  provider: ProviderOption | undefined,
  discovered: readonly string[],
  selectedId: string | undefined,
): readonly ModelOption[] {
  if (provider === undefined) return [];
  const options = new Map<string, ModelOption>();
  for (const model of provider.recommendedModels) options.set(model.id, model);
  for (const id of [provider.defaultModel, ...discovered, selectedId ?? ""]) {
    if (id.length > 0 && !options.has(id))
      options.set(id, { id, displayName: id });
  }
  return [...options.values()];
}

function Message({
  message,
  reasoning,
  tools,
}: {
  readonly message: ConversationMessage;
  readonly reasoning?: string | undefined;
  readonly tools?: readonly ToolActivity[] | undefined;
}) {
  const codeBlocks = [
    ...message.content.matchAll(
      /```([a-zA-Z0-9_-]{0,32})[ \t]*\r?\n[\s\S]*?```/gu,
    ),
  ]
    .slice(0, 20)
    .map((match) => (match[1] ?? "").toLowerCase());
  const assistant = message.role === "assistant";
  return (
    <article
      className={`message ${assistant ? "assistant-message" : "user-message"}`}
    >
      <div className="section-header">
        <span className="message-role">{assistant ? "Nexa" : "You"}</span>
        {assistant && <CopyButton text={message.content} label="Copy reply" />}
      </div>
      {assistant && reasoning && (
        <ReasoningBlock text={reasoning} streaming={false} />
      )}
      {assistant && tools && <ToolActivityList activities={tools} />}
      {assistant ? (
        <ReplyContent text={message.content} />
      ) : (
        <>
          <MessageContent text={message.content} />
          <SentAttachments attachments={message.attachments} />
        </>
      )}
      {assistant && codeBlocks.length > 0 && (
        <div className="inline-actions">
          {codeBlocks.map((language, index) => (
            <button
              key={index}
              className="text-button"
              type="button"
              aria-label={`Create ${language || "text"} file from code block ${index + 1}`}
              onClick={() =>
                send({
                  type: "workspace.file.create",
                  messageId: message.id,
                  codeBlockIndex: index,
                })
              }
            >
              Create {language || "text"} file
            </button>
          ))}
        </div>
      )}
      {assistant && <div className="turn-summary">{turnSummary(message)}</div>}
    </article>
  );
}

interface EventSetters {
  readonly setSessionId: (value: string) => void;
  readonly setDraft: (value: string) => void;
  readonly setMessages: (
    value:
      | readonly ConversationMessage[]
      | ((
          previous: readonly ConversationMessage[],
        ) => readonly ConversationMessage[]),
  ) => void;
  readonly setRun: (
    value:
      | ActiveRun
      | undefined
      | ((previous: ActiveRun | undefined) => ActiveRun | undefined),
  ) => void;
  readonly setReasoning: (
    update: (previous: TransientReasoning) => TransientReasoning,
  ) => void;
  readonly setConfig: (
    value:
      | ConfigurationState
      | ((previous: ConfigurationState) => ConfigurationState),
  ) => void;
  readonly setConfigStatus: (value: string) => void;
  readonly setError: (value: string) => void;
  readonly setNotice: (value: string) => void;
  readonly setTemperature: (value: string) => void;
  readonly setMaxOutputTokens: (value: string) => void;
  readonly setEndpointOverride: (value: string) => void;
  readonly setMode: (value: AgentMode) => void;
  readonly setPermission: (value: PermissionState) => void;
  readonly setAttachments: (value: AttachmentsState) => void;
  readonly setUsage: (value: SessionUsage | undefined) => void;
  readonly setReview: (value: ReviewState) => void;
}

function handleEvent(event: RuntimeEvent, setters: EventSetters): void {
  switch (event.type) {
    case "state.snapshot":
      setters.setSessionId(event.sessionId);
      setters.setUsage(undefined);
      setters.setDraft(event.draft);
      setters.setMessages(event.messages);
      setters.setMode(event.mode ?? "ask");
      setters.setRun(
        event.run ? { id: event.run.id, text: event.run.text } : undefined,
      );
      if (event.run?.tools !== undefined) {
        const { id, tools } = event.run;
        setters.setReasoning((previous) => upsertTools(previous, id, tools));
      }
      break;
    case "agent.mode.state":
      setters.setMode(event.mode);
      break;
    case "review.state":
      setters.setReview(event);
      break;
    case "agent.permission.state":
      setters.setPermission({
        preset: event.preset,
        presets: event.presets,
        grants: event.grants,
        available: event.available,
      });
      break;
    case "attachments.state":
      setters.setAttachments({
        items: event.items,
        maxFiles: event.maxFiles,
        maxTotalBytes: event.maxTotalBytes,
      });
      break;
    case "chat.tool":
      setters.setReasoning((previous) =>
        upsertTools(previous, event.runId, [event.activity]),
      );
      setters.setRun((previous) =>
        previous?.id === event.runId ? previous : { id: event.runId, text: "" },
      );
      break;
    case "state.draft":
      setters.setDraft(event.value);
      break;
    case "chat.user":
      setters.setMessages((previous) =>
        previous.some((message) => message.id === event.message.id)
          ? previous
          : [...previous, event.message],
      );
      setters.setRun({ id: event.runId, text: "" });
      break;
    case "chat.delta":
      setters.setRun((previous) =>
        previous?.id === event.runId
          ? { ...previous, text: previous.text + event.text }
          : { id: event.runId, text: event.text },
      );
      break;
    case "chat.reasoning.delta":
      setters.setReasoning((previous) =>
        appendReasoning(previous, event.runId, event.text),
      );
      setters.setRun((previous) =>
        previous?.id === event.runId ? previous : { id: event.runId, text: "" },
      );
      break;
    case "chat.usage":
      setters.setRun((previous) =>
        previous?.id === event.runId
          ? {
              ...previous,
              ...(event.inputTokens === undefined
                ? {}
                : { inputTokens: event.inputTokens }),
              ...(event.outputTokens === undefined
                ? {}
                : { outputTokens: event.outputTokens }),
            }
          : previous,
      );
      break;
    case "session.usage":
      setters.setUsage({
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        cachedInputTokens: event.cachedInputTokens,
        reportedTurns: event.reportedTurns,
        unreportedTurns: event.unreportedTurns,
        ...(event.context === undefined ? {} : { context: event.context }),
        ...(event.estimatedHistoryTokens === undefined
          ? {}
          : { estimatedHistoryTokens: event.estimatedHistoryTokens }),
        ...(event.compaction === undefined
          ? {}
          : { compaction: event.compaction }),
      });
      break;
    case "chat.finished":
      setters.setMessages((previous) =>
        previous.some((message) => message.id === event.message.id)
          ? previous
          : [...previous, event.message],
      );
      setters.setReasoning((previous) =>
        linkReasoning(previous, event.runId, event.message.id),
      );
      setters.setRun((previous) =>
        previous?.id === event.runId ? undefined : previous,
      );
      break;
    case "chat.failed":
      setters.setRun((previous) =>
        previous?.id === event.runId ? undefined : previous,
      );
      if (event.partialText) {
        const partialText = event.partialText;
        setters.setReasoning((previous) =>
          linkReasoning(previous, event.runId, `${event.runId}-partial`),
        );
        setters.setMessages((previous) => [
          ...previous,
          {
            id: `${event.runId}-partial`,
            role: "assistant",
            content: partialText,
            createdAt: new Date().toISOString(),
          },
        ]);
      }
      setters.setError(event.message);
      break;
    case "chat.cancelled":
      setters.setRun((previous) =>
        previous?.id === event.runId ? undefined : previous,
      );
      break;
    case "config.state":
      setters.setConfig(event);
      if (event.temperature !== undefined)
        setters.setTemperature(String(event.temperature));
      if (event.maxOutputTokens !== undefined)
        setters.setMaxOutputTokens(String(event.maxOutputTokens));
      setters.setEndpointOverride(event.endpointOverride ?? "");
      break;
    case "config.status":
      setters.setConfigStatus(event.message ?? event.status);
      if (event.status === "error" || event.status === "offline")
        setters.setError(event.message ?? "Configuration is unavailable.");
      if (event.status === "ready") setters.setError("");
      break;
    case "action.error":
      setters.setError(event.message);
      break;
    case "action.notice":
      setters.setNotice(event.message);
      break;
    case "models.result":
      setters.setConfig((current) => ({
        ...current,
        models:
          event.providerId === current.providerId
            ? event.models
            : current.models,
      }));
      if (event.error) setters.setError(event.error);
      break;
  }
}
