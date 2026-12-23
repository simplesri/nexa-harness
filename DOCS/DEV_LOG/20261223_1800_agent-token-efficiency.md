# Agent token blow-up: root cause and fix

**Date:** 2026-12-23 18:00 EST. **Branch:** `mcp-visibilty-memory`

## Symptom

In the Flex Chat workspace, a simple Agent-mode request ("find the agent loop script and locate how the exit condition is coded") consumed **466,511 input tokens** and 7,196 output tokens in one 59.8 s turn. Model: `deepseek-v4-flash`.

Evidence:

- Diagnostic log `2026-12-23T22-43-32.952Z-…-0001.jsonl`.
- `history.sqlite`, session `fb8d89ba-…`, message 5.

The turn made **31 tool calls**:

- 9 `search_text`
- 8 `list_directory`
- 7 `read_file`
- 7 `run_command`, used to search inside an upstream package.

The same question in Ask mode used 2,204 input tokens.

## Root cause

`ToolCallingConversation` in `packages/runtime/src/chat.ts` keeps every assistant message and every tool result in `history`. It resends the whole history on each model step. Input cost is therefore roughly the sum over steps of all prior tool output, which grows **quadratically** with the number of steps.

Each result could be up to 30,000 characters (`MAX_TOOL_RESULT_CHARS`), and `search_text` could return up to 200 lines of 240 characters. With about 25 steps averaging about 18K tokens of context, that accounts for the 466K.

These were measured and ruled out as primary causes:

| Candidate                                | Measured size                                    |
| :--------------------------------------- | :----------------------------------------------- |
| System prompt (publisher `assistant.md`) | 1.3K chars                                       |
| Agent profile                            | 0.6K chars                                       |
| 11 tool schemas                          | ~5.5K chars, ~1.4K tokens                        |
| Auto-attached editor file                | 5.4K chars, sent once per turn                   |
| Prior turns                              | only assistant text is replayed, not tool output |

Contributing behaviour: nothing in the prompt told the model to:

- prefer targeted search over directory walks;
- batch independent calls;
- avoid `run_command` for searching;
- stop once it had enough evidence.

Every extra step is a full resend. The 2M `maxTurnTokens` default did not stop the turn.

## What landed

- **Stale tool-result elision** (`packages/runtime/src/contextEditing.ts`, wired into the LangChain tool conversation).
  - Results from the two most recent steps stay whole.
  - Older results are replaced by a 600-character head and a marker telling the model to re-run the tool narrowly if needed.
  - Elision happens in **batches**, only once 24K stale characters have accumulated. This means the provider's prefix cache is invalidated rarely, not on every step.
  - Provider reasoning and the assistant messages carrying `tool_calls` are untouched, so tool-call/result pairing and DeepSeek's in-turn reasoning passback remain valid.
- **Tighter, actionable bounds.**
  - `MAX_TOOL_RESULT_CHARS` lowered from 30,000 to 20,000; the truncation note now says to request a line range or a narrower query.
  - `search_text` returns at most 100 matches (down from 200), with a "narrow the query or path" hint.
  - Tool descriptions mention line ranges, skipped dependency/build folders and path narrowing.
- **Agent working policy** (`profiles.ts`). A compact rule set adapted from Flex Chat's `03-working-policy.md` and `05-context-policy.md`:
  - tool results are re-sent on every step;
  - search for specific names with a path instead of walking directories;
  - read line ranges unless editing;
  - issue independent calls together;
  - never use `run_command` to search, list or read;
  - stay in project source;
  - stop as soon as the evidence is sufficient.
- **Measurement.**
  - `ModelUsage.cachedInputTokens` is read from LangChain `input_token_details.cache_read`.
  - `runAgentLoop` returns `usage` (summed input, output and cached tokens, peak per-step input, elided count).
  - The host logs a metadata-only `harness.tools` / `agent.loop.finished` record with those counts.
  - New allowlisted count fields: `steps`, `inputTokens`, `outputTokens`, `cachedInputTokens`, `peakInputTokens`, `elidedCount`.

## Expected effect (estimate, not yet measured live)

For the recorded turn, elision alone bounds per-step context to roughly:

- base (~3K tokens), plus
- the last two steps' output, plus
- at most ~6K tokens of not-yet-elided stale output, plus
- ~150 tokens per elided result.

That is roughly a 40–50% reduction at the same step count.

The larger lever is fewer steps. Targeted search, batched calls and an early stop should bring this kind of lookup to about 5–10 steps, which would be a few tens of thousands of tokens. This needs to be confirmed with a live run. The new `agent.loop.finished` record shows steps, peak per-step input and the cache-hit share; DeepSeek bills cache hits at a fraction of the miss price.

## Validation

- `pnpm --filter @nexa-harness/runtime exec vitest run src/contextEditing.test.ts src/chat.test.ts src/agent.test.ts src/observability.test.ts` passed (4 files, 30 tests).
- New tests:
  - batch elision threshold and recent-step retention;
  - small results kept whole;
  - the adapter resends an elided first result and a whole second result on step 3;
  - `cache_read` mapping;
  - per-step usage aggregation.
- `pnpm typecheck`, `pnpm build` (including the bundle load check), `pnpm test` (runtime 69, extension 72, webview 13) and `pnpm lint`: all exit 0.
- `prettier --check --end-of-line auto` passed on the changed files.

## Manual test

1. Press F5.
2. In a large workspace, ask the Agent: "find the agent loop and how it decides to stop".
3. Check the newest `<project>\.nexa\log\*.jsonl` for `agent.loop.finished`. Compare `steps`, `inputTokens`, `peakInputTokens`, `cachedInputTokens` and `elidedCount` with the earlier 466K-token turn.

## Flex Chat prompt review (reference only; Flex Chat not modified)

Flex Chat's `harness-core/prompts` are the better-tuned baseline:

- search-first;
- batch independent calls;
- stay out of dependencies;
- derive results locally.

They still cost about 1.6K tokens per request and have gaps worth addressing there:

1. "Read each file you will change in full" and "`read_file` … the whole file by default" push full reads of large files. A line-range default with a whole-file exception for edits would be cheaper.
2. The OS-specific PowerShell and POSIX examples in `05-context-policy.md` are about 700 characters repeated on every request. A single sentence would do.
3. There is no statement that tool output is re-sent every step, which is the actual cost driver.
4. Its own roadmap (RC-8 / Q-7) records the same unpruned context growth: 220K-token calls with no age-based tidy-up.

The batch-elision approach here is a candidate for that item.

## Remaining

- Live measurement of the reduction. Live provider runs need user consent and carry a cost.
- Per-step usage persistence in SQLite or the inspector; it is currently a log record only.
- Making the elision policy a publisher/user setting under Context.
- Revisiting the 2M `maxTurnTokens` default.
- Not attaching the active editor file by default in Agent mode.
- Parallel execution of independent read-only tool calls.
