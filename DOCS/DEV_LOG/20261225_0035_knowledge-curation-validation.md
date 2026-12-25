# OKF knowledge curation/retrieval — Phase 3: validation and documentation (Nexa Harness)

Date: 2026-12-25 (local US Eastern, 00:35 EST). Branch: `okf-initial`.

Roadmap: [OKF-Intelligent-Knowledge-Curation-and-Retrieval-Roadmap.md](../ROADMAPS/OKF-Intelligent-Knowledge-Curation-and-Retrieval-Roadmap.md) Phase 3.  
Companion logs: [Phase 1](20261225_0035_knowledge-prompt-and-skills.md), [Phase 2](20261225_0035_knowledge-prompt-gating-and-skill-descriptions.md) and `publisher-config-mgmt/docs/20261225_0035_nexa-harness-knowledge-prompt-and-skills.md`.

## What landed

- **Deterministic coverage audit** of the behavior the skills depend on. Existing tests already cover each item, so no duplicate tests were added:
  - `apps/vscode-extension/src/knowledgeService.test.ts` (10 tests): disabled/capture/retrieval settings, Ask/Plan create-only on the agent path vs UI edits in Ask mode, project-id binding and cross-project isolation, telemetry allowlist without content/query text, safe path resolution.
  - `@nexa-commons/sdk/knowledge` tests (in `nexa-commons/dist/knowledge/knowledge.test.js` via the commons package): OKF round-trip preserving unknown frontmatter, revision CAS + conflict rejection, invalid frontmatter.
- **Observability check**: no event catalog, allowlist or Supervisor reducer was changed in this increment. `knowledge.search|read|save|ui.*|discovery.*` payloads remain metadata-only; semantic decision telemetry is deferred, so no skip/conflict metrics were introduced or faked.
- **Documentation**: roadmap status updated, deferred inventory updated, `CODEMAP.md` and `KEY_FILES.md` updated for Phase 2 symbols; cross-linked dev logs written in both repositories.

## Validation results (Nexa Harness, final tree)

| Command | Result |
|---|---|
| `pnpm --filter @nexa-harness/runtime exec vitest run src/configFolders.test.ts` | 4 passed |
| `pnpm --filter @nexa-harness/vscode-extension exec vitest run src/systemPrompt.test.ts` | 4 passed |
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | exit 0 — runtime 81, extension 117, webview 13 passed |
| `pnpm build` | exit 0 — runtime, webview and extension builds; bundle load check passed |
| `prettier --check --end-of-line crlf` on changed CRLF files | passed (pre-existing LF/CRLF issues elsewhere unchanged) |
| Publisher `node apps/nexa-harness/publish.mjs --check` | OK (20 files, version 1.6.7, scripts snapshot verified) |
| Publisher publish | `published 1.6.7`, Worker version `56e538e9-a98f-4744-9c8f-d7d2c113a962` |
| Live folder hash comparison (`%USERPROFILE%\.nexa\publisher\config` vs staged 1.6.7) | no differences; `version.txt` = 1.6.7 |

## Live-model acceptance (not run)

The addendum §12.2 live scenarios need an explicit provider/API budget and consent, so they were intentionally not run here. They are the user's end-to-end testing step. Suggested scenarios on an isolated temporary project/knowledge root:

1. Generic `useEffect`/SQL question — useful answer, no persistent knowledge write, no compulsory search.
2. Project-specific verified bug fix — one concise project note with source evidence; repeat produces no-op/no new file.
3. New exception to an existing domain note — enrich while preserving unrelated content and user text.
4. Private project lesson — never promoted to user scope.
5. Stale note vs current source/config — verification, qualification or reported discrepancy, no silent requirement rewrite.
6. Build/Sync discovery — question-oriented coherent topics, reported skips/gaps, no page-per-file dumps, no application edits.
7. Capture disabled / retrieval disabled — the matching agent tool operations blocked; existing chat/history/memory/Supervisor behavior unchanged.

## Remaining / deferred

- User end-to-end and live-model validation as above.
- Deferred items in the roadmap §7: skill descriptions in a prompt catalogue (not needed; descriptions now appear in the `skill` listing), manual Curate Knowledge review/apply, semantic decision telemetry, paired live evaluation suite, knowledge link graph UI.
- Flex Chat, Agent Nexus and NexaCommons cleanup of the unused `KNOWLEDGE_PROMPT_FRAGMENT` remain outside this scope.

## Documents and indexes

- `CODEMAP.md` (`PROMPT_CONDITIONS`, `systemPrompt.ts`, `chatHost.ts` skill port), `KEY_FILES.md` (`knowledgeDiscovery.ts`).
- `DOCS/DIFFERED/Nexa-Design-Deferred-Items.md` §5.3 updated.
- No design diagram update needed; behavior matches the addendum §9.2/§10 prompt footprint.
