# Phase 3 — History and usable daily workflow

Date: December 22, 2026, 10:21 EST (-05:00). Status: implementation checkpoint; manual Extension Development Host verification is still outstanding.

## What landed

- **Shared contracts** (`packages/runtime`)
  - `settings.ts` provides the numeric setting bounds and descriptors, validation and settings search. The zod schemas, protocol and UI all use it.
  - New bounded protocol messages:
    - History queries for sessions, prompts and message pages.
    - Session open, delete and export.
    - Prompt reuse and workspace navigation.
    - Configuration inspection and opening native settings.
    - `history.changed` and `action.notice`.
  - Snapshots include `hasEarlier` and `historyPersistent`.
  - New event families `history.operation` and `workspace.navigation`.
- **Storage** (`sessionStore.ts`)
  - Schema v2 with `secure_delete` and a v1→v2 migration.
  - Workspace-scoped `searchSessions`/`searchPrompts` (escaped LIKE, keyset cursors), `pageMessages`, `getSession`, `getPrompt`, `exportSession` and cascading `deleteSession`.
  - An in-memory fallback when the database cannot be opened.
- **Host** (`chatHost.ts`)
  - `openSession` reopens a conversation in every view and cancels any active turn.
  - History query, paging, modal-confirmed delete and save-dialog export (Markdown/JSON via `historyExport.ts`).
  - Prompt reuse into the shared draft.
  - Validated file navigation (`workspaceLinks.ts`: realpath containment and regular files only).
  - A read-only configuration inspector that never includes secrets or system-prompt text.
  - Snapshots are capped at 100 messages.
  - A new command, **Nexa: Open History**.
- **Webview**
  - The History screen (`History.tsx`) with Conversations and Prompts tabs, debounced search, latest-request correlation, Load more, and open, reuse, export and delete actions.
  - Chat:
    - **Load earlier messages**.
    - Clickable file references (`MessageContent.tsx`).
    - A dismissible notice banner.
    - A note when history is not being saved.
  - Settings:
    - A search box.
    - Descriptor-driven numeric inputs.
    - **Open VS Code settings**.
    - The **Effective configuration** inspector.

## Key decisions and assumptions

- Search uses SQL `LIKE` over titles and message text, not FTS5, which is adequate at the current scale. Prompt history lists accepted user prompts only.
- Deleting a conversation also deletes its run lifecycle and usage records. The confirmation dialog says so. Observability-database events follow their own retention.
- Exports contain prompts and final responses only; reasoning is never persisted. The JSON format is `nexa-harness.conversation` v1.
- If history cannot be opened, Nexa reports the error and keeps an unsaved in-memory history. A damaged database is renamed `history.sqlite.corrupt-<time>`.
- File links open beside the panel, or in the active editor group from the sidebar, only when the reference resolves to a regular file inside the selected project root.

## Validation

- `pnpm check` passed: format, lint, typecheck, tests and build. The runtime ran 27 tests and the extension 16.
- `pnpm test:e2e` passed 5 of 5 Playwright tests: history 3, chat 1 and diagnostics 1.

## Manual test steps (F5)

1. Chat in a project, reload the window, open **Nexa: Open History**, and confirm the conversation and its prompts are listed.
2. Open a second project folder and confirm its history is separate.
3. Search for a word from an earlier message. Use **Load more** when more than 50 entries exist.
4. Click **Open** with both the sidebar and an editor chat panel visible; both should show the same conversation.
5. Click **Use prompt**; the draft fills in both views.
6. Export Markdown and JSON, then confirm that neither file contains reasoning.
7. Delete a conversation. Cancel once, then confirm; it disappears from History.
8. Ask the model to mention `src/...` paths. Click a link that exists, then one that does not or that is outside the project.
9. In Settings, search for `token`, open VS Code settings, and expand **Effective configuration**; confirm no API key is shown.

## Remaining work

- Phase-closure verification in the Extension Development Host (steps above), including restart persistence and dual-view reopen.
- Multi-window SQLite contention, backup/restore, disk-full handling and a retention policy.
- Live provider chat remains unverified; no live provider tests were run.
