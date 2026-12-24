# NexaCommons Phase 7b: unified permission vocabulary in the harness

**Date:** 2026-12-23 20:52 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `c9e7a0c` (`@nexa-commons/sdk/permissions`).

Roadmap: [Shared-Services-Extraction-Roadmap.md](../../../nexa-commons/docs/2_ROADMAPS/Shared-Services-Extraction-Roadmap.md), Phase 7.

Related logs:

- Commons: `nexa-commons/docs/3_DEV_LOG/20261223_2052_phase7a-unified-permissions.md`.
- Flex Chat: `sri-vs-ext-dsh-local/docs/3_DEV_LOG/20261223_2052_unified-permission-vocabulary.md`.
- Previous: [Phase 5e](20261223_1955_commons-phase5e-storage-logging.md).

The user decided to unify the permission vocabulary across all apps. The `createAgent` migration stays in this repository's roadmap.

## What landed

- **Pin bump.** Both `@nexa-commons/sdk` pins (`apps/vscode-extension/package.json` and `packages/runtime/package.json`) moved from `29da8a9` to `c9e7a0cff07bcea513e04539a6e4e698f8f3dd7c`. Reason: adopt the new `permissions` subpath. `pnpm-lock.yaml` was refreshed.
- [permissions.ts](../../packages/runtime/src/permissions.ts) now wraps commons:
  - It offers six of the eight unified presets: `read-only`, `ask-everything`, `ask-tools`, `auto-edit`, `session-unrestricted` and `unrestricted`.
  - Labels come from commons. The harness keeps its own descriptions.
  - `HARNESS_PERMISSION_FLOOR` denies `network` and `outside-workspace`, because neither has an enforced tool boundary here.
  - `permissionPolicy` applies the floor and maps `propose` to `ask`, because the harness has no review-before-apply path.
  - `effectivePermissionPolicy` replaces `stricterPreset`. `PERMISSION_PRESET_STRICTNESS` is removed.
  - `decidePermission` accepts a preset or a policy.
- **Legacy ids migrate on read.** The two ids that were renamed (`ask-always` → `ask-everything` and `autonomous` → `unrestricted`, which is now labelled **Unrestricted** instead of "Fully autonomous") are converted wherever they are read:
  - [configuration.ts](../../packages/runtime/src/configuration.ts): `defaultPermissionPreset` and `permissionPresets` are parsed through `z.preprocess(migratePermissionPreset)`, so existing publisher and user files still validate.
  - `chatHost.ts`: the stored global-state default already passes through `migratePermissionPreset`.
- [agentExecutor.ts](../../apps/vscode-extension/src/agentExecutor.ts):
  - `#effectivePolicy()` combines the turn snapshot and the live preset cell by cell.
  - `#denyingPreset(op)` names the preset that denied an operation in the deny message.
- [App.tsx](../../apps/webview/src/App.tsx): the unsandboxed-command warning checks `unrestricted`.
- **Indexes and docs updated:** `CODEMAP.md` (permissions symbols and `AgentToolHost` private methods), `KEY_FILES.md`, `README.md` (preset table, migration note), `AGENTS.md` (Permissions bullet), roadmap "Shared services" status and Agent-policy row, deferred inventory (commons status; `createAgent` confirmation). Diagrams: none needed.

## Key decisions

- **One canonical matrix, in commons.** Presets are merged only where behaviour already matched:
  - The harness `ask-always` became `ask-everything`; the harness floor covers the only difference (network).
  - `autonomous` became `unrestricted`; the floor keeps network and outside-workspace denied.
- **Distinct presets stay distinct.** `ask-tools` differs from Flex Chat's `workspace-safe`, and `auto-edit` differs from `workspace-auto`. Merging either pair would silently change one app's behaviour.
- **Strictness is compared cell by cell.** The old rank ordering could not compare presets such as read-only and ask-everything, because each is stricter on some operations. A preset change during a turn now yields the stricter decision for every operation. For example, read-only combined with ask-everything gives reads `ask` and writes `deny`.
- **No behaviour change for a single preset.** Every cell of the six harness presets equals the previous table under the floor. The commons parity test pins this.

## Validation

- `pnpm typecheck`: passed.
- `pnpm lint`: passed.
- `pnpm build`: passed.
- `pnpm test`: passed.
  - Runtime: 70 tests, including a new cell-wise strictness test and a legacy-migration test.
  - Extension: 74 tests.
  - Webview: 13 tests.
  - The extension tests resolve `@nexa-harness/runtime` through `dist`, so the runtime must be built before they run.
- `configuration.test.ts`: a new case parses legacy `autonomous` and `ask-always` from settings.
- `pnpm exec playwright test e2e/agent.spec.ts` (apps/webview): 1 passed. It checks the permission dropdown with the unified ids.
- `pnpm exec prettier --check --end-of-line auto` on the changed files: passed.

## Manual test steps

1. In a user settings file, set `agent.defaultPermissionPreset` to `"autonomous"`, then reload. Agent mode must show **Unrestricted** selected, with the unsandboxed warning.
2. Choose **Ask every time**. Reads and writes must ask, and network must stay blocked.
3. Start an Agent turn in **Read-only**. While it is running, switch to **Ask every time**. Reads must ask, and writes must still be denied.

## Remaining

- The commons `AgentConfigResolver` still clamps by rank. That affects Flex Chat only and is tracked in commons `docs/DEFERRED/README.md`.
- Workspace-level grants and command sandboxing remain open, unchanged.
