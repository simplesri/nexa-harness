# Command Palette parity: the remaining Flex Chat commands

**Date:** 2026-12-24 00:12 EST. **Branch:** `config-synch`. **Extension:** 0.4.0. **NexaCommons:** `c9f99f7` → `f01003e8a09c1928fe77d645fe5bd86c7c0a141e`. **Publisher namespace:** unchanged.

Related logs:

- [Command Palette parity](20261223_2319_command-palette-parity.md): the first slice, which deferred the commands below.
- NexaCommons [AuditService and memory bootstrap](../../../nexa-commons/docs/3_DEV_LOG/20261223_2329_supervisor-service-and-memory-bootstrap.md) (`a1c54b3`).
- NexaCommons [ShellReviewTracker](../../../nexa-commons/docs/3_DEV_LOG/20261223_2336_shell-review-tracker.md) (`f01003e`).

The first slice deferred the Flex commands that had no backing feature in Nexa. The review of that slice asked for the whole palette instead, so each one now has a real implementation. The harness-neutral parts were first moved or added to NexaCommons and are consumed through the pinned SDK. Nothing was copied from Flex Chat into this repository.

## Mapping

| Flex Chat                                                  | Nexa                                                          | Backing                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `editSystemPrompt` (versions)                              | `nexa.editSystemPrompt` **System Prompt Versions**            | `promptVersions.ts` (commons `resources` prompt versions)                                     |
| `saveSystemPromptVersion`                                  | `nexa.saveSystemPromptVersion`                                | same; saving activates the version                                                            |
| `manageToolPolicies`                                       | `nexa.manageToolPolicies` **Manage Tool Catalog**             | `toolCatalog.ts` (commons tool settings), enforced in `agentExecutor.ts`                      |
| preset picker (was the first slice's `manageToolPolicies`) | `nexa.selectPermissionPreset` **Choose Agent Permissions**    | existing presets                                                                              |
| `styleReviewWidget`                                        | `nexa.styleReviewWidget` **Use A High-Contrast Review Style** | `review/highlightStyle.ts`, `ReviewController.refreshHighlight`                               |
| `addReviewRoot`                                            | `nexa.addReviewRoot` **Add Folder to Review**                 | `review/commandReview.ts` (commons `ShellReviewTracker`), Changes tab                         |
| `supervisor.clear` / `analyze` / `rescore` / `export`      | `nexa.supervisor.*`                                           | `supervisorAudit.ts` (commons `supervisor/service` `AuditService`), `supervisorCommands.ts`   |
| `memory.bootstrap.update` / `reset`                        | `nexa.memory.bootstrap.*`                                     | `memoryBootstrap.ts` (commons `memory/bootstrap`), `memoryBootstrapCommands.ts`               |
| `focusHunk`, `openStagedDiff`                              | not contributed                                               | hidden (`commandPalette` `when: false`) in Flex too; Nexa reviews through its own Changes tab |

## What landed

- **System prompt versions.** Versions live in the user zone at `prompts\versions.json` (32 KB per version).
  - The picker can create a version, use one, view it, edit it as a new version or delete it. It can also switch back to no custom prompt or open the prompt files.
  - `systemPrompt.ts` appends the active version, unrendered, after the prompt sources.
- **Tool catalog.** `app-config\tool-policies.json` turns each tool on or off and sets it to `inherit`, `ask` or `deny`.
  - A setting can only tighten the permission preset (`stricterDecision`). The strictest matching rule wins.
  - MCP calls also match `server/tool`. A setting is kept while its MCP server is disconnected.
- **Choose Agent Permissions.** The preset picker is now its own command, as in Flex.
- **Review highlight style.** The command cycles the review highlight through Flex's palettes and theme colours. The choice is saved as a user setting and the decorations are recreated.
- **Add Folder to Review.**
  - Agent terminal commands are snapshotted with Git before and after they run, in the project and in any added folders. The Changes tab lists the changed files per folder with Keep, Undo and Open.
  - Undo restores a file from `HEAD`. Folders that are not Git repositories are skipped.
  - The added folders are saved in workspace state. Paths are checked for containment before any file is opened or restored.
  - Playwright covers the panel.
- **Supervisor (observe-only).**
  - `supervisorAudit.ts` maps the content-free history run events (`run.*`, `tool.decision`) to commons `TurnAudit` records.
  - Records are stored in `.nexa\data\supervisor.db` for a trusted, persistent project; otherwise they stay in memory.
  - The Supervisor is created on demand and syncs the most recent 200 sessions. Re-recording is idempotent, by run id.
  - **Analyze** asks for consent before sending a metadata-only summary (about 12k tokens) to the current model. It waits until no turn is running and opens a Markdown report.
  - **Re-score**, **Export** and **Clear** (with confirmation) complete the set.
- **Project memory bootstrap.**
  - **Update Project Memory** plans the files to read and shows the plan and profile (Light recommended). After consent it extracts candidate facts with the current model. Candidates are validated, so facts citing files that weren't read are rejected, before they are saved as project memory tagged as bootstrap.
  - **Reset** removes only the facts that bootstrap added.
- **Shared helper.** `atomicFile.ts` provides atomic writes and a serialized JSON state file for the versions and catalog stores.

Key decisions:

- The Supervisor is rebuilt from the existing history events, rather than adding a second recorder to the turn loop. This keeps the agent loop unchanged and the stored data content-free.
- Both model-calling commands (Analyze, bootstrap) ask for consent every time and say what will be sent.
- The tool catalog is never looser than the selected preset. It cannot grant access.
- Log codes are static, with count-only metadata: `supervisor.analysis.completed`, `memory.bootstrap.completed`, `review.root.added`/`removed` and the `review.command.persist.failed`/`observe.failed` warnings.

## Validation

| Command                                                         | Result                                                     |
| --------------------------------------------------------------- | ---------------------------------------------------------- |
| `pnpm --filter @nexa-harness/runtime build`                     | passed                                                     |
| `pnpm -r typecheck`                                             | passed                                                     |
| `pnpm lint`                                                     | passed                                                     |
| `pnpm -r test`                                                  | runtime 73/73, webview 13/13, extension 102/102 (23 files) |
| `pnpm --filter @nexa-harness/vscode-extension build`            | passed; bundle load check passed                           |
| `pnpm exec playwright test e2e/review.spec.ts` (`apps/webview`) | 2/2                                                        |
| `prettier --check --end-of-line auto` on the changed files      | passed                                                     |

New focused tests:

- `promptVersions.test.ts`: a saved version becomes active and survives a new instance; a replaced file is picked up and an unreadable one is ignored.
- `systemPrompt.test.ts`: the active version is appended after the sources, unrendered.
- `toolCatalog.test.ts`:
  - Settings narrow the preset per tool, and only the user's changes are saved.
  - An MCP tool keeps its setting while its server is disconnected.
- `agentExecutor.test.ts`: the catalog can block a tool or force a fresh approval, but never widen access.
- `memoryBootstrap.test.ts`:
  - Grounded facts are saved once, invented citations are rejected, and reset removes only bootstrap facts.
  - A failed model call saves nothing.
- `review/commandReview.test.ts`:
  - Command changes are recorded in the project and in added folders, using a temporary Git repository.
  - Nothing is observed when the feature is disabled, and only files inside a root can be opened.
- `supervisorAudit.test.ts`: event mapping (completed, error, cancelled, tool failure and approval; running turns skipped), the database path, and an `AuditService` round trip: sync, idempotent re-sync, re-score, report, and analyze with a fake fetch.
- `e2e/review.spec.ts`: command changes and reviewed folders in the Changes tab.

Test hardening:

- The first `commandReview` test runs `git init` and allows 30 s.
- `configurationService.test.ts` sets a 20 s test timeout, because its `vi.resetModules` re-imports were slow under parallel load. This was a pre-existing, load-sensitive timeout.
- The Supervisor test removes its temporary folder with retries, because the store's worker can still hold the file briefly on Windows.

No live provider test was run. Analyze and bootstrap were exercised only with fake fetches.

## Manual test

1. Press F1 and type `Nexa:`. Every command listed in the README's _Command Palette_ section appears.
2. **Save System Prompt Version**: save one. **System Prompt Versions**: use it and check that the next turn follows it. Then choose **Use no custom prompt**.
3. **Manage Tool Catalog**:
   - Set `run_command` to **Deny** and ask the agent to run a command. The call is refused.
   - Then switch to a preset that allows the tool and set the tool to **Ask**. You get an approval prompt.
4. **Use A High-Contrast Review Style**: with a pending agent edit, the inline highlight changes.
5. **Add Folder to Review**: add a second Git folder. Ask the agent to run a command that changes a file there. Check the Changes tab, then **Undo** one file.
6. Send a few turns, then run **Supervisor: Analyze Conversation**, accept the consent and read the report. Run **Re-score History**, **Export Report** and **Clear Supervisor Data**.
7. **Update Project Memory**: accept the Light plan, then view the memory. **Reset Project Memory** removes only those facts.

## Indexes and docs

- [CODEMAP.md](../../CODEMAP.md): the new modules and symbols, the `ChatHost` palette API, review (`commandReview`, `highlightStyle`, `refreshHighlight`) and the Changes panel.
- [KEY_FILES.md](../../KEY_FILES.md): entries for the new modules; updated palette, review, system-prompt, memory and Changes-panel roles.
- [README.md](../../README.md): the _Command Palette_ section and the Supervisor note.
- [Deferred inventory §6.1](../DIFFERED/Nexa-Design-Deferred-Items.md): every Flex command is now implemented, with its limits.
- NexaCommons `CONSUMERS.md`: the harness now uses `supervisor/service`, `memory/bootstrap` and `ShellReviewTracker`.
- No diagrams changed.

## Limitations and remaining work

- Supervisor audits come from history events. They have no prompt or tool hashes, no cache or reasoning tokens, and no per-step model calls, so repeated-call and cache metrics are not available. There is no Supervisor screen yet, and no Advisor.
- Bootstrap sends `maxCandidates × 200` as `max_tokens`. Light (8000) fits DeepSeek's limit; larger profiles may exceed some providers' limits.
- Command review is Git-based: folders that are not Git repositories are not tracked, and Undo restores from `HEAD`, not from the state before the command. The status bar counts agent edits only.
- The tool catalog does not filter `mcp_search_tools` results. A blocked tool is refused when it is called.
