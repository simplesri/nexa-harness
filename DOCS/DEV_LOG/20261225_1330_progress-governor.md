# Progress governor: no-edit nudge and no-progress stop

**Date:** 2026-12-25 (EST)
**Branch:** `token-efficiency-2025dec25`

## Why

The observed 34-step / 55-tool-call run for a simple query was not a billing bug — the P0 fixes
(repeat short-circuit, head+tail, cache clarity) were live. The missing piece was a **progress
governor**: nothing noticed the turn was re-reading the same material without converging, so it ran
to the step cap. This closes roadmap P1.

## What landed (runtime `runAgentLoop`)

- **No-edit nudge** — after `nudgeAfterSteps` steps (default 8) with no successful file change, the
  loop injects a `[Harness note]` (`conversation.addUserMessage`) telling the model to commit or
  report, re-nudging every `renudgeEvery` steps (default 6). `0` disables.
- **No-progress stop** — a step that produces no forward progress (no successful non-repeat call;
  i.e. only repeated reads, failures, or rejections) increments a counter. After
  `maxNoProgressSteps` consecutive such steps (default 3), the loop stops early with
  `stopReason: "no-progress"` and its partial findings, instead of running to the step cap. New
  evidence (a distinct read result) or an edit resets the counter; writes and approval-gated calls
  are never deduplicated.
- Progress = a successful **non-repeat** call: a new read, a successful command, MCP call, script
  run, or an edit (`create`/`modify`/`delete`). Repeated identical reads (already collapsed to a
  note) are explicitly *not* progress.

## Config (three new `context` preferences)

`nudgeAfterSteps` (0–100, default 8), `renudgeEvery` (1–50, default 6),
`maxNoProgressSteps` (0–50, default 3; 0 disables). Visible in Config → Context with source badges.

## Host wiring

- Agent turns pass the three knobs into `runAgentLoop`; a `no-progress` stop appends a user-facing
  note (mirroring the `max-steps`/`budget` notes).
- **Knowledge discovery** and the salvage pass explicitly disable the governor
  (`nudgeAfterSteps: 0`, `maxNoProgressSteps: 0`) — they are deliberate long scans governed by
  their own budgets, and must not stop early.

## Files changed

- `packages/runtime/src/agent.ts` — governor state, `noEditNudge`, `EDIT_OPERATIONS`,
  `executeCall` returns `{ content, status }`, `stopReason` gains `no-progress`.
- `packages/runtime/src/harnessSettings.ts` — three descriptors + resolution.
- `apps/vscode-extension/src/chatHost.ts` — pass knobs; `no-progress` note.
- `apps/vscode-extension/src/knowledgeDiscovery.ts` — disable the governor; defensive stop mapping.
- `packages/runtime/src/agent.test.ts` — 4 new tests (no-progress stop, new-evidence reset, nudge);
  step-limit test now disables the governor.
- `CODEMAP.md` — updated.

## Validation

- runtime `typecheck`/`test` — clean (89 passed, +4).
- extension `typecheck`/`test` — clean (124 passed).
- `pnpm lint` clean; both builds pass (bundle load check).

## Remaining on the roadmap

- **Ask-to-continue** (the user is prompted to extend a long turn) is still not implemented — it
  needs a question/approval round-trip from the loop to the webview, which is a larger host/webview
  change. The no-progress stop covers the runaway case without it; ask-to-continue is the polite
  alternative for *legitimate* long multi-edit turns.
- MCP exposure modes (`direct`/`namespace`), per-server tool caps, spill-to-disk, and the lazy
  `enable_tools` surface are P2 items still open.
