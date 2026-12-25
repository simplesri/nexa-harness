# OKF knowledge curation/retrieval — Phase 2: prompt gating and skill descriptions (Nexa Harness)

Date: 2026-12-25 (local US Eastern, 00:35 EST). Branch: `okf-initial`.

Roadmap: [OKF-Intelligent-Knowledge-Curation-and-Retrieval-Roadmap.md](../ROADMAPS/OKF-Intelligent-Knowledge-Curation-and-Retrieval-Roadmap.md) Phase 2.  
Companion log: `publisher-config-mgmt/docs/20261225_0035_nexa-harness-knowledge-prompt-and-skills.md`; Phase 1 log: [20261225_0035_knowledge-prompt-and-skills.md](20261225_0035_knowledge-prompt-and-skills.md).

## What landed

- `packages/runtime/src/configFolders.ts`: `PROMPT_CONDITIONS` now includes `knowledge` (`always`, `agent`, `browser-tools`, `knowledge`), so the publisher prompt parser accepts the routing prompt's `enabled: knowledge` condition.
- `apps/vscode-extension/src/systemPrompt.ts`: `PromptContext.knowledgeTools` (optional boolean); `composeSystemPrompt` renders a `knowledge` source only in Agent mode when `knowledgeTools` is true. Added exported `withoutKnowledgeRoutingPrompt(sources)`, which drops a source with id `knowledge` or condition `knowledge`; a pure helper so discovery composition is testable.
- `apps/vscode-extension/src/chatHost.ts`: passes `knowledgeTools` to the system prompt on a chat turn (`mode === "agent" && turnSettings.knowledge.enabled` and a permitted `read` operation) and in the system-prompt preview path (`settings.knowledge.enabled`); adds the `knowledge` condition label (`Agent mode with knowledge tools`) for the Config › Prompts UI.
- `apps/vscode-extension/src/knowledgeDiscovery.ts`: the discovery run composes its system prompt with `withoutKnowledgeRoutingPrompt(...)` before appending the `project-knowledge-discovery` skill, because discovery has no `skill` tool and injects its own authoritative skill.
- **Skill descriptions**: the `skill` tool listing in `chatHost.ts` now returns `{ id, name, description? }` (description from the skill's frontmatter, bounded to 500 chars) for enabled skills; reading one skill by id is unchanged. `packages/runtime/src/agent.ts` updates the `skill` tool description accordingly. All publisher skill files already have valid descriptions; no skill file needed new frontmatter.

## Key decisions

- `knowledgeTools` is a per-turn context input, so the prompt follows the pinned turn configuration and changes apply on the next turn (matching the settings rule).
- The discovery prompt is filtered by both prompt id and condition, so a user override of the knowledge prompt cannot leak the routing instruction into a discovery run.
- The general skill tool stays the only discovery mechanism; no skill catalogue was added to the system prompt (explicit skill ids in the routing prompt cover selection).

## Validation

Run from the repository root on the final tree:

- `pnpm --filter @nexa-harness/runtime exec vitest run src/configFolders.test.ts` — 4 passed (new: `PROMPT_CONDITIONS` contains `knowledge`).
- `pnpm --filter @nexa-harness/vscode-extension exec vitest run src/systemPrompt.test.ts` — 4 passed (new: knowledge prompt rendered only with knowledge tools in Agent mode; `withoutKnowledgeRoutingPrompt` drops it).
- `pnpm typecheck` — exit 0 (runtime, webview, vscode-extension).
- `pnpm lint` — exit 0.
- `pnpm test` — exit 0: runtime 81 passed (13 files), vscode-extension 117 passed (24 files), webview 13 passed (4 files).
- `pnpm build` — exit 0 (runtime tsc, webview vite build, extension bundle with load check passed).
- Prettier: changed CRLF files pass `prettier --check --end-of-line crlf`; the repository's pre-existing CRLF / `format:check` issues were not introduced here (`pnpm format:check` is not clean on this checkout, matching prior logs).

## Manual test steps

1. Rebuild and reload the extension (configuration already synced to 1.6.7; live folder updated).
2. Agent mode with knowledge enabled: the system prompt includes **Knowledge Intelligence**; the `skill` listing shows descriptions for all enabled skills. Turn knowledge off in Config › Knowledge: the section disappears; ask/plan modes never render it.
3. Run Build/Sync Project Knowledge: the injected system prompt contains the discovery skill and its curation section, and no `Load the matching skill` routing text.
4. Verify Config › Prompts shows the knowledge prompt's condition label.

## Remaining

- Phase 3 live-model acceptance scenarios are deferred to the user's end-to-end testing (needs provider consent/budget); see the Phase 3 log.
- Deferred roadmap items (manual Curate action, semantic decision telemetry, paired evaluation, graph UI) stay open.

## Documents and indexes

- `CODEMAP.md`: `PROMPT_CONDITIONS` condition list, `systemPrompt.ts` (`knowledgeTools`, `withoutKnowledgeRoutingPrompt`), and `chatHost.ts` skill listing description.
- `KEY_FILES.md`: `knowledgeDiscovery.ts` entry mentions the embedded curation policy and excluded routing prompt.
- Roadmap and deferred inventory updated.
