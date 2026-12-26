# Key Files

Quick navigation for developers. See [the coding-assistant symbol map](CODEMAP.md) for classes, methods and functions.

## Product and phase documentation

- [AGENTS.md](AGENTS.md) — repository instructions, phase workflow, privacy and testing requirements.
- [README.md](README.md) — setup, development checks, current capability boundary and data locations.
- [Architecture design](DOCS/DESIGN/ARCHITECTURE/NexaRuntime-Final-Architecture-Design.md) — target runtime and acceptance criteria.
- [Logging foundation](DOCS/DESIGN/LOGGING/Nexa-Harness-Phase-1-Logging-and-Instrumentation.md) and [execution watcher](DOCS/DESIGN/LOGGING/Nexa-Harness-Phase-2-Visual-Execution-and-Advanced-Observability.md) — diagnostics, event and projection requirements.
- [Implementation roadmap](DOCS/ROADMAPS/Nexa-Coding-Assistant-Roadmap.md) — phase scope and current checkpoint.
- [Token efficiency & runaway-turn roadmap](DOCS/ROADMAPS/Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md) — consolidated context/token audit, repeated-read root cause, and phased fixes; and the [Flex Chat fix roadmap](DOCS/ROADMAPS/FlexChat-Token-Efficiency-and-Runaway-Fix-Roadmap.md) for the sibling repo.
- [Deferred design inventory](DOCS/DIFFERED/Nexa-Design-Deferred-Items.md) — cross-check of design topics and future work.
- [Local Script Toolbox](DOCS/DESIGN/TOOLING/Local-Scripts-Simple-Design.md), [publisher script signing know-how](DOCS/KNOW-HOW/Publisher-Script-Signing-and-Key-Management.md) and [toolbox deferred work](DOCS/DIFFERED/Local-Script-Toolbox-Deferred.md) — toolbox phases, release signing, key rotation, revocation and what is not built yet.
- [Agent loop surface & prompt maintenance](DOCS/KNOW-HOW/Agent-Loop-Surface-and-Prompt-Maintenance.md) — the full inventory of what the loop touches (tools, MCP, skills, memory, OKF, tool search, scripts, LLM settings) and how to maintain the prompts (skills/memory/OKF) without busting the prompt cache.
- [Script release CLI](tools/script-release/cli.mjs) and [example scripts](tools/script-release/example-scripts/) — publisher `keygen`/`sign`/`verify` and the initial three scripts.
- [Development logs](DOCS/DEV_LOG/) — phase/slice history and exact validation results.

## Workspace and build

- [Extension launch configuration](.vscode/launch.json) and [pre-launch build task](.vscode/tasks.json) — start an Extension Development Host with the workspace build.
- [package.json](package.json) — workspace scripts and shared tooling.
- [pnpm-workspace.yaml](pnpm-workspace.yaml) — workspace package registration and build-script policy.
- [tsconfig.base.json](tsconfig.base.json) — shared TypeScript safety settings.
- [eslint.config.mjs](eslint.config.mjs) — workspace lint configuration.

## Runtime and contracts — `packages/runtime`

- [index.ts](packages/runtime/src/index.ts) — runtime public exports.
- [protocol.ts](packages/runtime/src/protocol.ts) — validated, versioned host/webview event schemas.
- [profiles.ts](packages/runtime/src/profiles.ts) — Ask/Plan/Agent prompt-profile instructions pinned per turn.
- [profiles.test.ts](packages/runtime/src/profiles.test.ts) — Ask/Plan profile safety and output-shape tests.
- [agent.ts](packages/runtime/src/agent.ts) — Agent tool schemas and the bounded `runAgentLoop` (validation, executor seam, cancellation, step cap, per-turn usage totals, head+tail tool-result bounding and repeated-read short-circuit).
- [contextEditing.ts](packages/runtime/src/contextEditing.ts) — Batch elision of stale tool results, head+tail `boundContent` and `RepeatCallTracker` repeat detection within an agent turn (controls quadratic input-token growth); re-exports `@nexa-commons/sdk/context`.
- [permissions.ts](packages/runtime/src/permissions.ts) — the six offered Agent presets over the unified `@nexa-commons/sdk/permissions` vocabulary: harness capability floor, descriptions, grantable operations, `decidePermission`, cell-wise `effectivePermissionPolicy` and legacy-id migration.
- [agent.test.ts](packages/runtime/src/agent.test.ts) — agent loop, invalid calls, cancellation and permission policy tests.
- [localScripts.ts](packages/runtime/src/localScripts.ts) — toolbox catalog validation, deterministic discovery and script argument validation (`parseLocalScriptArguments`).
- [localScripts.test.ts](packages/runtime/src/localScripts.test.ts) — rejection, discovery policy, ranking, UTF-8 response budget and argument tests.
- [scriptRelease.ts](packages/runtime/src/scriptRelease.ts) — Ed25519 signed script releases: key IDs, key generation, signing and verification (signature, role, revocation, rollback, file hashes, catalog) ([tests](packages/runtime/src/scriptRelease.test.ts)).
- [chat.ts](packages/runtime/src/chat.ts) — LangChain provider adapters and stream normalization.
- [configuration.ts](packages/runtime/src/configuration.ts) — publisher/user schemas and effective settings resolution, including catalog merging for MCP servers and skills (zone merging and safe-endpoint checks come from NexaCommons `config/policy`).
- [configFolders.ts](packages/runtime/src/configFolders.ts) — folder catalogs shared with Flex Chat's layout: `mcp/mcp.json` (stdio/http/sse, no shell metacharacters, consent fingerprints), skill folders, prompt-file catalog entries and `voice/providers.json`, plus their publisher/user merges with source and `overridden` flags ([tests](packages/runtime/src/configFolders.test.ts)).
- [settings.ts](packages/runtime/src/settings.ts) — shared numeric setting bounds/descriptors, validation and settings search used by schemas, protocol and UI.
- [history.test.ts](packages/runtime/src/history.test.ts) — history/settings protocol bounds, setting helpers and history event registration.
- [harnessSettings.ts](packages/runtime/src/harnessSettings.ts) — publisher-tunable context, budget (including Agent and discovery step limits), memory, MCP and Supervisor scan-depth preferences: descriptors with code-owned bounds, publisher/user zone schemas, source-attributed views, resolution and validated single-key writes (the engine is NexaCommons `config/policy`; the harness owns the descriptors).
- [budget.ts](packages/runtime/src/budget.ts) — `ResourceGovernor` (from `@nexa-commons/sdk/context`): parent/child token, time, tool-call and concurrency budgets with all-or-nothing reservations; unknown cost is disclosed.
- [compaction.ts](packages/runtime/src/compaction.ts) — estimated-token trigger and compaction planning (from `@nexa-commons/sdk/context`), plus the harness summarizer prompt and prompt history that substitutes the stored summary.
- [harness.test.ts](packages/runtime/src/harness.test.ts) — preference resolution, governor reservation and compaction tests.
- [telemetry.ts](packages/runtime/src/telemetry.ts) — strict metadata-only projection boundary.
- [evaluation.ts](packages/runtime/src/evaluation.ts) — deterministic, versioned run-lifecycle evaluation.

### Observability — `packages/runtime/src/observability`

- [levels.ts](packages/runtime/src/observability/levels.ts) — log levels (severity math from NexaCommons `observability/levels`), logging settings schema, `parseLoggingConfig`, per-sink/module routing and the temporary diagnostics override.
- [events.ts](packages/runtime/src/observability/events.ts) — harness event catalog (families, payload keys) bound via NexaCommons `defineEventCatalog`; envelope/health schemas and allowlisted log fields.
- [instrumentation.ts](packages/runtime/src/observability/instrumentation.ts) — binds the harness catalog to NexaCommons `createInstrumentation` (operation lifecycle, AsyncLocalStorage correlation).
- [collector.ts](packages/runtime/src/observability/collector.ts) — harness-bound NexaCommons `EventCollector` (sequencing, ring buffer, dedupe, gap reporting).
- [projection.ts](packages/runtime/src/observability/projection.ts) — browser-safe projection re-exported from NexaCommons; `applyEvent` binds the harness catalog.
- [observability.test.ts](packages/runtime/src/observability.test.ts) — event, collector, projection and config regressions.

## VS Code extension host — `apps/vscode-extension`

- [extension.ts](apps/vscode-extension/src/extension.ts) — activation, commands (including **Attach to Nexa**), panel registration and project-root changes.
- [paletteCommands.ts](apps/vscode-extension/src/paletteCommands.ts) — Flex Chat–parity Command Palette actions (config sync, model explorer, prompts/skills, MCP, permission presets, review highlight style, extra review folders, config export/import, history clean-up, memory); each drives an existing host or configuration service and registers the command modules below.
- [promptVersions.ts](apps/vscode-extension/src/promptVersions.ts) and [promptVersionCommands.ts](apps/vscode-extension/src/promptVersionCommands.ts) — saved system prompt versions in the user zone (`prompts\versions.json`) and the **System Prompt Versions** / **Save System Prompt Version** commands ([tests](apps/vscode-extension/src/promptVersions.test.ts)).
- [toolCatalog.ts](apps/vscode-extension/src/toolCatalog.ts) and [toolCatalogCommand.ts](apps/vscode-extension/src/toolCatalogCommand.ts) — per-tool off/ask/deny rules (`app-config\tool-policies.json`) that can only tighten the permission preset, and the **Manage Tool Catalog** command ([tests](apps/vscode-extension/src/toolCatalog.test.ts)).
- [memoryBootstrap.ts](apps/vscode-extension/src/memoryBootstrap.ts) and [memoryBootstrapCommands.ts](apps/vscode-extension/src/memoryBootstrapCommands.ts) — **Update/Reset Project Memory**: plan, consent, extract and validate project facts with NexaCommons `memory/bootstrap` ([tests](apps/vscode-extension/src/memoryBootstrap.test.ts)).
- [supervisorAudit.ts](apps/vscode-extension/src/supervisorAudit.ts) and [supervisorCommands.ts](apps/vscode-extension/src/supervisorCommands.ts) — the observe-only Supervisor: maps content-free history run events to NexaCommons `supervisor/service` turn audits in `.nexa\data\supervisor.db` (project-wide scans read `supervisor.syncSessions` conversations), feeding per-request `llm` events (cache/reasoning ratios) and content-free shell classes for `run_command`; plus the analyze/re-score/export/clear commands ([tests](apps/vscode-extension/src/supervisorAudit.test.ts)).
- [atomicFile.ts](apps/vscode-extension/src/atomicFile.ts) — atomic temp-file writes and the serialized `JsonStateFile` used by prompt versions and the tool catalog.
- [configBundle.ts](apps/vscode-extension/src/configBundle.ts) — user-zone configuration export/import: path, size and credential validation and link-safe atomic writes ([tests](apps/vscode-extension/src/configBundle.test.ts)).
- [chatHost.ts](apps/vscode-extension/src/chatHost.ts) — shared host-owned chat/session state, streaming, cancellation, webview bridge, attachments (picker, drop, current editor file, read on send) and Agent turns (configured/session permission presets, approvals, proposed-diff provider, diagnostics, commands).
- [agentTools.ts](apps/vscode-extension/src/agentTools.ts) — `AgentWorkspace`: contained (NexaCommons `resolveContainedPath`, `contained` link policy), protected-path-aware reads/search and staged create/edit/delete with no-overwrite and stale-content checks.
- [agentExecutor.ts](apps/vscode-extension/src/agentExecutor.ts) — `AgentToolHost`: enforces the effective preset and grants, requests approvals, applies changes, runs commands, audits decisions.
- [approvals.ts](apps/vscode-extension/src/approvals.ts) — re-exports the one-shot, run-scoped `ApprovalBroker` from NexaCommons `approvals`.
- [commandRunner.ts](apps/vscode-extension/src/commandRunner.ts) — approved shell commands; `runProcess` (timeout, head+tail bounded output, process-tree kill) comes from NexaCommons `workspace` (PowerShell on Windows, sh elsewhere); the harness keeps its secret-filtered environment (`NEXA_DEV_` prefix); not sandboxed.
- Local Script Toolbox (Windows): [scriptTrust.ts](apps/vscode-extension/src/scriptTrust.ts) — compiled-in publisher keys, revocations, rollback floor and dev overrides; [scriptToolbox.ts](apps/vscode-extension/src/scriptToolbox.ts) — verifies hosted releases, installs them in the app's `scripts` directory, keeps an offline cache, and records rollback/revocation state; [configurationService.ts](apps/vscode-extension/src/configurationService.ts) — gates the hosted download on accepted publisher config and reads signed release files; [scriptRunner.ts](apps/vscode-extension/src/scriptRunner.ts) — per-turn pinned `search_scripts`/`run_script` port running verified bytes under the Node permission model ([tests](apps/vscode-extension/src/scriptToolbox.test.ts)).
- [mcpManager.ts](apps/vscode-extension/src/mcpManager.ts) — MCP connections (stdio or HTTP/SSE) for enabled, user-consented servers (consent bound to the command line or URL fingerprint), status, deferred tool search and validated, bounded tool calls (argument validation from NexaCommons `mcp`).
- [knowledgeService.ts](apps/vscode-extension/src/knowledgeService.ts) - OKF knowledge adapter: `KnowledgeToolService` over commons `@nexa-commons/sdk/knowledge` (search/read/save/list under `%USERPROFILE%\.nexa\knowledge`), serves the Knowledge tab and emits allowlisted `knowledge.*` / `knowledge.ui.*` events and `storage.knowledge` logs; Ask/Plan create-only on the agent path ([tests](apps/vscode-extension/src/knowledgeService.test.ts)).
- [knowledgeDiscovery.ts](apps/vscode-extension/src/knowledgeDiscovery.ts) - `KnowledgeDiscoveryRunner`: Build/Sync Project Knowledge as a separate history session on the configured model with the `project-knowledge-discovery` skill (and its embedded curation policy), read-only workspace tools plus knowledge tools, the routing prompt excluded, project-bound saves, dedicated knowledge budgets, bounded salvage pass after limits/cancel, project-local checkpoint with continue-for-N-steps/until-complete, live tokens and bounded transient reasoning, real progress/cancel and `knowledge.discovery.*` events.
- [knowledgeDiscoveryBudget.ts](apps/vscode-extension/src/knowledgeDiscoveryBudget.ts) - pure discovery budget/checkpoint helpers: dedicated vs standard limits, continuation and flush budgets, checkpoint validation/parsing, flush and continuation prompts ([tests](apps/vscode-extension/src/knowledgeDiscoveryBudget.test.ts)).
- [KnowledgePanel.tsx](apps/webview/src/KnowledgePanel.tsx), [KnowledgeEditor.tsx](apps/webview/src/KnowledgeEditor.tsx), [KnowledgePreview.tsx](apps/webview/src/KnowledgePreview.tsx), [KnowledgeGraph.tsx](apps/webview/src/KnowledgeGraph.tsx), [knowledgeGraphLayout.ts](apps/webview/src/knowledgeGraphLayout.ts) - Knowledge tab (scope, search, list, preview/edit with Monaco, save with revision conflicts, discovery dialog with per-run budget choice, progress with tokens/steps/reasoning window, continue-for-N-steps/until-complete controls, Open full view, and a List/Graph toggle whose on-demand link graph (SVG, deterministic column layout, broken-link list, click a node to open the note) comes from commons `@nexa-commons/sdk/knowledge` `KnowledgeService.graph`).
- [memoryService.ts](apps/vscode-extension/src/memoryService.ts) — local project (`.nexa\data\memory`) and user memory: list/edit/pin/delete/clear, export/import, retention purge, secret rejection (both from NexaCommons `memory`), the cited recall/remember agent port and saving/clearing bootstrap-learned facts.
- [harnessServices.test.ts](apps/vscode-extension/src/harnessServices.test.ts) — MCP consent/endpoint/argument and memory scope/secret/retention tests.
- Agent tests: [agentTools](apps/vscode-extension/src/agentTools.test.ts), [agentExecutor](apps/vscode-extension/src/agentExecutor.test.ts), [approvals](apps/vscode-extension/src/approvals.test.ts), [commandRunner](apps/vscode-extension/src/commandRunner.test.ts).
- [review/reviewService.ts](apps/vscode-extension/src/review/reviewService.ts) — apply-then-review core: checkpoints originals before the first write, keep/undo per change, file or all, conflict refusal, verified rollback and crash recovery; byte-safe checkpoints and owner liveness from NexaCommons `transactions` ([tests](apps/vscode-extension/src/review/reviewService.test.ts)).
- [review/reviewModel.ts](apps/vscode-extension/src/review/reviewModel.ts) — pure helpers: net change kind, hunk building (hunk decisions/rebasing from NexaCommons `transactions`), path keys and the bounded `ReviewFile` projection for the webview.
- [review/reviewController.ts](apps/vscode-extension/src/review/reviewController.ts) — VS Code side of review: inline decorations (colours from [highlightStyle.ts](apps/vscode-extension/src/review/highlightStyle.ts)) and CodeLens, side-by-side diff via the `nexa-original` content provider, navigation, status bar, confirmations and orphan recovery prompts.
- [review/commandReview.ts](apps/vscode-extension/src/review/commandReview.ts) — Git-based review of files changed by agent terminal commands, in the project and in folders added with **Add Folder to Review** (NexaCommons `ShellReviewTracker`; [tests](apps/vscode-extension/src/review/commandReview.test.ts)).
- [configurationService.ts](apps/vscode-extension/src/configurationService.ts) — publisher-only sync into `~/.nexa/publisher/config`, project overrides under `~/.nexa/user/<project-id>/config`, merged `ConfigSnapshot` with file issues, guarded writes, model discovery, SecretStorage and contained skill reads.
- [configFolderLoader.ts](apps/vscode-extension/src/configFolderLoader.ts) — contained, bounded reads of each zone's `prompts`, `skills`, `mcp` and `voice` folders; an invalid file becomes a reported issue instead of failing the snapshot.
- [systemPrompt.ts](apps/vscode-extension/src/systemPrompt.ts) — composes the per-turn system prompt from the merged prompt files (NexaCommons `resources` prompt-file helpers), honouring mode, browser-tool availability, the user's toggles and the active saved prompt version ([tests](apps/vscode-extension/src/systemPrompt.test.ts)).
- [sessionStore.ts](apps/vscode-extension/src/sessionStore.ts) — SQLite schema v7 (v4 count-only `change_stats`; v5 attachment refs and host-only attachment context; v6 `session_compactions`; v7 `messages.cached_input_tokens`), migrations, recovery, transactional run persistence (transaction and corrupt-file recovery helpers from NexaCommons `storage`), history search/paging, export data, delete and clean-up/compaction.
- [historyExport.ts](apps/vscode-extension/src/historyExport.ts) — Markdown/JSON conversation export and Windows-safe export file names.
- [workspaceLinks.ts](apps/vscode-extension/src/workspaceLinks.ts) — resolves chat file references to real files inside the project (symlink/junction safe).
- [workspaceFiles.ts](apps/vscode-extension/src/workspaceFiles.ts) — attachment validation (`statWorkspaceFile`), bounded contained reads and root-only exclusive new-file creation.
- [attachments.ts](apps/vscode-extension/src/attachments.ts) — host-owned attachment list and limits, untrusted context formatting, and history de-duplication of re-sent files ([tests](apps/vscode-extension/src/attachments.test.ts)).
- [project.ts](apps/vscode-extension/src/project.ts) — multi-root selection and project/user storage scopes.
- [logging.ts](apps/vscode-extension/src/logging.ts) — scoped Pino logging service: per-sink routing, allowlisted fields, output channels, contained datetime-prefixed project JSONL, rotation and pruning (directory containment, file naming and pruning from NexaCommons `observability`).
- [observability.ts](apps/vscode-extension/src/observability.ts) — composes collector, instrumentation, logging and the SQLite sink; serves inspector log queries.
- [databaseSink.ts](apps/vscode-extension/src/databaseSink.ts) — bounded, batched queue to the SQLite worker with health, backoff and shutdown drain.
- [observabilityWorker.ts](apps/vscode-extension/src/observabilityWorker.ts) — worker-thread SQLite schema, writes, retention and keyset log queries.
- [logging.test.ts](apps/vscode-extension/src/logging.test.ts) and [observability.test.ts](apps/vscode-extension/src/observability.test.ts) — canary privacy, routing, overrides, project scoping, pruning, junction containment, SQLite paging/correlation and worker failure.
- [build.mjs](apps/vscode-extension/build.mjs) — extension-host and observability-worker bundle configuration, including the `import.meta.url` shim and a post-build bundle load check.
- [SessionStore tests](apps/vscode-extension/src/sessionStore.test.ts) and [project tests](apps/vscode-extension/src/project.test.ts) — persistence, history search/paging/delete, migration, recovery and scope regressions.
- [historyExport tests](apps/vscode-extension/src/historyExport.test.ts) and [workspaceLinks tests](apps/vscode-extension/src/workspaceLinks.test.ts) — export format and file-reference containment.
- [workspaceFiles tests](apps/vscode-extension/src/workspaceFiles.test.ts) — traversal/junction reads, symlink collisions, exclusive concurrent creation, file-name rules and Mermaid/code artifact extraction.

## Webview UI — `apps/webview`

- [App.tsx](apps/webview/src/App.tsx) — shared chat/history/config/diagnostics React experience, earlier-message paging, notices, the **Config** tab (search, jump bar, Model card, App config card for `settings.json` with the effective-configuration inspector), the applied theme and the model-strip **Compact** action.
- [HarnessSettings.tsx](apps/webview/src/HarnessSettings.tsx) — Config cards for Recommended models, Prompts, Skills, MCP servers (status, consent, reconnect), Voice, Context, Budgets, Memory, Supervisor and Appearance (theme picker); entries show their source and Customize/Edit/Reset actions, whole files (`models.json`, `settings.json`) Edit and Reset, preferences their source badge and Reset.
- [ConfigOverview.tsx](apps/webview/src/ConfigOverview.tsx) — Config tab header card: publisher version, file-validity pill, Sync now, open-folder actions and the skipped-file list; `useHighContrast`.
- [executionTree.ts](apps/webview/src/executionTree.ts) and [its tests](apps/webview/src/executionTree.test.ts) — groups projected operations by run into a parent/child tree for the Diagnostics **Execution** tab.
- [Attachments.tsx](apps/webview/src/Attachments.tsx) — blue attachment chips with remove, sent-file chips and drag-and-drop URI extraction.
- [ChangesPanel.tsx](apps/webview/src/ChangesPanel.tsx) — the **Changes** tab: pending agent changes as unified diffs with keep/undo per change, file and all, navigation and view selection; files changed by agent commands and the reviewed folders ([Playwright](apps/webview/e2e/review.spec.ts)).
- [History.tsx](apps/webview/src/History.tsx) — conversation and prompt history: search, paging, open, reuse, export and delete.
- [MessageContent.tsx](apps/webview/src/MessageContent.tsx) — message text with clickable workspace file references; detection lives in [fileReferences.ts](apps/webview/src/fileReferences.ts).
- [TurnParts.tsx](apps/webview/src/TurnParts.tsx) — copy icons, per-section reply rendering (`ReplyContent`), the always-visible, scrollable reasoning block and Agent tool cards with approval buttons (`ToolActivityList`).
- [replySections.ts](apps/webview/src/replySections.ts) — splits a reply into heading sections and code blocks for per-section copy.
- [turnSummary.ts](apps/webview/src/turnSummary.ts) and [its tests](apps/webview/src/turnSummary.test.ts) — the grey per-reply summary line (duration, tokens, lines, code blocks, files referenced).
- [types.ts](apps/webview/src/types.ts) — webview configuration state types.
- [UsageStrip.tsx](apps/webview/src/UsageStrip.tsx) — model-strip items after **Change**: DeepSeek billing, conversation tokens and the estimated context occupancy.
- [deepseekBilling.ts](apps/webview/src/deepseekBilling.ts) and [its tests](apps/webview/src/deepseekBilling.test.ts) — DeepSeek peak/off-peak schedule, ported from Flex Chat and corrected for daylight saving time.
- [Diagnostics.tsx](apps/webview/src/Diagnostics.tsx) — live inspector: sink health, the default **Execution** operation tree, execution events, event detail and paged log search.
- [ErrorBoundary.tsx](apps/webview/src/ErrorBoundary.tsx) — render-failure recovery and safe client diagnostics.
- [bridge.ts](apps/webview/src/bridge.ts) — validated VS Code message bridge and browser-safe diagnostic reporting.
- [styles.css](apps/webview/src/styles.css) — VS Code theme-aware and accessible styling; `.app-shell` maps the NexaCommons `--nexa-theme-*` palette onto `--nexa-*` tokens, and the Config tab card styles.
- [Vite configuration](apps/webview/vite.config.ts) — webview build output, runtime protocol boundary and build number/timestamp constants.
- [build-info.d.ts](apps/webview/src/build-info.d.ts) — types for the injected build constants shown in the status bar.
- [Playwright config](apps/webview/playwright.config.ts), [chat smoke test](apps/webview/e2e/chat.spec.ts) and [diagnostics inspector test](apps/webview/e2e/diagnostics.spec.ts) and [history/settings test](apps/webview/e2e/history.spec.ts) — browser-level UI coverage with a fake host.
- [phase4.spec.ts](apps/webview/e2e/phase4.spec.ts) — Ask/Plan selection, attachment picker/chips/remove/drop, generated-artifact requests, pinned layout, the usage/billing strip, New chat reset and the N empty-state mark, and reasoning visibility, copy icons and the reply summary.
- [agent.spec.ts](apps/webview/e2e/agent.spec.ts) — Agent availability, permission preset, grant revoke, approval/diff requests, tool-card updates and change counts.
- [harness.spec.ts](apps/webview/e2e/harness.spec.ts) — harness preference source/Reset/range validation, MCP connection consent and memory delete/two-step clear.
- [review.spec.ts](apps/webview/e2e/review.spec.ts) — Changes tab reveal and badge, diff rows, keep/undo/open/navigate/view messages and conflict display.
