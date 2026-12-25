# Token audit roadmap and per-request Agent TRACE record

**When:** December 25, 2026, 01:30 EST.

## What landed

- [Token efficiency and runaway-turn roadmap](../ROADMAPS/Nexa-Token-Efficiency-and-Runaway-Turn-Roadmap.md): audit findings, Flex Chat comparison and four implementation phases. Implementation beyond the logging slice below waits for approval.
- `runAgentLoop` ([agent.ts](../../packages/runtime/src/agent.ts)) accepts `onStep` and reports an `AgentStepRecord` for every model request: step, duration, tool calls, tool-result characters, per-request provider tokens and elided results. No content is included.
- [chatHost.ts](../../apps/vscode-extension/src/chatHost.ts) logs each record as TRACE `agent.step.finished` on `harness.llm`. `bytes` is now an allowlisted numeric log field ([events.ts](../../packages/runtime/src/observability/events.ts)).
- VS Code user settings now set `nexa.logging.level` and `nexa.logging.sinks.file.level` to `trace` (backup: `%APPDATA%\Code\User\settings.json.bak-nexa-trace`).

## Controlled TRACE capture

A temporary Vitest file drove the real logging service (with the `setOverride("trace")` path used by **Nexa: Set Diagnostics Level (Temporary)**, then reset), the installed DeepSeek adapter against a loopback mock, all 18 Agent tool schemas, and six repeated reads of a 20k-character synthetic file. The temporary file was deleted. Output was kept in the ignored `.nexa\log` folder of this repository.

| Request | Input tokens (synthetic) | Elided |
| ---: | ---: | ---: |
| 1 | 5,168 | 0 |
| 2 | 10,529 | 0 |
| 3 | 15,891 | 0 |
| 4 | 11,013 | 2 |
| 5 | 16,375 | 2 |
| 6 | 11,496 | 4 |
| 7 | 16,858 | 4 |

Total 87,330 input tokens for a one-line answer. Tool schemas were 12,041 characters per request. No reasoning was echoed. Prompt, file, reasoning and key canaries were absent from the log.

## Validation

- `pnpm --filter @nexa-harness/runtime build` passed.
- `pnpm --filter @nexa-harness/runtime test src/agent.test.ts src/observability.test.ts src/chat.test.ts src/harness.test.ts`: 41 passed.
- `pnpm --filter @nexa-harness/vscode-extension test src/logging.test.ts src/observability.test.ts` plus the temporary capture: 9 passed.
- `pnpm --filter @nexa-harness/vscode-extension exec tsc --noEmit -p tsconfig.json` passed.

## Manual test

Reload the Nexa development window, run a small Agent lookup, then run **Nexa: Open Logs Folder** and filter the newest JSONL for `agent.step.finished` and `agent.loop.finished`.

## Indexes

Updated `CODEMAP.md` (`AgentStepRecord`, `onStep`, host TRACE log). `KEY_FILES.md` needed no change.

## Remaining

Roadmap Phases 1–4: pre-send size breakdown, pre-dispatch budget enforcement, repeat/no-progress detection, context reduction and the LangGraph carry-over.
