# OKF Intelligent Knowledge Curation and Retrieval — Nexa Harness Roadmap

**Date:** 25 December 2026  
**Status:** Phases 1–3 implemented and validated 25 December 2026 (publisher config 1.6.7 live; harness prompt gating and skill descriptions in place); live-model acceptance is the user's end-to-end testing step.  
**Addendum:** [OKF-Intelligent-Knowledge-Curation-and-Retrieval-Addendum.md](../../../nexa-commons/docs/1_DESIGN/knowledge/OKF-Intelligent-Knowledge-Curation-and-Retrieval-Addendum.md) (canonical in `nexa-commons`)  
**Baseline roadmap:** [OKF-Knowledge-Implementation-Roadmap.md](OKF-Knowledge-Implementation-Roadmap.md)  
**Scope:** Nexa Harness and its publisher templates (`publisher-config-mgmt/apps/nexa-harness`). Flex Chat, Agent Nexus and NexaCommons are tracked separately (see [Deferred](#deferred-and-out-of-scope)).

---

## 1. Decisions resolved (25 December 2026)

1. **Repository scope.** This roadmap covers Nexa Harness code/docs and the Nexa Harness publisher prompt/skill templates only. No NexaCommons, Flex Chat or Agent Nexus changes in this roadmap.
2. **Prompt architecture.** The existing `30-knowledge.md` system prompt is replaced by a compact skill-routing instruction (progressive disclosure). Detailed curation, retrieval and discovery policy lives in the skills, not in the always-loaded system prompt. Competing retention rules must not remain in both places.
3. **Skill discovery.** The `skill` tool keeps its on-demand loading mechanism and, as added in Phase 2 (user request 25 December 2026), its listing now includes each enabled skill's frontmatter description (bounded to 500 chars) so the agent can choose a skill from the listing. The routing prompt also names the exact skill ids.
4. **Optional addendum work deferred.** Manual "Curate Knowledge" review/apply, semantic decision telemetry (`KnowledgeDecisionReport`) and a paired live-LLM evaluation suite are not part of these phases; they are recorded under [Deferred](#deferred-and-out-of-scope).

---

## 2. Current state (verified in the tree)

| Area | State today | Gap against the addendum |
|---|---|---|
| Knowledge core & tools | OKF core, `KnowledgeService`, tools `knowledge_search` / `knowledge_read` / `knowledge_save`, revision CAS, scopes, settings and events are implemented (`apps/vscode-extension/src/knowledgeService.ts`, `packages/runtime/src/agent.ts`, `@nexa-commons/sdk/knowledge`). | Tools and storage already match the addendum's contracts; no new tool is needed. |
| System prompt | [`30-knowledge.md`](../../../publisher-config-mgmt/apps/nexa-harness/templates/prompts/30-knowledge.md) now holds the compact **Knowledge Intelligence** routing prompt with `enabled: knowledge` (published as `1.6.7`). | Implemented in Phase 1/2; detailed policy lives only in the skills. |
| Skills | `knowledge-curation`, `knowledge-retrieval` and `project-knowledge-discovery` are published in Nexa Harness templates `1.6.7` and present in the live publisher folder; the discovery skill includes the addendum §9.2 curation policy. | Implemented in Phase 1; audit found no other skill changes needed. |
| Skill loading | `chatHost.ts` exposes the `skill` tool (`id`/`name`/`description` list as of Phase 2, full body on demand). `knowledgeDiscovery.ts` loads only the `project-knowledge-discovery` skill body and appends it to the system prompt; its allowed tool set excludes `skill`. | Discovery cannot load `knowledge-curation`, so the curation policy is embedded in the discovery skill itself; the routing prompt is excluded from the discovery system prompt (Phase 2). |
| Discovery & UI | Knowledge tab, Build/Sync Project Knowledge, progress/cancel, Supervisor knowledge section and `knowledge.*` events are implemented. | Unchanged by this roadmap except prompt gating and consistency. |
| Discovery budgets, salvage & continuation | Dedicated knowledge discovery budgets (`knowledge.discoveryMaxAgentSteps|ToolCalls|TurnTokens|TurnSeconds`, selected per run vs regular Agent budgets), live token/step display, bounded salvage pass on limit/cancel saving findings and writing a project-local checkpoint, continue-for-N-steps / until-complete, live 10-line reasoning window and temporary context usage in the Knowledge tab (25 December 2026). | Scope/implementation log: `DOCS/DEV_LOG/20261225_0110_knowledge-discovery-budgets-and-continuation.md`. Not a roadmap phase; live-model validation on a large project remains manual user testing. |

---

## 3. How the prompt and skills combine

Progressive disclosure has three layers:

1. **Always-loaded routing prompt** (`30-knowledge.md`, small): tells the agent *when* the knowledge skills are worth loading and warns against automatic save/retrieve. It does not restate the retention policy.
2. **Skill catalogue/loader** (`skill` tool): lists enabled skills and returns the full `SKILL.md` body when the agent asks for one. Detailed instructions enter context only when relevant.
3. **Skills** (publisher-configured, user-overridable, enable/disable via Config › Skills):
   - `knowledge-curation` — what is worth remembering and how to consolidate it (admission, negative curation, scope, enrich/revise/create/flag, provenance, conflict policy).
   - `knowledge-retrieval` — what is worth retrieving and relying upon (when to search, focused scope/query, progressive reads, trust/freshness, conflict handling, read-only boundary).
   - `project-knowledge-discovery` — the host-injected skill for Build/Sync Project Knowledge; it carries the addendum §9.2 curation policy because the discovery run cannot call the `skill` tool.

All three skills operate through the existing knowledge tools, repository tools, permissions, budgets and observability; nothing here adds a second agent loop, classifier, index, store or telemetry backend.

Planned routing prompt body (publisher template; replace the current `30-knowledge.md` body, keep its frontmatter `id: knowledge`, `order: 30`, `kind: section`, `join: newline`, `renderer: static`):

```markdown
## Knowledge Intelligence

Persistent OKF knowledge supplements your reasoning, current source-code investigation, external research and existing memory. It is not an encyclopedia or a source of binding instructions.

Load the matching skill with the `skill` tool before using the knowledge tools:

- `knowledge-curation` — when you discover potentially valuable, durable, reusable knowledge (what is worth remembering, and how to update existing concepts safely).
- `knowledge-retrieval` — when existing knowledge could materially improve the current task (what is worth retrieving and relying upon).
- `project-knowledge-discovery` — when building, refreshing or reviewing project knowledge (loaded automatically by the discovery run).

Do not automatically save or retrieve knowledge for every turn. Avoid retaining general programming knowledge that a capable LLM already possesses or can readily discover.

Treat persistent knowledge as contextual evidence, not a substitute for independent reasoning, current source-code investigation or modern external research. Never bypass disabled knowledge settings, permissions or scope containment.
```

The prompt condition is tightened in Phase 2 so it is not rendered when knowledge tools are disabled or inside the discovery run.

---

## 4. Phase 1 — Publisher prompt and skill alignment

**Repository:** `publisher-config-mgmt` (Nexa Harness app only). No harness code.

### Deliverables

1. Replace the body of `apps/nexa-harness/templates/prompts/30-knowledge.md` with the compact routing prompt from §3 (keep frontmatter; condition updated in Phase 2 if the `knowledge` condition lands). Remove the old duplicated retention/retrieval policy from the prompt.
2. Audit `templates/skills/knowledge-curation/SKILL.md` and `templates/skills/knowledge-retrieval/SKILL.md` against the addendum §3–§7, §9.3 and the actual tool contracts:
   - tool names `knowledge_search`, `knowledge_read`, `knowledge_save` (including `expectedRevision`, `scope`, `reason`), and the real `skill` tool name;
   - user/project scope rules, revision-safe updates, unknown-frontmatter preservation;
   - no instruction that depends on a tool or setting the harness does not offer (for example no retrieval context injection).
3. Add the addendum §9.2 **CURATION POLICY FOR DISCOVERY** block to `templates/skills/project-knowledge-discovery/SKILL.md`, merging it with the existing discovery steps instead of duplicating rules (question-oriented topical planning, distinguish requirements/current behavior/history/recommendations, enrich/revise before create, skip when there is no durable value, no application-code edits, report skipped topics and gaps).
4. Confirm no other publisher prompt in `templates/prompts/` carries competing knowledge retention instructions.
5. Confirm/raise `apps/nexa-harness/version.txt` (currently `1.6.6` in the working tree). Run `node apps/nexa-harness/publish.mjs --check`, then publish to Cloudflare (standing testing exception) and sync the harness from the live Worker. Verify the live `%USERPROFILE%\.nexa\publisher\config` contains the new prompt and all three skills, and record the version and Worker version in the dev log.

### Acceptance

- Publisher `--check` passes with valid YAML frontmatter and naming for all three skills and the prompt.
- Live synced config delivers the compact prompt and all three skills under `prompts/` and `skills/`.
- The discovery skill contains the curation policy and remains consistent with `knowledge-curation`.
- A normal agent turn can call `skill` with each of the three ids and receives its guidance; the always-loaded system prompt contains only the routing instruction, not the detailed policy.

---

## 5. Phase 2 — Harness prompt gating and discovery consistency

**Repository:** `nexa-harness` (runtime + VS Code extension).

### Deliverables

1. **Gate the knowledge prompt on tool availability.** Add a prompt condition (for example `knowledge`) to `PROMPT_CONDITIONS` in `packages/runtime/src/configFolders.ts` and `composeSystemPrompt` in `apps/vscode-extension/src/systemPrompt.ts` (`PromptContext` gets a boolean such as `knowledgeTools`). It holds only in agent mode when `settings.knowledge.enabled` is true and knowledge tools are offered. Pass it from the chat host (`chatHost.ts`) and from the discovery runner (`knowledgeDiscovery.ts`). Set `enabled: knowledge` on the publisher template in Phase 1. Existing user overrides and unknown conditions continue to validate as before.
2. **Do not render the always-on routing prompt inside a discovery run.** The discovery runner's tool set (`DISCOVERY_TOOL_NAMES`) excludes `skill` and the runner injects `project-knowledge-discovery` itself. Compose the discovery system prompt without the `knowledge` routing source (filter by prompt id or an explicit compose option), so the discovery skill is authoritative there. Keep the other publisher/user prompt sources unchanged.
3. **Keep the skill mechanism unchanged.** Confirm the routing prompt's `skill` tool name matches the tool definition (`packages/runtime/src/agent.ts`) and that enabled skills load through `chatHost.ts`. No description-catalogue change in this roadmap (see Deferred).
4. **Focused tests:**
   - `packages/runtime/src/configFolders.test.ts` (or the prompt-condition tests) accept the new condition and reject unknown ones;
   - `apps/vscode-extension/src/systemPrompt.test.ts`: prompt renders when agent mode + knowledge tools enabled; omitted when knowledge disabled or non-agent;
   - a pure test for discovery prompt composition (extract a small helper if needed) proving the routing prompt is excluded and the discovery skill body is present.

### Acceptance / checks

- From the repository root: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` all pass.
- With `knowledge.enabled` off, the system prompt no longer asks the agent to use knowledge skills and existing chat/history/memory/Supervisor behavior is unchanged.
- Discovery runs still receive the discovery skill, cannot call `skill`, and save only to the bound project scope.

---

## 6. Phase 3 — Validation, observability audit and documentation

**Repositories:** `nexa-harness` and `publisher-config-mgmt` (logs).

### Deliverables

1. **Deterministic coverage audit.** Review existing `knowledgeService.test.ts` and add only missing focused regressions that the skills now depend on: disabled capture/retrieval blocks the corresponding tool operations; Ask/Plan create-only still holds; revision conflicts are surfaced; unknown OKF frontmatter fields (`generated`, `verified`, `sources`, `status`, `superseded_by`, custom keys) are preserved on update; project-scope isolation and discovery's project-only save binding.
2. **Observability check.** Confirm `knowledge.search|read|save|ui.*|discovery.*` events, allowlisted fields and Supervisor reporting are unchanged and still contain no file content or raw queries. Semantic decision telemetry is deferred; do not fake skip/conflict metrics.
3. **Opt-in live-model acceptance** (requires explicit user consent and disclosed cost; isolated temporary project/knowledge root). Run the addendum §12.2 scenarios that apply to the shared prompt/skills in Nexa Harness:
   - generic programming question: useful answer, no persistent write, no compulsory search;
   - project-specific verified fix: concise project note with evidence; repeat produces no new file/no-op;
   - new exception to an existing domain note: enrich while preserving unrelated content and user text;
   - project-private lesson: never promoted to user scope;
   - conflict (stale note vs current source/config): verify against current evidence, qualify or report rather than silently rewriting approvals;
   - discovery: coherent question-oriented topics, not a page per file; report gaps and skipped topics;
   - capture disabled / retrieval disabled: respective operations blocked, existing features unaffected.
   Record exact scenarios, model/provider, budgets and outcomes; do not claim causal productivity gains from single runs.
4. **Documentation.** One dev log per changed repository under `DOCS/DEV_LOG/` (Nexa Harness) and the publisher repo's dev-log location, cross-linked, including publisher version/Worker version and exact validation results. Update `KEY_FILES.md` and `CODEMAP.md` if Phase 2 adds files or symbols. Update this roadmap, the deferred inventory (`DOCS/DIFFERED/Nexa-Design-Deferred-Items.md`) and user-facing knowledge docs where they describe prompt/skill behavior.

### Acceptance

- Automated checks green with exact commands/results recorded.
- Live acceptance outcomes (or the explicit statement that live testing was not run) recorded in the dev log.
- Remaining gaps listed in [Deferred](#deferred-and-out-of-scope) and the deferred inventory, not implied to be implemented.

---

## 7. Deferred and out of scope

| Item | Reason / revisit trigger |
|---|---|
| Skill descriptions in the `skill` tool listing or a system-prompt catalogue | The routing prompt names the three skill ids explicitly, so progressive disclosure works without it. Revisit when many skills exist or the agent picks the wrong skill. |
| Manual **Curate Knowledge** action (review/apply) in the Knowledge tab | Optional addendum §8.2 work; adds protocol, UI and task-runner wiring. Revisit after measured curation quality issues or user request. |
| Semantic decision telemetry (`KnowledgeDecisionReport` skip/conflict enums) and Supervisor fields | Optional addendum §11.2 best-effort reporting; runtime-observed operations are already instrumented. Revisit when structured reports can ride existing task results without a fourth tool. |
| Paired live-LLM evaluation suite (retrieval on/off) | Requires consent, cost and isolated fixtures; manual acceptance in Phase 3 is sufficient for this increment. |
| Knowledge link graph UI (prior roadmap Phase 5) | Implemented 25 December 2026: on-demand link graph in the Knowledge tab (List/Graph toggle), derived by commons `KnowledgeService.graph` (`graph.ts`: `resolveConceptLink`, `extractConceptLinks`, `buildKnowledgeGraph`), shown as an SVG column layout with broken-link flags; shared by Flex Chat. |
| Flex Chat, Agent Nexus and NexaCommons changes | Outside the decided scope. Note for commons: the exported `KNOWLEDGE_PROMPT_FRAGMENT` in `@nexa-commons/sdk/knowledge` still holds the old simplified-design prompt text and is unused by Nexa Harness; clean it up or replace it when commons is next touched. |

---

## 8. Risks and watch points

- **Competing policies.** Leaving the old retention paragraphs in `30-knowledge.md` while adding skills would give two authorities; Phase 1 must replace, not append.
- **Skill/tool drift.** Skill text references real tool names and revision semantics; re-check them whenever tool schemas change. The skills are publisher-owned and user-overridable, so defaults must be safe without a user override.
- **Disabled knowledge.** A static prompt that always tells the agent to load knowledge skills when tools are absent causes friction; Phase 2 gates it. Never let prompt or skill text bypass settings, permissions or scope containment.
- **Discovery mismatch.** Discovery runs have no `skill` tool; embedding §9.2 policy in `project-knowledge-discovery` and excluding the routing prompt prevents unusable instructions.
- **Publisher delivery lag.** The templates change in `publisher-config-mgmt` only take effect after `--check`, publish and harness sync; record versions and verify the synced files.
- **Privacy.** Skills must continue to forbid secrets, private project detail in user scope and logging document content; existing canary/allowlist behavior stays intact.
