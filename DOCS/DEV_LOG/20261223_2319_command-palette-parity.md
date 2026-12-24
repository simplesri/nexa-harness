# Command Palette parity with Flex Chat

**Date:** 2026-12-23 23:19 EST. **Branch:** `config-synch`. **Extension:** 0.4.0. **NexaCommons:** unchanged (`c9f99f7e06fbd725274c4e578019660ea5e0b403`). **Publisher namespace:** unchanged.

Related logs: [Config tab: every config type editable](20261223_2232_config-tab-all-types-editable.md).

The request was to give Nexa every Command Palette (F1) command Flex Chat has, for example "set default folder". Flex contributes 43 commands and Nexa had 22. Each Flex command was mapped onto an existing Nexa service. Commands with no real backing feature were not added as inert or mock commands; they are tracked in the [deferred inventory §6.1](../DIFFERED/Nexa-Design-Deferred-Items.md).

## Mapping

| Flex Chat                                                                                                                                                                                                                                                                                                    | Nexa                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `open`, `selectProjectFolder` ("set default folder"), `addToContext`, `cancelRun`, `showDiagnostics`, `reviewChanges`, `setDeepSeekApiKey`, keep/undo all, next/previous change, keep/undo hunk                                                                                                              | Already present: `openChat`, `selectProjectRoot`, `attachToChat`, `cancelRun`, `showDiagnostics`, `review.show`, `setProviderKey`, `review.*` |
| `syncConfig`, `openModelExplorer`, `cleanUpHistory`, `resetToolApprovals`, `inspectResources`, `manageResources`, `editSystemPrompt`, `manageMcpServers`, `showMcpLog`, `manageToolPolicies`, `exportConfiguration`, `importConfiguration`, `keepFile`, `undoFile`, `memory.view/forget/clear/export/import` | **New** (same ids under `nexa.`; `review.keepFile`/`undoFile`)                                                                                |
| Supervisor (4), `memory.bootstrap.*` (2), `addReviewRoot`, `saveSystemPromptVersion`                                                                                                                                                                                                                         | Deferred: no backing feature                                                                                                                  |
| `styleReviewWidget`, `focusHunk`, `openStagedDiff`                                                                                                                                                                                                                                                           | Not applicable (themes; review-panel actions)                                                                                                 |

## What landed

- **[paletteCommands.ts](../../apps/vscode-extension/src/paletteCommands.ts)** (new). It registers the new commands, and each one drives an existing service:
  - **Model Explorer** is a quick pick of recommended models that saves the selection for the next turn.
  - **System Prompts / Skills And Instructions** can edit your copy, turn an entry on or off (the persona can't be turned off), or reset it to the publisher version.
  - **Open mcp.json** opens your user MCP file; **Show MCP Status** opens a Markdown status table.
  - **Manage Tool Permissions** is a permission-preset picker. Nexa has presets, not a per-tool catalog.
  - **Reset Remembered Tool Approvals** clears the session grants.
  - **Inspect Effective Resources** shows the read-only effective JSON.
  - Confirmed **history clean-up**.
  - Configuration **export/import**.
  - Five **memory** commands.
- **[configBundle.ts](../../apps/vscode-extension/src/configBundle.ts)** (new). User-zone export and import:
  - Covers root `settings.json` and the six config folders.
  - Text files only. Links are skipped.
  - Limits: 500 files, 1 MiB per file and 8 MiB in total.
  - Secret-looking files are left out of exports and refused on import.
  - Paths must be safe relative paths in an allowed folder. Duplicates are refused, ignoring case.
  - Writes are atomic and are refused through links or onto non-files. The publisher folder is never written. Imported MCP servers still need consent before they connect.
- **[sessionStore.ts](../../apps/vscode-extension/src/sessionStore.ts)** `cleanUp`:
  - Deletes the workspace's chats that have no messages, except the open one.
  - Runs a WAL checkpoint, then `VACUUM`.
  - Reports the bytes before and after.
- **[memoryService.ts](../../apps/vscode-extension/src/memoryService.ts)**:
  - `exportSnapshot` and `importSnapshot` use the NexaCommons `memory` snapshot format and `sanitizeMemoryRecords`, so no new commons code was needed.
  - `parseMemorySnapshot` checks the input.
  - Import skips secret-looking records, and skips project records when there is no trusted project.
- **[chatHost.ts](../../apps/vscode-extension/src/chatHost.ts)**: a small public API for the commands, which wraps the existing private handlers: `reviewDecideFile`, `syncConfiguration`, `refreshConfigState`, `inspectConfigurationText`, grant count and reset, `cleanUpHistory`, memory access and refresh, MCP statuses, and permission choice and select.
- **[extension.ts](../../apps/vscode-extension/src/extension.ts)** and **[package.json](../../apps/vscode-extension/package.json)**: 20 new contributions. The two file-level review commands are enabled only while `nexa.reviewing`.

Key decisions:

- Unbacked Flex commands are deferred rather than stubbed.
- Configuration export carries files, never SecretStorage keys.
- Memory import is additive. It is not a restore, so existing records are updated or kept and never removed.
- Log codes are `configuration.exported`, `configuration.imported`, `configuration.import.refused`, `memory.imported` and `history.cleaned`, with count-only payloads.

## Validation

| Command                                                    | Result                                                          |
| ---------------------------------------------------------- | --------------------------------------------------------------- |
| `pnpm -r typecheck`                                        | passed                                                          |
| `pnpm lint`                                                | passed                                                          |
| `pnpm -r test`                                             | runtime 73/73, webview 13/13, extension 89/89 (18 files)        |
| `pnpm --filter @nexa-harness/vscode-extension build`       | passed; bundle load check passed                                |
| `prettier --check --end-of-line auto` on the changed files | passed after `--write` on the new files and the inventory table |

New focused tests:

- `configBundle.test.ts`:
  - A round trip that skips credentials and keeps unrelated user files.
  - Refusal of traversal, absolute, backslash, unknown-folder and executable paths.
  - Refusal of foreign formats, duplicates (ignoring case) and embedded credentials.
  - Refusal to write through a junction. Junction creation was confirmed to work on this machine, so the test actually ran.
- `sessionStore.test.ts`: clean-up removes only empty chats in its workspace and keeps the open chat.
- `harnessServices.test.ts`:
  - Memory export and import round-trip into each scope.
  - A planted secret is skipped.
  - Project records are skipped without a project scope.
  - An unsupported version is refused.

No runtime or webview code changed, so no new Playwright run was needed.

## Manual test

1. Press F1 and type `Nexa:`. Check that every command in the README's _Command Palette_ section is listed. **Keep/Undo Agent Changes in File** appear only while a review is pending.
2. **Open Model Explorer**: pick a different model. The Config tab's Model card shows it, and the next turn uses it.
3. **System Prompts**: pick a prompt and choose **Edit my copy**; the file opens under `%USERPROFILE%\.nexa\configs\user\prompts`. Then **Turn off**/**Turn on** the prompt and **Reset to publisher**.
4. **Show MCP Status**: a table opens. **Open mcp.json** opens the user file.
5. **Manage Tool Permissions**: choose a preset. The composer's preset menu matches.
6. **Export Configuration**: save the file. Put an `api_key = sk-…` line in a user prompt file and export again; the message says one file was left out. Then **Import Configuration** the file; the summary is shown and the import asks first.
7. **Clean Up History Database**: create two new chats without sending a message, run the command, and see them disappear from History.
8. **Memory: Export…** then **Memory: Import…** into another project. Also try **View**, **Forget…** and **Clear Scope…**.

## Indexes and docs

- [CODEMAP.md](../../CODEMAP.md): new files, the `ChatHost` command API, `SessionStore.cleanUp` and the `MemoryService` snapshot methods.
- [KEY_FILES.md](../../KEY_FILES.md): `paletteCommands.ts` and `configBundle.ts` entries; updated memory and session-store roles.
- [README.md](../../README.md): new _Command Palette_ section.
- [Deferred inventory §6.1](../DIFFERED/Nexa-Design-Deferred-Items.md): the open Flex commands with their reasons and proposed phases.
- No diagrams changed.

## Remaining work

- Supervisor commands (Phase 9), memory bootstrap, multi-root review, versioned prompts and a per-tool policy catalog. See §6.1.
- Flex Chat could adopt `configBundle`'s validation. It is a candidate for NexaCommons `resources` once a second consumer needs it. It is not extracted yet because there is only one user.
