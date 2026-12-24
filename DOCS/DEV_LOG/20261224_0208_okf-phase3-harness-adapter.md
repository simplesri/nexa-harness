# Phase 3 — OKF knowledge adapter in Nexa Harness

Date: 2026-12-24 (local US Eastern, 02:08 EST). Branch: `okf-initial`.

Companion logs:
- `nexa-commons/docs/3_DEV_LOG/20261224_0205_okf-phase2-tools-and-search.md` (Phase 2 tool definitions + shell-out search this adapter consumes)
- `nexa-commons/docs/3_DEV_LOG/20261224_0056_okf-phase1-knowledge-core.md`

## What landed

- **Commons pin** bumped in `apps/vscode-extension/package.json` and `packages/runtime/package.json` to `214657862888bcd1664f13fc61b155bf0a30093c` (commons Phase 2 tip).
- **Runtime (`packages/runtime/src`)**
  - `agent.ts`: schemas, descriptions, `knowledge_search` / `knowledge_read` (`operation: "read"`) and `knowledge_save` (`operation: "create"`), `KNOWLEDGE_TOOL_NAMES`, and an optional `knowledge` group in `agentToolDefinitions({ knowledge })`. Reuses the existing permission operation cells per the decided mapping.
  - `harnessSettings.ts`: new `knowledge` preference section (`knowledge.enabled`, `userEnabled`, `projectEnabled`, `captureEnabled`, `retrievalEnabled`, `searchLimit`) with publisher defaults and user overrides; defaults enabled, limit 10.
  - `observability/events.ts`: `knowledge.search|read|save|error` standalone events (`resource`/`system` categories), payload allowlist keys `fileId`, `outcome`, `matches`, `bytes`, `estimatedTokens`, and matching `LOG_FIELD_KEYS`.
- **Extension (`apps/vscode-extension/src`)**
  - `knowledgeService.ts` (new): `KnowledgeToolService` implements `KnowledgeToolPort` over commons `KnowledgeService`; root `%USERPROFILE%\.nexa\knowledge` (never the project folder, never the synced config tree); project id from `projectIdOf(projectRoot)`; settings and active project re-read per call; Ask/Plan pass `createOnly`; emits the four allowlisted `knowledge.*` events and logs `storage.knowledge` codes with counts/outcomes only — no file content, query text or reason text.
  - `agentExecutor.ts`: `KnowledgeToolPort`, routing for the three tools (search/read through the read branch; `knowledge_save` through the approval branch like memory writes).
  - `chatHost.ts`: constructs the service, exposes the tools only when `settings.knowledge.enabled`, passes the port to `AgentToolHost`.
  - `toolCatalog.ts`: `builtinCatalogTools()` includes the knowledge group so per-tool catalog policy applies.
  - Config tab picks up the `knowledge` section automatically from `describeHarnessPreferences`.
- **Publisher template**: `apps/nexa-harness/templates/prompts/30-knowledge.md` (`id: knowledge`, `enabled: agent`, `renderer: static`), version `1.6.0 → 1.6.1`, published to Cloudflare and verified with `--check` first. Flex Chat's prompt template is deferred to Phase 4 so Flex does not receive a prompt advertising tools it does not yet register.

## Key decisions

- Tool schemas are declared in the runtime `agent.ts` alongside every other built-in tool; commons `KNOWLEDGE_TOOL_DEFINITIONS` remains the canonical definition for other consumers (Flex Chat may import it directly). Avoids pulling Node-only commons code into the browser-safe runtime.
- `knowledge_save` uses the `create` permission operation (write class) and the approval branch; `knowledge_search`/`knowledge_read` use `read`.
- No separate consent flag: knowledge is local Markdown only, and saving still requires the `create` permission/approval; `knowledge.enabled` defaults on and can be turned off by publisher/user.
- No `rg.exe` bundling (Phase 2 decision): Windows currently falls back to PowerShell `Select-String`.

## Validation

- `nexa-commons` (pinned commit `2146578`): `pnpm build` exit 0; knowledge tests 17 pass.
- `nexa-harness`: `pnpm typecheck` exit 0; `pnpm --filter @nexa-harness/runtime test` 75 pass; `pnpm --filter @nexa-harness/vscode-extension test` 108 pass (incl. 5 new `knowledgeService.test.ts` cases); `pnpm --filter @nexa-harness/vscode-extension build` exit 0; `pnpm lint` exit 0.
- `pnpm format:check` reports 191 pre-existing files (CRLF on this checkout) unrelated to this change; touched files were formatted with Prettier.
- Publisher: `publish.mjs --check` OK (17 files, 1.6.1); published `1.6.1` to Cloudflare.

## Manual test

1. Build/package the extension (`pnpm build`), open a trusted workspace, start the extension, let it sync publisher config (`1.6.1`).
2. In Agent mode ask the agent to save a project note (approve the `knowledge_save` call); confirm the file appears under `%USERPROFILE%\.nexa\knowledge\projects\<projectId>\` and not in the project folder.
3. In a new session ask a question matching the note; confirm `knowledge_search`/`knowledge_read` calls and results.
4. Check the Output log for `knowledge.search|read|save` codes and the event database for the four event types without file content.
5. Disable `knowledge.enabled` in Config → the knowledge tools are no longer offered.

## Left out

Flex Chat adapter and its prompt template (Phase 4), graph/listing helpers and UI (Phase 5), real cross-session evaluation (Phase 6), `rg` bundling.

## Indexes/docs updated

`KEY_FILES.md` (knowledgeService row); no `CODEMAP.md` change (harness `CODEMAP.md` has no generator script). Roadmap unchanged (Phase 3 delivered as written, except the Flex prompt template deferral noted above).
