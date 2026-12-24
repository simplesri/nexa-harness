# NexaCommons extraction Phase 3: workspace containment, process runner and approvals from commons

**Date:** 2026-12-23 19:00 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `20bfa6d` (`@nexa-commons/sdk/workspace`, `@nexa-commons/sdk/approvals`).

Roadmap: [Shared-Services-Extraction-Roadmap.md](../../../nexa-commons/docs/2_ROADMAPS/Shared-Services-Extraction-Roadmap.md), Phase 3. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_1858_phase3-workspace-approvals.md`. Previous: [Phase 2](20261223_1900_commons-phase2-execution-events.md).

## What landed

- [agentTools.ts](../../apps/vscode-extension/src/agentTools.ts) resolves paths with commons `resolveContainedPath`, using `linkPolicy: "contained"` and the harness `PROTECTED_SEGMENTS`. Harness messages are preserved through `RESOLVE_MESSAGES`.
- [workspaceFiles.ts](../../apps/vscode-extension/src/workspaceFiles.ts) and [workspaceLinks.ts](../../apps/vscode-extension/src/workspaceLinks.ts) use `isPathContained` and `isSafeWindowsFileName`.
- [commandRunner.ts](../../apps/vscode-extension/src/commandRunner.ts) re-exports the commons process runner (timeout, bounded output, Windows process-tree kill). It keeps the harness `NEXA_DEV_` environment scrub.
- [approvals.ts](../../apps/vscode-extension/src/approvals.ts) re-exports the commons `ApprovalBroker`: one-shot and run-bound; silence never approves, and the end of a run expires pending approvals.
- [agentTools.test.ts](../../apps/vscode-extension/src/agentTools.test.ts) has a new case: a junction that points inside the project is allowed and reports its real path.
- **Indexes:** `KEY_FILES.md` and `CODEMAP.md` entries for these five files now name the commons implementation.

## Key decisions

- The commons link policy defaults to `reject`. The harness opts into `contained`, which keeps its existing behaviour; links that escape the project are still refused.
- Product policy stays in the harness: protected segments, allowed extensions, reserved names, messages and environment prefixes.

## Validation

- `pnpm --filter @nexa-harness/vscode-extension test`: 74/74. The path, approval and command tests are unchanged and pass; the new junction case also passes.
- `pnpm typecheck`, `pnpm lint` and `pnpm build`: pass. The extension bundle load check passed.
- `prettier --check --end-of-line auto <changed files>`: pass.

**Incident:**

- **What happened:** a temporary overlay of the unpushed commons build into the harness's `node_modules` overwrote pnpm-store files. Those files are hardlinked into Flex Chat's `node_modules`.
- **Fix:** both affected files (`package.json`, `dist/storage/index.js`) were restored byte-for-byte from `37a3ccd` and their hashes verified.
- **Rule:** never overwrite files inside `node_modules\.pnpm`; bump the pin and reinstall instead. This is now in the commons cross-repo change guide.

## Manual test

1. In Agent mode, ask the agent to read `..\outside.txt`. It is refused as outside the project.
2. Read a file through a junction that points inside the project. It is allowed and reports the real path.
3. Ask the agent to edit `.git\config` or `.env`. It is refused as protected.
4. Run an approved command that exceeds the timeout, or cancel it. The process tree is killed.
5. Approve one tool request and deny another. Then end a run with an approval still pending. It expires and is not approved.

## Remaining

- **Commons Phase 4:** a pure context and budget planner.
- **Commons Phase 5:** additive merges (create-only writes, byte-safe checkpoints, storage and log-file helpers).
- **Commons Phase 6:** Flex Chat and Agent Nexus adoption.
- **Deferred:** permission vocabulary unification needs a product decision.
- **Later:** Agent Nexus will replace its harness with this runtime.
