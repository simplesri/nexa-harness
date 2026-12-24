# NexaCommons extraction Phase 1: reuse existing commons APIs

**Date:** 2026-12-23 19:00 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** no commons change in this phase; the APIs used already existed at `37a3ccd`.

Roadmap: [Shared-Services-Extraction-Roadmap.md](../../../nexa-commons/docs/2_ROADMAPS/Shared-Services-Extraction-Roadmap.md), Phase 1. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_1858_phase1-harness-reuse.md`. Previous: [Phase 0](20261223_1900_commons-phase0-ecosystem-governance.md).

## What landed

- [memoryService.ts](../../apps/vscode-extension/src/memoryService.ts) `recall` re-ranks user and project matches together with commons `rankRecords`.
  - Before, user matches were placed first and the list was then truncated, which pushed out relevant project matches.
  - A new case in [harnessServices.test.ts](../../apps/vscode-extension/src/harnessServices.test.ts) covers this.
- `CODEMAP.md` now records the `MemoryService.recall` ranking.

## Key decisions (assessed, not adopted)

- **`WAL_CONNECTION_PRAGMA_SQL`:** it sets `synchronous=NORMAL`, which can lose the last commits on power loss. `SessionStore` holds `tool.decision` audit records that must survive, so it keeps its own pragmas.
- **`mcpPoolToolName`:** the harness exposes MCP tools through `mcp_search_tools`/`mcp_call_tool` by server ID and raw tool name, and never publishes a pooled public name. Revisit if the harness adopts `McpConnectionPool` (commons Phase 5).

## Validation

- `pnpm --filter @nexa-harness/vscode-extension test`: pass, including the new cross-scope ranking case.
- `pnpm typecheck` and `pnpm lint`: pass.

## Manual test

1. Enable **Use local memory**.
2. Save a user memory and a project memory on the same topic.
3. In Agent mode, ask a question on that topic. `memory_recall` should cite both, ordered by relevance rather than user-first.

## Remaining

None for this phase.
