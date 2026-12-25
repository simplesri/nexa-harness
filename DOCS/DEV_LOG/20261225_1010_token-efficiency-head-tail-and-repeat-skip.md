# Token efficiency: head+tail tool results and repeated-read short-circuit

**Date:** 2026-12-25 (EST)
**Branch:** `token-efficieincy-2025dec25`
**Follow-up to:** [Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md](../ROADMAPS/Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md)

## What landed

Wired the two shared primitives added to NexaCommons (see its
`20261225_0948_token-efficiency-context-primitives.md`) into the harness Agent loop, behind
configurable preferences.

- **Head+tail tool-result bounding.** `runAgentLoop` now bounds one oversized tool result with
  `boundContent` (keep head + tail, elide the middle) instead of the old head-only 20k clip. This
  preserves build/test summaries that live at the *end* of output and were being dropped, which
  caused command re-runs and file re-reads.
- **Repeated-read short-circuit.** `runAgentLoop` tracks `read_file` / `search_text` /
  `list_directory` / `get_diagnostics` calls with `RepeatCallTracker` (order-insensitive
  `(tool, args, result)` fingerprint). Beyond `context.repeatReadLimit` (default 1) identical
  repeats are replaced by a short "unchanged" note instead of re-sending the full result. A changed
  result is never collapsed (the result text is part of the fingerprint).
- **Config.** Three new `context` preferences: `toolResultHeadChars` (500–50,000, default 16,000),
  `toolResultTailChars` (0–50,000, default 4,000), `repeatReadLimit` (0–10, default 1; 0 disables).
- **Observability.** `AgentLoopUsage.repeatedReads` is summed and logged on `agent.loop.finished`;
  `repeatedReads` added to `LOG_FIELD_KEYS` in the event catalog.

## Decisions

- Repeat detection is **observation + content short-circuit**, not a refusal: the read still
  executes (so permissions apply and the unchanged result is verified), but the re-sent content is
  collapsed to ~1 line. This targets the measured cost (uncached tool results, not the local read).
- Only the four pure read tools are eligible; writes/commands/MCP/skills are never deduplicated.
- Primitives live in NexaCommons `context` (browser-safe FNV-1a, no `node:crypto`); the harness
  keeps a stable re-export via `contextEditing.ts`.
- Pin bumped to NexaCommons `c0906da0af2ec9e68bd1cad2d5e40c41cccca33c` in both
  `packages/runtime/package.json` and `apps/vscode-extension/package.json`.

## Files changed

- `packages/runtime/src/contextEditing.ts` — re-export `boundContent`, `RepeatCallTracker`, etc.
- `packages/runtime/src/agent.ts` — head+tail `bounded`, repeat short-circuit, `AgentLoopOptions`
  (`resultLimit`, `repeatReadLimit`), `AgentLoopUsage.repeatedReads`.
- `packages/runtime/src/harnessSettings.ts` — three new `context` descriptors and resolution.
- `apps/vscode-extension/src/chatHost.ts` — pass `resultLimit`/`repeatReadLimit` into the loop;
  log `repeatedReads`.
- `packages/runtime/src/observability/events.ts` — `repeatedReads` in `LOG_FIELD_KEYS`.
- `packages/runtime/src/agent.test.ts` — head+tail, repeat short-circuit, and disabled-repeat tests.
- `CODEMAP.md`, `KEY_FILES.md` — updated.

## Validation

- `pnpm --filter @nexa-harness/runtime typecheck` — clean.
- `pnpm --filter @nexa-harness/runtime test` — 85 passed (13 files; agent.test.ts now 17 tests).
- `pnpm --filter @nexa-harness/vscode-extension typecheck` — clean.
- `pnpm --filter @nexa-harness/vscode-extension test` — 122 passed (25 files).
- `pnpm --filter @nexa-harness/runtime build` — clean; `pnpm --filter @nexa-harness/vscode-extension build` — bundle load check passed.

## Remaining (next slices, same branch)

- Command output head+tail and shell consistency (cmd vs PowerShell) — the live measurement showed
  no speed difference, but the guidance/tool mismatch and head-only command truncation remain.
- Repeated `run_command` (verification) detection and a "green check ends the loop" signal.
- Flex Chat equivalents (repeat-read hard-stop, duplicate `run_shell` detection) in
  `sri-vs-ext-dsh-local`.
