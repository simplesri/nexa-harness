# NexaCommons extraction Phase 5b: review hunk model from commons

**Date:** 2026-12-23 19:55 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `29da8a9` (`@nexa-commons/sdk/transactions`).

Roadmap: Shared-Services-Extraction-Roadmap.md, Phase 5b. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_2000_phase5b-review-model.md`. Previous: [5a](20261223_1955_commons-phase5a-checkpoints.md), which records the pin bump and the shared validation.

## What landed

- [reviewModel.ts](../../apps/vscode-extension/src/review/reviewModel.ts) re-exports commons `StagedHunk`, `HunkDecision`, `rebaseAfterUndo`, `pendingHunks` and `isDecided`.
- `countLines` is now an alias of commons `countTextLines`.
- The whole-file fallback in `buildHunks` uses commons `wholeFileHunk`.
- `netKind`, `buildHunks` (the diff over `MAX_REVIEW_HUNKS`), `reviewKey` and `toReviewFile` stay in the harness. The `reviewKey` comment now notes it differs from commons `reviewKey(root, path)`.
- **Indexes and docs updated:** `CODEMAP.md` and `KEY_FILES.md` (reviewModel). No diagrams needed changes.

## Key decisions

- **`rebaseAfterUndo` defaults to `pendingOnly: true`**, which is the harness behaviour. Flex Chat would pass `false` (see commons Phase 6).

## Validation

See [5a](20261223_1955_commons-phase5a-checkpoints.md#validation-shared-by-5a5e). `review/reviewModel` and `reviewService` tests pass unchanged.

## Manual test

1. Have the agent make three separate edits to one file. Undo the middle hunk: the other two remain pending, and their line positions shift correctly.
2. Keep all hunks: the file leaves the review list.

## Remaining

- None for the harness. Flex Chat's text-based `netKind` and rename handling stay in Flex Chat.
