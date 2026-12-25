# Fixes from the first live Nexa run: reasoning, token clarity, project folder, log header

**Date:** 2026-12-25 (EST)
**Branch:** `token-efficiency-2025dec25`

## The observed run (log `2026-12-25T17-40-42.263Z…`)

A "add a project-root picker to the Knowledge tab" prompt ran 34 model steps / 55 tool calls and
reported **506,546 input tokens**. That is real, but 456,832 (90%) were served from the provider's
prompt cache, so the fresh (billed-at-full-rate) input was ~50k tokens. The changes landed correctly
(the log shows `cachedInputTokens`, `reasoningTokens`, `repeatedReads: 1`, `elidedCount: 14`,
`peakInputTokens: 22846`). The remaining problem was twofold: the UI showed the cumulative
cache-inclusive figure with no way to tell fresh from cached, and there is still no progress
governor, so a broad read across many files runs to the step cap.

## What changed

1. **Reasoning rendering** (`chatHost.ts`) — the host kept reasoning in a hard 64k-char buffer that
   silently dropped everything after the first step (a model emitting ~10-20k reasoning *tokens*
   per step fills it immediately). It now rolls forward (keeps the last 400k chars, mirroring the
   webview) so every agent step's reasoning streams.
2. **Token clarity** — `cachedInputTokens` is now persisted per assistant message (SQLite v7
   `messages.cached_input_tokens`) and summed in `session.usage`; the turn summary line shows
   `506K (456K cached) in / 7.1K out` and the UsageStrip tooltip breaks down cached vs fresh.
3. **Log header** — activation logs `extension.activation.started` with `buildTime`
   (`__NEXA_BUILD_TIME__`, injected by `build.mjs`) and the extension `version`, then
   `publisher.configuration.ready` with the publisher config `version`. Both fields are added to the
   log allowlist with timestamp/semver validation (nothing free-form is accepted).
4. **Select Project Folder** — `nexa.selectProjectRoot` (retitled "Nexa: Select Project Folder") now
   opens a folder picker, and `resolveProjectRoot` accepts a user-selected folder even when it is
   outside the open workspace folders (Flex Chat parity).
5. **Reach outside the project** — `run_command`'s description, the Agent profile, and the
   outside-workspace read errors now say that `run_command` (not sandboxed, approval-gated) can
   reach files/folders outside the project root, since the file tools stay contained.

## Files changed

- `apps/vscode-extension/src/chatHost.ts` (reasoning roll-forward; persist cached tokens)
- `apps/vscode-extension/src/sessionStore.ts` (v7 `cached_input_tokens`, `sessionUsage` sum)
- `packages/runtime/src/protocol.ts` (`ConversationMessage.cachedInputTokens`, `SessionUsage.cachedInputTokens`)
- `packages/runtime/src/observability/events.ts` (`buildTime`/`version` log fields)
- `apps/vscode-extension/build.mjs` + `src/build-info.d.ts` (`__NEXA_BUILD_TIME__`)
- `apps/vscode-extension/src/extension.ts` (activation/version logs; folder picker)
- `apps/vscode-extension/src/project.ts` (accept any selected folder)
- `apps/vscode-extension/package.json` (command title)
- `packages/runtime/src/agent.ts` + `profiles.ts` + `apps/vscode-extension/src/agentTools.ts` (outside-workspace guidance)
- `apps/webview/src/turnSummary.ts`, `UsageStrip.tsx`, `App.tsx` (cached-token display)
- tests: `project.test.ts`, `sessionStore.test.ts`, `observability.test.ts`

## Validation

- runtime `typecheck`/`test` clean (85 passed, incl. the new `buildTime`/`version` sanitizer case).
- extension `typecheck`/`test` clean (124 passed).
- webview `typecheck`/`build` clean; extension `build` (bundle load check) clean.
- `pnpm lint` clean.

## Remaining (known)

- The **progress governor** (nudge / ask-to-continue / no-progress stop) is still not implemented —
  it is the real fix for "34 steps for a simple query" runaways, and remains the P1 item on the
  token-efficiency roadmap. The repeat short-circuit and head+tail bounding (P0) are live and were
  exercised in the observed run.
