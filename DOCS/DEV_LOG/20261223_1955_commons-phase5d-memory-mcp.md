# NexaCommons extraction Phase 5d: memory hygiene and MCP argument validation from commons

**Date:** 2026-12-23 19:55 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `29da8a9` (`@nexa-commons/sdk/memory`, `@nexa-commons/sdk/mcp`).

Roadmap: Shared-Services-Extraction-Roadmap.md, Phase 5d. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_2000_phase5d-memory-mcp.md`. Previous: [5c](20261223_1955_commons-phase5c-config-resources.md). The pin bump and shared validation are recorded in [5a](20261223_1955_commons-phase5a-checkpoints.md).

## What landed

- **[memoryService.ts](../../apps/vscode-extension/src/memoryService.ts):**
  - Re-exports commons `looksLikeSecret` and uses it with the commons `MEMORY_SECRET_PATTERNS`, which are the same patterns the harness had.
  - `purgeExpired` calls commons `purgeExpiredMemory` per scope and still logs `memory.retention.purged`.
  - Removed `SECRET_PATTERNS` and `DAY_MS`.
- **[mcpManager.ts](../../apps/vscode-extension/src/mcpManager.ts):** `validateArguments` is an alias of commons `validateToolArguments`, with the same bounded subset of JSON Schema checks and the same messages. Removed `JSON_TYPES` and the local validator.
- **Indexes and docs updated:** `CODEMAP.md` and `KEY_FILES.md` (memoryService, mcpManager). No diagrams needed changes.

## Validation

See [5a](20261223_1955_commons-phase5a-checkpoints.md#validation-shared-by-5a5e). `harnessServices.test.ts` (secret rejection, argument validation, retention purge) passes unchanged.

## Manual test

1. Enable memory and ask the agent to remember an API key–shaped string. The save is refused.
2. Set retention to 1 day and age a memory file's `updatedAt`. On the next start, the entry is purged and `memory.retention.purged` is logged.
3. Connect a consented MCP server and call a tool with a missing required argument. The call is refused before the request is sent.

## Remaining

- None for this slice.
