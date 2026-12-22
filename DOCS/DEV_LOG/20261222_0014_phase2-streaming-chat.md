# Phase 2 — Streaming chat and settings

**Recorded:** December 22, 2026, 00:14 EST  
**Status:** Local implementation and automated checks landed; live VS Code/provider acceptance remains for manual verification.

## What landed

- Added the shared sidebar/editor chat host with a validated versioned bridge, synchronized draft, streaming text and provider-exposed transient reasoning, cancellation, copy, model/provider settings and provider-reported token usage.
- Added SQLite session/message/run lifecycle storage with WAL, migration/integrity checks, corrupt-file recovery and atomic turn-start/completion transactions. Reasoning and credentials are excluded from messages, snapshots and logs.
- Added project-root selection, project/user storage scopes, structured per-project logs, safe endpoint/model discovery and an editor-area Settings panel.
- Added early metadata-only projection and deterministic `run-lifecycle.v1` evaluation seams. These are not a LangSmith exporter, Supervisor dashboard or full evaluation product.
- Added fake LangChain adapter, configuration, storage, project-scope and Playwright tests. Playwright uses a stubbed VS Code bridge; it does not claim to test the actual extension host.

## Validation

- `pnpm check` — passed Prettier, ESLint, all package typechecks, runtime tests (8 passed), extension tests (2 passed), and runtime/webview/extension production builds.
- `pnpm test:e2e` — passed, 1 Chromium Playwright test covering host event rendering, prompt sending and duplicate-sequence rejection.
- `pnpm --filter @nexa-harness/webview exec playwright install chromium` — completed successfully.
- No live provider request, Extension Development Host session or VSIX build was run.

## Manual test steps

1. Publish the `nexa-harness` publisher namespace, then press F5 to start the Extension Development Host.
2. Set a provider key, select a model, and complete a streamed turn. Verify reported token counts; stop another turn and observe cancellation.
3. Open the sidebar and **Nexa: Open Chat** center panel. Type in each view and verify the draft and live stream are shared.
4. Reopen/reload a view during a turn; verify it resumes from the current snapshot without duplicate deltas.
5. Open **Nexa: Open Settings**, change model/temperature/output limit, and verify changes apply to the next turn.
6. Inspect the SQLite database, output channel and project log to confirm reasoning and secrets are absent.

No live BYOK or VS Code host test has been run.

## Remaining work

- The publisher namespace currently returns HTTP 404, preventing clean-install and real-chat verification.
- Run the above manual checks with an explicitly chosen provider/key and disclose any provider cost.
- History/prompt-history screens, context compression, MCP, skills, execution modes, graph UI, Supervisor, full LangSmith/evaluation/Advisor work, memory (including Mem0), knowledge and voice remain scheduled for their roadmap phases and are not Phase 2 claims.
