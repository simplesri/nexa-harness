# New chat reset, strip cleanup and N empty-state mark

Date: 2026-12-22 13:20 EST

## What landed

- **New chat** (`App.startNewChat` in `apps/webview/src/App.tsx`):
  - switches to the Chat tab from any screen;
  - clears the error banner, notices and transient reasoning;
  - posts `session.new`.
- The host's `ChatHost.newSession` already cancels an active turn, which persists the cancellation. It then creates a new session and publishes a fresh snapshot, and History refreshes. It now also logs `history.session.closed` (previous session id) and `history.session.created`.
- **Log file closed on New chat.** `ChatHost.newSession` writes `history.session.closed` and then awaits `logging.closeLogFile()`, which is bounded to 2s.
  - `FileSink.closeCurrentFile` queues a close marker behind any pending records and flushes them to the current JSONL file.
  - The next record, `history.session.created`, then starts a new date-prefixed file in `<project-root>\.nexa\log`, so each chat's diagnostics are in their own file(s).
  - Closing again with nothing written creates no empty file.
  - Logging itself stays on. It belongs to the extension instance and still records later activity.
  - The SQLite diagnostics store (`DatabaseSink`) is a single per-project database, so it stays open.
- **Strip cleanup**: removed the `ctx` label and meter from `UsageStrip`, together with its props and `CONTEXT_WARN_RATIO`. The strip now shows DeepSeek billing (DeepSeek only) and conversation tokens. The host still computes `session.usage.context`, and the catalog field `contextWindowTokens` is kept for Phase 6 compaction.
- **Empty state**: the ✳ icon is replaced by the same "N" brand mark used in the header (56 px).

## Validation

- `pnpm check` (repository root): format, lint, type-check, all unit suites (34 + 22 + 10) and builds passed. The new extension test `logging.test.ts` › "closes the current file on request so later records start a new file" checks:
  - records before and after the close go to two separate files;
  - closing again with nothing written does not create an empty file;
  - closing after shutdown is a no-op.
- `cd apps\webview; pnpm test:e2e`: 11 passed. The changes add or update two tests:
  - the strip test now covers exactly two items and no `ctx` text;
  - a new New-chat test covers: Settings → New chat returns to an active Chat tab, the error is cleared, `session.new` is posted, and the empty state shows the N mark.

## Manual F5 steps

1. Send a message, open **Settings** or **History**, then click **New chat**. The view returns to Chat, is empty, and shows the N mark.
2. Open **History**. The previous conversation is listed.
3. Confirm the bottom strip shows no `ctx` item.
4. Open the logs folder (**Nexa: Open Logs Folder**). After New chat, a new `…-nexa-…-0001.jsonl` file appears. The previous file ends with `history.session.closed`, and the new one starts with `history.session.created`.

## Remaining

- Publisher config 1.2.0 is still unpublished (`publish.bat --min-ext 0.3.0`).
- Manual F5 checks for Phases 3–4 are still outstanding. Nothing has been committed.
