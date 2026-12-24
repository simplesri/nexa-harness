# NexaCommons extraction Phase 4: context and budget policy from commons

**Date:** 2026-12-23 19:38 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `f43068d` (`@nexa-commons/sdk/context`).

Roadmap: [Shared-Services-Extraction-Roadmap.md](../../../nexa-commons/docs/2_ROADMAPS/Shared-Services-Extraction-Roadmap.md), Phase 4. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_1938_phase4-context.md`. Previous: [Phase 3](20261223_1900_commons-phase3-workspace-approvals.md).

## What landed

- Both `@nexa-commons/sdk` pins (`apps/vscode-extension/package.json`, `packages/runtime/package.json`) moved from `20bfa6d` to `f43068d7cca30b8e9e362e83ece1ba7ab4580cdd`. Reason: adopt the new `context` subpath. `pnpm-lock.yaml` was refreshed with `pnpm install`.
- [budget.ts](../../packages/runtime/src/budget.ts) re-exports `ResourceGovernor`, `BUDGET_RESOURCES`, `BUDGET_RESOURCE_LABELS` and the budget types from commons.
- [contextEditing.ts](../../packages/runtime/src/contextEditing.ts) re-exports the stale tool-result elision policy (`elideStaleToolResults`, `DEFAULT_TOOL_RESULT_POLICY`, `elisionMarker`).
- [compaction.ts](../../packages/runtime/src/compaction.ts) re-exports `estimateTokens`, `shouldCompact`, `planCompaction` and the compaction types. `compactedPromptHistory` wraps commons `compactedHistory`. `compactionPrompt` and the `MAX_COMPACTION_*` bounds stay in the harness.
- Import paths are unchanged (`./budget.js`, `./compaction.js`, `./contextEditing.js` and `@nexa-harness/runtime`), so `chat.ts`, `chatHost.ts` and the agent loop need no changes.
- **Indexes and docs:** `KEY_FILES.md` and `CODEMAP.md` entries for the three files; the roadmap "Shared services" status; the deferred inventory pointer. No diagrams needed changes.

## Key decisions

- **The harness keeps the summarizer wording and the model call.** Commons owns only the decision of _what_ to summarize and how history is substituted.
- **The commons defaults reproduce the harness text exactly** (the summary preamble, the acknowledgement and the elision marker), so stored and replayed prompts are unchanged.
- **Commons `context` is browser-safe.** The webview may import these types through `@nexa-harness/runtime` safely.

## Validation

- `pnpm typecheck`, `pnpm lint`: pass.
- `pnpm test`: runtime 69/69, extension 74/74, webview 13/13. `harness.test.ts` (ResourceGovernor and compaction) and `contextEditing.test.ts` are unchanged and pass.
- `pnpm build`: pass. The extension bundle load check passed.
- `prettier --check --end-of-line auto` on the three changed source files: pass after `--write`.

## Manual test

1. Run a long chat until the context indicator nears the auto-compact threshold. Compaction triggers, and the next prompt starts with the "[Summary of the earlier conversation…]" message.
2. In Agent mode, run several large tool calls in one turn. Older outputs are elided with the "Earlier tool output elided…" marker once about 24K stale characters have accumulated.
3. Set a small tool-call budget. Further tool calls are refused with the "tool-call budget" label.

## Remaining

- **Commons Phase 5:** additive merges (create-only writes, byte-safe checkpoints, storage and log-file helpers).
- **Commons Phase 6:** Flex Chat and Agent Nexus adoption. Flex Chat's byte-based token estimate differs and stays on its own roadmap.
- **Deferred:** permission vocabulary unification.
