# Supervisor metrics: cache, reasoning, steps and per-tool hashes/sizes

**Date:** 2026-12-25 (EST)
**Branch:** `token-efficiency-2025dec25`

## What landed

The Supervisor (and the Advisor that consumes its evals) now scores Agent turns with **real
numbers** instead of the neutral placeholders it had before. History previously carried only
`inputTokens`/`outputTokens`/`durationMs` per run, so `auditOf` zeroed cache/reasoning/steps and
gave every tool call a unique placeholder hash — which made `runaway-turn`, `cache-regression`,
`duplicate-discovery` and `context-churn` report `n/a` or pass without evidence.

- **Reasoning tokens** are now extracted (`ModelUsage.reasoningTokens`) from DeepSeek
  `output_token_details.reasoning` and OpenAI `completion_tokens_details.reasoning_tokens`, summed
  across the turn, persisted, and fed to `llm.facts.usage.reasoningTokens`.
- **Cache-read tokens** (`cachedInputTokens`) are summed per turn and fed to
  `llm.facts.usage.cacheReadTokens` (drives `cache-regression` and the cache-hit-ratio metric).
- **Steps** are persisted and fed to `turn.facts.steps` (unblocks `runaway-turn`).
- **Per-tool `argsHash`/`resultHash`/`resultChars`** are now emitted by the agent executor (stable,
  order-insensitive FNV-1a, content-free) and fed to `tool.facts`, so `tool.resultBytes` and
  duplicate-read/duplicate-discovery detection work.
- `peakInputTokens`, `toolCalls`, `repeatedReads`, `elidedResults` are persisted on the run record
  for observability and future evals.

## Files changed

- `packages/runtime/src/chat.ts` (+ `chat.test.ts`) — `reasoningTokens` extraction.
- `apps/vscode-extension/src/sessionStore.ts` — `StoredRunEvent` gains the metric fields;
  `eventMetadata`/`tokenMetadata`/`runExtras` serialize them.
- `apps/vscode-extension/src/agentExecutor.ts` — `#audit` emits `argsHash`/`resultHash`/`resultChars`.
- `apps/vscode-extension/src/chatHost.ts` — accumulates `cachedInputTokens`/`reasoningTokens`;
  captures loop aggregates; persists via `runMetrics()` on finished/cancelled/failed.
- `apps/vscode-extension/src/supervisorAudit.ts` — `auditOf` reads real values.
- `apps/vscode-extension/src/supervisorAudit.test.ts` — new case asserting the flow-through.

## Validation

- `pnpm --filter @nexa-harness/runtime typecheck`/`test` — clean (85 passed).
- `pnpm --filter @nexa-harness/vscode-extension typecheck`/`test` — clean (123 passed).
- `pnpm lint` — clean.

## Remaining

- Per-step LLM events (one `llm` fact per model request, not one per turn) so `cache-hit` and
  `reasoning` ratios are per-request; today they are turn-level sums.
- Shell classes (`test`/`build`/`lint`/`typecheck`) for `run_command` so `verify-after-edit` and
  `tool-latency` see command verification distinctly (needs the command string, which is content
  and so is deliberately not persisted today).
