import { useEffect, useRef, useState, type FormEvent } from "react";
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
  type RuntimeEvent,
  type SessionUsage,
} from "@nexa-harness/runtime/protocol";
import { send, subscribe } from "./bridge.js";
import { Diagnostics } from "./Diagnostics.js";
import { History } from "./History.js";
import { MessageContent } from "./MessageContent.js";
import { CopyButton, ReasoningBlock, ReplyContent } from "./TurnParts.js";
import { turnSummary } from "./turnSummary.js";
import { UsageStrip } from "./UsageStrip.js";
import type {
  ConfigurationState,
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
 * Provider reasoning kept in webview memory only, keyed by run and linked to
 * the reply it produced. Bounded so long sessions cannot grow it unboundedly.
 */
interface TransientReasoning {
  readonly byRun: Readonly<Record<string, string>>;
  readonly runOfMessage: Readonly<Record<string, string>>;
}

const MAX_REASONING_RUNS = 50;
const MAX_REASONING_CHARS = 400_000;

function appendReasoning(
  current: TransientReasoning,
  runId: string,
  text: string,
): TransientReasoning {
  const byRun = { ...current.byRun };
  delete byRun[runId];
  byRun[runId] = ((current.byRun[runId] ?? "") + text).slice(
    -MAX_REASONING_CHARS,
  );
  const runs = Object.keys(byRun);
  for (const stale of runs.slice(
    0,
    Math.max(0, runs.length - MAX_REASONING_RUNS),
  ))
    delete byRun[stale];
  return { ...current, byRun };
}

function linkReasoning(
  current: TransientReasoning,
  runId: string,
  messageId: string,
): TransientReasoning {
  if (current.byRun[runId] === undefined) return current;
  return {
    ...current,
    runOfMessage: { ...current.runOfMessage, [messageId]: runId },
  };
}

interface AppProps {
  readonly initialScreen: string;
}

type Screen = "chat" | "history" | "settings" | "diagnostics";

const SCREENS: readonly Screen[] = [
  "chat",
  "history",
  "settings",
  "diagnostics",
];

const SETTING_SECTIONS = {
  model: ["Provider", "Model", "API key", "refresh models", "discovery"],
  endpoint: ["OpenAI-compatible API endpoint", "base URL", "server", "local"],
} as const;

export function App({ initialScreen }: AppProps) {
  const [screen, setScreen] = useState<Screen>(
    SCREENS.find((item) => item === initialScreen) ?? "chat",
  );
  const [sessionId, setSessionId] = useState("");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<readonly ConversationMessage[]>([]);
  const [run, setRun] = useState<ActiveRun>();
  const [reasoning, setReasoning] = useState<TransientReasoning>({
    byRun: {},
    runOfMessage: {},
  });
  const [mode, setMode] = useState<AgentMode>("ask");
  const [usage, setUsage] = useState<SessionUsage>();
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
        setUsage,
      });
    });
    send({ type: "ready", protocolVersion: PROTOCOL_VERSION });
    return stop;
  }, []);

  const liveReasoning =
    run === undefined ? "" : (reasoning.byRun[run.id] ?? "");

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
  const noSettingsMatch =
    !showModelSection && !showEndpoint && visibleNumeric.length === 0;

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
    setReasoning({ byRun: {}, runOfMessage: {} });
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
    <main className="app-shell">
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
              screen === "settings" ? "nav-button active" : "nav-button"
            }
            onClick={() => setScreen("settings")}
          >
            Settings
          </button>
          <button
            className={
              screen === "diagnostics" ? "nav-button active" : "nav-button"
            }
            onClick={() => setScreen("diagnostics")}
          >
            Diagnostics
          </button>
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
              <p className="eyebrow">Preferences</p>
              <h1 id="settings-title">Model and chat settings</h1>
              <p>
                Publisher defaults and your choices are resolved together.
                Changes apply to the next turn.
              </p>
            </div>
          </div>
          <div className="settings-tools">
            <label className="history-search">
              <span className="sr-only">Search settings</span>
              <input
                type="search"
                aria-label="Search settings"
                placeholder="Search settings…"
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
          <form className="settings-form" onSubmit={saveSettings}>
            {showModelSection && (
              <>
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
                    disabled={!config.ready || selectedModels.length === 0}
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
                      inputMode={descriptor.integer ? "numeric" : "decimal"}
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
            {noSettingsMatch && (
              <p className="field-hint">No settings match your search.</p>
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
                  Use HTTPS, or HTTP on localhost. API keys are sent to this
                  endpoint.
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
                Available options come from the installed provider
                configuration.
              </span>
            </div>
          </form>
          <details
            className="inspection"
            onToggle={(event) => {
              if (event.currentTarget.open && inspection === undefined)
                inspectConfiguration();
            }}
          >
            <summary>Effective configuration (read-only)</summary>
            <p className="field-hint">
              The values the runtime will use, including publisher defaults and
              your overrides. API keys are never shown.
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
      ) : screen === "diagnostics" ? (
        <Diagnostics />
      ) : screen === "history" ? (
        <History onOpenChat={() => setScreen("chat")} />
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
                  Ask a question or plan a change. Workspace files are only
                  attached when you select them; generated files require your
                  separate confirmation.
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
                        runId === undefined ? undefined : reasoning.byRun[runId]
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

          <form className="composer" onSubmit={submit}>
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
                    <option key={item} value={item}>
                      {item === "ask" ? "Ask" : "Plan"}
                    </option>
                  ))}
                </select>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Attach workspace file"
                  title="Attach workspace file"
                  disabled={!config.ready || run !== undefined}
                  onClick={() => send({ type: "workspace.file.attach" })}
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
          <button className="text-button" onClick={() => setScreen("settings")}>
            Change
          </button>
          <UsageStrip
            providerId={config.providerId}
            usage={usage}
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
        </section>
      )}
    </main>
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
}: {
  readonly message: ConversationMessage;
  readonly reasoning?: string | undefined;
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
      {assistant ? (
        <ReplyContent text={message.content} />
      ) : (
        <MessageContent text={message.content} />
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
  readonly setUsage: (value: SessionUsage | undefined) => void;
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
      break;
    case "agent.mode.state":
      setters.setMode(event.mode);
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
        reportedTurns: event.reportedTurns,
        unreportedTurns: event.unreportedTurns,
        ...(event.context === undefined ? {} : { context: event.context }),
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
