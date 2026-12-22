# Logging foundation completion

**Recorded:** December 22, 2026, 08:56 EST  
**Status:** The logging-design Phase 1 foundation is implemented and passes automated validation. It still needs a manual VS Code host run, VSIX packaging and load/performance verification before it can be declared closed. This entry supersedes the sink and setting details in [the earlier retrofit log](20261222_0825_logging-foundation-retrofit.md); for example, `nexa.logging.fileLevel` was replaced.

## What landed

### Runtime contracts — `packages/runtime/src/observability`

These modules are independent of VS Code.

- Log levels, the strict `nexa.logging` schema and `parseLoggingConfig`. Partial per-sink objects merge over defaults; unknown keys fail.
- Per-sink and per-module routing (`acceptsRecord`) and an in-memory diagnostics override that lowers only the persistent sinks.
- Event registry, envelope, health and log-view schemas.
- Allowlisted event payload keys and log fields (`sanitizeLogFields`).
- Instrumentation with AsyncLocalStorage correlation.
- A sequenced `EventCollector` with a ring buffer, dedupe/conflict detection and gap reporting.
- A browser-safe execution projection.

### Extension host

- **Logging service (`logging.ts`)**
  - Scoped, Pino-serialized logging with independent sinks: console, native output, project JSONL and SQLite.
  - `harness.*` modules go to **Nexa Runtime**; everything else goes to **Nexa Extension**. Both channels follow VS Code's log level.
  - JSONL files are named `<UTC-datetime>-nexa-<writer-id>-<segment>.jsonl` and stored under `<selected-project-root>\.nexa\log`, or VS Code's host log directory when no trusted project is available.
  - Rotation by size, with age/count pruning that never touches the active file or non-Nexa files.
  - Junctions and symlinks that escape the root are rejected, and the sink degrades.
  - Queued records stay with the project that was selected when they were emitted.
- **SQLite store (`databaseSink.ts` and `observabilityWorker.ts`)**
  - `observability.sqlite` is written by a worker thread, so synchronous `node:sqlite` never runs on the extension host thread.
  - Bounded batched queue, backoff, retention, keyset log queries, health and drop counters, and a bounded shutdown drain.
  - Bundled as `dist/observability-worker.cjs`.
- **Composition and settings**
  - `observability.ts` composes the collector, instrumentation, logging and SQLite sink, and re-validates database rows on read.
  - Settings `nexa.logging.level/modules/sinks/retentionDays` and `nexa.events.persist/retentionDays` apply live.
- **Chat and webview instrumentation (`chatHost.ts`)**
  - Each turn is a `run` operation with a nested `llm.request` operation (chunk and token counts), plus `model.selected`, `config.reloaded` and webview connect/disconnect/rejected events.
  - Per-view observer streaming: snapshot, 250 ms/500-event batches, gap reset and periodic health.
  - Webview diagnostics are rate-limited to 20 per 10 seconds per view, with severity assigned by the host.
- **Commands**
  - **Nexa: Show Diagnostics**, **Show Extension Logs**, **Show Runtime Logs** and **Open Logs Folder**.
  - **Set Diagnostics Level (Temporary)** and **Reset Diagnostics Level**.

### Webview

- A Diagnostics screen shows sink health, operation counts, event filters, event metadata detail and paged log search.
- An `ErrorBoundary` plus window error/rejection reporting send static codes only.
- Invalid host messages are reported as `webview.bridge.invalid`.

### Tooling

- ESLint `no-console: error` applies to all non-test source.
- `.prettierignore` now excludes the user-authored `DOCS/DESIGN/**` documents. It previously referred to the architecture document's old path.

## Key decisions

- **Logging never gates events.** Execution events, usage and run records are never sampled or filtered by log level. The diagnostics override changes only the file and SQLite thresholds, for this session.
- **SQLite in a worker.** A worker thread is used instead of the host thread. The worker imports only `node:` modules so it can be bundled and loaded directly by tests.
- **Keyset paging by `(time, logId)`.** Paging is stable and non-overlapping. Records written in the same millisecond page in `logId` order rather than emission order; this is tracked as remaining work.
- **Graceful degradation.** Sink failures surface as health state and degraded events and never block chat. File-sink failures warn once on the Extension channel and are not recursively logged.

## Validation (December 22, 2026)

- `pnpm check` passed. It runs format check, ESLint, typecheck, tests and build:
  - runtime: 21 tests in 4 files;
  - extension: 9 tests in 4 files;
  - the webview package has no Vitest files;
  - the webview bundle, extension bundle and worker bundle all built.
- `pnpm test:e2e` passed both Chromium tests: the existing chat smoke test and the new `e2e/diagnostics.spec.ts`. The diagnostics test covers the subscribe handshake, snapshot rendering, event detail payload, the Logs tab query and result rendering.
- `npx vitest run` in `apps/vscode-extension` passed three consecutive times. This checked stability of the real-worker SQLite test after adding Windows cleanup retries.
- Extension tests cover:
  - canary exclusion from file and output sinks, including nested and non-allowlisted keys;
  - invalid module and code replacement;
  - per-sink thresholds and the runtime/extension channel split;
  - the override lifecycle and project-switch routing;
  - pruning by age and count;
  - junction escape: the sink degrades and nothing is written outside the project;
  - SQLite keyset paging with module, run and level filters;
  - `runId`/`operationId`/`sessionId` correlation from instrumentation;
  - persisted `run.started`/`run.completed` events;
  - the canary is absent from every file in `.nexa\log`;
  - a lost worker produces a degraded sink and an unavailable query while output logging continues.
- Bundled-worker smoke check: `apps/vscode-extension/dist/observability-worker.cjs` was run in a Node worker and returned `ok` for open, write, query (returning the row) and close.
- Bundle load check: `dist/extension.cjs` loaded in Node with a stubbed `vscode` module and exported `activate` and `deactivate`. This does **not** exercise activation inside VS Code.

## Manual test steps

1. Press **F5** with a trusted project open. Confirm the `.nexa\log` folder contains a UTC datetime-prefixed `.jsonl` file and `observability.sqlite`.
2. In the Output panel, check **Nexa Extension** and **Nexa Runtime**. Change VS Code's log level for each channel and confirm the output follows it.
3. Run **Nexa: Show Diagnostics**. Confirm the health line reports logs "in project .nexa\log" and that connect events appear. If chat is available, send a turn and confirm `run.*`, `llm.request.*` and `model.selected` events appear with metadata detail.
4. On the Logs tab, filter by level and module prefix, and use **Load older**.
5. Run **Nexa: Set Diagnostics Level (Temporary)** with `trace`. Confirm the JSONL file gains debug/trace records, then run **Reset Diagnostics Level**.
6. Run **Nexa: Open Logs Folder**, then confirm that no prompt text, response text or API key appears in any file under `.nexa\log`.

## Remaining work

- **Manual host and packaging checks**
  - Run the manual steps above in a real Extension Development Host.
  - Verify that a packaged VSIX includes and loads `dist/observability-worker.cjs` (VSIX build not authorized in this change).
- **Live chat**
  - Chat instrumentation has only been exercised with fake providers.
  - Clean-install chat remains blocked by the publisher endpoint returning 404 for `nexa-harness/version.txt`.
- **Design acceptance gates**
  - The design's load/performance targets have not been benchmarked.
- **Not yet implemented**
  - LangChain/LangGraph callback adapters for framework-level spans.
  - Explicit suppression of ambient LangSmith environment tracing in `@langchain/core`.
  - Emission-order tie-breaking for same-millisecond logs.
  - Applying `events.ringBufferRecords` changes without a reload.
- **Inspector limitations**
  - The inspector snapshot is capped at 1,000 events, so longer sessions show "History is partial".
  - The visual execution watcher waits for its readiness gate.
