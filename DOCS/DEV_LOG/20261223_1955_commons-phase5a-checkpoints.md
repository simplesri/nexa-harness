# NexaCommons extraction Phase 5a: byte-safe checkpoints and owner liveness from commons

**Date:** 2026-12-23 19:55 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `29da8a9` (`@nexa-commons/sdk/transactions`).

Roadmap: [Shared-Services-Extraction-Roadmap.md](../../../nexa-commons/docs/2_ROADMAPS/Shared-Services-Extraction-Roadmap.md), Phase 5a. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_2000_phase5a-checkpoints.md`. Previous: [Phase 4](20261223_1938_commons-phase4-context.md). Siblings: [5b](20261223_1955_commons-phase5b-review-model.md), [5c](20261223_1955_commons-phase5c-config-resources.md), [5d](20261223_1955_commons-phase5d-memory-mcp.md), [5e](20261223_1955_commons-phase5e-storage-logging.md).

## What landed

- **Pin bump.** Both `@nexa-commons/sdk` pins (`apps/vscode-extension/package.json` and `packages/runtime/package.json`) moved from `f43068d` to `29da8a986439c26ec68f9a9ba6140c3301544c46`, and `pnpm install` refreshed the lockfile. The reason is to adopt all of Phase 5 (5a–5e). This bump is shared by the five slice logs.
- **Checkpoints in [reviewService.ts](../../apps/vscode-extension/src/review/reviewService.ts):**
  - Encoding uses commons `checkpointBytesEntry` and `decodeCheckpointBytes`. The `base64:` prefix and format are unchanged, so existing checkpoints still restore.
  - `decodeCheckpoint` stays exported as an alias.
  - Owner liveness (the `.owners/<id>.json` pid files) now uses commons `CheckpointOwnerRegistry` (`register`, `release` and `isAlive`). The private `#ownerAlive` and `#ownerFile` methods and `encodeCheckpoint` were removed.
- **Indexes and docs updated:**
  - `CODEMAP.md` and `KEY_FILES.md` (reviewService);
  - the roadmap "Shared services" status line;
  - the deferred-inventory pointer.
  - No diagrams needed changes.

## Key decisions

- **Owner ids** are now validated against commons `^[A-Za-z0-9_-]{1,128}$` instead of a UUID regex. Harness owner ids are UUIDs, so they still match; the change only widens what is accepted.
- **`NodeWorkspaceIO.createFile`** (create-only) is not adopted here yet. The Ask/Plan creation path in `workspaceFiles.ts` keeps its reserved-name and junction checks.

## Validation (shared by 5a–5e)

| Check      | Command                                                         | Result                                                                                                            |
| ---------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Type check | `pnpm typecheck`                                                | pass                                                                                                              |
| Lint       | `pnpm lint`                                                     | pass, after removing now-unused imports                                                                           |
| Tests      | `pnpm test`                                                     | runtime 69/69, extension 74/74, webview 13/13                                                                     |
| Build      | `pnpm build`                                                    | pass; the extension bundle load check passed and the webview bundle builds with the browser-safe commons subpaths |
| Format     | `pnpm exec prettier --write --end-of-line auto <changed files>` | pass                                                                                                              |

`review/reviewService.test.ts` (checkpoint, recovery and orphan tests) is unchanged and passes.

## Manual test

1. In Agent mode with review enabled, let the agent edit a file, then choose **Undo**. The original bytes are restored, including for a binary or non-UTF-8 file.
2. Kill the extension host (close the window) while changes are pending, then reopen. Recovery offers to restore the orphaned checkpoint.

## Remaining

- Commons Phase 6: Flex Chat and Agent Nexus adoption.
- `createFile` adoption is optional and needs a parity review against `workspaceFiles.ts`.
