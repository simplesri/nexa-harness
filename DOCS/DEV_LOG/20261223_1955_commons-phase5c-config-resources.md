# NexaCommons extraction Phase 5c: configuration policy and contained reads from commons

**Date:** 2026-12-23 19:55 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `29da8a9` (`@nexa-commons/sdk/config/policy`, `@nexa-commons/sdk/resources`).

Roadmap: Shared-Services-Extraction-Roadmap.md, Phase 5c. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_2000_phase5c-config-resources.md`. Previous: [5b](20261223_1955_commons-phase5b-review-model.md). The pin bump and shared validation are recorded in [5a](20261223_1955_commons-phase5a-checkpoints.md).

## What landed

- **[configuration.ts](../../packages/runtime/src/configuration.ts):**
  - `safeEndpoint` is `safeEndpointSchema()`: HTTPS, or HTTP on loopback, with the same message.
  - `mergeResourceSettings` is commons `mergeZoneItems`.
  - `resolveRecommendedModels` uses `mergeCatalogZones`, keeping the per-provider filter.
- **[harnessSettings.ts](../../packages/runtime/src/harnessSettings.ts):**
  - The descriptor types, section schemas and the `describe`, `validate` and `apply` preference engine come from commons. The harness keeps its descriptors, bounds and the publisher-only `memory.available` field.
  - The internal `lookup` was removed.
- **[configurationService.ts](../../apps/vscode-extension/src/configurationService.ts):** `readSkill` uses commons `readContainedFile`, which handles redirect/reparse refusal, changed-file detection and the 24,000-byte cap. Failures still show the same user message.
- **Indexes and docs updated:** `CODEMAP.md` and `KEY_FILES.md` (`configuration.ts`, `harnessSettings.ts`, `configurationService.ts`). No diagrams needed changes.

## Key decisions

- **Browser-safe subpath.** The webview bundles `protocol.ts`, which imports these runtime files. The helpers are therefore imported from the browser-safe `@nexa-commons/sdk/config/policy` subpath, not the `./config` index (which pulls in `node:fs`). `pnpm build` confirms the webview bundle.
- **Shared `zod`.** Harness and commons resolve the same physical `zod@4.1.13`, so commons schemas can be embedded inside harness `z.object` shapes.

## Validation

See [5a](20261223_1955_commons-phase5a-checkpoints.md#validation-shared-by-5a5e). `configuration.test.ts` (unsafe endpoint, catalog merging) and the settings/preference tests pass unchanged.

## Manual test

1. In Settings → Context, set a preference out of bounds. It is rejected with the same bound message. Reset it, and the source returns to publisher/default.
2. Add a user MCP server with an `http://` non-loopback URL. Validation rejects it.
3. Open a skill. Its `SKILL.md` loads. Replace it with a junction to a file outside the configs root, and the read is refused.

## Remaining

- None for this slice.
