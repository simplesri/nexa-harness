# OKF project knowledge discovery and Knowledge UI (Nexa Harness)

Date: 2026-12-24 (local US Eastern, 14:55 EST). Branch: `okf-initial`.

Companion log: `nexa-commons/docs/3_DEV_LOG/20261224_1455_okf-knowledge-discovery-and-listing.md` (shared listing API, discovery contracts, metrics reducer, choice preferences, `KNOWLEDGE` supervisor category).

Design: `nexa-commons/docs/1_DESIGN/knowledge/OKF-Project-Knowledge-Discovery-and-UI-Design.md` (addendum to the simplified OKF design).

## What landed

### Shared layer (consumed from `@nexa-commons/sdk/knowledge`, see commons log)

- `KnowledgeService.list(scope)` — metadata-only listing (no bodies, never follows links, skips files that fail containment), used by the Knowledge tab and Refresh list.
- `discovery.ts` — mode/stage/state vocabulary, `KnowledgeDiscoveryTracker` (real save receipts and distinct examined files; no estimates), `buildKnowledgeDiscoveryPrompt`, discovery + UI settings resolvers and the `auto` default-mode resolution, `KNOWLEDGE_DISCOVERY_SKILL_ID`.
- `metrics.ts` — `summarizeKnowledgeMetrics` reducer for Supervisor reporting.
- `events.ts` — `knowledge.discovery.*` and `knowledge.ui.*` event names and additional allowlisted fields.
- `config/policy.ts` — `choice` preference spec (`options` + `default`) so discovery mode and UI scope are publisher/user preferences.
- Supervisor `FindingCategory` gains `KNOWLEDGE` (types, analyst prompt, protocol schema).

### Nexa Harness runtime (`packages/runtime`)

- `harnessSettings.ts`: new `knowledge.*` preferences — `discoveryEnabled`, `discoveryDefaultMode` (auto|full|targeted|refresh, default auto), `discoveryAnalyzeTechnical`, `discoveryAnalyzeDomain`, `discoveryIncludeSourceReferences`, `discoveryUpdateExistingKnowledge`, `discoveryAllowConcurrentRuns`, `uiEnabled`, `uiDefaultScope`, `uiShowFullViewAction`, `uiShowProgress`. Flat naming follows the existing preference convention instead of the design's nested blocks.
- `protocol.ts`: knowledge webview messages (`knowledge.list|search|read|save`, `knowledge.discovery.start|cancel|status`, `knowledge.openFile`, `knowledge.fullView`) and runtime events (`knowledge.list.result|search.result|read.result|save.result|discovery.state|discovery.status.result|changed`), plus `knowledgeListEntrySchema`, `knowledgeSearchHitSchema`, `knowledgeDiscoveryProgressSchema`. `preferenceViewSchema` and `config.preference.set` accept string values for choice preferences.
- `observability/events.ts`: `knowledge.discovery.requested|started|progress|completed|cancelled|failed` and `knowledge.ui.open|document.edit|document.save|refresh` standalone events; payload keys `source`, `mode`, `stage`, `plannedTopics`, `completedTopics`, `examinedFiles`, `created`, `updated`, `unchanged`, `failed`, `elapsedMs`, `target`, `projectId`; matching `LOG_FIELD_KEYS`.

### Nexa Harness extension (`apps/vscode-extension/src`)

- `knowledgeService.ts`: `KnowledgeToolService` now also serves the UI (`list`, `searchForUi`, `readForUi`, `saveForUi`, `absolutePathFor`, `boundService`) and tags telemetry with `source: agent|ui`; UI saves may update existing files in any mode (the Ask/Plan create-only rule stays on the agent tool path), still with revision compare-and-swap. UI documents emit `knowledge.ui.open`, `knowledge.ui.document.edit`, `knowledge.ui.document.save`, `knowledge.ui.refresh`.
- `knowledgeDiscovery.ts` (new): `KnowledgeDiscoveryRunner`. One run per project (unless `discoveryAllowConcurrentRuns`): creates a separate history session and turn, loads the publisher `project-knowledge-discovery` skill (fallback text only when the skill is absent; a disabled skill is refused), composes the normal system prompt, uses the configured primary model and existing budgets, restricts tools to `read_file`, `list_directory`, `search_text` and the three knowledge tools, binds a project-scoped knowledge port that rejects user-scope saves, and tracks progress from tool results and save receipts. Cancel aborts the existing loop and keeps committed files. Terminal states are `completed`, `partial` (budget/max-steps), `cancelled`, `failed`; each is recorded in history and emitted as `knowledge.discovery.*`.
- `chatHost.ts`: `Knowledge` screen/panel; message handlers for the knowledge messages; discovery status rehydrated on view open; a chat turn is refused while discovery runs (and vice versa) unless concurrent runs are allowed; project change cancels discovery; disposal cancels it; CSP gains `font-src` and `worker-src` for Monaco; `nexa.openKnowledge` panel title.
- `extension.ts` / `package.json`: `Nexa: Open Knowledge` command.
- `observability.ts` / `databaseSink.ts` / `observabilityWorker.ts`: `queryEvents` request so the Supervisor reads persisted `knowledge.*` records (allowlisted payloads only).
- `supervisorAudit.ts`: Supervisor report appends a "Knowledge and discovery" section from `summarizeKnowledgeMetrics` (run outcomes, average/p95 duration, last run, tool activity, UI activity); coverage is labelled as limited to what the run reported.

### Nexa Harness webview (`apps/webview/src`)

- `KnowledgePanel.tsx` (new): Project/User scope, search (debounced, server-side), type filter, Refresh list (disk only, no model), entry list, reader, Preview/Edit Markdown, Save/Discard with dirty state and conflict messages, New document with OKF starter template, Open file, Open full view (sidebar only), Build/Sync Project Knowledge with a confirmation dialog that states model/token use and the active model, live progress (stage, topic, examined files, created/updated/unchanged/failed, elapsed) with Cancel and "Run again" for partial/cancelled/failed runs, external-change notice that never discards a dirty buffer.
- `KnowledgeEditor.tsx` (new): Monaco Markdown editor (dependency added: `monaco-editor@0.58.0`, bundled in the webview build with its editor worker), themed to the VS Code host (dark/light/high-contrast).
- `KnowledgePreview.tsx` (new): small safe Markdown renderer (headings, lists, code fences, tables, quotes, frontmatter block, inline code/emphasis, internal `.md` links through the host handler). No HTML injection, no remote assets.
- `App.tsx`: `knowledge` screen, Knowledge nav button, full view when opened as the Knowledge panel.
- `HarnessSettings.tsx`: renders `choice` preferences as a select with friendly labels.
- `styles.css`: Knowledge tab styles using VS Code theme variables; reduced-motion handling for the indeterminate bar.

### Publisher configuration (`publisher-config-mgmt`)

- `apps/nexa-harness/templates/skills/project-knowledge-discovery/SKILL.md` and the identical `apps/flex-chat/templates/skills/project-knowledge-discovery/SKILL.md`.
- `apps/nexa-harness/version.txt` 1.6.4 -> 1.6.5, `apps/flex-chat/version.txt` 1.2.7 -> 1.2.8; `--check` passed, then published both to Cloudflare (Worker version `d55e0b08` for harness, `93b7e04e` for flex-chat).

## Key decisions

- **Progress is factual, not fractional.** The design allowed a percentage only from real plan counts. The existing agent loop has no plan tool, so the UI shows an indeterminate bar plus real stage, current topic (saving note name), distinct `read_file` targets, save outcomes and elapsed time. `plannedTopics`/`completedTopics` exist in the contract for a future plan tool but are not fabricated.
- **Discovery is an ordinary agent run** in its own session; no new orchestrator, no background scheduler, no auto-run on project open. It reuses the existing session store, event bus, budgets and Supervisor.
- **Concurrency policy.** At most one discovery run per project by default; a chat turn and a discovery run do not overlap unless `knowledge.discoveryAllowConcurrentRuns` is on.
- **Harness settings are flat** (`knowledge.discovery*`, `knowledge.ui*`) following the existing preference engine; the commons resolvers accept the nested shapes for any future consumer.
- **The skill is publisher-owned content**; the runner uses the effective (publisher or user-overridden) skill body and refuses a disabled skill rather than silently bypassing it.
- **Design deviations:** `autoRunOnProjectOpen` was not added (the design says automatic discovery on open is not required and should stay disabled); `defaultMode` supports `targeted` in addition to the design's values; the React Flow link graph stays a follow-up (roadmap decision 10 / Phase 5).

## Validation

- `nexa-commons`: `pnpm build` exit 0; `node --test dist/knowledge/discovery.test.js` 7/7 pass; `node --test dist/knowledge/knowledge.test.js dist/knowledge/phase2.test.js` 17/17 pass; `pnpm codemap` regenerated `CODEMAP.md`. Two unrelated failures appeared in a full run of the pre-existing `dist/storage/shards.test.js` on first attempt and passed on re-run.
- `nexa-harness`: `pnpm typecheck` exit 0; `pnpm lint` exit 0; `pnpm test` exit 0 (runtime 78 tests incl. new `knowledgeSettings.test.ts`; extension 112 tests incl. 4 new UI-operation cases in `knowledgeService.test.ts`; webview 13 tests); `pnpm --filter @nexa-harness/webview build` exit 0; `pnpm --filter @nexa-harness/vscode-extension build` exit 0 (bundle load check passed). `pnpm format:check` has pre-existing CRLF failures on this checkout, not introduced here.
- Publisher: `publish.mjs --check` OK (18 files 1.6.5; 17 files 1.2.8), then published.

## Manual test

1. Rebuild/package and reload the extension; sync publisher configuration to 1.6.5.
2. Open a trusted project, Knowledge tab, Project scope: empty state offers Build Project Knowledge.
3. Click Build Project Knowledge -> dialog shows model and token warning -> Start. Progress shows stage, topic, files examined, counts, elapsed; Cancel stops it and the saved notes stay.
4. In History, the discovery session appears with the request and final summary.
5. Refresh list re-reads disk with no model call; search filters by title/tag/content; clicking a note previews it; Edit Markdown opens Monaco; Save validates OKF frontmatter and reports conflicts.
6. Open full view opens the editor-area Knowledge panel with the same live run.
7. Config -> Knowledge shows the new discovery/UI preferences with publisher/user/default sources.
8. Supervisor report includes the "Knowledge and discovery" section; logs/events show `knowledge.discovery.*` and `knowledge.ui.*` without file content.

## Left out / follow-up

- **Flex Chat adapter** (`apps/vscode-extension/src/features` etc.): Flex Chat has no OKF adapter yet (no tools, config, prompt, events or root). Its publisher skill template and version 1.2.8 are live, and the shared commons layer it needs (listing, discovery contracts, metrics, choice preferences, events) is in place. It still needs its Phase 4 adapter and the Knowledge tab/full view on its own tab/full-view conventions.
- React Flow link graph (roadmap Phase 5).
- A plan/progress tool to make determinate percentages possible.
- Live-model acceptance on a real Java project (design §10 manual acceptance).
