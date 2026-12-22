# Phase 4 — Ask, Plan and safe workspace files

Date: December 22, 2026, 11:05 EST (-05:00). Status: implementation checkpoint; Extension Development Host verification remains open.

## What landed

- **Runtime**
  - Added `AgentMode` (`ask`/`plan`) and bounded host/webview messages for selecting modes, attaching a workspace file and requesting a file from a saved assistant response.
  - `buildProfilePrompt` creates the mode-specific instructions. The selected mode is included in the run configuration digest and captured when the turn starts.
  - Plan instructions ask for assumptions, risks, user decisions, Mermaid when useful and language-labelled sample blocks. Both profiles prohibit claims of file changes and require a separate user action to create a file.
- **Extension host**
  - Mode is owned by the extension host, included in snapshots and synchronized across sidebar and editor views.
  - **Attach workspace file** opens a native picker. Reading requires a trusted workspace, remains inside the active project, accepts only regular UTF-8 text files up to 128 KiB and appends the content to the shared draft marked as untrusted.
  - Assistant responses expose user-triggered actions for creating Markdown or an individual fenced code block. The host resolves the content from the persisted assistant message, asks for a filename, shows a modal confirmation and creates a new text file directly in the project root using exclusive `wx` creation. Existing files cannot be overwritten. Successful files open in the editor.
  - Names are limited to a supported text-extension allowlist; path separators, reserved names and sensitive dotfiles are rejected. New files are limited to 1 MiB. No subdirectories are created.
  - Read/create operations emit `workspace.file` lifecycle events and static scoped diagnostics without file paths or contents.
- **Webview**
  - The composer has a synchronized Ask/Plan selector and an explicit file-attachment action.
  - Persisted assistant responses expose Markdown and fenced-block create actions, including Mermaid diagrams and sample code.
- **Documentation and coverage**
  - Updated README, roadmap, deferred inventory, architecture notes, KEY_FILES and CODEMAP.
  - Added runtime profile/protocol tests, workspace file boundary tests and a Playwright test for the mode and artifact UI.

## Decisions and limits

- Ask and Plan are prompt profiles, not `createAgent`/Deep Agents loops and not model-directed tool calling. Workspace actions are initiated by the user. Broader agent tools remain future work.
- Only a single file in the project root can be created. This deliberately avoids parent-directory reparse-point races; existing paths are rejected by exclusive file creation.
- File attachments become part of the submitted user message and conversation history. The UI warns that the selected content is untrusted; it is sent to the configured provider only when the user submits.
- Creation is opt-in and modal-confirmed; cancelling the picker, filename prompt or confirmation does not create a file.

## Validation

- `pnpm check` passed: formatting, lint, typecheck, runtime build and tests. Runtime: 33 tests passed; extension: 19 tests passed.
- `pnpm test:e2e` passed: 7 Playwright tests, including Ask/Plan synchronization actions and generated artifact requests.
- File tests cover traversal, junction escape on read, existing file and symlink collisions, concurrent same-name creates, safe names and Mermaid/source block extraction.
- No live provider call or Extension Development Host test was run in this turn.

## Manual F5 test steps

1. Start the Extension Development Host with F5 in a trusted, single-root workspace.
2. Select **Plan** in the sidebar and verify the editor chat shows the same mode; switch back to Ask and confirm synchronization.
3. Use **Attach workspace file** and choose a small source file inside the workspace. Verify its relative name and content are appended to the shared draft. Cancel the picker and verify the draft is unchanged.
4. Submit a request for a plan with a Mermaid diagram and a small sample-code block. This uses the configured provider and may incur cost.
5. After the response is saved, use **Create mermaid file**. Try a folder path and an unsupported extension; verify both are rejected.
6. Enter a new `.mmd` filename. Cancel the confirmation once and verify no file exists; repeat, confirm, and verify the file opens with the expected content.
7. Try the name of an existing project file. Verify Nexa reports the collision and the original file contents remain unchanged.
8. If available, select a file through a junction that resolves outside the project. Verify the read is rejected.

## Remaining work

- Phase 4 is not closed until the F5 approval, cancellation, editor-open and project-containment checks pass.
- Phase 3 manual restart persistence, project isolation, dual-view history reopening and multi-window contention checks remain open.
- Ask/Plan do not offer model-invoked tools, subdirectory creation, file edits, rename or delete. Agent permissions and staged edits belong to Phase 5.
