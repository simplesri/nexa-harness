# Nexa Harness Code Map

This map points assistants to source symbols without implying that roadmap-only capabilities exist. Verify the referenced source when changing behavior.

## `packages/runtime` — VS Code-independent contracts and logic

### `src/index.ts`

- Re-exports `chat.ts`, `configuration.ts`, `evaluation.ts`, `profiles.ts`, `protocol.ts` and `telemetry.ts` (`protocol.ts` re-exports `settings.ts`).

### `src/protocol.ts`

- Constants/types: `PROTOCOL_VERSION`, `MAX_MESSAGE_CHARS`, `MAX_HISTORY_PAGE`, `MAX_MESSAGE_PAGE`, `SNAPSHOT_MESSAGE_LIMIT`, `MAX_HISTORY_QUERY_CHARS`, `MAX_PROMPT_PREVIEW_CHARS`, `MAX_SESSION_TITLE_CHARS`, `MAX_INSPECTION_CHARS`, `AGENT_MODES`, `AgentMode`.
- Schemas/types: `conversationMessageSchema` / `ConversationMessage` (optional assistant `durationMs`, `inputTokens`, `outputTokens`), `historySessionSchema` / `HistorySession`, `historyPromptSchema` / `HistoryPrompt`, `SessionCursor`, `PromptCursor`, `webviewMessageSchema` / `WebviewMessage` (incl. `history.*`, `session.open|delete|export`, `prompt.reuse`, `workspace.open`, `config.inspect`, `settings.native.open`), `runtimeEventSchema` / `RuntimeEvent` (incl. `history.*.result`, `history.changed`, `action.notice`, `config.inspect.result`).
- Ask/Plan messages: `chat.send` (optional mode), `agent.mode.select`; host events `agent.mode.state` and mode in `state.snapshot`.
- Workspace action messages: `workspace.file.attach` and `workspace.file.create` (persisted assistant message ID plus optional bounded code-block index).
- `sessionUsageSchema` / `SessionUsage` — host event `session.usage`: provider-reported conversation spend (input/output), reported/unreported turn counts, and optional last-completed-request `context` occupancy. Sent after each snapshot and after every turn ends.
- `config.state` provider `recommendedModels` entries carry an optional `contextWindowTokens`.

### `src/settings.ts`

- `SETTING_LIMITS`, `NumericSettingKey`, `NumericSettingDescriptor`, `NUMERIC_SETTING_DESCRIPTORS`, `validateNumericSetting`, `matchesSettingSearch`.

### `src/profiles.ts`

- `buildProfilePrompt` — applies per-turn Ask or Plan instructions without introducing another agent loop.

### `src/chat.ts`

- Types: `PromptMessage`, `ModelUsage`, `ModelChunk`, `StreamingChatModel`, `ModelFactory`.
- `langChainMessages` — maps protocol roles to LangChain messages.
- `chunkText` — extracts text from provider chunks.
- `reasoningText` — extracts only provider-exposed reasoning text.
- `usageOf` — reads valid provider-reported token counts.
- `createLangChainModelFactory` — constructs the registered provider adapter and returns its stream interface.

### `src/configuration.ts`

- Schemas/types: provider, publisher and user settings; `PublisherConfig`, `UserSettings`, `ProviderConfig`, `EffectiveSettings`, `PROVIDER_ADAPTERS`, `ProviderAdapter`, internal `ADAPTER_BASE_URLS`.
- `recommendedModelsSchema`, `RecommendedModels`, `RecommendedModel`, `MAX_RECOMMENDED_MODELS`, `MAX_CONTEXT_WINDOW_TOKENS` — the `models/recommended-models.json` catalog (optional `contextWindowTokens`).
- `resolveEffectiveSettings` — validates and resolves publisher defaults plus user overrides.
- `resolveRecommendedModels` — merges publisher and user model suggestions per provider (user wins; `hidden` removes).
- `providerDefaultBaseUrl` — publisher `defaultBaseUrl` or the adapter's built-in endpoint.

### `src/telemetry.ts`

- `TelemetryMetadata` — allowlisted metadata output type.
- `projectTelemetryMetadata` — creates a strict content-free telemetry projection before a future exporter boundary.
- `isReadonlyRecord` — validates the optional nested persisted metadata shape.

### `src/evaluation.ts`

- Types: `LifecycleEvent`, `EvaluationFinding`, `EvaluationOutcome`.
- `evaluateRunLifecycle` — deterministic `run-lifecycle.v1` check over sanitized lifecycle events.

### `src/observability/` (exported from `src/index.ts`; collector and instrumentation are Node-only)

- `levels.ts`: `LOG_SEVERITY`, `LogThreshold`, `LogLevel`, `LOG_SINK_IDS`, `LogSinkId`, `MODULE_PATTERN`, `DIAGNOSTIC_CODE_PATTERN`, `loggingConfigSchema`, `LoggingConfig`, `LoggingConfigInput`, `DEFAULT_LOGGING_CONFIG`, `parseLogThreshold`, `parseLoggingConfig` (merges partial per-sink settings), `acceptsRecord`, `withDiagnosticsOverride`. Internal: `isPlainObject`, `resolveModuleRule`, `moduleThreshold`, `sinkThreshold`, `passes`.
- `events.ts`: `EVENT_SCHEMA_VERSION`, `MAX_EVENT_BYTES`, `UUID_PATTERN`, `SAFE_STRING_PATTERN`, `uuidSchema`, `OPERATION_KINDS`, `EVENT_CATEGORIES`, `OPERATION_PHASES`, `OPERATION_FAMILIES`, `EVENT_REGISTRY`, `isRegisteredEventType`, `EVENT_PAYLOAD_KEYS`, `eventPayloadSchema`, `eventEnvelopeSchema`, `acceptedEventSchema`, `sinkHealthSchema`, `collectorHealthSchema`, `observabilityHealthSchema`, `LOG_FIELD_KEYS`, `sanitizeLogFields`, `logRecordViewSchema`, `WEBVIEW_DIAGNOSTIC_CODES`, plus their inferred types.
- `instrumentation.ts`: `CorrelationContext`, `OperationSpec`, `OperationHandle` (`run`, `progress`, `waiting`, `resumed`, `linkFrom`, `complete`, `fail`, `cancel`), `Instrumentation` (`start`, `track`, `emit`, `currentContext`, `faults`), `sanitizeEventPayload`, `createInstrumentation`.
- `collector.ts`: `EventCollector` — constructor, `streamId`, `publish`, `read`, `attach`, `subscribe`, `health`, private `#enqueue`; types `PublishResult`, `EventGap`, `SubscriberBatch`, `ReadResult`, `CollectorOptions`.
- `projection.ts`: `createProjection`, `markProjectionGap`, `applyEvent`, `summarizeProjection`, internal `upsertOperation`; types `OperationStatus`, `OperationSummary`, `OperationLink`, `ExecutionProjection`.

### Runtime tests

- `chat.test.ts` — fake LangChain provider mapping, reasoning and usage extraction.
- `configuration.test.ts` — effective settings, unsafe endpoint and adapter validation.
- `telemetry.test.ts` — canary exclusion and deterministic evaluator outcomes.
- `observability.test.ts` — event validation, collector ordering/gaps, projection, routing and logging-config parsing.
- `history.test.ts` — setting descriptors/search, history protocol bounds and `history.operation`/`workspace.navigation` registration.
- `profiles.test.ts` — Ask/Plan profile safety boundaries.

## `apps/vscode-extension` — authoritative VS Code host

### `src/extension.ts`

- `activate` — creates the Nexa Extension/Runtime output channels and observability, then initializes project scope, host, webview provider, commands and configuration listeners.
- `channelThreshold`, `readLoggingConfig` — map VS Code log levels and validate `nexa.logging.*`/`nexa.events.*` settings.
- `startHost` — binds the selected project to the diagnostics sinks and registers host and diagnostics commands.
- `deactivate` — disposes the active host and drains observability within a bounded deadline.
- `workspaceRoots` — reads workspace folder paths.
- `registerCommand` — registers user-visible commands with error reporting.

### `src/chatHost.ts`

- `ChatHost` constructor, `resolveWebviewView`, `attachPanel`, `initialize`, `newSession` (logs `history.session.closed`, closes the current log file via `logging.closeLogFile`, then logs `history.session.created`), `openSession`, `cancelCurrentTurn`, `changeProjectRoot`, `dispose`.
- `ChatHost.#openStore` — opens project history with recovery notice or an in-memory fallback.
- `ChatHost.#querySessions`, `#queryPrompts`, `#pageMessages`, `#deleteSession`, `#exportSession`, `#reusePrompt` — Phase 3 history handlers (`history.operation` events).
- `ChatHost.#openWorkspaceReference` — validated editor navigation (`workspace.navigation`); `#inspectConfiguration` — read-only effective configuration without secrets.
- `ChatHost.#attachWorkspaceFile`, `#createFileFromMessage` — trusted workspace checks, bounded user-selected reads, confirmed create-only artifact generation and editor open (`workspace.file` operations).
- Private `#initializeConfiguration` serializes startup and retry synchronization.
- `ChatHost.#applyProjectRoot` — swaps project-scoped storage after cancellation.
- `ChatHost.#dispose`, `#attach`, `#onMessage` — lifecycle and validated bridge handling.
- `ChatHost.#startTurn`, `#prepareTurn`, `#executeTurn`, `#logTurnOutcome`, `#cancelActiveTurn` — pinned provider and Ask/Plan profile stream lifecycle with `run` and `llm.request` operations and correlated diagnostics.
- `ChatHost.#startObserver`, `#stopObserver` — per-view observer snapshot, batched events, gap reset and health.
- `ChatHost.#logClientDiagnostic` — host-assigned severity and per-view rate limit for webview diagnostics.
- Types `InitialScreen` (`chat`, `history`, `settings`, `diagnostics`), `MessageOf`, `ViewState` (`viewKind`).
- `ChatHost.#refreshModels`, `#publishConfigState`, `#setStatus`, `#sendStatus`, `#sendSnapshot`, `#sessionUsageEvent`, `#publishSnapshot`, `#broadcast`, `#post`. `#sessionUsageEvent` builds `session.usage` and is sent after each snapshot and in `#executeTurn`'s `finally`. Cancelled and failed run events also persist reported tokens.
- `ChatHost.#nextSequence`, `#getOrCreateSession`, `#appendRunEventIfPossible`, `#html`.
- `createChatPanel` — opens the center-editor chat or settings panel.
- `immutableSettings`, `isAbortError`, `safeErrorMessage` — host helpers.

### `src/configurationService.ts`

- `ConfigurationService` constructor, getter `snapshot`, methods `initialize`, `retry`, `saveSelection`, `saveSettings`, `setApiKey`, `getApiKey`, `hasApiKey`, `discoverModels`, `refreshUserSettings`.
- Type `ConfigSnapshot` (incl. `recommendedModels`).
- Private methods: `#requireSnapshot`, `#loadSnapshot`, `#readModelCatalog`, `#saveSettings`.
- Helpers: `publisherFolderRoot`, `getWithTimeout`, `readBoundedJson`, `readBoundedText`, `readBoundedResponseText`, `readUserSettings`, `readSystemPrompt`, `atomicWrite`, `isMissingFile`, `parseModelList`, `safeErrorMessage`.

### `src/sessionStore.ts`

- Constants/types: `HISTORY_SCHEMA_VERSION` (3: adds `messages.duration_ms`), `MEMORY_DATABASE`, `StoredRunEvent`, `StoredEvent`, `SessionSummary`, `HistoryPage`, `MessagePage`, `SessionExport`.
- `SessionStore` property `persistent`; methods: constructor, `createSession`, `latestSession`, `getSession`, `searchSessions`, `searchPrompts`, `pageMessages`, `getPrompt`, `getMessage`, `exportSession`, `deleteSession`, `listMessages`, `appendMessage`, `startTurn`, `finishTurn`, `appendRunEvent`, `listRunEvents`, `sessionUsage`, `close`. `sessionUsage` totals provider-reported run-event tokens and counts unreported turns, never estimating them; its context figure comes from the last finished run.
- Private methods: `#checkDatabase`, `#migrate` (transactional; adds missing columns after the create script), `#hasColumn`, `#nextOrdinal`, `#nextEventSequence`, `#insertMessage`, `#insertRunEvent`, `#transaction`.
- Helpers: `openSessionStore`, `isCorruptDatabase`, `eventMetadata`, `tokenMetadata`, `sessionFromRow`, `roleColumn`, `eventTypeColumn`, `stringColumn`, `parseMetadata`, `optionalStringColumn`, `numberColumn`, `likePattern`, `messageFromRow`.

### Other host modules

- `src/historyExport.ts`: `HistoryExportFormat`, `HISTORY_EXPORT_VERSION`, `formatSessionExport`, `exportFileName`, internal `singleLine`.
- `src/workspaceLinks.ts`: `WorkspaceReferenceResult`, `resolveWorkspaceReference`, internal `contains`.
- `src/workspaceFiles.ts`: `MAX_WORKSPACE_READ_BYTES`, `MAX_WORKSPACE_CREATE_BYTES`, `WorkspaceCodeBlock`, `extractWorkspaceCodeBlocks`, `extensionForLanguage`, `readWorkspaceFile`, `createWorkspaceFile`, `validateWorkspaceFileName`, internal `isContained`, `filesystemError`.

- `src/project.ts`: `ProjectScope`, `resolveProjectRoot`, `createProjectScope`, `canonicalPath`, `samePath`.
- `src/logging.ts`: `LogLocation`, `Logger` (`log`, `child`, `isLevelEnabled`), `LogOutput`, `OutputChannelId`, `LoggingServiceOptions`, `LoggingService`, `prepareLogDirectory`, `logFileName`, `pruneLogFiles`, internal `locationKey`, `CLOSE_FILE` queue marker. `FileSink` — constructor, `activeFile`, `configure`, `write`, `health`, `closeCurrentFile`, `dispose`, private `#flush`, `#schedule`, `#drain`, `#setState`. `createLoggingService` returns `logger`, `scoped`, `setConfig`, `setOverride`, `setLocation`, `location`, `databaseLocation`, `logDirectory`, `activeLogFile`, `closeLogFile`, `health`, `dispose`.
- `src/observability.ts`: `ObservabilityOptions`, `Observability` (`hostSessionId`, `logging`, `collector`, `instrumentation`, `health`, `queryLogs`, `setConfig`, `dispose`), `createObservability`.
- `src/databaseSink.ts`: `DatabaseLocation`, `DatabaseRetention`, `WorkerLike`, `DatabaseSinkOptions`, `toWorkerEvent`. `DatabaseSink` — constructor, `configure`, `writeLog`, `writeEvent`, `health`, `conflicts`, `query`, `flush`, `dispose`, private `#enqueue`, `#serialize`, `#drain`, `#ensureOpen`, `#request`, `#ensureWorker`, `#failPending`, `#setState`. `SinkError`.
- `src/observabilityWorker.ts` (worker thread; `node:` imports only): `WorkerLogRecord`, `WorkerEventRecord`, `WorkerLogQuery`, `WorkerRequest`, `WorkerResponse`, `WorkerLogRow`; internal `closeCurrent`, `openDatabase`, `write`, `maintain`, `query`, `errorCode`, `handle`.
- Tests: `src/sessionStore.test.ts`, `src/historyExport.test.ts`, `src/workspaceLinks.test.ts`, `src/project.test.ts`, `src/logging.test.ts`, `src/observability.test.ts` (real worker via `observabilityWorker.ts`).
- `src/workspaceFiles.test.ts` — create-only race, traversal, junction/symlink containment and artifact extraction.

## `apps/webview` — shared React client

### `src/App.tsx`

- `Screen`, `SCREENS`, `SETTING_SECTIONS`.
- `App` — chat, history, settings and diagnostics screens, synchronized draft and Ask/Plan mode, event sequencing, notices and accessible controls.
- `App.updateDraft`, `App.submit`, `App.saveSettings`, `App.inspectConfiguration`, `App.loadEarlier` — draft/turn/settings/inspection/paging handlers.
- `App.startNewChat` — returns to the Chat screen, clears error/notice/transient reasoning and posts `session.new`.
- `Message` — renders a persisted message: role header with a reply copy icon (assistant only), transient `ReasoningBlock`, `ReplyContent` (assistant) or `MessageContent` (user), code-block file actions and the grey `turnSummary` line.
- `TransientReasoning`, `appendReasoning`, `linkReasoning` — in-memory reasoning by run, linked to the saved message on `chat.finished` (bounded to 50 runs / 400K chars; never persisted or sent to the host).
- `modelOptions` — Model dropdown entries: recommended (display names), provider default, discovered and current models, de-duplicated.
- `handleEvent` — applies validated snapshots, mode changes, stream deltas, errors, configuration, run usage and `session.usage` totals (reset on each snapshot).

### `src/UsageStrip.tsx` and `src/deepseekBilling.ts`

- `UsageStrip`, `UsageStripProps`: the model-strip items after Change. Internals:
  - `StripItem` — a pipe separator plus a `title` tooltip and `sr-only` detail.
  - `useMinuteClock` — re-renders each wall-clock minute.
- `formatTokens` and internal `trimDecimal` — compact `12.4K`/`1M` counts.
- `deepSeekBilling(now, timeZone?)` returns `DeepSeekBilling`: `peak`, `label`, `title`, `nextChangeAt`. Related exports and internals:
  - Export `isDeepSeekPeak`.
  - Internal `PEAK_WINDOWS_UTC`.
  - `utcHourToLocal`, which converts on `now`'s date so daylight saving time is correct.
  - `nextTransition` and `formatDistance`.
- Tests: `src/deepseekBilling.test.ts` (Vitest includes only `src/**/*.test.ts`; Playwright owns `e2e/`).
- `PaperclipIcon` — attach-file icon; `NEXA_BUILD_NUMBER`/`BUILD_TIME_LABEL` — build info in the bottom status bar (from `__NEXA_BUILD_NUMBER__`/`__NEXA_BUILD_TIME__`, declared in `src/build-info.d.ts` and defined in `vite.config.ts`).
- `Message` — renders persisted messages; assistant messages expose fenced-block file creation actions.

### `src/TurnParts.tsx`, `src/replySections.ts` and `src/turnSummary.ts`

- `CopyButton({ text, label, className? })` — small icon that sends `clipboard.copy` with the raw Markdown source; shows a check and `"<label>: copied"` for 1.5s.
- `ReplyContent({ text })` — renders a reply by section, used for both finished and streaming replies:
  - each section gets a floating copy icon when there is more than one section;
  - each fenced code block gets a "Copy <lang> block" icon;
  - the visible text is identical to the source.
- `splitReplySections`, `ReplySection`, `ReplySegment`, `sectionCopyText`; internals `FENCE_OPEN`, `HEADING`, `MAX_SECTIONS` — splitting that keeps all text, with heading sections, nested code segments, fence-aware headings and unclosed fences while streaming.
- `ReasoningBlock({ text, streaming })` — always-visible reasoning section, about 10 lines tall with its own scrollbar; follows the stream while pinned to the bottom.
- `replyStats`, `ReplyStats`, `formatDuration`, `turnSummary` — model · duration · tokens · lines · code blocks · files referenced; unknown parts are omitted.
- Tests: `src/turnSummary.test.ts`, `src/replySections.test.ts`.

### `src/History.tsx`, `src/MessageContent.tsx`, `src/types.ts`

- `History` — conversation/prompt tabs, debounced search, latest-request correlation, keyset `Load more`, open/reuse/export/delete; helpers `emptyList`, `formatTime`, type `ListState`.
- `MessageContent` — clickable path references that send `workspace.open`.
- `src/fileReferences.ts`: `findFileReferences`, `FileReference`, internal `FILE_REFERENCE` — bridge-free path detection shared by `MessageContent` and `turnSummary`.
- `ProviderOption` (incl. `recommendedModels`), `ModelOption` (optional `contextWindowTokens`), `ConfigurationState`.
- `EventSetters` — React state update boundary for host events.

### `src/bridge.ts`

- `send` — schema-validates webview-to-host messages.
- `subscribe` — validates host events before dispatch to UI state.
- `reportDiagnostic`, `installErrorReporting` — browser-safe client diagnostics (static codes, counts and durations only).
- Exports `PROTOCOL_VERSION`, `OBSERVER_PROTOCOL_VERSION`.

### `src/Diagnostics.tsx` and `src/ErrorBoundary.tsx`

- `Diagnostics` — observer subscription lifecycle, health, operation counts, events tab and filters; `reduceObserver` applies snapshot/events/reset/health messages.
- `HealthSummary`, `EventDetail`, `optionalField`, `LogsView` (keyset paging, request correlation, unavailable state).
- `ErrorBoundary` — `getDerivedStateFromError`, reports `webview.error.render` and offers retry.

### UI/build verification

- `src/main.tsx` installs error reporting and mounts `App` inside `ErrorBoundary`.
- `vite.config.ts` builds static webview assets into the extension's `media` folder.
- `playwright.config.ts`, `e2e/chat.spec.ts`, `e2e/diagnostics.spec.ts`, `e2e/history.spec.ts`, `e2e/phase4.spec.ts` — browser smoke coverage using a stub VS Code bridge.
- `vitest.config.ts` — keeps Playwright specs out of Vitest discovery.
