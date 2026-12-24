# Nexa Harness: coding assistant guidance

## Start here

- [Architecture design](DOCS/DESIGN/ARCHITECTURE/NexaRuntime-Final-Architecture-Design.md) describes the target runtime, capabilities and acceptance criteria.
- [Roadmap](DOCS/ROADMAPS/Nexa-Coding-Assistant-Roadmap.md) defines the proposed implementation phases and confirmed product decisions.
- [Design coverage and deferred work](DOCS/DIFFERED/Nexa-Design-Deferred-Items.md) records missing detail, proposed phase placement, early foundations and later decisions. Its phase placements are proposals, not evidence that work is implemented.

The roadmap remains the source of truth for planned capabilities; do not treat a planned package, command, test or feature as implemented until verified in the current tree. Inspect the current tree and applicable nested `AGENTS.md` files before changing code. The roadmap and deferred inventory contain later product decisions that supersede conflicting assumptions in the architecture design, notably the VS Code-first consumer and single repository. Ask the user when a material conflict remains unresolved.

## Phase workflow and deferred work

Before **each** roadmap phase or related implementation:

1. Read the relevant roadmap phase, its design sections, and the matching entries and early foundations in the deferred-work inventory. Do not wait until the entire roadmap is complete to revisit deferred items.
2. Identify prerequisites and closely coupled deferred work that is appropriate now. Include it when it is necessary to deliver the authorized phase correctly; explain the decision and update the roadmap/inventory with its scope, prerequisites and acceptance checks. Ask before materially expanding the requested scope or making an unresolved product decision.
3. Keep unrelated or not-yet-ready items tracked with their proposed phase, reason and outstanding decision. Do not mark an item complete for a mock, a UI placeholder or an unverified integration.
4. Validate the phase against its actual exit criteria and the related design gates. Record what was implemented, how to test it, validation results and remaining work in a phase log under `DOCS/DEV_LOG/`; update affected design, roadmap, inventory and user documentation in the same change.
5. Before claiming full roadmap or design completion, reconcile every deferred item and design topic as implemented and verified, explicitly assessed, or still open. Report limitations and failures plainly.

The approved early foundations include correlated/versioned events, a metadata-only export boundary, project/user/session scopes and migrations, pinned run configuration, usage accounting and a deterministic evaluation seam. Build these at the appropriate early phases without pretending the full Supervisor, memory or LangSmith integrations are already complete.

When the user authorizes implementation through named roadmap phases, implement through and validate the full scope and exit criteria of those phases before stopping. If the user says manual testing will begin afterward, provide focused automated coverage for the changed behavior and use Playwright/browser validation where the UI warrants it; avoid both untested claims and exhaustive low-value tests.

## Repository indexes and development history

Maintain these documents as implementation lands; create them when the first relevant implementation is added rather than inventing code or commands:

- `KEY_FILES.md` at the repository root is a developer-facing index grouped by functionality. Give each important file a concise role and a working relative link so a developer can quickly find where to make a change.
- `CODEMAP.md` is a coding-assistant-facing symbol map, organized by package and file. List classes and their named methods, including non-public and static methods, alongside relevant functions, types and other symbols, so assistants can locate them without repeatedly searching the whole tree. Include paths and keep the map consistent with the code. Prefer a verified generator and its check command if the project acquires one; do not assume Flex Chat's generator or commands exist here.
- Update both indexes in the same change whenever implementation adds, removes, moves or changes indexed files or symbols. Consult them when navigating, but verify source before relying on them.
- For each major implementation, slice or roadmap phase, add one new log under `DOCS/DEV_LOG/` in the same change. Name it `YYYYMMDD_HHMM_<what-landed>.md` using the user's local US Eastern time in 24-hour format, with the correct EST/EDT offset for the date, not UTC. Include what landed, key decisions, exact validation results and commands, manual test steps, and remaining work. When one change delivers several phases (including NexaCommons extraction phases), write one log per phase rather than a combined log, and say in each log which indexes (`KEY_FILES.md`, `CODEMAP.md`), documents and diagrams that phase updated, or that it needed none. Cross-repository work also gets a log in each repository it changes, each linking the others. Preserve prior entries; do not rewrite history.

## Ecosystem: sibling repositories

This repository is one of several applications built on the shared `@nexa-commons/sdk` package. Changes to shared behaviour can affect the others, so know the siblings before you touch infrastructure:

| Repository               | Path                                         | Role                                                                                        | Code map                                  |
| ------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------- |
| NexaCommons              | `C:\SRI\DEV\PROJECTS\nexa-commons`           | Shared, harness-neutral services (`@nexa-commons/sdk`, subpath exports, `dist/` committed). | `CODEMAP.md`, consumer map `CONSUMERS.md` |
| Nexa Harness (this repo) | `C:\SRI\DEV\PROJECTS\nexa-harness`           | LangChain/LangGraph coding assistant; VS Code extension + VS Code-independent runtime.      | [CODEMAP.md](CODEMAP.md)                  |
| Flex Chat                | `C:\SRI\DEV\ws_my_apps\sri-vs-ext-dsh-local` | DeepSeek-harness VS Code coding assistant; the first commons consumer.                      | `docs/CODEMAP.md`                         |
| Agent Nexus              | `C:\SRI\DEV\ws_my_apps\sri-agent-nexus`      | Agent application; its current harness will later be **replaced by this runtime**.          | `CODEMAP.md`                              |

- **Where code belongs.** Anything not specific to LangChain/LangGraph, VS Code or this product (persistence helpers, event/correlation mechanics, workspace containment, process execution, approvals, context/budget policy, configuration merging, memory/MCP plumbing) belongs in NexaCommons. Check its [shared-services extraction roadmap](../nexa-commons/docs/2_ROADMAPS/Shared-Services-Extraction-Roadmap.md) and `CONSUMERS.md` before building it here; propose it there first.
- **Pins.** `@nexa-commons/sdk` is pinned by commit SHA in `apps/vscode-extension/package.json` and `packages/runtime/package.json`; keep both on the same SHA. Bump the pin in its own change, run this repo's full checks, and record the SHA and reason in the dev log. Never edit `node_modules` or vendor commons code back into this repository.
- **Impact checks.** When changing code that re-exports or wraps a commons API, search NexaCommons `CONSUMERS.md` and the other consumers' code maps for the same symbol. Never change commons behaviour to suit this repository alone: add an option or a new export, keep defaults, and follow the commons `docs/HOW-TO/cross-repo-changes.md`.
- **Permissions.** Preset ids, the operation matrix, labels and legacy aliases are shared with Flex Chat and Agent Nexus through `@nexa-commons/sdk/permissions`. `packages/runtime/src/permissions.ts` only selects the offered presets and adds the harness capability floor and descriptions. Combine presets cell-wise (`effectivePermissionPolicy`), never by rank. Add a new preset or operation in commons first.
- **Agent Nexus.** Keep `packages/runtime` free of VS Code, React and extension-only assumptions; it is the runtime Agent Nexus will adopt.

## Architecture and reuse

- One repository contains the Windows-first VS Code extension, reusable application-independent runtime and any justified Node workers or sidecars. The extension is the first consumer; Agent Nexus integration is not a prerequisite.
- Keep runtime APIs independent of VS Code, React and product-specific workflows. Use LangChain, LangGraph and Deep Agents where appropriate; do not introduce a second agent loop or a universal competing-harness adapter.
- The extension host owns authoritative session/configuration state and native IDE integration. Sidebar and editor chat views share the same live session and synchronized draft through a validated, versioned bridge; webviews do not independently own the runtime.
- Prefer existing native SDK facilities and proven narrow utilities over duplication. `@nexa-commons/sdk` is an actual pinned dependency (see the Ecosystem section); Flex Chat and publisher configuration (`C:\SRI\DEV\PROJECTS\publisher-config-mgmt`) are references, not dependencies. Inspect actual code, versions, licenses, boundaries and tests before reuse; preserve provenance. Do not modify or deploy another repository without appropriate authorization.
- Verify installed TypeScript SDK APIs, supported Windows/Node/VS Code versions and actual dependency behavior. Do not treat illustrative design APIs or Flex Chat-specific commands and invariants as already implemented here.

## Configuration and data

- Publisher-maintained files flow through the existing per-application publisher configuration system. On first install, a successful publisher download is required before chat; report failure and offer retry. Thereafter compare the simple `version.txt`, ask before a newer update, retain the last known-good snapshot and allow cached offline startup.
- Keep publisher and user zones separate: the synced publisher tree is `%USERPROFILE%\.nexa\configs\nexa-harness` and the user zone is the sibling `%USERPROFILE%\.nexa\configs\user`, both with the same folders as Flex Chat (`app-config`, `models`, `prompts`, `skills`, `mcp`, `voice`; the user zone adds `settings.json`). The 0.4.0 layout replaced `%USERPROFILE%\.nexa\configs\apps\nexa-harness`, which `ConfigurationService` migrates fill-only. Resolve their cumulative effective configuration in memory: user entries override matching publisher identities and may disable them; distinct entries are combined. Never overwrite user preferences during publisher sync or create a competing effective-configuration authority. The Config tab shows the effective values and their source and edits only files in the user zone.
- Publisher templates live in `C:\SRI\DEV\PROJECTS\publisher-config-mgmt\apps\nexa-harness\templates`. When a change to them needs testing, a coding agent may publish to Cloudflare (`node apps/nexa-harness/publish.mjs [--min-ext <version>]`) and sync the harness from the live Worker without asking first; validate with `--check` first and record the version in the dev log. See that repository's `AGENTS.md` for the `--dry-run` staging caveat. Any other Worker change still needs explicit authorization.
- Configuration selects or tunes **already-installed** behavior; it does not install arbitrary executable code, grant permissions or contain secrets. Prefer configurable supported settings over hardcoded product defaults; validation, protocol and safety invariants belong in code.
- The UI and runtime use the same validated effective values. Settings and model changes apply on the next turn; active turns retain their snapshot while current security revocations can tighten access.
- Use project-local SQLite history under `<project-root>\.nexa\data` and logs under `<project-root>\.nexa\log`. Resolve multi-root/no-folder behavior before implementation. Keep history, checkpoints, memory, artifacts and telemetry conceptually distinct. Store credentials in VS Code SecretStorage; do not assume another extension's secrets are accessible or access them without authorization.
- Local file, SQLite and LangGraph memory, Mem0 OSS and hosted Mem0 are planned capabilities. User and project memory are separate; cross-project sharing and cloud memory transmission require explicit user control and consent.

## Privacy, safety and observability

- Cloud observability exports are **metadata-only**: never export prompts, responses, tool outputs, source code, secrets or reasoning, including synthetic/public prompt and response content. Apply an allowlist before any tracing SDK receives data and test outbound payloads with canaries. Cloud memory has separate explicit consent; telemetry consent does not authorize memory upload.
- Provider-exposed reasoning is transient UI content only: do not persist it in history, checkpoints, logs, telemetry, exports or restored webview state. Display only what the provider actually exposes.
- LangSmith tracing, evaluations/experiments, Prompt Hub/Playground and annotation queues are planned subject to the metadata-only rule and actual SDK support. If an operation requires prohibited content, block it and disclose the limitation; never silently relax privacy or claim a simulated workflow succeeded.
- Supervisor is observe-only. Evaluation and Advisor work must be evidence-backed, budgeted and nonblocking; recommendations do not silently change code, configuration or permissions. Distinguish noncritical exporter failures from correctness-critical usage, approval and lifecycle records, which must not be silently lost.
- Enforce policy at actual file, tool, provider and network boundaries, not only in prompts or UI. Ask and Plan may read and create new files but must never modify or delete existing files; create-only operations must not overwrite through races or path aliases. Agent actions follow explicit configured permissions and approvals.
- Preserve workspace trust and Windows path containment, including symlinks/reparse points. Silence is not approval. Do not advertise isolation for a virtual filesystem or unverified shell sandbox.

## LOGGING

- Logging is a first-class deliverable from the first implementation of each feature. Review the [logging and instrumentation foundation](DOCS/DESIGN/LOGGING/Nexa-Harness-Phase-1-Logging-and-Instrumentation.md) before changing any runtime, host, or webview boundary. The [Visual Execution Watcher design](DOCS/DESIGN/LOGGING/Nexa-Harness-Phase-2-Visual-Execution-and-Advanced-Observability.md) consumes typed events later; it does not replace logging. These design phase numbers are separate from product roadmap phase numbers.
- Use the scoped Pino-backed logger for Node diagnostics; use dotted modules that identify the owner (`extension.*`, `harness.*`, `storage.*`). Instrument meaningful lifecycle transitions, failures, recovery and duration at the real boundary. Reuse trusted operation/session/run IDs; add explicit correlation across worker and webview boundaries. Do not log every token, keystroke or successful database insert. Reserve stdio protocol stdout for protocol messages.
- Save UTF-8 JSONL diagnostic files under `<selected-project-root>\.nexa\log` for a trusted workspace. Filenames begin with a sortable UTC date and time (Windows-safe; no colons), followed by an instance identifier and segment number. Keep queued records assigned to the project selected when emitted. With no trusted project, use VS Code's host log directory instead. Never accept sink paths from a webview or untrusted workspace, and reject paths redirected outside the selected root.
- Use static diagnostic codes and explicit, bounded metadata allowlists before logging, queueing or handing information to an SDK. Do not log raw exceptions, stacks, paths, URLs, credentials, environment variables, prompts, responses, reasoning, code, tool input/output or browser payloads, including in TRACE. Keep webview diagnostics browser-safe and validate/rate-limit their bridge messages at the host; never trust client-supplied correlation or severity.
- Keep independent sink thresholds and live settings separate from execution events, required audit/approval state and usage accounting. These records must never be sampled or disabled because log severity changed. Use bounded asynchronous I/O, rotation, retention and a bounded shutdown drain; make sink failure and drops visible without blocking chat or recursively logging transport errors.
- Add focused canary/privacy tests and verify correlation, filtering, failure handling and path scoping for each affected boundary. Report remaining sinks, event journal/inspector, retention, packaging and performance gates explicitly rather than claiming completion from local JSONL or fake-provider tests alone.
- Implemented entry points:
  - Obtain loggers from `Observability.logging.scoped("<module>")` (`apps/vscode-extension/src/observability.ts`). Do not add `console.*`; ESLint forbids it in source.
  - Wrap timed work in `Observability.instrumentation.start/track` so logs inherit `runId`/`operationId`.
  - New event types belong in the runtime `EVENT_REGISTRY` (`packages/runtime/src/observability/events.ts`). New payload or log fields must be added to `EVENT_PAYLOAD_KEYS`/`LOG_FIELD_KEYS` with tests.
  - SQLite writes stay in `observabilityWorker.ts`, which may import only `node:` modules.

## UI and verification

- Build shared React/TypeScript webviews using VS Code theme variables, including high contrast. Use Ant Design selectively for complex configuration and React Flow for execution graphs; use native VS Code APIs for editor integration.
- Keep streaming, long histories and multiple views responsive. Bound/coalesce updates without losing data, support cancellation and reconnection, and test keyboard and screen-reader access. Show unavailable capabilities and actionable errors rather than inert controls.
- For changes, use the repository's existing tests, type-checks and builds once they exist; run the smallest checks covering the change and report exactly what passed or was not tested. Add focused regression cases for new behavior and critical boundaries. Live provider tests require explicit consent and a disclosed cost; mocks do not prove model behavior.
- The user authorizes implementation through Phase 2 before beginning manual testing; include focused automated coverage and appropriate Playwright/browser checks, without writing exhaustive low-value tests.
- Do not automatically commit, push, deploy services or build a VSIX without explicit authorization. Publishing publisher-config templates to Cloudflare for testing is the one standing exception (see Configuration and data). Preserve unrelated work and do not silently change user data.
