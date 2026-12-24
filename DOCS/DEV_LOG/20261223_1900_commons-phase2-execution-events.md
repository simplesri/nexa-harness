# NexaCommons extraction Phase 2: execution events from commons

**Date:** 2026-12-23 19:00 EST. **Branch:** `mcp-visibilty-memory` (uncommitted). **NexaCommons:** `20bfa6d` (`@nexa-commons/sdk/execution-events` and `/execution-events/instrumentation`).

Roadmap: [Shared-Services-Extraction-Roadmap.md](../../../nexa-commons/docs/2_ROADMAPS/Shared-Services-Extraction-Roadmap.md), Phase 2. Commons log: `nexa-commons/docs/3_DEV_LOG/20261223_1858_phase2-execution-events.md`. Previous: [Phase 1](20261223_1900_commons-phase1-reuse-existing-apis.md).

## What landed

- [events.ts](../../packages/runtime/src/observability/events.ts) defines the harness `EVENT_CATALOG` with commons `defineEventCatalog`. The harness still owns its operation families, harness-only standalone events, payload keys, log fields, health schemas and webview codes.
- The following are now thin wrappers that bind the harness catalog:
  - [collector.ts](../../packages/runtime/src/observability/collector.ts);
  - [projection.ts](../../packages/runtime/src/observability/projection.ts);
  - [instrumentation.ts](../../packages/runtime/src/observability/instrumentation.ts) (Node-only).
- Commons now supplies the core standalone events (`operation.progress/waiting/resumed/skipped/linked`, `observability.gap`).
- The import surfaces used by the extension host and the webview are unchanged.
- **Pins:** `packages/runtime` gained the `@nexa-commons/sdk` dependency. Both it and `apps/vscode-extension` pin `20bfa6d31025c3539725a92f350dd2756d609984`; `pnpm-lock.yaml` is updated.
- **Indexes:** `KEY_FILES.md` (observability entries) and `CODEMAP.md` (runtime observability section) now point to the commons implementation.

## Key decisions

- The browser-safe entry (`execution-events`) imports only `zod`; `AsyncLocalStorage` lives in the separate Node subpath. This keeps the webview bundle free of Node built-ins.
- The event envelope `schemaVersion` stays at 1, so existing stored events still read.

## Validation

- `pnpm --filter @nexa-harness/runtime test`: 69/69, with the collector, projection and instrumentation tests unchanged.
- `pnpm --filter @nexa-harness/webview test`: 13/13.
- `pnpm typecheck`, `pnpm lint` and `pnpm build`: pass.
- The built `apps/vscode-extension/media/app.js` contains the commons catalog (`observability.gap`) and no `async_hooks` or `node:crypto`.

## Manual test

1. Start a chat turn and open Diagnostics → **Events** and **Execution**.
2. Operations should progress and complete as before, with no gap warnings in a normal run.

## Remaining

None for this phase. No diagram was affected; the Visual Execution Watcher design still consumes the same events.
