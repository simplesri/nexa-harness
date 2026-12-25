# Nexa Coding Assistant and Runtime Roadmap

**Status:** Phases 0–5 have implementation checkpoints; live acceptance remains open.  
**Basis:** [NexaRuntime architecture](../DESIGN/ARCHITECTURE/NexaRuntime-Final-Architecture-Design.md) and product decisions confirmed during discovery on December 21, 2026.

**Focused follow-up:** [Token efficiency and runaway-turn protection](Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md) records the current audit, offline baseline and phased acceptance checks.

## 1. Product and architectural decisions

- One repository contains a Windows-first VS Code coding assistant, a reusable application-independent TypeScript/Node.js harness, and any needed Node worker or sidecar code. The extension is the first consumer. Agent Nexus integration is not a prerequisite.
- LangChain, LangGraph and, where useful, Deep Agents provide the execution foundation. Do not copy the existing DeepSeek Harness execution loop. Assess Flex Chat and NexaCommons for narrowly reusable code, tests and ideas, with provenance and dependency review.
- This product decision supersedes the reference architecture's statements that the extension is outside this repository and that Agent Nexus is the first consumer. The harness must still have no VS Code or application-specific dependencies.
- The default UI is a right-side chat pane. The same conversation can also be opened in an editor-area webview; live output and the composer draft remain synchronized between both views.
- React and TypeScript are shared across webviews. Use VS Code theme variables, including high-contrast themes; use Ant Design selectively for complex forms and tables, React Flow for execution graphs, and native VS Code APIs for editor integration.
- Execution, history and configuration resolution are local. Users bring their own model credentials. Hosted harness deployment is a possible future option, not a local-release dependency. Model requests and publisher synchronization necessarily use their configured networks.
- First usable release: basic UI, configuration and settings, provider/model selection and real streaming chat. History screens, coding actions, advanced controls, MCP, skills, visualization and microphone follow in later phases unless a dependency requires a smaller piece earlier.
- Provider-exposed reasoning may stream in a compact, vertically scrollable region showing approximately ten lines, with smaller text and a copy action for the complete available reasoning. It is not retained in history. If a provider does not expose reasoning, do not invent it.
- Configuration and publisher updates control supported behavior and instances, not downloaded executable code. Compiled protocol, security invariants, validation and implementation necessarily remain code; no unexplained hardcoded product defaults.

### Operating modes

| Mode  | Intended behavior                                                                                                                                                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask   | Answer questions; may read workspace material and create new files, but may not modify or delete existing files.                                                                      |
| Plan  | Develop plans without implementing changes; may read workspace material and create new files, including plans, diagrams and sample code, but may not modify or delete existing files. |
| Agent | Carry out tasks autonomously within the user's configured permission and approval policy.                                                                                             |

Enforce these restrictions at each real file/tool boundary, not just in prompts or UI. New-file creation must fail rather than overwrite if the target already exists, including races and path aliases. Operations outside the approved workspace require explicit policy and authorization. Determine detailed approval names, risk classifications and safe defaults in Phase 5; do not silently equate autonomy with unrestricted execution.

## 2. Configuration and data contracts

### Configuration lifecycle

1. Publisher authors the application's configuration in `publisher-config-mgmt`, publishes it to the existing Cloudflare configuration service, and controls a simple `version.txt`. Follow the existing per-application publishing convention.
2. On first startup, check for and download the publisher configuration before enabling chat. There is no bundled configuration fallback. If it is unavailable or invalid, explain that internet access is required, provide a retry and diagnostics, and do not pretend setup succeeded.
3. On later startups, check remote `version.txt` against the installed version. If newer, ask the user before updating. Manual check/sync is also available. A declined or failed update keeps the last known-good configuration; cached startup works offline.
4. Reuse the reference project's manifest/file verification and staged replacement where compatible; the **version decision remains the simple `version.txt` comparison**, not a new update protocol. Validate compatibility and complete downloads before activation. Preserve user files, and surface failure without replacing a working snapshot.
5. Publisher and user entries are cumulatively resolved in memory. Merge named entries by stable identity: publisher MCP servers A/B/C plus user servers D/E yields all five; a user entry with the same identity overrides its publisher counterpart. Users can disable individual publisher entries. Define equivalent merge rules and validation per configuration type; do not create an effective-config file as a second authority.
6. User settings persist separately from publisher-managed files. The settings UI shows the effective value, origin, validation failures and editability. Publisher synchronization must never overwrite user preferences. Resource and security ceilings remain separately enforced rather than being silently widened by an ordinary merge.
7. New settings and model selections are reflected in the shared session for the **next turn**. A running turn retains its configuration snapshot; a security revocation can still restrict or stop an operation. Changes from any view use the same validated write and resolution path.

Configuration files live under `%USERPROFILE%\.nexa\configs`, with clearly separated publisher (`<APP_NAME>`, replaced by sync) and user (`user`) zones; the 0.4.0 layout replaced `configs\apps\<APP_NAME>`. Project chat and prompt history use SQLite under `<project-root>\.nexa\data`; application logs live under `<project-root>\.nexa\log`. Configuration is user-level rather than copied per project. Specify multi-root and no-folder workspace behavior before implementing persistence; never place one project's history under another project.

Secrets remain in VS Code SecretStorage, referenced by configuration rather than written into it. Existing extension secrets are not assumed accessible across extension identities: investigate an explicit user-approved import only if technically supported; otherwise ask users to re-enter them. Do not access or use existing keys in tests without separate explicit authorization.

### Model selection

The publisher supplies a curated provider catalog, endpoints, model identifiers and the initial DeepSeek / `deepseek-v4-flash` selection through configuration, not scattered code constants. Provider selection discovers current available models where the provider supports listing, combines them with publisher recommendations and user selections, and updates the shared session. Show discovery errors, stale cached results, unavailable keys and unsupported listing honestly; never claim an unverified list is current or a model works merely because it appears in a catalog. No silent change of provider or data destination. Validate supported provider APIs and model availability during implementation rather than assuming them from a catalog.

## 3. Target boundaries and interaction

```mermaid
flowchart LR
    SB[Sidebar chat] --> CLIENT[Shared webview client and session state]
    ED[Editor chat and management pages] --> CLIENT
    CLIENT --> BRIDGE[Typed VS Code host bridge]
    BRIDGE --> HOST[Extension host and native VS Code integrations]
    HOST --> RT[Reusable runtime API]
    RT --> LC[LangChain / LangGraph / Deep Agents]
    RT --> STORE[Project SQLite and local artifacts]
    HOST --> CONFIG[Publisher sync and effective configuration]
    HOST --> SECRET[VS Code SecretStorage]
    RT -. bounded work as needed .-> WORKER[Node workers or sidecars]
```

- The extension host is the authority for sessions, commands, effective configuration and fan-out. Each webview is a separate process: a shared client library and host-owned state synchronize them; do not assume React memory is shared. Fan out live chat as well as state, unlike the reference management-only bus.
- Use versioned, validated message/event contracts, correlation and ordered per-run sequences. A new or reloaded view receives an authorized session snapshot and then live deltas without duplicates or gaps. Serialize draft edits or use revision/conflict handling so two views do not silently overwrite each other.
- Coalesce streaming updates, bound queues and renderer work, support cancellation, and prevent a hidden or disconnected view from blocking execution. Keep complete messages and reasoning available for the relevant live session even when the visible transcript is paged or virtualized.
- Keep provider-reported usage, estimates and unknown values distinguishable. Never log, checkpoint, replay into history or persist transient reasoning as a side effect of stream handling; explicitly audit crash recovery, webview state and diagnostics for leaks.
- The shared runtime exposes generic configuration, run, event, persistence and capability contracts. The extension owns VS Code APIs, UI, workspace trust, credentials and product modes. Isolate blocking SQLite or other work in a worker/sidecar only where measurement or fault isolation justifies it; failure must be visible and recoverable.

## 4. Phased delivery

Each phase closes with its exit checks, targeted automated tests, a short implementation log and updated affected documentation. No phase is complete merely because UI controls or mock adapters exist. Phases may be split into smaller reviewed changes, but dependencies and acceptance gates remain intact.

### Cross-phase requirement — Logging and instrumentation

The [logging foundation](../DESIGN/LOGGING/Nexa-Harness-Phase-1-Logging-and-Instrumentation.md) is a prerequisite workstream, not a feature postponed to execution visualization. Retrofit existing Phase 0–2 boundaries before starting Phase 3 and require safe diagnostic and/or typed event coverage when each future phase introduces a new boundary. Logging-design milestones P1.0–P1.6 are separate from product phase numbers.

- Implemented foundation (December 22, 2026; see the logging-foundation development log):
  - Sinks and routing: independently configurable console, native output (separate **Nexa Extension** and **Nexa Runtime** channels), project JSONL and worker-thread SQLite sinks, with module routing, live settings and a temporary diagnostics override.
  - Files and retention: datetime-prefixed JSONL rotation and age/count pruning, plus SQLite retention.
  - Health: sink health and drop counters with a bounded shutdown drain.
  - Events: typed correlated events with an in-memory collector, persisted journal and gap reporting; chat `run`/`llm.request` operations.
  - Webview and inspector: rate-limited webview diagnostics and an error boundary, plus a live Diagnostics inspector (events and paged log search).
  - Verification: canary/privacy, junction-containment, worker-failure and Playwright inspector coverage.
- Still open before Phase 3 is declared logging-complete:
  - A manual run in a real VS Code Extension Development Host.
  - VSIX packaging verification of the worker bundle.
  - The design's load/performance targets.
  - Framework callback adapters for LangChain/LangGraph spans.
  - Explicit suppression of ambient LangSmith environment tracing.
    Product Phase 3 history is still a separate feature.
- Phases 3–6: instrument history, workspace access, approvals, editing, tools, MCP and skills at their actual boundaries as implemented. Never reconstruct required audit records or usage from diagnostic logs.
- Phase 7 and later: follow the [execution watcher design](../DESIGN/LOGGING/Nexa-Harness-Phase-2-Visual-Execution-and-Advanced-Observability.md) readiness gate before graph/replay UI; add event coverage for new capabilities and keep telemetry local by default.

### Phase 0 — Baseline, contracts and decisions

**Deliver:** a small repository/package layout proposal; ownership and dependency rules; reuse inventory with exact source revisions, licenses and dispositions; Windows/VS Code/Node compatibility matrix; and executable acceptance scenarios. Review Flex Chat's UI, model discovery, streaming rendering, config sync and persistence; review the existing publisher contract and applicable NexaCommons exports. Do not assume their documented behavior or dependency boundaries are unchanged.

**Decide before coding:** workspace/multi-root identity; initial UI navigation; settings schema and merge rules; stable session/draft ownership; supported provider adapters and how their catalogs are discovered; operation permissions and policy ceilings; exact update/version comparison; and any worker isolation justified by measurement. Resolve remaining questions in Section 6 with the owner.

**Exit:** dependency direction and first-release test cases are agreed; each reuse candidate has a disposition; external SDK versions and VS Code compatibility are verified.

**Phase 0 implementation defaults recorded for the authorized Phase 1–2 work:**

- Application/extension identity: `simplesri.nexa-harness`; publisher configuration namespace and user configuration directory name: `nexa-harness`.
- Project identity: one active project root per VS Code window. A single-root workspace selects that root; a multi-root workspace defaults to its first root and offers an explicit root picker. With no workspace folder, keep user-scoped state in VS Code global storage and do not create project data in an arbitrary directory. Project history and logs remain under `<selected-project>\.nexa\data` and `<selected-project>\.nexa\log`.
- First-release providers: publisher-configured DeepSeek is the default; a registered OpenAI-compatible adapter supports configured cloud and local endpoints. Provider IDs select code that is already installed; publisher data cannot install adapters. Model discovery uses the selected provider's supported endpoint and requires configured credentials where applicable. **Update (December 22, 2026):** publisher config 1.1.0 adds OpenAI, Anthropic, Google, xAI and Moonshot as named providers on the OpenAI-compatible adapter at publisher-defined HTTPS endpoints, plus a `models/recommended-models.json` suggestion catalog; see `DOCS/DEV_LOG/20261222_1039_publisher-provider-model-catalog.md`.
- UI/session ownership: one extension-host-owned conversation and draft shared by the sidebar and central editor chat; the editor chat reopens the same live session. Settings/model changes affect the next turn. Provider reasoning is transient and never enters durable storage or restored snapshots.
- Configuration: the existing publisher system's `/config/nexa-harness/` namespace is authoritative for publisher defaults. User selections/overrides live in its separate `user/` zone; credentials stay in VS Code SecretStorage. Initial publisher download is a hard gate for new installs; an already-synced valid snapshot permits offline startup.
- Test baseline: pnpm workspace; reusable TypeScript runtime package has no VS Code or React dependency; VS Code host owns persistence and native integration; React webview consumes only a validated, versioned bridge. Automated tests use fake providers and deterministic fixtures; live-provider verification remains opt-in and cost-disclosed.

### Phase 1 — Repository foundation and publisher configuration

**Depends on:** Phase 0.

**Deliver:** minimal extension/runtime/shared-contract scaffolding; validated publisher/user configuration and settings schema; per-app publisher namespace and `version.txt` check; first-install download and retry; prompted updates; verified staged activation and last-known-good recovery; cumulative in-memory resolution and user overrides. Add publisher authoring/publishing changes only with appropriate authorization for that repository.

**Exit:** tests cover first install, missing internet, invalid or partial downloads, unchanged/new versions, user decline, restart/offline behavior, rollback, same-ID override, union and disable of publisher entries, preservation of user files, and configuration pinning for a running turn. Configuration and UI cannot disagree about the effective value.

### Phase 2 — First usable release: streaming chat, models and settings

**Depends on:** Phase 1.

**Deliver:**

- Local runtime host and minimal LangChain-based conversation with a real provider; cancellation, clear error states and validated host/webview commands.
- Sidebar chat and editor chat for the same session, including synchronized drafts, streaming text, compact transient reasoning when provided, copy, theme-aware accessible controls, and a basic settings/model experience.
- Curated provider selection, credentials through SecretStorage, live model discovery when supported, configuration-driven default and next-turn model application. Clearly explain provider/network failures and unavailable models.
- Local project SQLite foundation for final messages and session metadata, with recovery/error reporting. Do not persist transient reasoning. History browsing and prompt-history UI are Phase 3.
- Supported settings are editable and reflected from the same resolver used by the runtime. Omit unsupported controls rather than showing inert features.

**Exit:** install and start in a clean Windows VS Code profile; obtain publisher config, set a key, select a provider/model and complete an actual streamed chat with explicit test consent. Open both chat views, type in either and see matching drafts and deltas; reload/reopen a view during a run without duplicate/lost content; stop a run; verify errors and offline/config states. Inspect SQLite, logs, checkpoints and restored webview state to confirm reasoning and secrets are absent. Automated tests use fake providers; live BYOK checks are opt-in and cost-disclosed.

**First-release boundary:** no promise of autonomous editing, terminal execution, MCP, full history screens, graph visualization or voice until their own gates pass.

**Implementation checkpoint (December 22, 2026; not a phase-closure claim):** Phase 0 decisions and the Phase 1–2 extension/runtime/webview foundations are recorded in the development log. Automated fake-provider, settings, SQLite, project-scope and Playwright checks are included. The `nexa-harness` publisher namespace is now published and a first-install download was confirmed manually in the Extension Development Host. Phase 2 still needs the live BYOK chat, dual-view and offline/update checks in VS Code. See the phase log for exact commands and remaining checks.

### Phase 3 — History and usable daily workflow

**Depends on:** Phase 2.

**Deliver:** searchable project-scoped conversation and prompt-history views, reopen/export/delete as allowed, paging for long conversations, clear distinction between prompt history and full chat, and native navigation to referenced workspace content. Include settings search and an editor-area configuration screen where useful, using schema-derived controls and optional raw configuration inspection.

**Exit:** histories survive restart, remain isolated by project, reflect actual accepted prompts and final messages without reasoning, and support large histories without losing earlier content. Deletion/export and unavailable/damaged storage paths report outcomes correctly. Both chat surfaces reopen the same session.

**Implementation checkpoint (December 22, 2026; not a phase-closure claim):** the History screen (conversations and prompts, search, keyset paging, reopen, Markdown/JSON export, confirmed delete), earlier-message paging in chat, validated workspace file links, settings search with shared schema-derived numeric bounds, a read-only effective-configuration inspector and **Nexa: Open History** are implemented with automated store, protocol, containment and Playwright coverage. Restart persistence, project isolation and both chat surfaces reopening a session still need manual verification in the Extension Development Host; multi-window contention is untested. See `DOCS/DEV_LOG/20261222_1021_phase3-history-workflow.md`.

### Phase 4 — Read, plan and file creation

**Depends on:** Phases 2 and 3.

**Deliver:** Ask and Plan profiles with explicit, user-invoked workspace read and create-only file actions; plan presentation including Mermaid and sample-code files; clear questions and user decisions; native navigation to generated files. Ask/Plan never execute file actions automatically. Use native VS Code APIs where appropriate and enforce workspace trust, target containment and permissions independently of model instructions.

**Exit:** mode-specific tests prove existing files cannot be overwritten, modified, renamed or deleted through any exposed tool, including concurrent creation, path traversal and Windows symlink/reparse-point cases. A created artifact is inspectable; user-facing approvals accurately identify the file and operation. Cancellation and unanswered questions do not imply approval.

**Implementation checkpoint (December 22, 2026; Phase 4 is not closed):** Ask and Plan are synchronized host-owned prompt profiles. Users can attach a selected, bounded project file to the shared draft, create a new root-level text file from a saved assistant response or one of its fenced code blocks, and open the result in the editor. Creation requires a new filename and a modal confirmation; exclusive file creation rejects collisions, and targets cannot contain directories or escape the workspace. Mermaid and common source labels map to file extensions. Automated runtime, file-boundary and Playwright coverage passes. F5 host verification is still required; Phase 3's restart/project-isolation/dual-view checks also remain outstanding. Model-invoked tools, subdirectory creation, and edit/rename/delete actions are not implemented. See `DOCS/DEV_LOG/20261222_1105_phase4-ask-plan-files.md`.

### Phase 5 — Agent editing, approvals and native IDE integration

**Depends on:** Phase 4.

**Deliver:** Agent mode; configurable permission presets with documented names and operation scopes; exact-action approval, session/workspace grants and revocation where authorized; staged edits and native VS Code diffs; diagnostics, navigation and terminal integration. Persist user-selected policy across reloads. Define how creation, modification, deletion, terminal execution, network and MCP map to each preset; no implicit grant from publisher configuration.

**Exit:** agent actions respect effective policy and workspace trust at execution time; diffs show exact changes and conflicts; rejected/expired approvals cannot run; grants are scoped and revocable; external actions are not blindly retried. Shell execution requires an explicitly validated isolation or narrowly authorized trusted workflow; do not advertise a sandbox without one. Test cancellation, long-running operations, process cleanup and error recovery on Windows.

**Implementation checkpoint (December 22, 2026; Phase 5 is not closed):** Agent mode is available only in a trusted workspace with a project root. A bounded tool loop (`runAgentLoop`, at most 24 model steps, built on installed `@langchain/core` `bindTools`) exposes read/list/search, Problems diagnostics, create, exact-text edit, delete and terminal tools. Presets are persisted in global state: **Read-only** (reads only), **Ask before changes** (default; create/modify/delete/terminal ask) and **Auto-edit files** (create/modify allowed, delete/terminal ask). Network and MCP are denied in every preset until Phase 6. Approvals are one-shot, bound to the run, never granted by silence and expired on cancel/finish; "Allow for chat" grants apply only to create/modify/delete, never to terminal, and reset on new/switched chat or project change; users can revoke them. The host enforces containment (including junction escape), protected `.git`/`.nexa`/`.env*` paths, create-no-overwrite, stale-content conflicts and size caps at execution time, and shows exact proposed changes in a native VS Code diff. Commands run in the project root with a 120 s timeout, bounded output and process-tree cleanup; they are **not sandboxed** and always require exact approval. Audit decisions use the run-event journal; history stores only count-only change statistics (schema v4). Tool cards, like reasoning, are transient. Automated runtime, extension (paths, races, approvals, cancellation, commands, privacy) and Playwright coverage pass. F5 verification, live DeepSeek/OpenAI tool-calling, workspace-level grants, staged multi-file review and the LangGraph `createAgent` migration remain open. See `DOCS/DEV_LOG/20261222_1354_phase5-agent-approvals.md`.

**Refinement (December 22, 2026):** Presets are now configuration-driven (`agent.defaultPermissionPreset`, default `ask-tools`; `agent.permissionPresets`, which the user zone may narrow): **Read-only**, **Ask every time** (reads ask too), **Ask to run tools** (default), **Auto-edit files**, **Unrestricted in session** (chat-only, never persisted) and **Fully autonomous**. The last two allow create/edit/delete/terminal without asking; commands remain unsandboxed and the composer warns. A selected persistent preset is saved as the user default; the legacy globalState value migrates once. "Allow for chat" now covers read/create/modify/delete/terminal. The model can set `confirm: true` on a mutating or terminal call to force an approval without a chat-grant option. Attachments are host-owned for every mode: multi-select picker, **Attach to Nexa** Explorer/editor command, Shift+drop from VS Code, and the active editor file by default; content is read only on Send within configurable limits (`attachments.maxFiles` 6, `attachments.maxTotalMegabytes` 10). See `DOCS/DEV_LOG/20261222_1759_agent-permissions-attachments.md`.

**Refinement — change review (December 22, 2026):** Agent file writes are now apply-then-review (`agent.review.mode`, default `review`; `auto-keep` disables it). The original of each file is checkpointed durably under `.nexa\data\checkpoints` (NexaCommons `CheckpointStore`, reused hunk/revert helpers) before the first write. A **Changes** tab, inline editor decorations with CodeLens, a side-by-side diff option (`agent.review.view`), editor-title buttons, keybindings and a status-bar count support keep/undo per change, per file and for all files, plus cross-file navigation. Undo refuses when the user changed the file afterwards (offering an explicit restore), verifies the bytes on disk after rollback, and crash recovery offers keep/undo for checkpoints left by closed windows. The approval **View diff** was fixed to diff the staged content rather than a deleted approval context. This closes the "staged multi-file review" item for local review; F5 verification remains. See `DOCS/DEV_LOG/20261222_1828_agent-change-review.md`.

### Phase 6 — MCP, skills and context transparency

**Depends on:** Phases 1, 2 and 5 for action-capable tools.

**Deliver:** editor-area MCP and skills management, connection/health and consent, user enable/disable, provider configuration, discovery with bounded tool exposure, token/context usage indicators, manual and automatic compaction status, and safe failure explanations. Reuse native LangChain/MCP and Deep Agents mechanisms where supported; avoid competing tool or compaction engines.

**Exit:** publisher and user MCP entries combine correctly, disabling a server prevents its use, discovery does not silently grant permissions, and invoked tools are validated and authorized. Token counts are labeled actual or estimated; compaction preserves pending work and reports failure; skill scripts require separate authorization.

**Implementation checkpoint (2026-12-23):** Startup config now resolves MCP server and skill catalogs by ID, preserving publisher defaults and separate user preferences. The Settings screen shows both catalogs with provenance and writes host-validated preferences. Enabled skill guidance is loaded on demand in Agent mode through the existing read approval flow; skill scripts are not executed. MCP is configuration-only until the connection, consent and invocation boundaries land (superseded by the MCP and context checkpoint below). Context compaction, Phase 7 and Phase 8 are not part of this checkpoint.

**Delivered early (2026-12-22):** the basic token indicator in the chat model strip is already in place. Phase 6 still needs to extend them to tool, MCP and compaction usage. The strip shows:

- provider-reported conversation spend, with unreported turns counted and labelled `≥`;
- DeepSeek peak/off-peak billing.

The visible `ctx` occupancy indicator was removed at the user's request on 2026-12-22. The host still computes `session.usage.context` against the optional catalog `contextWindowTokens`, so Phase 6 compaction can reuse it.

See `DOCS/DEV_LOG/20261222_1233_usage-billing-context-strip.md`.

**Implementation checkpoint — MCP and context (2026-12-23; Phase 6 is not closed):** Enabled MCP servers connect only after the user grants **Allow connection**, which is stored per endpoint (`nexa.mcp.consent.v1`) so an endpoint change asks again; revoke disconnects. Connections use the NexaCommons `McpClient` Streamable HTTP transport with a bounded timeout and result size. Status shows state, origin only, tool count and a safe failure reason with **Reconnect**. Agent receives `mcp_search_tools` (read) and `mcp_call_tool` (new `mcp` permission operation: blocked in Read-only, ask in the ask presets and Auto-edit, allow in the unrestricted presets) only when a consented, connected server exists. Arguments are validated against the tool schema and each call counts against the tool-call budget. The context strip shows `~N context (est.) · P%` when the window is known. Manual **Compact** and automatic compaction (threshold, kept-recent count) summarize with the selected model; the summary lives in SQLite schema v6 `session_compactions` while full history stays, usage is counted, failures leave the conversation unchanged and compaction never runs during a turn. Context, budget, memory and MCP preferences are new publisher/user sections resolved in the existing configuration service, shown in Flex Chat-style Settings sections with Default/Publisher/Your-setting provenance and **Reset**. **Open:** redirect refusal (the NexaCommons transport uses `redirect: "follow"` and accepts no custom fetch), authentication headers and secrets, stdio servers, skill health/status and separate skill-script authorization, publisher `app-config.json` defaults for the new sections, F5 and live MCP/provider verification. See `DOCS/DEV_LOG/20261223_1240_phases6-8-mcp-visibility-memory.md`.

**Local Script Toolbox:** The [delivery roadmap](../DESIGN/TOOLING/Local-Scripts-Simple-Design.md#10-nexa-delivery-roadmap) tracks the toolbox slices. Catalog/discovery (A), Ed25519-signed publisher releases (B, without freshness) and Windows-only `search_scripts`/`run_script` (C) are implemented. Scripts run under the Node permission model with a `script` permission operation, not under OS isolation. Production public keys are compiled in, and the extension downloads the publisher-signed release from `/config/nexa-harness/scripts/` once per accepted config version (not yet tested against the live Worker). Network blocking, OS isolation and freshness statements are tracked in [Local Script Toolbox deferred work](../DIFFERED/Local-Script-Toolbox-Deferred.md) and remain part of the Phase 11 isolation gate.

### Phase 7 — Execution visibility and advanced harness

**Agent step limit:** The Agent chat and Project Knowledge Discovery loops read
`budget.maxAgentSteps` from the validated run snapshot (default 24, range
1–200). It is separate from the resource governor's time, tool-call, and token
budgets. See the [step-limit dev log](../DEV_LOG/20261224_1535_configurable-agent-step-limit.md).
The Supervisor's project-wide scan depth is the `supervisor.syncSessions`
preference (default 200, range 10–2000); see the
[scan-depth dev log](../DEV_LOG/20261224_1547_configurable-supervisor-scan-depth.md).

**Depends on:** Phases 3, 5 and 6.

**Deliver:** editor-area execution timeline and React Flow graphs for supported multi-agent/graph runs, with node status, budgets, artifacts and navigation; native graph/checkpoint recovery where supported; and a resource governor for context, tokens, cost, time and concurrency. The runtime owns generic run/session lifecycle, versioned artifacts, authorized event projection, and parent/child budget accounting; the application owns coding workflows. Advanced screens use the same authoritative event stream, not a second runtime.

**Exit:** graph and timeline reflect actual events and parent/child relationships, survive reconnect without duplicate events, and do not expose secrets or hidden internal reasoning. Concurrent calls cannot over-reserve the configured shared budget; unknown cost is disclosed rather than counted as zero. Checkpoints, history and artifacts have distinct ownership, and recovery and side effects are tested across restart. Unavailable capabilities are explained; advanced capabilities remain optional for basic chat.

**Implementation checkpoint (2026-12-23; Phase 7 is not closed):** The runtime `ResourceGovernor` provides a per-chat parent budget shared by per-turn children (time, tool calls, provider-reported tokens). Tool-call reservation is all-or-nothing across the chain, so concurrent reservations cannot overshoot; requests without usage are counted separately and cost is reported as unknown (`costKnown: false`), never zero. Exhaustion emits `budget.exhausted` and stops the turn with a `budget` stop reason. Diagnostics opens on a new **Execution** tab: an accessible parent/child tree of the newest 30 runs, built from the existing authoritative run-event projection (depth capped, cycles guarded) with status, duration and error codes; budget exhaustion appears in the Events tab and the turn's stop reason, and the Events tab is otherwise unchanged. **Open:** React Flow graphs (no multi-agent/graph runs exist yet), LangGraph checkpoint recovery and the `createAgent` migration, versioned artifacts, concurrency limits, restart recovery tests and F5 verification. See `DOCS/DEV_LOG/20261223_1240_phases6-8-mcp-visibility-memory.md`.

### Phase 8 — Optional memory and knowledge

**Depends on:** Phases 3, 6 and 7.

**Deliver:** scoped, inspectable local memory and source-grounded knowledge retrieval, with user controls for consent, source inspection, correction, deletion and retention. Keep conversation history, graph checkpoints, memory and the knowledge index distinct. Add replaceable memory or retrieval providers only where their independent value, privacy behavior and budget accounting are demonstrated.

**Exit:** retrieval respects project/user scope; deleted or corrected records are not silently restored from derived indexes; citations resolve to authorized sources; indexing and optional-provider failures are visible. No external vector database or memory service is required for basic chat.

**Implementation checkpoint (2026-12-23; Phase 8 is not closed):** Optional local memory uses the NexaCommons `FileMemoryProvider`: project memory under `<project>\.nexa\data\memory` (trusted root only) and user memory in extension global storage, separate from history, checkpoints and telemetry. It is off until the user enables **Use local memory** (user-zone consent; the publisher may only set `memory.available: false`). Agent gets `memory_recall` (read; results cite ID, scope, category, source and date) and `memory_remember` (new `memory` permission operation), which rejects credential-like content. Settings lists, edits, pins, deletes and clears (two-step) records per scope; unpinned records older than `memory.retentionDays` are purged. Nothing leaves the machine. **Open:** source-grounded knowledge retrieval/index with citations, derived-index consistency, LangGraph store and Mem0/cloud providers (with separate consent), and F5 verification. See `DOCS/DEV_LOG/20261223_1240_phases6-8-mcp-visibility-memory.md`.

### Phase 9 — Optional evaluation and improvement

**Depends on:** Phase 7; knowledge-specific evaluation depends on Phase 8.

**Deliver:** local, privacy-aware run metrics and deterministic evaluations; optional experiments and an Advisor that proposes evidence-backed changes for review. Keep external telemetry and evaluation services opt-in. Track configuration and model versions and the cost of auxiliary model calls.

**Exit:** evaluation failures cannot silently alter runs or grant permissions; recommendations do not automatically change configuration or code; comparisons identify their baseline, data and limitations. Diagnostics and exports do not include secrets or transient reasoning.

### Phase 10 — Voice and other optional capabilities

**Depends on:** Phase 2; action-specific features depend on their corresponding earlier phases.

**Deliver:** microphone dictation and optional media features with explicit capture consent, selected local or approved remote transcription provider, clear recording/finalization states, cancellation and retention controls. Assess Flex Chat's implementation and Windows packaging before choosing adapters.

**Exit:** device unavailability, permission denial, cancellation, provider failure and cleanup are tested; the UI accurately discloses where audio is processed and stored. No mandatory voice dependency for chat.

### Phase 11 — Hardening and distribution

**Depends on:** the phases whose features are advertised.

**Deliver:** Windows install/upgrade/uninstall and data migration tests, accessibility and high-contrast checks, long-session performance and resource baselines, dependency/license audit, security and privacy review, backup/restore guidance, recovery documentation and release checklist. Reassess worker/sidecar placement using measurements.

**Exit:** every advertised feature has passed its own gate; first install, cached offline launch, updates, restart, long streams, concurrent views, cleanup and user-data preservation are validated on the supported Windows/VS Code matrix. Unsupported optional features remain explicitly unavailable. Packaging and live-provider tests require appropriate user authorization.

**Optional toolbox gate:** Activate [publisher JavaScript](../DESIGN/TOOLING/Local-Scripts-Simple-Design.md#10-nexa-delivery-roadmap) only after complete authenticated snapshot activation and a Windows isolation backend pass their acceptance checks. The existing terminal runner is not an eligible backend.

## 5. Cross-cutting engineering and validation

- Follow strict downward dependencies, typed contracts and schema validation at webview, configuration, persistence and provider boundaries. Favor native SDKs, small interfaces, explicit ownership and targeted reuse over another generic harness.
- Keep UI responsive: reuse the reference project's incremental streaming Markdown and bounded-render lessons where compatible; avoid reprocessing the entire response on each token. Test long answers, two simultaneous views, scroll position, keyboard navigation and a busy host. Set numeric latency, memory and event-loop budgets from a measured Windows baseline in Phase 0; record actual results rather than claiming unmeasured savings.
- Use VS Code theme tokens and test light, dark and high contrast; support keyboard navigation, focus management, screen-reader labels and reduced motion. Ant Design and React Flow must inherit accessible theme behavior rather than imposing unrelated themes.
- Keep secrets out of configuration, logs, prompts, checkpoints and exports. Treat downloaded config, tool results and workspace content as untrusted data. Network destinations, file writes and provider changes require the appropriate explicit authority.
- Use scoped deterministic tests, native integration tests and host/webview integration tests. Add focused crash, concurrency, migration and performance tests as capabilities arrive. Mocked tests prove contracts, not actual model quality.
- Maintain root `KEY_FILES.md` as a functionality-organized developer file index and `DOCS/CODEMAP.md` as an assistant-facing symbol map including class methods. Create them as implementation lands and update them with relevant file and symbol changes.
- Add one log per major implementation, slice or phase under `DOCS/DEV_LOG/` (a change delivering several phases gets one log per phase), named `YYYYMMDD_HHMM_<what-landed>.md` in the user's local US Eastern time, observing EST/EDT. Record changes, decisions, exact validation results and commands, manual test steps and remaining work; preserve previous entries. Update architecture, configuration and user documentation when affected.
- Do not automatically commit, push, publish configuration or build a VSIX without explicit authorization.

### Shared services in NexaCommons

Harness-neutral infrastructure belongs in `@nexa-commons/sdk`, not in this repository. The [shared-services extraction roadmap](../../../nexa-commons/docs/2_ROADMAPS/Shared-Services-Extraction-Roadmap.md) (`C:\SRI\DEV\PROJECTS\nexa-commons`) is the source of truth for what moves, in which phase and under which compatibility rules. Before building new infrastructure here (persistence helpers, event/correlation mechanics, workspace containment, process execution, approvals, context/budget policy, configuration merging, memory or MCP plumbing), check that roadmap and the commons [`CONSUMERS.md`](../../../nexa-commons/CONSUMERS.md); add it to commons first when it is not LangChain/LangGraph-, VS Code- or product-specific. This repository keeps the agent loop and LangChain/LangGraph adapters, its catalog of events and payload fields, the settings document, the history schema, permission presets, the webview protocol and the VS Code integration.

Status (2026-12-23, commons `20bfa6d`): extraction phases 0–3 have landed. Execution-event mechanics (`@nexa-commons/sdk/execution-events` and `/instrumentation`), path containment and the process runner (`/workspace`) and the approval broker (`/approvals`) now come from commons, and memory recall re-ranks across scopes with `rankRecords`. The harness keeps thin wrappers that bind its event catalog, messages, protected segments and environment prefixes. Phase 4 (2026-12-23, commons `f43068d`): the token estimate, compaction planning, stale tool-result elision and `ResourceGovernor` come from `@nexa-commons/sdk/context`; the harness keeps the summarizer prompt and model call. Phase 5 (2026-12-23, commons `29da8a9`): additive merges from `transactions` (byte-safe checkpoints, owner liveness, review hunk model), `config/policy` (zone merging, safe endpoints, preference engine), `resources` (contained file reads), `memory` (secret detection, retention purge), `mcp` (argument validation), `storage` (SQLite transactions and corrupt-file recovery) and `observability` (log levels, segmented log files); the harness keeps thin wrappers and its own descriptors, catalogs and messages. Phase 6 (2026-12-23) assessed Flex Chat and Agent Nexus adoption; no harness change was needed (commons `docs/3_DEV_LOG/20261223_2000_phase6-consumer-adoption.md`). Phase 7 (2026-12-23, commons `c9e7a0c`) unified the permission vocabulary across all apps: presets, matrix and legacy aliases come from `@nexa-commons/sdk/permissions`; the stored ids `ask-always` and `autonomous` migrate to `ask-everything` and `unrestricted` (shown as **Unrestricted**), and the turn snapshot and live preset now combine cell-wise. The LangGraph `createAgent` migration stays a harness roadmap item (Phase 7 above). Per-phase dev logs: [Phase 0](../DEV_LOG/20261223_1900_commons-phase0-ecosystem-governance.md), [Phase 1](../DEV_LOG/20261223_1900_commons-phase1-reuse-existing-apis.md), [Phase 2](../DEV_LOG/20261223_1900_commons-phase2-execution-events.md), [Phase 3](../DEV_LOG/20261223_1900_commons-phase3-workspace-approvals.md), [Phase 4](../DEV_LOG/20261223_1938_commons-phase4-context.md), Phase 5 [5a](../DEV_LOG/20261223_1955_commons-phase5a-checkpoints.md), [5b](../DEV_LOG/20261223_1955_commons-phase5b-review-model.md), [5c](../DEV_LOG/20261223_1955_commons-phase5c-config-resources.md), [5d](../DEV_LOG/20261223_1955_commons-phase5d-memory-mcp.md), [5e](../DEV_LOG/20261223_1955_commons-phase5e-storage-logging.md), [Phase 7b](../DEV_LOG/20261223_2052_commons-phase7b-permissions.md).

Agent Nexus (`C:\SRI\DEV\ws_my_apps\sri-agent-nexus`) is expected to replace its current harness with this runtime once it is complete. Keep `packages/runtime` independent of VS Code so that it can be hosted there.

## 6. Decisions to resolve before the affected phase

| Topic                     | Needed by | Decision                                                                                                                                                                                                                                                                                                          |
| ------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application identity      | Phase 0   | Final extension ID, application namespace and storage naming; `<APP_NAME>` is a placeholder.                                                                                                                                                                                                                      |
| Workspace scope           | Phase 0   | Behavior for no folder, multi-root workspaces and the same project open in multiple windows; avoid cross-project data mixing.                                                                                                                                                                                     |
| Initial provider adapters | Phase 0   | Which provider protocols must work in the first release beyond the configured DeepSeek default, and how custom endpoints are permitted.                                                                                                                                                                           |
| New-file authority        | Phase 4   | Resolved conservatively: Ask/Plan file actions are user-invoked; creation requires modal confirmation, a new single-file name in the trusted project root, an allowlisted text extension, exclusive no-overwrite creation, and automatic editor open after success. No subdirectories or automatic writes.        |
| Agent policy              | Phase 5   | Resolved: configurable Read-only / Ask every time / Ask to run tools (default) / Auto-edit / Unrestricted in session / Unrestricted (unified ids from NexaCommons Phase 7; formerly Fully autonomous); per-chat revocable grants; model-requested confirmation. Open: workspace-level grants, command sandboxing. |
| Voice                     | Phase 10  | Local versus remote transcription and supported device/provider choices.                                                                                                                                                                                                                                          |

## 7. Reference implementation leads

- Flex Chat's `apps/vscode-extension/src/remoteConfigService.ts` and `remoteConfigV2.ts`: `version.txt` check, user offer and verified folder sync. The first-install requirement here differs from its documented nonblocking startup.
- Flex Chat's `apps/vscode-extension/src/features/webviewBus.ts`: state fan-out and rehydration. Its current management-page bus deliberately excludes live chat; this product requires synchronized live chat and drafts in both views.
- Flex Chat's `apps/webview/AGENTS.md`: incremental Markdown, bounded streaming work, history paging, theme and usability lessons. Its dependency restrictions are specific to Flex Chat, not automatically this project's rules.
- Publisher repository's `apps/<project>/publish.mjs`: per-app authoring, one-line version, staged manifest and deployment. Assess compatibility before reuse; do not create a second publisher channel.
- Flex Chat's model catalog and model-selection implementation: provider discovery, curated recommendations, effective settings and next-turn model application. Verify live provider behavior and API availability.
