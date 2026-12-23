# Phase 5 — Agent mode, permissions and approvals

**Date:** December 22, 2026, 13:54 EST  
**Roadmap:** Phase 5 — Agent editing, approvals and native IDE integration (implementation checkpoint; phase not closed)

## What landed

- **Runtime (`packages/runtime`)**
  - `permissions.ts`: the operation set (read, create, modify, delete, terminal, network, MCP), the presets **Read-only**, **Ask before changes** (default) and **Auto-edit files**, and `decidePermission`. Grants only relax `ask` for create/modify/delete; they never override `deny` and never apply to terminal.
  - `agent.ts`: tool schemas and `runAgentLoop`. The loop is bounded to 24 steps and validates every call. Unknown tools and invalid arguments are reported, never executed. Results are capped, and cancellation is checked before each call. It is built on the installed `@langchain/core` `bindTools` through `StreamingChatModel.startToolConversation`.
  - Protocol additions:
    - the tool activity schema, the `chat.tool` event, `agent.permission.state`, and optional `run.tools` in snapshots;
    - the `approval.respond`, `approval.diff`, `agent.permission.select` and `agent.grants.revoke` messages;
    - count-only `changes` on assistant messages.
  - Registered `approval.requested`, `approval.decided` and `permission.decided` events.
- **Extension host**
  - `agentTools.ts` (`AgentWorkspace`) handles file access:
    - Paths are contained, including junction/symlink escapes.
    - `.git`, `.nexa` and `.env*` paths are protected.
    - Reads, listing, search and diagnostics are bounded.
    - Create, edit and delete are staged. Creates never overwrite. Edits need a unique exact match, and applying an edit fails if the content changed since it was staged.
  - `agentExecutor.ts` (`AgentToolHost`):
    - Applies the stricter of the turn's preset and the live preset, plus any grants.
    - Requests approvals and applies changes.
    - Runs commands and summarizes the changes.
    - Audits decisions to the run-event journal with static codes only.
  - `approvals.ts` (`ApprovalBroker`): approvals are one-shot and run-scoped, and pending approvals expire when the turn is cancelled or finishes.
  - `commandRunner.ts`: runs approved shell commands in the project root with a 120 s timeout and 64 KiB of captured output. It kills the process tree with `taskkill /T /F`. Commands are **not sandboxed**.
  - `chatHost.ts`:
    - Agent mode is available only in a trusted workspace with a project root.
    - The preset persists in global state.
    - Per-chat grants reset on new chat, open chat and project change.
    - The `nexa-proposed:` content provider shows each proposed change in a native `vscode.diff`.
    - Diagnostics are formatted from the Problems data.
    - Usage is summed across the loop's steps.
    - When the step limit is reached, the reply says so.
  - `sessionStore.ts`: schema v4 adds `messages.change_stats`, a JSON column holding counts only.
- **Webview**
  - An **Agent** mode option, disabled when unavailable.
  - A permissions select and **Revoke chat grants**.
  - Tool cards (`ToolActivityList`) with **View diff**, **Approve**, **Allow for chat** and **Reject**.
  - Theme-safe status colours.
  - The turn summary appends "N files changed (+a −r)" and "N commands".
  - Tool cards are transient, like reasoning.

## Key decisions

- **No second agent loop.** A bounded loop uses LangChain's native tool binding. Migrating to LangGraph `createAgent` is deferred to Phase 7, when graph checkpoints and visualization land.
- **Terminal commands always need exact approval**, even under Auto-edit and even after a chat grant. Commands are not sandboxed, and the UI and README say so.
- **Network and MCP are denied in every preset** until Phase 6.
- **Silence never approves.** A cancelled or finished run expires its pending approvals. A stale approval response is rejected and logged as `approval.response.stale`.
- **Persistence boundary.** History keeps the reply text plus counts only. Tool targets, commands and command output are not saved. Logs and audit records contain only static codes and counts, never paths, commands or content.

## Validation (exact commands)

- `pnpm check` (repository root): format, lint, typecheck, test and build all pass. Results:
  - runtime: 40 tests;
  - extension: 37 tests in 11 files;
  - webview: 11 tests in 3 files.
- `cd apps\webview; pnpm test:e2e`: 12/12 pass, including the new `e2e/agent.spec.ts`. It covers:
  - Agent disabled when unavailable;
  - preset selection and grant revoke;
  - View diff and Approve posting the correct messages;
  - card status updates;
  - change counts in the summary.
- The extension tests cover:
  - containment and junction escape;
  - protected paths;
  - line ranges;
  - the create race with no overwrite;
  - unique edits and stale-content conflicts;
  - delete;
  - Read-only denial;
  - approve, reject and session grants, with terminal still asking under Auto-edit;
  - live preset tightening;
  - cancel expiring approvals;
  - audit and log privacy canaries;
  - command output, exit code, cancellation and timeout.

## Manual test steps (F5)

1. Open a trusted folder. Choose **Agent** and **Ask before changes**.
2. Ask it to create `notes/todo.md`. Use **View diff** and **Approve**. Confirm the file is created and the summary shows "1 file changed".
3. Ask for an edit to that file and **Reject** it. The file must be unchanged.
4. Use **Allow for chat**, then ask for another edit. It should apply without a prompt. Click **Revoke chat grants**, and the next edit should prompt again.
5. Ask it to run `git status`. Approve it, and confirm the output reaches the model.
6. Press **Stop** while an approval is pending. The approval should expire, and approving afterwards must do nothing.
7. Try paths under `..`, `.git` and `.env`. Each must be refused.
8. Switch to **Read-only** and ask for an edit. The edit must be blocked.

## Remaining work

- F5 verification, plus live DeepSeek and OpenAI tool-calling. Tool calling with reasoning output is unverified, and live tests need consent and cost disclosure.
- Workspace-level grants, and staged multi-file review (batched changes with undo-all).
- Shell isolation is not implemented and is not advertised.
- The LangGraph migration and a persisted tool-activity inspector (Phase 7).
- The F5 checks for Phases 3 and 4 remain outstanding. Publisher config 1.2.0 (`contextWindowTokens`) is still unpublished.
