# NexaCommons extraction Phase 5e: SQLite helpers, log levels and log files from commons

**Date:** 2026-12-23 19:55 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `29da8a9` (`@nexa-commons/sdk/storage`, `@nexa-commons/sdk/observability`, `@nexa-commons/sdk/observability/levels`).

Roadmap: Shared-Services-Extraction-Roadmap.md, Phase 5e. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_2000_phase5e-storage-logging.md`. Previous: [5d](20261223_1955_commons-phase5d-memory-mcp.md). The pin bump and shared validation are recorded in [5a](20261223_1955_commons-phase5a-checkpoints.md).

## What landed

- **[sessionStore.ts](../../apps/vscode-extension/src/sessionStore.ts):**
  - `#transaction` delegates to commons `runSqliteTransaction` (`BEGIN IMMEDIATE`).
  - `openSessionStore` uses `openWithCorruptRecovery`, which quarantines a corrupt database and its `-wal`/`-shm` files with a timestamp suffix and reports `recoveredFrom`.
  - Removed `isCorruptDatabase`.
- **[logging.ts](../../apps/vscode-extension/src/logging.ts):**
  - `prepareLogDirectory`, `logFileName` and `pruneLogFiles` are thin wrappers over commons `prepareContainedDirectory`, `segmentLogFileName` and `pruneSegmentLogFiles`.
  - New `LOG_FILE_PREFIX = "nexa"`; `LOG_FILE_PATTERN` comes from `segmentLogFilePattern`.
  - File names are unchanged: a UTC datetime prefix, the instance id and the segment number.
- **[levels.ts](../../packages/runtime/src/observability/levels.ts):**
  - `LOG_SEVERITY`, `passes` and `resolveModuleRule` come from the browser-safe `@nexa-commons/sdk/observability/levels`.
  - The logging settings schema, sink routing and the diagnostics override stay in the harness.
- **Indexes and docs updated:** `CODEMAP.md` and `KEY_FILES.md` (sessionStore, logging, levels). No diagrams needed changes.

## Key decisions

- **Two error messages changed.** The rollback-failure message ("SQLite transaction and rollback both failed.") and the log-directory escape message ("Log directory leaves the root.") now use the commons text. Both are internal errors, and no tests or UI copy depend on the old text.
- **The WAL pragma is still not adopted** (`synchronous=NORMAL`), as assessed in Phase 1.

## Validation

See [5a](20261223_1955_commons-phase5a-checkpoints.md#validation-shared-by-5a5e). `sessionStore.test.ts` (corrupt recovery and `recoveredFrom`) and `logging.test.ts` (file naming, pruning, containment) pass unchanged.

## Manual test

1. Close VS Code, overwrite `<project>\.nexa\data\*.sqlite` with garbage, and reopen. History starts empty, and the corrupt file is kept beside it with a recovery suffix.
2. Set `nexa.logging.file.level` to `debug` and chat. A new `<utc>_<instance>_<segment>.jsonl` file appears under `<project>\.nexa\log`, and old files beyond retention are pruned on start.

## Remaining

- Commons Phase 6: Flex Chat and Agent Nexus adoption.
