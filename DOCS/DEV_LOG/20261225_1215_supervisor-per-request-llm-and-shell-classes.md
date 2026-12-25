# Supervisor: per-request LLM facts and command shell classes

**Date:** 2026-12-25 (EST)
**Branch:** `token-efficiency-2025dec25`
**Follow-up to:** `20261225_1145_supervisor-metrics-cache-reasoning-steps.md` — closes its two "Remaining"
items.

## What landed

### 1. Per-request `llm` events (one per agent step)

The Supervisor previously emitted a single turn-level `llm` event with summed usage, so
`llm.calls` was always 1 (→ `runaway-turn` never fired) and cache-hit/reasoning were coarse
ratios. Now:

- `AgentStepRecord` carries `reasoningTokens` (accumulated per step from `ModelUsage.reasoningTokens`).
- `runAgentLoop`'s `onStep` persists a new content-free `agent.step` run event per model request
  (step index + input/output/cached/reasoning tokens + toolCalls).
- `auditOf` emits **one `llm` event per `agent.step`**, each with its own usage and
  `requestedTools` (that step's `toolCalls > 0`); Ask/Plan and pre-capture records fall back to the
  single turn-level sum.

Effect: `llm.calls` equals the true step count, `cache-regression` sees per-request cache ratios,
and `runaway-turn` now warns/fails on real model-call counts.

### 2. Content-free command shell classes

`run_command` results are now classified at collection time (in `AgentToolHost.#audit`, using the
shared NexaCommons `classifyCommand` + `compilePatterns` + `DEFAULT_VERIFICATION_PATTERNS`) into
`test`/`build`/`lint`/`typecheck`/`other`, and the **class + exit code + timedOut flag** (never the
command string) are persisted on the `tool.decision` record and mapped to `ToolFacts.shell`. This
makes `verify-after-edit` and `verification-visibility` (and the shell-reliability metrics) see real
verification commands.

## Files changed

- `packages/runtime/src/agent.ts` — `AgentStepRecord.reasoningTokens` + per-step accumulation.
- `packages/runtime/src/observability/events.ts` — `reasoningTokens` added to the log allowlist.
- `apps/vscode-extension/src/sessionStore.ts` — `agent.step` event type; `tool.decision` gains
  `shellClass`/`shellExitCode`/`shellTimedOut`; `eventMetadata` serialization.
- `apps/vscode-extension/src/agentExecutor.ts` — `#audit` emits shell class/exit code; `finish`
  threads shell facts; module-level `SHELL_PATTERNS`.
- `apps/vscode-extension/src/chatHost.ts` — `onStep` persists `agent.step`; `TerminalRunEvent`
  widened; `reasoningTokens` in the step trace log.
- `apps/vscode-extension/src/supervisorAudit.ts` — per-step `llm` emission (with fallback) and
  `ToolFacts.shell` mapping; `shellClassOf` guard.
- `apps/vscode-extension/src/supervisorAudit.test.ts` — new per-step + shell-class case.
- `CODEMAP.md`, `KEY_FILES.md` — updated.

## Validation

- `pnpm --filter @nexa-harness/runtime typecheck`/`test` — clean (85 passed).
- `pnpm --filter @nexa-harness/vscode-extension typecheck`/`test` — clean (124 passed).
- `pnpm lint` — clean; both builds pass (incl. extension bundle load check).

## Privacy

The command string and any tool/file content are never persisted: only the shell *class* (a bounded
enum), the exit code and a timeout flag. `argsHash`/`resultHash` are one-way hashes. No new content
enters history, logs, or the Supervisor database.
