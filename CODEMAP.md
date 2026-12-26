# Nexa Harness Code Map

This map points assistants to source symbols without implying that roadmap-only capabilities exist. Verify the referenced source when changing behavior.

## `packages/runtime` — VS Code-independent contracts and logic

### `src/index.ts`

- Re-exports `agent.ts`, `chat.ts`, `contextEditing.ts`, `configuration.ts`, `configFolders.ts`, `evaluation.ts`, `profiles.ts`, `protocol.ts` and `telemetry.ts` (`protocol.ts` re-exports `settings.ts` and `permissions.ts`).

### `src/protocol.ts`

- Constants/types: `PROTOCOL_VERSION`, `MAX_MESSAGE_CHARS`, `MAX_HISTORY_PAGE`, `MAX_MESSAGE_PAGE`, `SNAPSHOT_MESSAGE_LIMIT`, `MAX_HISTORY_QUERY_CHARS`, `MAX_PROMPT_PREVIEW_CHARS`, `MAX_SESSION_TITLE_CHARS`, `MAX_INSPECTION_CHARS`, `AGENT_MODES`, `AgentMode`.
- Schemas/types: `conversationMessageSchema` / `ConversationMessage` (optional assistant `durationMs`, `inputTokens`, `outputTokens`), `historySessionSchema` / `HistorySession`, `historyPromptSchema` / `HistoryPrompt`, `SessionCursor`, `PromptCursor`, `webviewMessageSchema` / `WebviewMessage` (incl. `history.*`, `session.open|delete|export`, `prompt.reuse`, `workspace.open`, `config.inspect`, `settings.native.open`), `runtimeEventSchema` / `RuntimeEvent` (incl. `history.*.result`, `history.changed`, `action.notice`, `config.inspect.result`).
- Ask/Plan messages: `chat.send` (optional mode), `agent.mode.select`; host events `agent.mode.state` and mode in `state.snapshot`.
- Workspace action messages: `workspace.file.create` (persisted assistant message ID plus optional bounded code-block index).
- Attachments: `MAX_ATTACHMENT_ITEMS`, `MAX_DROPPED_URIS`, `CURRENT_FILE_ATTACHMENT_ID` (`current-file`), `attachmentRefSchema` / `AttachmentRef` (`path`, `bytes`, optional `current`), optional user `conversationMessage.attachments`; webview messages `attachments.pick`, `attachments.add` (`uris`), `attachments.remove` (`id`); host event `attachments.state` (`items`, `maxFiles`, `maxTotalBytes`).
- Review: `REVIEW_DECISIONS`, `REVIEW_FILE_KINDS`, `REVIEW_HUNK_DECISIONS`, `MAX_REVIEW_FILES`/`HUNKS`/`HUNK_LINES`/`LINE_CHARS`; `reviewDiffLineSchema`, `reviewHunkSchema`, `reviewFileSchema`, `reviewOutcomeSchema`, `reviewStateSchema` (host event `review.state`, optional `cursor`, `outcome`, `reveal`, `roots`, `commandChanges`) with types; webview messages `review.decide`, `review.decideAll`, `review.restore`, `review.open`, `review.navigate`, `review.view.select`. Command review: `MAX_REVIEW_ROOTS`, `reviewRootSchema` / `ReviewRootInfo` (name and count only, no path), `commandChangeSchema` / `CommandChange`; messages `review.root.add`, `review.root.remove`, `review.command.decide`, `review.command.open`.
- `sessionUsageSchema` / `SessionUsage` — host event `session.usage`: provider-reported conversation spend (input/output/cached input), reported/unreported turn counts, and optional last-completed-request `context` occupancy. Sent after each snapshot and after every turn ends.
- `config.state` provider `recommendedModels` entries carry an optional `contextWindowTokens` and an optional `source` (`publisher` | `user`).
- Config files (config-synch): `CONFIG_FILE_GROUPS` / `ConfigFileGroup` (`settings`, `models`, `prompts`, `skills`, `mcpServers`, `voice`), `VoiceProviderView`, `ConfigIssue`; webview messages `config.sync`, `config.theme.set`, `config.file.edit` / `config.file.reset` (group + optional kebab-case id), `config.folder.open`; `config.state` gains `resources.prompts`, `voice`, `appearance.theme` and `configInfo` (`version`, `issues`); resource views carry `source` and `overridden`. Re-exports commons `themeSchema` / `Theme`.
- `RESOURCE_SETTING_GROUPS` / `ResourceSettingGroup`, `ResourceSettingView`, internal `resourceSettingIdSchema` and `resourceSettingViewSchema`; `config.resource.set` writes one user preference and `config.state.resources` projects the effective catalog without endpoints.
- Knowledge discovery and UI (addendum): `KNOWLEDGE_SCOPES` / KnowledgeScopeView, `KNOWLEDGE_SEARCH_SCOPES`, `KNOWLEDGE_DISCOVERY_MODES` / `KNOWLEDGE_DISCOVERY_STATES` / `KNOWLEDGE_DISCOVERY_STAGES` / `KNOWLEDGE_DISCOVERY_BUDGET_MODES` (and `*View` types), `KNOWLEDGE_SAVE_OUTCOMES`, `MAX_KNOWLEDGE_*`, knowledgeListEntrySchema / KnowledgeListEntryView, knowledgeSearchHitSchema / KnowledgeSearchHitView, knowledgeDiscoveryProgressSchema / KnowledgeDiscoveryProgressView (optional tokens, steps, toolCalls, segment, budgetMode/limits and continuable); webview messages knowledge.list|search|read|save, knowledge.discovery.start (budgetMode, continuation extraSteps|untilComplete)|cancel|status, knowledge.openFile, knowledge.fullView; host events knowledge.list.result|search.result|read.result|save.result|discovery.state|discovery.reasoning|discovery.status.result|changed; preferenceViewSchema and config.preference.set accept string (choice) values. `ToolCallingConversation.addUserMessage` appends a salvage instruction to live history; knowledge discovery preferences add `discoveryMaxAgentSteps|ToolCalls|TurnTokens|TurnSeconds`; events/log allowlists add `steps`, `toolCalls` and `segment`.
- Agent (Phase 5): `TOOL_ACTIVITY_STATUSES`, `ToolActivityStatus`, `MAX_TOOL_TARGET_CHARS`, `MAX_TOOL_ACTIVITIES`, `toolActivitySchema` / `ToolActivity`; `conversationMessageSchema.changes` (count-only `files`, `linesAdded`, `linesRemoved`, `commands`); webview messages `agent.permission.select`, `approval.respond` (`approve` | `approve-session` | `reject`), `approval.diff`, `agent.grants.revoke`; host events `agent.permission.state` (`preset`, offered `presets`, `grants`, `available`), `chat.tool` (no sequence; upsert by `callId`), and optional `run.tools` in `state.snapshot`.
- Phases 6–8: re-exports `HARNESS_PREFERENCE_DESCRIPTORS`, `HARNESS_SECTIONS` and their types (browser-safe); `MCP_SERVER_STATES`, internal `mcpServerStatusSchema` / `McpServerStatus` (origin only); `MEMORY_SCOPES`, `MEMORY_CATEGORIES`, `MAX_MEMORY_VIEW_RECORDS`, `MAX_MEMORY_CONTENT_CHARS`, internal `memoryIdSchema`, `memoryRecordViewSchema` / `MemoryRecordView`, `preferenceViewSchema`; `COMPACTION_STATUSES`. Webview messages `config.preference.set` (`null` resets), `context.compact`, `mcp.consent`, `mcp.reconnect`, `memory.refresh`, `memory.update`, `memory.delete`, `memory.clear`; host events `mcp.status`, `memory.state`, `context.compaction`; `config.state.preferences`/`memoryAvailable`; `session.usage.estimatedHistoryTokens`/`compaction`.

### `src/permissions.ts`

- Wraps the unified vocabulary in `@nexa-commons/sdk/permissions` (commons Phase 7): the matrix, labels, aliases and cell-wise tightening live there.
- `TOOL_OPERATIONS` / `ToolOperation` (incl. `script`), `PERMISSION_PRESETS` / `PermissionPreset` (the six offered unified ids: `read-only`, `ask-everything`, `ask-tools`, `auto-edit`, `session-unrestricted`, `unrestricted`), `DEFAULT_PERMISSION_PRESET` (`ask-tools`), `PERMISSION_PRESET_LABELS` (from commons), `PERMISSION_PRESET_DESCRIPTIONS` (harness wording), `SESSION_ONLY_PRESETS`, `GRANTABLE_OPERATIONS` / `GrantableOperation` (read, create, modify, delete, terminal, script, mcp, memory), `PermissionDecision` (`allow`/`ask`/`deny`), `HARNESS_PERMISSION_FLOOR` (network and outside-workspace denied), re-exported type `PermissionPolicy`.
- `permissionPolicy(preset)` (commons `presetPolicy` with the floor, `propose` → `ask`), `effectivePermissionPolicy(a, b)` (cell-wise stricter of turn snapshot and live preset), `decidePermission(presetOrPolicy, operation, grants, confirmRequested?)` (grants relax only `ask`, never `deny`; model `confirm` turns `allow` into `ask`), `migratePermissionPreset` (legacy `ask` → `ask-tools`, `ask-always` → `ask-everything`, `autonomous` → `unrestricted`; unoffered ids → undefined), `isGrantableOperation`, `isPermissionPreset`.

### `src/agent.ts`

- `MAX_AGENT_STEPS` (deprecated alias for the fallback), `DEFAULT_TOOL_RESULT_HEAD_CHARS` (16,000), `DEFAULT_TOOL_RESULT_TAIL_CHARS` (4,000), `MAX_TOOL_RESULT_CHARS` (deprecated total of head+tail), `AGENT_TOOL_SCHEMAS` (mutating and terminal tools accept optional `confirm`; includes `search_scripts`, `run_script` and `skill`), `AgentToolName`, `AgentToolArgs`, `AgentToolDefinition`, `SCRIPT_TOOL_NAMES`, `AGENT_TOOLS` (unconditional workspace tools), `agentToolDefinitions({ scripts, skills })`, `isAgentToolName`; internals `DESCRIPTIONS`, `definition`, `ALL_TOOL_NAMES`, `READ_TOOL_NAMES` (reads eligible for repeat short-circuit).
- `agentToolDefinitions({ scripts, skills, mcp, memory })` offers optional groups; `MCP_TOOL_NAMES` (`mcp_search_tools` read, `mcp_call_tool` `mcp`), `MEMORY_TOOL_NAMES` (`memory_recall` read, `memory_remember` `memory`); internal `optionalGroup`.
- Types `AgentToolStatus`, `AgentToolOutcome`, `ValidatedToolCall`, `AgentToolExecutor`, `AgentLoopOptions` (optional `governor: ResourceGovernor`, `onStep`, `resultLimit: { headChars, tailChars }`, `repeatReadLimit`, `nudgeAfterSteps`, `renudgeEvery`, `maxNoProgressSteps`), `AgentStepRecord` (per model request: `step`, `durationMs`, `toolCalls`, `resultChars`, optional input/output/cached/reasoning tokens, `elidedResults`; sizes only, no content), `AgentLoopUsage` (summed input/output/cached tokens, `peakStepInputTokens`, `elidedResults`, `repeatedReads`), `AgentLoopResult` (`stopReason`: `completed` | `max-steps` | `budget` | `no-progress`; `usage`).
- `runAgentLoop` — validates calls, reports invalid ones via `onInvalidCall`, reserves each call on the governor and charges reported tokens, aggregates per-step usage, reports each step through `onStep`, executes through the injected executor, bounds results to head+tail via `boundContent`, short-circuits repeated identical reads to an "unchanged" note (`repeatReadLimit`), stops at the step cap (`maxSteps`, supplied from `budget.maxAgentSteps` by Agent chat and discovery), budget exhaustion or abort; internals `abortIfNeeded`, `bounded`, `repeatedReadNote`, `executeCall`.

### `src/contextEditing.ts`

- `ToolResultPolicy`, `DEFAULT_TOOL_RESULT_POLICY` (keep last 2 steps, elide once 24K stale chars accumulate, keep a 600-char head), `ToolResultEntry`, `elisionMarker`, `elideStaleToolResults(entries, currentStep, policy)` — re-exported from `@nexa-commons/sdk/context` (batch, in-place, cache-friendly elision of stale tool output inside one agent turn). Also re-exports `boundContent` (head+tail bounding with a middle-omission marker), `middleOmissionMarker`, `RepeatCallTracker` / `toolCallFingerprint` / `stableJson` / `fnv1a64` (order-insensitive repeat detection) and their `BoundContent` / `BoundContentOptions` / `RepeatCallCount` types.

### `src/harnessSettings.ts`

- `HARNESS_SECTIONS` / `HarnessSection` (`context`, `budget`, `memory`, `mcp`, `knowledge`, `supervisor`), `DEFAULT_AGENT_STEPS`, `DEFAULT_SUPERVISOR_SYNC_SESSIONS`, `HARNESS_PREFERENCE_KEYS` / `HarnessPreferenceKey`, `HarnessPreferenceDescriptor` (commons `PreferenceDescriptor`), `HARNESS_PREFERENCE_DESCRIPTORS` (label, description, bounds and default per key; `memory.enabled` is `userOnly`; context adds `toolResultHeadChars`, `toolResultTailChars`, `repeatReadLimit`, `commandHeadChars`, `commandTailChars`, `commandTimeoutSeconds`), internal `num`, `descriptor`, `sectionSchema` (commons `preferenceSectionSchema`; publisher adds `memory.available`). The preference engine lives in NexaCommons `@nexa-commons/sdk/config/policy` (browser-safe).
- `harnessPublisherFields`, `harnessUserFields` — zone schemas spread into the publisher/user config schemas.
- `EffectiveHarnessSettings`, `HarnessPreferenceSource` (`user` | `publisher` | `default`), `HarnessPreferenceView`, `describeHarnessPreferences(publisher, user)`, `resolveHarnessSettings` (memory enabled only when available and user-consented), `validateHarnessPreference` (`null` clears), `applyHarnessPreference` (immutable single-key user-zone write) — the three delegate to commons `describePreferences`, `validatePreference`, `applyPreference`.

### `src/budget.ts`

- Re-exported from `@nexa-commons/sdk/context`: `BUDGET_RESOURCES` / `BudgetResource`, `BudgetLimits`, `BudgetSnapshot` (`costKnown: false`), `BudgetLease`, `BudgetReservation`, `BUDGET_RESOURCE_LABELS`.
- `ResourceGovernor` (commons) — constructor (`parent`, `now`), `child`, `exhausted`, `reserveToolCall` (all levels or none), `recordTokens` (`undefined` counts an unreported request), `snapshot`; private `#chain`, `#ownExhausted`.

### `src/compaction.ts`

- Re-exported from `@nexa-commons/sdk/context`: `estimateTokens` (chars/4), `shouldCompact`, `CompactableMessage`, `CompactionRecord`, `CompactionPlan`, `planCompaction` (continues after the previous compaction point and keeps the newest messages verbatim).
- Harness-owned: `MAX_COMPACTION_SUMMARY_CHARS`, `MAX_COMPACTION_INPUT_CHARS`, `compactionPrompt` (summarizer wording), `compactedPromptHistory` (wraps commons `compactedHistory`; summary replaces messages through `throughMessageId`).

### `src/localScripts.ts`

- `LocalScriptEntry`, `LocalScriptCatalog`, `LocalScriptDescriptor`, `LocalScriptSearchResult`; internal catalog, parameter, entry, snapshot version and search input schemas.
- `parseLocalScriptCatalog` — validates metadata, rejects duplicate IDs and descriptors larger than the response budget.
- `searchLocalScripts` — validates the query, applies caller-supplied admission, ranks deterministically, and returns bounded descriptors; helpers `descriptor`, `resultBytes`, `normalize`.
- `MAX_LOCAL_SCRIPT_STRING_CHARS`, `LOCAL_SCRIPT_FILE_PATTERN`, `LocalScriptArguments`, `parseLocalScriptArguments(entry, args)` — closed-object validation of run arguments against the entry's parameters.

### `src/scriptRelease.ts`

- Constants `SCRIPT_RELEASE_FILE`, `SCRIPT_SIGNATURE_FILE`, `SCRIPT_CATALOG_FILE`, `MAX_SCRIPT_RELEASE_BYTES`, `MAX_SCRIPT_FILE_BYTES`, `MAX_SCRIPT_RELEASE_TOTAL_BYTES`; internal `MAX_RELEASE_FILES`, `keyIdSchema`, `releasePath`, `releaseSchema`.
- Types `ScriptKeyRole` (`release`/`backup`), `TrustedScriptKey`, `ScriptReleaseErrorCode`, `ScriptReleaseStatement`, `ScriptReleasePolicy`, `VerifiedScriptRelease`, `CreateScriptReleaseInput`; class `ScriptReleaseError` (`code`).
- `scriptKeyId`, `generateScriptSigningKey`, `createScriptRelease` (publisher side), `verifyScriptRelease` (signature with non-revoked trusted key, backup-only revocations, app, extension version, rollback floor, file sizes/hashes, catalog). Internals `rawPublicKey`, `publicKeyObject`, `publicKeyOf`, `sha256`, `compareVersions`, `decodeSignature`, `findSigner`.

### `src/settings.ts`

- `SETTING_LIMITS`, `NumericSettingKey`, `NumericSettingDescriptor`, `NUMERIC_SETTING_DESCRIPTORS`, `validateNumericSetting`, `matchesSettingSearch`.

### `src/profiles.ts`

- `buildProfilePrompt` — applies per-turn Ask, Plan or Agent instructions without introducing another agent loop.

### `src/chat.ts`

- Types: `PromptMessage`, `ModelUsage` (optional `cachedInputTokens` from `input_token_details.cache_read`), `ModelChunk`, `ToolCallingConversation` (optional `elidedResults()`), `StreamingChatModel` (optional `startToolConversation(messages, tools)` for tool-capable adapters; its history applies `elideStaleToolResults` before each step), `ModelFactory`.
- `langChainMessages` — maps protocol roles to LangChain messages.
- `chunkText` — extracts text from provider chunks.
- `reasoningText` — extracts only provider-exposed reasoning text.
- `usageOf` / `isCount` — read valid provider-reported token counts.
- `createLangChainModelFactory` — constructs the registered provider adapter and returns its stream interface.

### `src/configuration.ts`

- Schemas/types: provider, publisher and user settings; `PublisherConfig`, `UserSettings`, `ProviderConfig`, `EffectiveSettings`, `PROVIDER_ADAPTERS`, `ProviderAdapter`, internal `ADAPTER_BASE_URLS`.
- `recommendedModelsSchema`, `RecommendedModels`, `RecommendedModel`, `MAX_RECOMMENDED_MODELS`, `MAX_CONTEXT_WINDOW_TOKENS` — the `models/recommended-models.json` catalog (optional `contextWindowTokens`); `resolveRecommendedModels` tags each merged `RecommendedModel` with the winning zone in `source`.
- `ATTACHMENT_LIMITS`, internal `agentConfigSchema`, `attachmentsConfigSchema`; `EffectiveAgentSettings`, `EffectiveAttachmentSettings`; `EffectiveSettings.agent` / `.attachments`.
- Review settings: `REVIEW_MODES` (`review`, `auto-keep`), `REVIEW_VIEWS` (`inline`, `side-by-side`), `REVIEW_HIGHLIGHTS` (`theme`, `amber`, `azure`, `paper`), `ReviewMode`, `ReviewView`, `ReviewHighlight`, internal `reviewConfigSchema` (`agent.review.mode`/`view`/`revealOnChange`/`highlight`), `EffectiveReviewSettings` on `EffectiveAgentSettings.review` (user ?? publisher ?? `review`/`inline`/`true`/`theme`).
- `resolveAgentSettings` (user may narrow presets and pick a default among them), `resolveAttachmentSettings` (files and MB → bytes).
- `resolveEffectiveSettings` — validates and resolves publisher defaults plus user overrides.
- `EffectiveMcpServer` and `EffectiveSkill`; internal `resourceFields`, `resourceList`, `mcpServerSchema`, `skillSchema`, `resourceOverridesSchema`, `resourceConfigFields` and `mergeResourceSettings` (= commons `mergeZoneItems`) combine bounded catalogs by ID, with user preference and provenance.
- `resolveRecommendedModels` — merges publisher and user model suggestions per provider with commons `mergeCatalogZones` (user wins; `hidden` removes).
- `ConfigFolders` (publisher/user MCP catalogs, skill folders and prompt entries passed to `resolveEffectiveSettings`); internal `appearanceSchema` (`appearance.theme`, commons `themeSchema`) on both zones; `EffectiveSettings.appearance` (user ?? publisher ?? commons `DEFAULT_THEME`) and `.prompts`.
- Internal `safeEndpoint` = commons `safeEndpointSchema()` (HTTPS, or HTTP on loopback). Shared helpers come from browser-safe `@nexa-commons/sdk/config/policy`.
- `providerDefaultBaseUrl` — publisher `defaultBaseUrl` or the adapter's built-in endpoint.

### `src/configFolders.ts`

- Folder catalogs in Flex Chat's layout and their zone merges (user wins by id; `source` and `overridden` flags). Types `ZoneSource`, `McpTransport`, `McpCatalog`, `McpCatalogServer`, `LegacyMcpServer`, `EffectiveMcpServer`, `SkillCatalogEntry`, `LegacySkill`, `EffectiveSkill`, `PromptCondition`, `PromptCatalogEntry`, `EffectivePrompt`.
- `MCP_TRANSPORTS` (`stdio`, `http`, `sse`), `mcpCatalogServerSchema` / `mcpCatalogSchema` (stdio `command`/`args` reject shell metacharacters via internal `UNSAFE_LAUNCH_CHARS`/`launchTextSchema`; http/sse `url` via the safe-endpoint rule), `mcpFingerprint` (consent identity: stdio command line, URL, or a legacy endpoint), `mcpLaunchSummary`, `resolveMcpServers`.
- `resolveSkills` (inline and folder skills), `PROMPT_CONDITIONS` (`always`, `agent`, `browser-tools`, `knowledge`), `resolvePrompts` (the persona is always enabled), `catalogTitle`. Internals `catalogIdSchema`, `fromCatalog`, `fromLegacy`, `fromSkillFolder`, `byId`, `withOverridden`.

### `src/telemetry.ts`

- `TelemetryMetadata` — allowlisted metadata output type.
- `projectTelemetryMetadata` — creates a strict content-free telemetry projection before a future exporter boundary.
- `isReadonlyRecord` — validates the optional nested persisted metadata shape.

### `src/evaluation.ts`

- Types: `LifecycleEvent`, `EvaluationFinding`, `EvaluationOutcome`.
- `evaluateRunLifecycle` — deterministic `run-lifecycle.v1` check over sanitized lifecycle events.

### `src/observability/` (exported from `src/index.ts`; collector and instrumentation are Node-only)

Execution-event mechanics live in NexaCommons `@nexa-commons/sdk/execution-events` (browser-safe) and `@nexa-commons/sdk/execution-events/instrumentation` (Node); see the NexaCommons `CODEMAP.md`. These files bind the harness catalog and keep the harness import surface unchanged.

- `events.ts`: harness catalog. Owns `EVENT_SCHEMA_VERSION`, `MAX_EVENT_BYTES`, `OPERATION_FAMILIES`, harness-only standalone events, `EVENT_PAYLOAD_KEYS`, `EVENT_CATALOG` (`defineEventCatalog`), derived `EVENT_REGISTRY`, `isRegisteredEventType`, `eventPayloadSchema`, `eventEnvelopeSchema`, `acceptedEventSchema`, `EventEnvelope`, `AcceptedEvent`; re-exports commons `UUID_PATTERN`, `uuidSchema`, `OPERATION_KINDS`, `EVENT_CATEGORIES`, `OPERATION_PHASES`, `collectorHealthSchema`. Harness-only: `sinkHealthSchema`, `observabilityHealthSchema`, `LOG_FIELD_KEYS`, `sanitizeLogFields`, `logRecordViewSchema`, `WEBVIEW_DIAGNOSTIC_CODES`, plus their inferred types.
- `instrumentation.ts`: `createInstrumentation(options)` and `sanitizeEventPayload` bind `EVENT_CATALOG` to the commons implementation; types `CorrelationContext`, `OperationSpec`, `OperationHandle` (`run`, `progress`, `waiting`, `resumed`, `linkFrom`, `complete`, `fail`, `cancel`), `Instrumentation` (`start`, `track`, `emit`, `currentContext`, `faults`), `InstrumentationOptions`, `EmitOptions`, `OperationRelation`.
- `collector.ts`: `EventCollector` extends the commons collector bound to `EVENT_CATALOG` (`streamId`, `publish`, `read`, `attach`, `subscribe`, `health`); types `PublishResult`, `EventGap`, `SubscriberBatch`, `ReadResult`, `CollectorOptions`.
- `projection.ts`: re-exports commons `createProjection`, `markProjectionGap`, `summarizeProjection` and types; `applyEvent(projection, event)` binds `EVENT_CATALOG`.
- `levels.ts`: `LOG_SEVERITY` (= commons `LOG_THRESHOLD_SEVERITY`), `LogThreshold`, `LogLevel`, `passes` (= commons `passesThreshold`) and `resolveModuleRule` (wraps commons `resolveModuleRule`) from browser-safe `@nexa-commons/sdk/observability/levels`; harness-owned logging settings schema, `parseLoggingConfig`, sink/module routing and the diagnostics override.

### Runtime tests

- `chat.test.ts` — fake LangChain provider mapping, reasoning and usage extraction.
- `configuration.test.ts` — effective settings, unsafe endpoint and adapter validation.
- `telemetry.test.ts` — canary exclusion and deterministic evaluator outcomes.
- `observability.test.ts` — event validation, collector ordering/gaps, projection, routing and logging-config parsing.
- `history.test.ts` — setting descriptors/search, history protocol bounds and `history.operation`/`workspace.navigation` registration.
- `profiles.test.ts` — Ask/Plan profile safety boundaries.
- `agent.test.ts` — agent loop, invalid tool calls, cancellation, step cap, preset policy, model confirmation, strictness and legacy migration.
- `localScripts.test.ts` — metadata rejection, permission/availability filtering, ranking, UTF-8 discovery response limits and argument validation.
- `scriptRelease.test.ts` — sign/verify round trip, tampering, untrusted/revoked keys, rollback and backup-only revocation.
- `configuration.test.ts` also covers agent preset narrowing and attachment limit defaults.
- `configFolders.test.ts` — stdio shell-metacharacter rejection, user-over-publisher replacement with override flags, and the always-on persona.

## `apps/vscode-extension` — authoritative VS Code host

### `src/extension.ts`

- `activate` — creates the Nexa Extension/Runtime output channels and observability, then initializes project scope, host, webview provider, commands and configuration listeners.
- `channelThreshold`, `readLoggingConfig` — map VS Code log levels and validate `nexa.logging.*`/`nexa.events.*` settings.
- `startHost` — binds the selected project to the diagnostics sinks and registers host and diagnostics commands.
- `deactivate` — disposes the active host and drains observability within a bounded deadline.
- `workspaceRoots` — reads workspace folder paths.
- `registerCommand` — registers user-visible commands with error reporting; passes command arguments through.
- `commandUris` — resolves `nexa.attachToChat` targets (Explorer multi-selection, a clicked resource, else the active editor).

### `src/chatHost.ts`

- `ChatHost` constructor, `resolveWebviewView`, `attachPanel`, `initialize`, `newSession` (logs `history.session.closed`, closes the current log file via `logging.closeLogFile`, then logs `history.session.created`), `openSession`, `cancelCurrentTurn`, `changeProjectRoot`, `dispose`.
- `ChatHost.#openStore` — opens project history with recovery notice or an in-memory fallback.
- `ChatHost.#querySessions`, `#queryPrompts`, `#pageMessages`, `#deleteSession`, `#exportSession`, `#reusePrompt` — Phase 3 history handlers (`history.operation` events).
- `ChatHost.#openWorkspaceReference` — validated editor navigation (`workspace.navigation`); `#inspectConfiguration` — read-only effective configuration without secrets.
- `ChatHost.#createFileFromMessage` — trusted workspace checks, confirmed create-only artifact generation and editor open (`workspace.file` operations).
- Attachments: public `attachUris` (the `nexa.attachToChat` command); fields `#attachments` (`AttachmentList`), `#currentFile`, `#dismissedCurrentFile`, `#currentFileRefresh`; `#attachmentLimits`, `#attachmentRoot`, `#pickAttachments` (multi-select dialog), `#addAttachments` (validate via `statWorkspaceFile`, whole-batch limits), `#removeAttachment`, `#visibleCurrentFile`, `#attachmentsStateEvent`, `#queueCurrentFileRefresh` / `#refreshCurrentFile` (active editor tracking), `#readAttachments` (reads on send within one byte budget). `#prepareTurn` builds the prompt history with `promptHistoryContents` and stores serialized context through `startTurn`; `#executeTurn` takes `promptHistory`. Module helper `parseFileUris`.
- Private `#initializeConfiguration` serializes startup and retry synchronization.
- `ChatHost.#applyProjectRoot` — swaps project-scoped storage after cancellation.
- `ChatHost.#dispose`, `#attach`, `#onMessage` — lifecycle and validated bridge handling.
- `ChatHost.#startTurn`, `#prepareTurn`, `#executeTurn`, `#logTurnOutcome`, `#cancelActiveTurn` — pinned provider and Ask/Plan profile stream lifecycle with `run` and `llm.request` operations and correlated diagnostics.
- `ChatHost.#startObserver`, `#stopObserver` — per-view observer snapshot, batched events, gap reset and health.
- `ChatHost.#logClientDiagnostic` — host-assigned severity and per-view rate limit for webview diagnostics.
- Types `InitialScreen` (`chat`, `history`, `settings`, `diagnostics`), `MessageOf`, `ViewState` (`viewKind`).
- Config files: `#syncConfiguration` (`config.sync`, forced publisher check), `#watchUserZone` (debounced watcher on `~/.nexa/configs/user` that reloads and republishes the snapshot), handlers for `config.theme.set`, `config.file.edit` (opens the file `ensureUserFile` returns), `config.file.reset` and `config.folder.open` (`user` or `publisher`); `#initializeConfiguration(force)`.
- `ChatHost.#refreshModels`, `#publishConfigState`, `#setStatus`, `#sendStatus`, `#sendSnapshot`, `#sessionUsageEvent`, `#publishSnapshot`, `#broadcast`, `#post`. `#sessionUsageEvent` builds `session.usage` and is sent after each snapshot and in `#executeTurn`'s `finally`. Cancelled and failed run events also persist reported tokens.
- Knowledge discovery and UI (addendum): `KNOWLEDGE_SCOPES` / KnowledgeScopeView, `KNOWLEDGE_SEARCH_SCOPES`, `KNOWLEDGE_DISCOVERY_MODES` / `KNOWLEDGE_DISCOVERY_STATES` / `KNOWLEDGE_DISCOVERY_STAGES` / `KNOWLEDGE_DISCOVERY_BUDGET_MODES` (and `*View` types), `KNOWLEDGE_SAVE_OUTCOMES`, `MAX_KNOWLEDGE_*`, knowledgeListEntrySchema / KnowledgeListEntryView, knowledgeSearchHitSchema / KnowledgeSearchHitView, knowledgeDiscoveryProgressSchema / KnowledgeDiscoveryProgressView (optional tokens, steps, toolCalls, segment, budgetMode/limits and continuable); webview messages knowledge.list|search|read|save, knowledge.discovery.start (budgetMode, continuation extraSteps|untilComplete)|cancel|status, knowledge.openFile, knowledge.fullView; host events knowledge.list.result|search.result|read.result|save.result|discovery.state|discovery.reasoning|discovery.status.result|changed; preferenceViewSchema and config.preference.set accept string (choice) values. Knowledge discovery preferences add `discoveryMaxAgentSteps|ToolCalls|TurnTokens|TurnSeconds`, and events/log allowlists add `steps`, `toolCalls` and `segment`.
- `src/knowledgeDiscovery.ts`: `KnowledgeDiscoveryRunner.start(mode, target?, { budgetMode, continuation })`, async `status()`, `cancel()`; private `#run`, `#runSegment`, `#flush`, `#checkpointFromState`, `#readCheckpoint`, `#saveCheckpoint`, `#clearCheckpoint`, `#snapshotProgress`, `#pushReasoning`, `#flushReasoning`, `#finishTurn`; checkpoint file `<project>\.nexa\data\knowledge-discovery\checkpoint.json`.
- `src/knowledgeDiscoveryBudget.ts`: `resolveDiscoveryBudget`, `applyContinuationBudget`, `flushBudget`, `parseCheckpoint`, `buildFlushPrompt`, `buildContinuationPrompt`, `KnowledgeDiscoveryBudget`, `KnowledgeDiscoveryCheckpoint`, `MAX_AUTO_CONTINUE_SEGMENTS`, `MAX_CHECKPOINT_*`; tests in `knowledgeDiscoveryBudget.test.ts`.
- Agent (Phase 5): constants `PERMISSION_PRESET_KEY` (legacy globalState key, migrated once), `PROPOSED_SCHEME` (`nexa-proposed:` content provider for diffs), `MAX_DIAGNOSTIC_LINES`; fields `#permissionOverride` (session-only preset), `#sessionGrants`, `#approvals`, `#toolLogger`; getter `#permissionPreset` (override, else configured default); `#migrateLegacyPermissionPreset`, `#resetChatScopedState` (override, attachments, dismissal and grants on new/opened chat or project change). `#executeTurn`'s agent branch builds an `AgentToolHost` and runs `runAgentLoop`, broadcasting `chat.tool`, summing usage across steps and logging each model request as TRACE `agent.step.finished` on `harness.llm`. Helpers `#agentUnavailableReason`, `#permissionStateEvent`, `#selectPermissionPreset`, `#resetGrants`, `#showProposedDiff`, `#formatDiagnostics`; module functions `addTokens`, `severityName`. Handlers for `agent.permission.select`, `approval.respond`, `approval.diff`, `agent.grants.revoke`; approvals expire in the turn's `finally`.
- `ChatHost.#nextSequence`, `#getOrCreateSession`, `#appendRunEventIfPossible`, `#html`.
- `createChatPanel` — opens the center-editor chat or settings panel.
- Command Palette API (used by `paletteCommands.ts`): `reviewDecideFile(decision, path?)` (file at the cursor when no path), `syncConfiguration`, `refreshConfigState`, `inspectConfigurationText`, getter `sessionGrantCount`, `resetToolApprovals`, `cleanUpHistory` (waits for a pending project change; `history.cleaned`), getter `memory`, `memoryChanged`, `mcpStatuses`, `permissionChoices` (`{ current, available }`), `selectPermissionPreset`, `setReviewHighlight`, `addReviewRoot` (folder picker), getters `currentSessionId`, `promptVersions`, `toolCatalog`, `catalogMcpTools`, `memoryBootstrapRunsDir` (trusted root with project memory only), `memoryBootstrapTarget` (root, runs folder and current provider/model route, or an error), `supervisor()` (lazy per-project `Supervisor`; `supervisor.db` beside history for a trusted persistent root, else in memory; disposed on project change and in `#dispose`; busy while a turn starts, runs or compacts).
- Command review: field `#commandReview` (`CommandReview`); `#reviewState` (adds `roots` and `commandChanges`), `#publishReview`, `#decideCommandChange` (modal before undo), `#openCommandChange`; `run_command` runs inside `CommandReview.observe`. The agent `toolRule` port reads `ToolCatalogStore.rule`; disabled built-ins are not offered to the model; the active prompt version is passed to `composeSystemPrompt` as `customPrompt`.
- `immutableSettings`, `isAbortError`, `safeErrorMessage` — host helpers.
- Phases 6–8: fields `#mcp` (`McpManager`), `#memory` (`MemoryService`), `#compacting`; `#createMemory` (project memory only for a trusted root; user memory in global storage), `#sessionGovernor` (per-chat parent budget), `#emitBudgetExhausted`, `#liveMemoryPort` (re-checks consent per call; `memory.operation` instrumentation), `#estimateHistoryTokens`, `#manualCompact` (refused during a turn), `#compact(trigger, settings, apiKey)` (`completed` | `skipped` | `failed` | `cancelled`), `#recordCompactionUsage`, `#publishMemoryState(list?)`. `#prepareTurn` refuses an exhausted chat budget and runs automatic compaction; the Agent branch passes the MCP/memory ports and a child governor. Handlers for `config.preference.set`, `context.compact`, `mcp.consent`, `mcp.reconnect` and `memory.*`. Module function `contextWindow(snapshot, settings)`.

### `src/configurationService.ts`

- Constants `APP_NAMESPACE`, `PUBLISHER_BASE_URL`, `PUBLISHER_ROOT` (`~/.nexa/configs/nexa-harness`), `USER_ROOT` (`~/.nexa/configs/user`); internal `LEGACY_ROOT` (`configs/apps/nexa-harness`), `MCP_FILENAME`, `VOICE_FILENAME`.
- `ConfigurationService` constructor, getter `snapshot`, methods `initialize({ force? })` (migrates, syncs with `preservedZone: "user"`, loads), `retry`, `saveTheme`, `saveReviewHighlight`, `ensureUserFile(group, id?)` (Customize: copies only that publisher entry into the user zone, or creates an empty file; returns the path), `resetUserFile(group, id?)` (removes the user entry/file and its override), `saveSelection`, `savePermissionPreset` (user `agent.defaultPermissionPreset`), `saveReviewView`, `saveSettings`, `saveResourcePreference`, `savePreference` (one harness preference via `applyHarnessPreference`; `null` resets), `readSkill` (contained read via commons `readContainedFile`, plus live revocation), `setApiKey`, `getApiKey`, `hasApiKey`, `discoverModels`, `refreshUserSettings`, private `#updateSettings` (serialized validation and persistence).
- Type `ConfigSnapshot` (incl. `recommendedModels`).
- Private methods: `#requireSnapshot`, `#loadSnapshot` (both zones via `configFolderLoader`, collects `issues`), `#readModelCatalog`, `#saveSettings`, `#ensureJson`, `#migrateLegacyLayout` (fill-only copy of the pre-0.4.0 tree; links skipped).
- Type `ConfigSnapshot` also carries `prompts` (`LoadedPrompts`), `folders`, `voice` and `issues`. Module helpers `exists`, `isLink`, `requireId`.

### `src/configFolderLoader.ts` and `src/systemPrompt.ts`

- `configFolderLoader.ts`: `Zone`, `MAX_PROMPT_BYTES`, `MAX_SKILL_BYTES`, `MAX_CATALOG_BYTES`, `PROMPT_VARIABLES` / `PromptVariableName`, `ZonePrompts`, `LoadedPrompts`, `ConfigIssues` (collects skipped files), `isMissing`, `readZonePrompts` (commons `resources` `parsePromptSource` plus a trial render), `mergeZonePrompts`, `readZoneSkills`, `readZoneMcp`, `readZoneVoice`, `mergeVoiceProviders`; internals `listEntries`, `legacyPersona` (old `prompts/assistant.md`), `trialRender`, `readJson`, `MAX_FOLDER_ENTRIES`, `CATALOG_ID`.
- `systemPrompt.ts`: `PromptContext` (incl. optional `customPrompt`, the active saved version), `composeSystemPrompt` (mode, browser-tool availability and toggles; persona always included; the custom prompt follows the prompt sources, before the code-owned mode profile). Tests: `systemPrompt.test.ts`; `configurationService.test.ts` covers migration, overrides, issues, ensure/reset.
- Helpers: `publisherFolderRoot`, `getWithTimeout`, `readBoundedJson`, `readBoundedText`, `readBoundedResponseText`, `readUserSettings`, `readSystemPrompt`, `isMissingFile`, `parseModelList`, `safeErrorMessage` (`atomicWrite` moved to `atomicFile.ts`).

### `src/sessionStore.ts`

- Constants/types: `HISTORY_SCHEMA_VERSION` (7: v3 added `messages.duration_ms`, v4 count-only `messages.change_stats` JSON, v5 `messages.attachments` refs and host-only `messages.attachment_context`, v6 `session_compactions`, v7 `messages.cached_input_tokens`), `MEMORY_DATABASE`, `StoredRunEvent`, `StoredEvent`, `SessionSummary`, `HistoryPage`, `MessagePage`, `SessionExport`.
- `SessionStore` property `persistent`; methods: constructor, `createSession`, `latestSession`, `getSession`, `searchSessions`, `searchPrompts`, `pageMessages`, `getPrompt`, `getMessage`, `exportSession`, `deleteSession`, `listMessages`, `listAttachmentContexts`, `appendMessage`, `startTurn` (optional attachment context), `finishTurn`, `appendRunEvent`, `listRunEvents`, `sessionUsage`, `getCompaction`, `saveCompaction`, `cleanUp(workspaceId, keepSessionId)` (deletes the workspace's message-less chats except the kept one, then WAL-checkpoints and `VACUUM`s; returns `removedSessions`, `beforeBytes`, `afterBytes`), `close`. `sessionUsage` totals provider-reported run-event tokens (including `context.compacted`) and counts unreported turns, never estimating them; its context figure comes from the last finished run.
- Private methods: `#checkDatabase`, `#migrate` (transactional; adds missing columns after the create script), `#hasColumn`, `#nextOrdinal`, `#nextEventSequence`, `#insertMessage`, `#insertRunEvent`, `#transaction` (commons `runSqliteTransaction`).
- Helpers: `openSessionStore` (commons `openWithCorruptRecovery` quarantines a corrupt file and reports `recoveredFrom`), `eventMetadata`, `tokenMetadata`, `sessionFromRow`, `roleColumn`, `eventTypeColumn`, `stringColumn`, `parseMetadata`, `optionalStringColumn`, `numberColumn`, `changeStatsColumn`, `attachmentsColumn`, `likePattern`, `messageFromRow`.

### Other host modules

- `src/historyExport.ts`: `HistoryExportFormat`, `HISTORY_EXPORT_VERSION`, `formatSessionExport`, `exportFileName`, internal `singleLine`.
- `src/workspaceLinks.ts`: `WorkspaceReferenceResult`, `resolveWorkspaceReference`; containment via NexaCommons `isPathContained`.
- `src/workspaceFiles.ts`: `MAX_WORKSPACE_READ_BYTES`, `MAX_WORKSPACE_CREATE_BYTES`, `WorkspaceCodeBlock`, `extractWorkspaceCodeBlocks`, `extensionForLanguage`, `statWorkspaceFile` (attachment validation without reading), `readWorkspaceFile`, `createWorkspaceFile`, `validateWorkspaceFileName`, `formatBytes`, internal `filesystemError`; containment and Windows-name checks via NexaCommons `isPathContained`/`isSafeWindowsFileName`.

- `src/attachments.ts`: `AttachmentCandidate`, `AttachmentItem`, `AttachmentFile`; `AttachmentList` — getters `items`, `totalBytes`, methods `has`, `add` (dedupes, throws over limits), `remove`, `clear`; `limitError`, `buildAttachmentContext` (untrusted delimited blocks), `withAttachmentContext`, `serializeAttachmentFiles`, `parseAttachmentFiles`, `promptHistoryContents` (keeps only the newest copy of a re-attached file), `samePath`, internal `pathKey`. Tests: `src/attachments.test.ts`.
- `src/project.ts`: `ProjectScope`, `resolveProjectRoot`, `createProjectScope`, `canonicalPath`, `samePath`.
- `src/logging.ts`: `LogLocation`, `Logger` (`log`, `child`, `isLevelEnabled`), `LogOutput`, `OutputChannelId`, `LoggingServiceOptions`, `LoggingService`, `LOG_FILE_PREFIX`, `LOG_FILE_PATTERN`, `prepareLogDirectory`, `logFileName`, `pruneLogFiles` (thin wrappers over commons `prepareContainedDirectory`, `segmentLogFileName`, `segmentLogFilePattern`, `pruneSegmentLogFiles`), internal `locationKey`, `CLOSE_FILE` queue marker. `FileSink` — constructor, `activeFile`, `configure`, `write`, `health`, `closeCurrentFile`, `dispose`, private `#flush`, `#schedule`, `#drain`, `#setState`. `createLoggingService` returns `logger`, `scoped`, `setConfig`, `setOverride`, `setLocation`, `location`, `databaseLocation`, `logDirectory`, `activeLogFile`, `closeLogFile`, `health`, `dispose`.
- `src/observability.ts`: `ObservabilityOptions`, `Observability` (`hostSessionId`, `logging`, `collector`, `instrumentation`, `health`, `queryLogs`, `setConfig`, `dispose`), `createObservability`.
- `src/databaseSink.ts`: `DatabaseLocation`, `DatabaseRetention`, `WorkerLike`, `DatabaseSinkOptions`, `toWorkerEvent`. `DatabaseSink` — constructor, `configure`, `writeLog`, `writeEvent`, `health`, `conflicts`, `query`, `flush`, `dispose`, private `#enqueue`, `#serialize`, `#drain`, `#ensureOpen`, `#request`, `#ensureWorker`, `#failPending`, `#setState`. `SinkError`.
- `src/observabilityWorker.ts` (worker thread; `node:` imports only): `WorkerLogRecord`, `WorkerEventRecord`, `WorkerLogQuery`, `WorkerRequest`, `WorkerResponse`, `WorkerLogRow`; internal `closeCurrent`, `openDatabase`, `write`, `maintain`, `query`, `errorCode`, `handle`.
- Tests: `src/sessionStore.test.ts`, `src/historyExport.test.ts`, `src/workspaceLinks.test.ts`, `src/project.test.ts`, `src/logging.test.ts`, `src/observability.test.ts` (real worker via `observabilityWorker.ts`).
- `src/workspaceFiles.test.ts` — create-only race, traversal, junction/symlink containment and artifact extraction.

### Agent host modules (Phase 5)

- `src/agentTools.ts`: `MAX_AGENT_READ_BYTES`, `MAX_AGENT_WRITE_BYTES`, `AgentToolError` (`code`), `ResolvedTarget`, `StagedChangeKind`, `StagedChange`, `contentHash`. `AgentWorkspace` — constructor, `resolve`, `readFile` (line ranges, records content hash), `listDirectory`, `searchText`, `stageCreate`, `stageEdit` (unique exact match), `stageDelete`, `apply` (re-checks hash/no-overwrite; modify uses `r+` + truncate on Windows), private `#root`, `#readBytes`, `#checkWriteSize`. Internals `lineCount`, `errorCode`, `toolFailure`, `decodeText`, `exists`, `RESOLVE_MESSAGES` (maps NexaCommons `resolveContainedPath` failures to harness messages), `PROTECTED_SEGMENTS` (`.git`, `.nexa`), search bounds. `resolve` uses `resolveContainedPath` with `linkPolicy: "contained"`.
- `src/agentExecutor.ts`: `PendingApprovalContext`, `AgentPermissionState`, `AgentExecutorPorts` (optional `scripts: ScriptToolPort`), `AgentChangeSummary`. `AgentToolHost` (implements `AgentToolExecutor`) — constructor, `execute` (incl. the `script` operation branch for `run_script`), private `#effectivePolicy` (cell-wise stricter of snapshot and current), `#denyingPreset` (names the preset in a deny message), `#stage`, `#approve`, `#read` (incl. `search_scripts`), `#audit` (emits content-free `argsHash`/`resultHash`/`resultChars` and, for `run_command`, a `classifyCommand` shell class + exit code). Internals `targetOf`, `optionalString`, `optionalNumber`, `verb`, `changeDetail`, `commandSummary`, module `SHELL_PATTERNS` (compiled `DEFAULT_VERIFICATION_PATTERNS`).
- `src/approvals.ts`: re-exports NexaCommons `@nexa-commons/sdk/approvals` — `ApprovalDecision`, `ApprovalOutcome`, `ApprovalBroker<T>` (`request`, `context`, `respond` false when unknown/answered/expired, `expireRun`).
- `src/commandRunner.ts`: re-exports NexaCommons `@nexa-commons/sdk/workspace` `COMMAND_TIMEOUT_MS`, `MAX_COMMAND_OUTPUT_CHARS`, `CommandResult`, `CommandOptions`, `ProcessOptions`, `ProcessResult`, `runProcess` (timeout, abort, byte caps, `taskkill /T /F`), `killProcessTree`; harness `commandEnvironment(source)` (drops secret-like and `ELECTRON_`/`VSCODE_`/`NEXA_DEV_` variables) and `runShellCommand` (defaults `env` to that environment).
- Tests: `src/agentTools.test.ts`, `src/agentExecutor.test.ts`, `src/approvals.test.ts`, `src/commandRunner.test.ts`.
- `agentExecutor.ts` (Phase 6/8): `PortResult`, `McpToolPort` (`search`, `call`), `MemoryToolPort` (`recall`, `remember`), `AgentExecutorPorts.mcp`/`.memory`; private `#external` runs approved MCP calls and memory saves after `decidePermission` and approvals.
- `agentExecutor.ts` (tool catalog): `ToolRule` (`disabled`, optional `decision`), `AgentExecutorPorts.toolRule(names)`, exported `stricterDecision(base, override)` (allow < ask < deny; never loosens), `catalogNames(call)` (tool and `server/tool` names a rule may match).

### MCP and memory host modules (Phases 6 and 8)

- `src/mcpManager.ts`: `MCP_CONSENT_KEY`, `McpClientHandle`, `McpClientFactory`, `ConsentStore`. `McpManager` — constructor, `reconcile` (connects only enabled, consented servers; consent keyed to `mcpFingerprint`, so a changed command line or URL asks again), `hasBrowserTools`, `setConsent`, `reconnect`, `statuses`, `port`, `dispose`; private `#consents`, `#consented`, `#connect`, `#close`, `#publish`, `#namespaces`, `#search` (NexaCommons `buildMcpNamespaces`/`searchMcpNamespaces`), `#call` (validates, times out, bounds results). `validateArguments` (= commons `validateToolArguments`); internals `defaultFactory`, `Connection`, `safeOrigin`, `bounded`, `raceAbort`.
- `src/memoryService.ts`: `looksLikeSecret` (re-exported from commons), `MemoryServiceOptions`, `BOOTSTRAP_ORIGIN` (`"bootstrap"`). `MemoryService` — constructor (NexaCommons `FileMemoryProvider` per scope), `hasProjectScope`, `setRetentionDays`, `purgeExpired` (commons `purgeExpiredMemory` per scope), `list`, `remember` (rejects secrets), `update`, `delete`, `clear`, `projectRecords`, `saveBootstrapFacts(facts, fingerprints)` (upserts validated bootstrap facts with source path/section/fingerprint; skips secrets; `memory.bootstrap.saved`), `clearBootstrap` (unpinned bootstrap records only; `memory.bootstrap.reset`), `recall` (re-ranks across scopes with NexaCommons `rankRecords`), `exportSnapshot` (commons `MemorySnapshot` of each scope's partitions), `importSnapshot` (secret-looking records and project records without a project scope are skipped; `memory.imported`), `port`, `dispose`; private `#init`, `#scopeId`, `#provider`, `#find`. Function `parseMemorySnapshot` (version 1, user/project partitions, commons `sanitizeMemoryRecords`). Internals `PROJECT_SCOPE_ID`, `view`.
- Tests: `src/harnessServices.test.ts`.
- `src/configBundle.ts`: `CONFIG_BUNDLE_FORMAT`, `ConfigBundleFile`, `ConfigBundle`; `collectUserZone(root, now?)` (root `settings.json` plus the six config folders; text files only, links skipped, secret-looking files counted in `skippedSecrets`, file/size limits), `parseConfigBundle` (format/version, safe relative paths in allowed folders, case-insensitive duplicates, size and credential checks), `summarizeConfigBundle`, `applyConfigBundle(root, bundle)` (real-path root, refuses links in the path or non-file targets, atomic temp-file writes). Tests: `src/configBundle.test.ts`.
- `src/paletteCommands.ts`: `PaletteCommandDeps`, `registerPaletteCommands(register, deps)` (`nexa.syncConfig`, `openModelExplorer`, `cleanUpHistory`, `resetToolApprovals`, `inspectResources`, `manageResources`, `manageMcpServers`, `showMcpLog`, `selectPermissionPreset`, `styleReviewWidget` (review highlight palettes), `addReviewRoot`, `exportConfiguration`, `importConfiguration`; also calls `registerPromptVersionCommands`, `registerToolCatalogCommand`, `registerMemoryBootstrapCommands` and `registerSupervisorCommands`); internal `registerMemoryCommands` (`nexa.memory.view`, `forget`, `clear`, `export`, `import`), `defaultFolder`, `formatBytes`, and the `Register` type.
- `src/atomicFile.ts`: `atomicWrite(path, contents)` (unique temp file + rename); `JsonStateFile<State>` — `path`, `current()` (re-reads when mtime/size change), `update(change)` (serialized; a throw saves nothing), private `#currentStamp`.
- `src/promptVersions.ts`: `PROMPT_VERSIONS_FILENAME` (`prompts\versions.json` in the user zone). `PromptVersions` (commons prompt-version store on `JsonStateFile`) — `list`, `active`, `activeText`, `create` (also activates), `activate`, `deactivate`, `remove`. `src/promptVersionCommands.ts`: `registerPromptVersionCommands(register, host, managePromptFiles)` (`nexa.editSystemPrompt` picker, `nexa.saveSystemPromptVersion` from the selection or document). Tests: `promptVersions.test.ts`.
- `src/toolCatalog.ts`: `TOOL_POLICIES_FILENAME` (`app-config\tool-policies.json`), `TOOL_POLICY_CHOICES` (`inherit`, `ask`, `deny`), `ToolPolicyChoice`, `CatalogTool`, `CatalogRow`, `builtinCatalogTools`, `mcpCatalogTools`. `ToolCatalogStore` — `rows`, `disabledBuiltins`, `rule(names)` (the strictest matching rule), `set`, private `#settings`. `src/toolCatalogCommand.ts`: `registerToolCatalogCommand` (`nexa.manageToolPolicies`). Tests: `toolCatalog.test.ts`.
- `src/memoryBootstrap.ts` (VS Code-free; NexaCommons `memory/bootstrap`): `BOOTSTRAP_SCOPE_ID`, `SCAN_PROFILES`, `BootstrapTarget` (`root`, `runsDir`, `route`), `BootstrapPlan`, `BootstrapOutcome`, `BootstrapHooks` (`onProgress`, `isCancelled`, `fetchImpl`, `runGit`); `planMemoryBootstrap(root, profile, hooks)` (discovery + Git history, token and batch estimate), `runMemoryBootstrap(target, plan, memory, hooks, now)` (extract, validate against files read and existing records, save, then write the run record), `lastMemoryBootstrap(runsDir)`, `resetMemoryBootstrap(runsDir, memory)`. `src/memoryBootstrapCommands.ts`: `registerMemoryBootstrapCommands` (`nexa.memory.bootstrap.update` with profile pick, cost consent and cancellable progress; `nexa.memory.bootstrap.reset`). Tests: `memoryBootstrap.test.ts`.
- `src/supervisorAudit.ts` (VS Code-free; NexaCommons `supervisor/service`): `DEFAULT_SYNC_SESSIONS` (fallback 200), `RunAudit`, `SupervisorOptions` (`sessionIds(limit)`, optional `syncSessions()` getter wired to `supervisor.syncSessions`), `supervisorDatabasePath(historyPath, trusted)`, `turnAuditsFromRunEvents(events)` (history run events → commons `TurnAudit`; ended runs only; per-call unique args/result hashes and result sizes; one `llm` event per `agent.step` so cache-hit/reasoning ratios are per-request and `llm.calls` equals the true step count; command shells classified content-free into `test`/`build`/`lint`/`typecheck`/`other`; failure kinds rejected/policy/error). `Supervisor` — `sync(sessionIds)` (records only runs not yet stored), `analyze(sessionId)`, `rescore()` (`{ added, rescored }`), `report()`, `clear()`, `dispose()`, private `#projectSessions`. Internals `auditOf`, `shellClassOf`, `FAILURES`, `UNPROMPTED`, `END_NAMES`, `timeOf`, `numberOf`, `stringOf`. `src/supervisorCommands.ts`: `registerSupervisorCommands(register, host, logger, openText)` (`nexa.supervisor.clear`, `.analyze` with metadata-only consent, `.rescore`, `.export`), `renderAnalysis(analysis)`. Tests: `supervisorAudit.test.ts`.

### Local Script Toolbox host modules (Windows)

- `src/scriptTrust.ts`: `SCRIPT_RELEASE_APP`, `TRUSTED_SCRIPT_KEYS` (production release key `9c3fd4fe8f9fdcbd` and backup key `80921e9de0a3df4e`), `REVOKED_SCRIPT_KEY_IDS`, `MIN_SCRIPT_SNAPSHOT_VERSION`, `ScriptTrustAnchors`, `scriptTrustAnchors({ production, env })` (dev-only `NEXA_DEV_SCRIPT_RELEASE_KEY` / `NEXA_DEV_SCRIPTS_DIR`).
- `src/scriptToolbox.ts`: `ScriptToolboxState`, `ScriptToolboxOptions`, `ScriptToolboxSource` (`remote`/`publisher`/`cache`), `ScriptReleaseReader`, `ScriptRemoteOutcome`. `ScriptToolbox` — constructor, getter `current`, `refresh({ remote? })` (serialized; remote, then publisher folder or dev override, then cache; returns the remote outcome), private `#refresh`, `#load` (verify one source; returns the release, `absent` or `rejected`), `#accept` (records highest version and revocations in `globalState`), `#latestCacheDir`, `#installPublisherRelease` (stages the verified publisher copy and restores it from cache when needed), `#writeReleaseFiles`, `#writeCache` (temp folder + rename, prunes old). Internals `HIGHEST_VERSION_KEY`, `REVOKED_KEYS_KEY`, `CACHE_PREFIX`, `readBounded`, `releaseFilePath`.
- `src/scriptRunner.ts`: `DEFAULT_SCRIPT_TIMEOUT_MS`, `MAX_SCRIPT_TIMEOUT_MS`, `MAX_SCRIPT_STDOUT_BYTES`, `MAX_SCRIPT_STDERR_BYTES`, `MAX_SCRIPT_RESULT_CHARS`, `MAX_SCRIPT_INPUT_BYTES`, `ScriptErrorCode`, `ScriptToolResult`, `ScriptToolPort` (`search`, `run`), `PinnedScriptPortOptions`, `pinnedScriptPort` (per-turn pin; `stale_snapshot` on change); internals `DETAILS`, `failure`, `execute` (Node `--permission` run of verified bytes in a temp folder, minimal environment).
- `chatHost.ts`: field `#scripts`; `SCRIPTS_FETCHED_CONFIG_KEY`; `#initializeConfiguration` refreshes it on Windows and fetches the hosted release once per accepted publisher config version; the Agent branch offers `agentToolDefinitions({ scripts })` and passes `pinnedScriptPort` only when Windows, a verified snapshot exists and the preset does not deny `script`.
- `configurationService.ts`: `publisherScriptsDir()` (verified installation directory), `readPublisherScriptFile(path, limit)` (bounded GET of `<publisher>/scripts/<path>`; `undefined` on 404). `ConfigurationService.initialize` reports whether a newer config is still pending before allowing a hosted release download.
- Tests: `src/scriptToolbox.test.ts` (verification, hosted release download/fallback, cache, rollback, revocation, real `--permission` runs, denied reads, invalid output, timeout, stale snapshot).
- Publisher tooling (not bundled): `tools/script-release/cli.mjs` (`keygen`, `sign`, `verify`; functions `fail`, `releaseFiles`, `keygen`, `sign`, `verify`) and `tools/script-release/example-scripts/`.

### Agent change review — `src/review/`

- `reviewModel.ts`: `StagedFile`, `netKind`, `buildHunks` (whole-file `h1` via commons `wholeFileHunk` for create/delete or over `MAX_REVIEW_HUNKS`), `countLines` (= commons `countTextLines`), `reviewKey`, `toReviewFile`; internal `hunkRows`. Re-exports commons `StagedHunk`, `HunkDecision`, `rebaseAfterUndo`, `pendingHunks`, `isDecided`.
- `reviewService.ts`: `ReviewWorkspace`, `DecisionOutcome`, `ReviewServiceOptions`, `decodeCheckpoint` (= commons `decodeCheckpointBytes`). `ReviewService` — `files`, `ownerId`, `file`, `pendingCount`, `track`, `decide`, `decideAll`, `restore`, `refresh`, `orphanedCheckpoints`, `release`, `recover`; private field `#owners` (commons `CheckpointOwnerRegistry`), `#enqueue`, `#decideNow`, `#undo`, `#restoreOriginal`, `#verify`, `#detectConflict`, `#replace`, `#setConflict`, `#settle`, `#settleCheckpoint`, `#ensureCheckpoint`, `#forget`. Internals `ReviewConflict`, `bytesHash`, `decode`, `userReason`; checkpoint entries use commons `checkpointBytesEntry`.
- `reviewController.ts`: `ORIGINAL_SCHEME` (`nexa-original`), `CHECKPOINT_MAX_AGE_MS`. `ReviewController` — `reviewing`, `apply`, `state`, `decide`, `decideAll` (modal before undo), `restore`, `open`, `navigate`, `selectView`, `hunkAtCursor`, `recoverOrphans`, `refreshHighlight` (recreates decorations for the configured highlight), `dispose`; private `#reveal`, `#originalUri`, `#isDirty`, `#changed`, plus decoration, CodeLens and status-bar helpers; module `createDecorations(highlight)`, `disposeDecorations`.
- `highlightStyle.ts`: `ReviewHighlightPalette`, `REVIEW_HIGHLIGHT_PALETTES` (Flex Chat's review-popup palettes as decoration colours; `theme` uses theme colours).
- `commandReview.ts`: `ReviewMemento`, `CommandReviewOptions`. `CommandReview` (commons `ShellReviewTracker`; added roots persisted in workspace state) — `roots`, `addRoot`, `removeRoot`, `observe(run)` (Git snapshots before/after an agent command), `changes`, `rootInfo`, `count`, `has`, `keep`, `keepAll`, `undo` (restores from `HEAD`), `absolutePath` (contained paths only). Tests: `commandReview.test.ts`.
- Wiring: `chatHost.ts` `showReview`, `reviewDecideAll`, `reviewDecideHunk`, `reviewNavigate`, `#createReview`, `#rememberProposal`, `#showProposedDiff`; `agentExecutor.ts` `AgentExecutorPorts.applyChange`; `extension.ts` `nexa.review.*` commands.
- Tests: `src/review/reviewService.test.ts`.

## `apps/webview` — shared React client

### `src/App.tsx`

- `Screen`, `SCREENS`, `SETTING_SECTIONS`.
- `App` — chat, history, config (the `settings` screen, labelled **Config**) and diagnostics screens, synchronized draft and Ask/Plan mode, event sequencing, notices and accessible controls. Applies the effective theme with commons `themeCustomProperties` and adds `theme-named` to `<main>` for a named palette (styles.css forces a dark colour scheme under a light VS Code theme).
- `App.updateDraft`, `App.submit`, `App.saveSettings`, `App.inspectConfiguration`, `App.loadEarlier` — draft/turn/settings/inspection/paging handlers.
- `App.startNewChat` — returns to the Chat screen, clears error/notice/transient reasoning and posts `session.new`.
- `Message` — renders a persisted message: role header with a reply copy icon (assistant only), transient `ReasoningBlock`, `ReplyContent` (assistant) or `MessageContent` (user), code-block file actions and the grey `turnSummary` line.
- `TransientReasoning`, `EMPTY_TRANSIENT`, `pruneRuns`, `appendReasoning`, `upsertTools`, `linkReasoning` — in-memory reasoning and tool activity by run, linked to the saved message on `chat.finished` (bounded to 50 runs / 400K chars; never persisted or sent to the host).
- `PermissionState`, `MODE_LABELS` — Agent availability/preset/grants from `agent.permission.state`; the composer shows the Agent option (disabled when unavailable), a permissions select and **Revoke chat grants**.
- `modelOptions` — Model dropdown entries: recommended (display names), provider default, discovered and current models, de-duplicated.
- `handleEvent` — applies validated snapshots, mode changes, stream deltas, errors, configuration, run usage and `session.usage` totals (reset on each snapshot).

### `src/UsageStrip.tsx` and `src/deepseekBilling.ts`

- `UsageStrip`, `UsageStripProps`: the model-strip items after Change. Internals:
  - `StripItem` — a pipe separator plus a `title` tooltip and `sr-only` detail.
  - `useMinuteClock` — re-renders each wall-clock minute.
- `formatTokens` and internal `trimDecimal` — compact `12.4K`/`1M` counts; `contextLabel(estimated, window)` — `~12K context (est.) · 40%`.

### `src/HarnessSettings.tsx` and `src/executionTree.ts`

- `HarnessSettings({ config, mcp, memory, query })`, `HarnessSettingsProps`, `HARNESS_SECTIONS` / `SectionId` (Recommended models, Prompts, Skills, MCP servers, Voice, Context, Budgets, Memory, Supervisor, Appearance; drives the Config jump bar), `visibleHarnessSections(query, config)`, `EntrySource`, `ResetFileActions` (whole-file Edit + Reset for `models` and `settings`); internals `PREFERENCE_SECTIONS`, `sectionResources`, `RecommendedModels` (per-provider list with source badge), `EntryActions` (Customize/Edit/Reset posting `config.file.edit`/`config.file.reset`), `FileButton`, `FolderHint`, `ThemePicker` (`config.theme.set`), `VoiceProviders` (source + Customize/Edit/Reset), `SOURCE_LABELS`, `MCP_STATE_LABELS`, `SCOPE_TITLES`, `descriptorsFor`, `SourceBadge`, `ResetButton`, `PreferenceField` (checkbox, or number committed on blur/Enter with range error), `ResourceToggles`, `McpServers`, `MemoryRecords` (two-step clear), `MemoryRow` (edit, pin, delete).
- `buildExecutionTree(operations)`, `ExecutionNode`, `ExecutionRun`; internals `MAX_DEPTH`, `reachesSelf`, `byStart`. Tests: `src/executionTree.test.ts`.
- `deepSeekBilling(now, timeZone?)` returns `DeepSeekBilling`: `peak`, `label`, `title`, `nextChangeAt`. Related exports and internals:
  - Export `isDeepSeekPeak`.
  - Internal `PEAK_WINDOWS_UTC`.
  - `utcHourToLocal`, which converts on `now`'s date so daylight saving time is correct.
  - `nextTransition` and `formatDistance`.
- Tests: `src/deepseekBilling.test.ts` (Vitest includes only `src/**/*.test.ts`; Playwright owns `e2e/`).
- `PaperclipIcon` — attach-file icon; `NEXA_BUILD_NUMBER`/`BUILD_TIME_LABEL` — build info in the bottom status bar (from `__NEXA_BUILD_NUMBER__`/`__NEXA_BUILD_TIME__`, declared in `src/build-info.d.ts` and defined in `vite.config.ts`).
- `Message` — renders persisted messages; assistant messages expose fenced-block file creation actions.

### `src/ConfigOverview.tsx`

- `ConfigOverview` — Config tab header: publisher version, valid/skipped-files pill with the issue list, **Sync now** (`config.sync`) and open-folder actions (`config.folder.open`). `useHighContrast` (watches the body's VS Code high-contrast classes; named themes yield to it); internals `HIGH_CONTRAST_CLASSES`, `isHighContrast`.

### `src/ChangesPanel.tsx`

- `ChangesPanel({ state })` — Changes tab; internals `ChangedFile`, `Hunk`, `KIND_MARKS`, `KIND_LABELS`, `CommandChanges` (files changed by agent commands, per-root Keep/Undo and open; `review.command.*`), `ReviewRoots` (reviewed folders by name with Add/Remove; `review.root.*`), `COMMAND_KIND_MARKS`, `COMMAND_KIND_LABELS`. Playwright: `e2e/review.spec.ts`.
- `ReviewPathsContext`, `useReviewPaths`, `reviewPathKey`, `reviewPaths`, `pendingCount` — shared with `App` (tab badge, reveal on `review.state.reveal`) and `TurnParts`.

### `src/TurnParts.tsx`, `src/replySections.ts` and `src/turnSummary.ts`

- `CopyButton({ text, label, className? })` — small icon that sends `clipboard.copy` with the raw Markdown source; shows a check and `"<label>: copied"` for 1.5s.
- `ReplyContent({ text })` — renders a reply by section, used for both finished and streaming replies:
  - each section gets a floating copy icon when there is more than one section;
  - each fenced code block gets a "Copy <lang> block" icon;
  - the visible text is identical to the source.
- `splitReplySections`, `ReplySection`, `ReplySegment`, `sectionCopyText`; internals `FENCE_OPEN`, `HEADING`, `MAX_SECTIONS` — splitting that keeps all text, with heading sections, nested code segments, fence-aware headings and unclosed fences while streaming.
- `ReasoningBlock({ text, streaming })` — always-visible reasoning section, about 10 lines tall with its own scrollbar; follows the stream while pinned to the bottom; reused by `KnowledgePanel` for transient discovery reasoning.
- `ToolActivityList({ activities })` — Agent tool cards (tool label, target, status/detail); internal `ApprovalActions` sends `approval.diff` / `approval.respond`; succeeded create/edit/delete cards in review show **Review change** (`review.open`); `WRITE_TOOLS`, `TOOL_LABELS`, `STATUS_LABELS`.
- `replyStats`, `ReplyStats`, `formatDuration`, `turnSummary` — model · duration · tokens · lines · code blocks · files referenced · files changed (+/−) · commands; unknown parts are omitted.
- Tests: `src/turnSummary.test.ts`, `src/replySections.test.ts`.

### `src/KnowledgePanel.tsx`, `src/KnowledgeEditor.tsx`, `src/KnowledgePreview.tsx`, `src/KnowledgeGraph.tsx`, `src/knowledgeGraphLayout.ts`

- `KnowledgePanel({ config, full? })` — Project/User scope, search/list/reader, Monaco edit/save with revision handling; discovery dialog chooses mode, target and per-run budget (`knowledge` dedicated limits or `standard` Agent limits) and shows the effective numbers; progress shows factual counts, measured input/output tokens, steps/tool calls, segment, save/flush message and a 10-line transient reasoning window; after partial/cancel/failed the checkpoint offers **Continue +N steps** or **Continue until complete**; **Stop & save findings** requests the bounded salvage pass. Helpers `numberPreference`, `formatNumber`, `formatDurationSeconds`, `elapsedLabel`.


- `KnowledgeGraph({ nodes, edges, truncated, selectedPath, onOpen })` - dependency-free SVG link graph: columns by link depth, curved edges with arrow markers, hover/selection highlighting, keyboard-activatable nodes (Enter/Space), broken-link list, truncation note. Layout comes from `layoutKnowledgeGraph(nodes, edges)` (pure; BFS from root nodes, deterministic rows).
- Tests: `src/knowledgeGraphLayout.test.ts`.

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

- `Diagnostics` — observer subscription lifecycle, health, operation counts, the default Execution tab, events tab and filters; `reduceObserver` applies snapshot/events/reset/health messages.
- `ExecutionView` (newest 30 runs), `ExecutionItem` (tree item with status, duration, error code, anomaly), `STATUS_LABELS`, `formatDuration`.
- `HealthSummary`, `EventDetail`, `optionalField`, `LogsView` (keyset paging, request correlation, unavailable state).
- `ErrorBoundary` — `getDerivedStateFromError`, reports `webview.error.render` and offers retry.

### UI/build verification

- `src/main.tsx` installs error reporting and mounts `App` inside `ErrorBoundary`.
- `vite.config.ts` builds static webview assets into the extension's `media` folder.
- `playwright.config.ts`, `e2e/chat.spec.ts`, `e2e/diagnostics.spec.ts`, `e2e/history.spec.ts`, `e2e/phase4.spec.ts`, `e2e/agent.spec.ts`, `e2e/review.spec.ts`, `e2e/harness.spec.ts` — browser smoke coverage using a stub VS Code bridge.
- `vitest.config.ts` — keeps Playwright specs out of Vitest discovery.
