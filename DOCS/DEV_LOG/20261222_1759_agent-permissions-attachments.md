# Agent permission presets and host-owned attachments

**Date:** December 22, 2026, 17:59 EST  
**Roadmap:** Phase 5 refinement (Agent policy) plus the Phase 4 attachment flow, applied to every mode. Phase 5 remains open.

## What landed

- **Permission presets (runtime `permissions.ts`, `configuration.ts`)**
  - Six presets: **Read-only**, **Ask every time** (reads ask too), **Ask to run tools** (default), **Auto-edit files**, **Unrestricted in session** and **Fully autonomous**. The last two allow read/create/modify/delete/terminal without asking; network and MCP stay blocked.
  - Configuration: `agent.defaultPermissionPreset` and `agent.permissionPresets`. The user zone can narrow the offered list and pick a default among them, but cannot add presets.
  - `decidePermission(..., confirmRequested)`: a model `confirm: true` on a mutating or terminal tool turns `allow` into `ask`. `deny` always wins.
  - `stricterPreset` applies the stricter of the turn snapshot and the live preset. `migratePermissionPreset` maps the legacy `ask` value to `ask-tools`.
  - "Allow for chat" grants now cover read, create, modify, delete and terminal. They are dropped on a new or opened chat and on project change.
- **Host (`chatHost.ts`, `configurationService.ts`)**
  - Choosing a persistent preset writes the user `agent.defaultPermissionPreset`. **Unrestricted in session** is held in memory for the current chat only.
  - The old globalState value migrates once into user configuration and is then cleared.
  - The executor asks for reads under **Ask every time**. Model-requested confirmation never offers a chat grant.
- **Attachments (`attachments.ts`, `workspaceFiles.ts`, `chatHost.ts`, `extension.ts`, `package.json`)**
  - The attachment list is host-owned and shared by every view. You can add files four ways:
    - the paperclip opens a multi-select picker;
    - **Attach to Nexa** in the Explorer (multi-selection), editor and editor-tab context menus;
    - Shift+drop of VS Code URIs onto the composer;
    - the active editor file is attached by default and marked **current file**.
  - Removing the current file dismisses it until the active file changes.
  - `statWorkspaceFile` validates trust, containment and regular-file status without reading content.
  - Limits come from `attachments.maxFiles` (6) and `attachments.maxTotalMegabytes` (10); code caps both at 50. A batch that exceeds them is rejected as a whole. The current file counts toward size but not toward the file count.
  - File content is read only on **Send**, within one byte budget. A failed explicit file aborts the send with an actionable message. A failed current file is skipped with a notice.
  - Content is wrapped as delimited untrusted context. The prompt and draft never contain it.
  - History schema v5 adds two columns:
    - `messages.attachments`: names and sizes, shown as sent chips;
    - host-only `messages.attachment_context`: the content sent, so later turns keep it.
  - Older copies of a re-sent file are dropped from the model history (`promptHistoryContents`).
  - Logs carry counts only (`attachments.added|rejected|sent`), never paths.
- **Webview (`Attachments.tsx`, `App.tsx`, `styles.css`)**
  - Blue file-name chips (`--vscode-textLink-foreground`) with an accessible **×**, a "current file" tag, and read-only chips on sent messages.
  - A drop highlight, and a hint when OS files without paths are dropped.
  - The preset dropdown comes from configuration and shows description tooltips. A "not sandboxed" warning appears for the two unrestricted presets.
- **Publisher template** (`publisher-config-mgmt/apps/nexa-harness`)
  - Adds `agent` (default `ask-tools`, all six presets) and `attachments` (6 files, 10 MB); `version.txt` is now 1.3.0.
  - Staged but **not published**. The code defaults match, so behavior is the same before publishing.

## Decisions and assumptions

- "Remember for the session" maps to **Allow for chat** (per operation) or the **Unrestricted in session** preset. Neither prevents a model-requested confirmation ("unless the LLM decides to").
- The active editor file is re-sent each turn because it may have changed. History de-duplication avoids sending multiple copies.
- VS Code only exposes drop paths when the user holds Shift and drags from VS Code. OS file drops give no path, so Nexa shows a hint rather than guessing.
- Fixed a unit bug in `formatBytes` (10 MB displayed as 9.8 MB) in both the host and the webview.

## Validation

- `pnpm exec prettier --write .` then `pnpm check`, which runs format check, ESLint, typecheck, tests and build. All passed:
  - runtime: 7 files, 44 tests;
  - extension: 12 files, 44 tests;
  - webview: 3 files, 11 tests.
- `pnpm test:e2e` in `apps\webview`: 12 passed.
- New and updated coverage:
  - preset policy, confirmation, strictness and migration (`agent.test.ts`);
  - preset narrowing and attachment defaults (`configuration.test.ts`);
  - ask-every-time reads, autonomous commands, and a confirmed delete without a chat grant (`agentExecutor.test.ts`);
  - list limits and duplicates, untrusted context, serialization, and history de-duplication (`attachments.test.ts`);
  - attachment validation without reading (`workspaceFiles.test.ts`);
  - v5 round trip that keeps content out of webview messages (`sessionStore.test.ts`);
  - Playwright: picker message, blue chips, current-file tag, remove, drop to `attachments.add`, the 10 MB label, six presets and the unsandboxed warning.
- The publisher template was validated with `resolveEffectiveSettings` from the built runtime.
- **Not run:** F5 Extension Development Host checks and live provider tool calls.

## Manual test steps (F5)

1. Open a trusted folder and a source file. Confirm a blue chip tagged **current file** appears above the prompt. Remove it, then switch files and confirm the new file appears.
2. Use the paperclip to select several files. Try more than 6 files or more than 10 MB and confirm the whole selection is rejected with a message.
3. Right-click files in the Explorer (multi-select) and choose **Attach to Nexa**. Repeat from an editor tab.
4. Hold **Shift** and drag a file from the Explorer onto the composer. Drag a file from Windows Explorer and confirm the hint.
5. Send a prompt and confirm the prompt text has no file content, the sent message shows chips, and the model answers using the files. Explicit chips clear after sending.
6. In Agent mode, cycle through the presets:
   - **Ask every time** asks for reads;
   - **Ask to run tools** asks for edits and commands;
   - **Unrestricted in session** runs without prompts, and **New chat** returns to the saved default;
   - **Fully autonomous** persists across reloads and shows the warning.

## Remaining work

- F5 and live DeepSeek/OpenAI verification of tools, confirmations and attachments.
- Workspace-level grants and command sandboxing.
- Binary and image attachments.
- Publishing publisher config 1.3.0, which requires authorization.
- Phase 5 open items from the earlier log.
