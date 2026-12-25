# OKF Knowledge Management — Implementation Roadmap

**Date:** 24 December 2026
**Status:** Approved baseline (decisions resolved — see [§9](#9-decisions-resolved-24-december-2026))
**Baseline design:** [OKF-Knowledge-Simplified-Design.md](../DESIGN/KNOWLEDGE/OKF-Knowledge-Simplified-Design.md)
**Working branches:** `okf-initial` in all three repositories, pushed to `origin` (cut from the `config-synch` tip that is now on each `development` branch).
**Canonical copy:** this document is canonical in `nexa-harness`; `nexa-commons` and Flex Chat carry short pointers to it.
**Follow-up roadmap (25 December 2026):** [OKF-Intelligent-Knowledge-Curation-and-Retrieval-Roadmap.md](OKF-Intelligent-Knowledge-Curation-and-Retrieval-Roadmap.md) covers the curation/retrieval addendum, progressive-disclosure skill routing and Nexa Harness prompt gating.

---

## 1. Scope and code placement decision

The simplified design (§2) says to implement the module inside each harness and extract it later if useful. Since none of the three tools, files, scrapes or formats is specific to LangChain/LangGraph, DeepSeek-harness or VS Code, the **code lands in `nexa-commons` first** and both consumers stay thin adapters:

| Layer | Repository | Responsibility |
|---|---|---|
| OKF codec, path containment, search, read/save file service, revision hashing, config schema, validation, event/metric contracts, prompt fragment text | `nexa-commons` (`src/knowledge/`, subpath `@nexa-commons/sdk/knowledge`) | Harness-neutral. No VS Code, React, LangChain or DeepSeek imports. |
| Tool registration into the primary agent loop, system-prompt wiring, permissions, config plumbing, logger/Supervisor emit, optional explorer UI | `nexa-harness` (`apps/vscode-extension`, `packages/runtime`) | Thin adapter. |
| Same adapter shape | Flex Chat (`apps/vscode-extension/src/features`) | Thin adapter. |

**Prerequisite check (confirmed during discovery):** `nexa-commons` already ships most primitives this feature needs and they should be reused, not rebuilt:

- `src/resources/contained-file.ts` — contained UTF-8 reads with `outside-root`, `redirected`, `changed`, `too-large` failure reasons.
- `src/memory/markdown-vault-provider.ts` — the existing Markdown vault layout `<vault>/user/<id>.md`, `<vault>/projects/<scopeId>/<id>.md`, atomic temp-file+rename writes, corrupt-file preservation.
- `src/resources/prompt-files.ts`, `system-prompt.ts` — publisher/user prompt fragment loading and merging.
- `src/resources/tool-catalog.ts`, `src/memory/project-id.ts`, `src/config/*`, `src/observability/*`, `src/protocol/events/*`, `src/workspace/*`.
- `nexa-harness` has `apps/vscode-extension/src/agentTools.ts`, `toolCatalog.ts`, `systemPrompt.ts`, `atomicFile.ts`, `project.ts`, `configurationService.ts`, `memoryService.ts`, and `packages/runtime/src/observability/events.ts` (`EVENT_REGISTRY`).

**Design supersession note:** because the module moves to commons, the sentence "Implement a small TypeScript module inside each harness" in the design doc is superseded. The Phase 1 change updates that sentence (and the `docs/HOW-TO/cross-repo-changes.md` / `CONSUMERS.md` entries in commons).

**Non-goals (unchanged from design §1, §2.1, §12):** no second agent loop, classifier LLM, vector/graph DB, curation pipeline, importer, event sourcing, ontology, federation, or migration/replacement of chat history, prompt history, existing memory, checkpoints, telemetry or Supervisor metrics. Existing `memoryService` / Obsidian vault memory stays exactly where it is; OKF knowledge is a parallel, additive capability.

---

## 2. Phase 0 — Discovery and contracts (commons + both consumers)

Deliverables:
1. Read the official OKF v0.3 `SPEC.md` and capture the subset the codec must accept/validate into `nexa-commons/docs/` as a normative reference (network access may not be available — record what was verified).
2. Inventory the exact integration points in both consumers: where tool definitions are registered, where the system prompt is assembled, which permission operations guard reads vs writes, how config defaults flow from publisher templates to user overrides, how events enter `EVENT_REGISTRY` / `LOG_FIELD_KEYS` / `EVENT_PAYLOAD_KEYS`, and how Supervisor reads metrics.
3. Decide and write down the contracts: `KnowledgeScope = "user" | "project"`, path shape, revision hash format, frontmatter acceptance rules, tool input/output shapes (design §6), event names/payload allowlists (design §9), config schema (design §8).
4. Answer the open questions in [§9](#9-open-questions) that block Phase 1.

Exit criteria: contracts reviewed and the blocking questions answered; no code shipped.

## 3. Phase 1 — OKF knowledge core in `nexa-commons`

New subpath `@nexa-commons/sdk/knowledge` (`src/knowledge/`), committed to `dist/` like the rest of commons.

Deliverables:
- `okf.ts` — frontmatter parse/serialize; requires non-empty `type` only for newly generated concepts; tolerates unknown types and preserves unknown frontmatter fields on update.
- `paths.ts` — resolve `user` and `projects/<projectId>` roots under a configured root; scope containment (reuse `contained-file.ts` and Windows reparse-point checks); reject absolute paths, `..`, and reserved `index.md` overwrites.
- `search.ts` — keyword search across approved roots returning bounded metadata + snippets (filename/title/description/tags/body), title-match-first ordering, deterministic limit, timeout; no DB/index.
- `search-engine.ts` — pluggable search execution with a **shell-out primary engine** for speed as the corpus grows: `ripgrep` (`rg --fixed-strings --files-with-matches`/`--json`, argument arrays, no shell interpolation, hard process timeout) when `rg` is available or bundled; fallback to PowerShell `Select-String` on Windows / POSIX `grep` when present; final fallback is a bounded pure-Node walk so the tool never fails to search. Paths are always passed relative to the approved roots and results are re-checked for scope containment. Engine choice is logged (and selectable by config). See decision 7 in §9.
- `read.ts` — scope-checked async read with configurable byte cap and revision hash.
- `save.ts` — validate frontmatter/non-empty type; read-before-update; require matching expected revision for updates (compare-and-swap on hash, refuse on conflict); atomic write (temp file + rename); serialize overlapping writes per file; return `created|updated|no-op|rejected`.
- `config.ts` — validate the §8 settings with defaults; enforce read/write disable in code.
- `events.ts` — event name constants and payload allowlist (`knowledge.search|read|save|error`); no Markdown bodies, raw queries or secrets by default.
- `prompt.ts` (or resource file) — the §7 prompt fragment, publisher-default with user override.
- Tests: OKF round-trip, malformed YAML, path traversal, symlink/reparse escape, oversized file, revision conflict, concurrent save serialization, unknown-frontmatter preservation, search discovery of externally copied plain `.md`.

Exit criteria: commons unit tests green; `CODEMAP.md`, `CONSUMERS.md`, `KEY_FILES.md`, `CHANGELOG.md`, and a dev log updated.

## 4. Phase 2 — Tool surface and prompt fragment in commons

- `tools.ts` — the three tools (`knowledge_search`, `knowledge_read`, `knowledge_save`) as harness-neutral definitions (name, schema, bounded result formatting) that a host can register into its existing tool catalog.
- Search implementation choice: pure-Node directory walk vs `ripgrep` child process (fixed-string terms, argument arrays, timeout). See Q8.
- Prompt fragment published in both consumers through the existing prompt-file mechanism; no new prompt framework.
- Tests for tool input validation and result bounds.

Exit criteria: definitions usable from both consumers without host-specific imports; contract tests cover the tool schemas.

## 5. Phase 3 — Nexa Harness adapter

- Bump `@nexa-commons/sdk` pin in `apps/vscode-extension/package.json` and `packages/runtime/package.json` to one SHA (own change, per AGENTS.md).
- Register the three tools in `agentTools.ts` / `toolCatalog.ts` under the existing permission model; bind active project from `project.ts`; the model never supplies a project id or absolute path.
- Wire the prompt fragment via `systemPrompt.ts` + publisher templates in `C:\SRI\DEV\PROJECTS\publisher-config-mgmt\apps\nexa-harness\templates` (knowledge defaults block + prompt file). Validate/publish with `publish.mjs --check`, then sync.
- Add `knowledge.*` events to `packages/runtime/src/observability/events.ts` (`EVENT_REGISTRY`, `EVENT_PAYLOAD_KEYS`, `LOG_FIELD_KEYS`) with allowlist tests and canary tests (no body/query/secret leakage).
- Emit through `Observability.logging.scoped("knowledge.*")` and `Observability.instrumentation`; feed Supervisor metrics (counts, zero-match rate, created/updated/no-op/rejected, latency p50/p95, bytes returned, errors).
- Optional Config-tab surfacing of knowledge settings (user zone only).
- Regression tests: existing history, prompt history, memory, checkpoints, telemetry and Supervisor stay identical with OKF enabled and disabled.

Exit criteria: extension `typecheck`, `lint`, `test`, `build` green; acceptance tests in design §11 that apply to harness pass; dev log + indexes updated.

## 6. Phase 4 — Flex Chat adapter

- Mirror the Phase 3 adapter in `apps/vscode-extension/src/features/knowledge/` (tool registration, prompt fragment, config, logger/Supervisor emit, event allowlists).
- Bump the commons pin to the same SHA as the harness in its own change.
- Ensure existing Flex Chat memory (including the commons Markdown vault provider) continues unchanged; OKF files are separate roots.
- Regression coverage for existing persistence and memory with OKF on/off.
- Optional explorer view (Phase 5) only after the harness version is verified.

Exit criteria: Flex Chat typecheck, lint, tests, build green; acceptance tests that apply to Flex Chat pass; dev log in both repos cross-linked.

## 7. Phase 5 — Optional visualization (only after measurement)

- Simple scope selector + file list + Markdown preview, and a small React Flow link graph derived on demand from OKF concept links (node = file, edge = internal Markdown link), limited to the selected scope; broken links indicated.
- Reuse each app's existing React Flow components; consider a shared view in commons only if both consumers need identical code (Q10).
- No graph database, timeline subsystem or new UI framework.

## 8. Phase 6 — Validation, measurement and tuning

- Run the design §11 acceptance checklist against a real project: cross-project isolation, save/update/retrieve across sessions, technical + domain queries, externally copied OKF and plain Markdown discovery, conflict/invalid-YAML/traversal/symlink/oversize rejection, config disable blocks operations, logs/Supervisor show success and failure without raw content.
- Measure search latency, added context tokens and capture rate; tune config defaults and prompt first, add an index only if measurement shows search is the bottleneck.
- Record results and any remaining gaps in a final dev log; update design doc, deferred inventory (`DOCS/DIFFERED/`) and user documentation.

---

## 9. Decisions (resolved 24 December 2026)

1. **Commons subpath.** Ship the OKF core as a new `@nexa-commons/sdk/knowledge` subpath in `nexa-commons`. All harness-neutral code goes to commons; consumers keep thin adapters.
2. **Storage root.** Never under the project root and never inside the publisher-synced `configs\` tree. Nexa Harness uses `%USERPROFILE%\.nexa\knowledge\`; Flex Chat uses `%USERPROFILE%\.flex-chat\knowledge\`; project knowledge lives under the same app directory keyed by stable project identity.
3. **User-scope authorization.** Every trusted workspace in an app is authorized for that app's user knowledge. No per-project registration.
4. **Permissions.** Reuse existing operation cells (`knowledge_search`/`knowledge_read` → read operations; `knowledge_save` → create/write operations). Enforce the Ask/Plan rule: a create is allowed, an update of an existing file is blocked.
5. **Event registry ownership.** Define the `knowledge.*` event names and payload allowlist in commons `src/protocol/events`; re-export into the harness `EVENT_REGISTRY`/`EVENT_PAYLOAD_KEYS`/`LOG_FIELD_KEYS`.
6. **Prompt fragment delivery.** Add the knowledge prompt file and defaults block to `publisher-config-mgmt` templates for `nexa-harness` and Flex Chat, with user overrides in the user zone; publishing to Cloudflare during testing is allowed (standing exception).
7. **Search primitive.** Use shell-out search for speed as the corpus grows: `ripgrep` primary when available/bundled, PowerShell `Select-String` / POSIX `grep` fallback, bounded Node walk as last resort. Benchmark in Phase 2 and decide on bundling `rg` (neither extension currently ships it). No shell interpolation; argument arrays and process timeout.
8. **Branches and roadmap placement.** `okf-initial` is pushed to `origin` in all three repos. The roadmap is canonical in `nexa-harness`; commons and Flex Chat carry pointers.
9. **Design doc amendment.** Amend `OKF-Knowledge-Simplified-Design.md` in Phase 1: the "module inside each harness" sentence is superseded by commons-first placement with thin adapters in each consumer.
10. **Knowledge graph UI.** Phase 5 is a required, full-functioning UI (not optional) that builds a graph from existing knowledge documents. Graph/listing data helpers are shared in commons; each app owns its view using its existing React Flow and webview components.

---

## 10. Risks and watch points

- **Windows path containment / reparse points:** the OKF save/read/search paths are the highest-risk security boundary; reuse `contained-file.ts` and test junctions and symlinks explicitly.
- **Reader/writer races:** the LLM may update a topic while the user edits it in the editor — revision-hash CAS and atomic rename are mandatory, not optional.
- **Prompt-driven capture is best-effort:** measure capture/retrieval with Supervisor before adding any second layer; do not add an end-of-turn extraction call in this roadmap.
- **Privacy:** never persist secrets or customer data; never log bodies, raw queries, or file contents; run canary tests on every outbound payload (logs, Supervisor, any tracing).
- **Commons pin:** both consumers must pin the same SHA; bump in its own change with full checks and a recorded dev-log entry.
- **Scope creep:** everything in design §12 stays out of scope; the additive boundary in §2.1 is a hard regression gate.

## 11. Per-phase documentation requirements

Every phase lands with: a dev log under `DOCS/DEV_LOG/` in each repo it changes (and the commons `docs/DEV_LOG` equivalent), updated `KEY_FILES.md` / `CODEMAP.md` where symbols or files were added, and updated `CONSUMERS.md` / `CHANGELOG.md` in commons. Phase 1 additionally amends the design doc for the commons placement; Phase 3/4 record the commons SHA and the exact verification commands and results.
