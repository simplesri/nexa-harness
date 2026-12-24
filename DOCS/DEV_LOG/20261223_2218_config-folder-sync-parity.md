# Config sync parity with Flex Chat: folders, zones and user overrides

**Date:** 2026-12-23 22:18 EST. **Branch:** `config-synch`. **Extension:** 0.4.0. **NexaCommons:** `c9f99f7e06fbd725274c4e578019660ea5e0b403`. **Publisher namespace:** `nexa-harness` 1.6.0 (minimum extension 0.4.0).

Related logs:

- Next slice: [Config tab UX and theme](20261223_2218_config-tab-ux-theme.md).
- Commons: `nexa-commons/docs/3_DEV_LOG/20261223_2218_theme-and-prompt-files.md` and `20261223_2218_first-sync-parent-folder-fix.md`.
- Previous: [Phase 7b](20261223_2052_commons-phase7b-permissions.md).

The user asked for the same publisher sync and user-override mechanism Flex Chat has, for every configuration folder: `prompts`, `skills`, `mcp`, `models`, `voice` and `app-config`. User files take precedence, and the merged result is the effective configuration. The templates start as copies of Flex Chat's and will diverge later. No roadmap was requested.

## What landed

- **Zones.** The publisher tree syncs to `%USERPROFILE%\.nexa\configs\nexa-harness`, and the user zone is the sibling `%USERPROFILE%\.nexa\configs\user`, both with Flex Chat's folder layout.
  - Sync uses commons `versionFolderSync` with `preservedZone: "user"`, so it never touches user files.
  - **Migration.** On first start, `#migrateLegacyLayout` copies the pre-0.4.0 tree (`configs\apps\nexa-harness` and its `user` folder) into the new zones. It only fills missing files and skips links.
- **Folder catalogs** ([configFolders.ts](../../packages/runtime/src/configFolders.ts)):
  - **MCP:** `mcp/mcp.json` supports stdio, http and sse servers. Stdio `command` and `args` reject shell metacharacters. Each server gets a consent fingerprint (`mcpFingerprint`): the stdio command line or the URL.
  - **Skills:** skill folders (`skills/<id>/SKILL.md`) are read alongside the legacy inline skills.
  - **Prompts:** the prompt-file catalog uses front matter `id`, `order`, `kind`, `join`, `renderer` and `enabled` (`always` | `agent` | `browser-tools`).
  - **Voice:** `voice/providers.json`.
  - **Merging:** the user entry with the same id replaces the publisher entry, and each entry carries `source` and `overridden`.
- **Loader** ([configFolderLoader.ts](../../apps/vscode-extension/src/configFolderLoader.ts)): reads each zone with contained, bounded reads. An invalid file is skipped and reported in `config.state.configInfo.issues` rather than failing the whole snapshot. Each prompt is trial-rendered once before it is accepted.
- **System prompt** ([systemPrompt.ts](../../apps/vscode-extension/src/systemPrompt.ts)): composed per turn from the merged prompt files with commons `renderPrompt` (the loader parses and merges with `parsePromptSource` and `mergePromptSources`). The persona is always included.
- **MCP** ([mcpManager.ts](../../apps/vscode-extension/src/mcpManager.ts)):
  - Launches stdio servers through the commons `McpClient` (`command`/`args`).
  - Consent is bound to the fingerprint (key `nexa.mcp.consent.v1`), so a changed command line asks again.
  - Inline `mcpServers` in app-config or settings are still accepted.
- **Customize/Edit/Reset** ([configurationService.ts](../../apps/vscode-extension/src/configurationService.ts)):
  - `ensureUserFile(group, id?)` copies only the selected publisher entry into the user zone, or creates an empty file, then returns its path.
  - `resetUserFile(group, id?)` removes the user entry or file and its override.
  - A debounced watcher on the user zone (`ChatHost.#watchUserZone`) reloads and republishes the snapshot after any external edit.
- **Protocol:**
  - New: `CONFIG_FILE_GROUPS` and the messages `config.sync`, `config.file.edit`, `config.file.reset` and `config.folder.open`.
  - `config.state` now also carries `resources.prompts`, `voice` and `configInfo`.
  - New log codes: `config.files.skipped`, `config.migration.legacy_layout`, `config.migration.failed`, `config.user.reloaded` and `config.user.invalid`.
- **Publisher templates** (`publisher-config-mgmt/apps/nexa-harness/templates`):
  - The prompts, skills, MCP and voice folders are copied from Flex Chat and adjusted for this harness.
  - New `app-config/README.md`; the old `prompts/assistant.md` was removed.
  - Published live as **1.6.0** with `--min-ext 0.4.0`, and the extension version was bumped to 0.4.0. The live namespace serves 16 files, while Flex Chat stays at 1.2.5.
- **Commons fix and pin.** A live first-install sync test into a fresh home found a commons bug. On first-ever sync with no `~/.nexa/configs` folder, `versionFolderSync` failed with "staged configuration folder … disappeared before the swap", because the rename targeted a missing parent directory.
  - Fixed in commons `c9f99f7`, with a regression test.
  - Both pins (`apps/vscode-extension/package.json`, `packages/runtime/package.json`) moved to `c9f99f7e06fbd725274c4e578019660ea5e0b403` (from `65ab951`, which added the `theme` subpath and the `resources` prompt-file helpers).
- **Documentation and indexes:**
  - `KEY_FILES.md`: new entries for `configFolders.ts`, `configFolderLoader.ts` and `systemPrompt.ts`; updated `configurationService.ts` and `mcpManager.ts`.
  - `CODEMAP.md`: new `src/configFolders.ts` and `configFolderLoader`/`systemPrompt` sections, plus the protocol, configuration, ChatHost, ConfigurationService and McpManager symbols.
  - `README.md`: a new "Configuration files and the Config tab" section, and updated Skills and MCP sections.
  - `AGENTS.md`: config paths, publisher templates and the standing permission to publish them to Cloudflare.
  - Roadmap (config path), the deferred inventory's configuration row, and the KNOW-HOW and Local-Scripts docs (scripts path).
  - Publisher `AGENTS.md`: the `--check` versus `--dry-run` caveat, the publishing permission and the Nexa template notes.
  - Diagrams: none needed. The roadmap's architecture diagram shows "Publisher sync and effective configuration" generically and is still accurate.

## Key decisions

- **Same layout and merge rules as Flex Chat; the code stays here.** The shared pieces (sync, zone merge, prompt-file parsing, MCP client, theme) already live in commons. Only the harness schemas, the loader and the composition are local.
- **A per-entry copy rather than a whole-file copy.** Customize copies one publisher entry, so later publisher updates to other entries still reach the user.
- **Invalid files degrade gracefully.** One bad user file must not block chat. It is skipped, logged with a static code, and shown in the Config tab.
- **Consent follows the launch identity.** A stdio server is identified by its exact command line, so editing the command requires consent again.
- **Flex Chat's real user zone is `~/.flex-chat/configs/flex-chat/user`**, not `~/.flex-chat/configs/user` as stated in the request. Flex Chat was not changed.

## Validation

- `pnpm build`: passed (extension bundle load check passed).
- `pnpm lint`: passed.
- `pnpm typecheck`: passed.
- `pnpm test`: passed.
  - Runtime: 12 files, 73 tests, including `configFolders.test.ts` (stdio metacharacters, user replacement with override flags, always-on persona).
  - Extension: 17 files, 79 tests, including `configurationService.test.ts` (legacy migration without overwrite, user prompts and servers overriding the publisher with invalid-file reporting, Customize/Reset of one server) and `systemPrompt.test.ts`.
  - Webview: 4 files, 13 tests.
- `pnpm exec playwright test` (apps/webview): 18 passed.
- A temporary live sync test (Vitest in a temporary HOME against `https://flex-coding-agent-config.sriyell.workers.dev/config/nexa-harness/`), deleted afterwards:
  - Result: version 1.6.0, no issues, 7 providers, 7 models.
  - Prompts: `persona`, `environment`, `working-policy`, `context-policy` and `browser-verification`.
  - Also loaded 6 skills, 3 stdio MCP servers (playwright, duckduckgo, context7) and voice providers `whisper-cli` and `openai-audio`.
  - It failed before the commons fix and passed after it.
- `pnpm check` fails only at `format:check`, on the unchanged CRLF working copy of `ErrorBoundary.tsx`; this is a known repository-wide issue. The changed files pass `pnpm exec prettier --check --end-of-line auto`.

## Manual test steps

1. Run 0.4.0 on a machine with the old `.nexa\configs\apps\nexa-harness` tree. Expect `.nexa\configs\nexa-harness` and `.nexa\configs\user` to be created, with earlier user settings preserved.
2. Open **Config → MCP servers** and choose **Customize** on `playwright`. Expect `configs\user\mcp\mcp.json` to open with only that server; after you change `args`, the server must ask for consent again.
3. Break the JSON in the user `mcp.json`. Expect the header pill to show one skipped file, the publisher servers to remain, and chat to keep working.
4. Choose **Reset** on the server. Expect the user entry to be removed and **Publisher** to be shown.
5. Edit a user prompt file outside VS Code. Expect the Config tab to update within about a second, and the next turn to use the new text.

## Remaining

- Not yet validated in a real VS Code instance: the full first-run migration on the user's actual home (tested only in temporary homes), and launching a real stdio MCP server from the extension.
- Voice providers are display-only; no voice input is implemented.
- The update prompt and offline fallback inside VS Code are still not validated (deferred inventory).
