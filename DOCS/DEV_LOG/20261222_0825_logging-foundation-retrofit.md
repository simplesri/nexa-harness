# Logging foundation retrofit

**Recorded:** December 22, 2026, 08:25 EST  
**Status:** Existing code retrofitted; the full logging-design foundation is not yet closed.

## What landed

- Made logging a required part of every roadmap phase and documented the separate logging-foundation and execution-watcher milestones.
- Replaced the extension's ad hoc diagnostic writer with scoped Pino records, the native VS Code log channel, and bounded, rotating JSONL. Trusted projects write datetime-prefixed files under `<selected-project-root>\.nexa\log`; no-folder or untrusted windows use the VS Code host log directory. Already-queued records retain their original destination during a project switch.
- Routed extension activation, commands, publisher sync, history, bridge and chat logs through a safe metadata boundary. Kept raw exceptions and third-party payloads out of diagnostic records. Command operations and run outcomes carry application-generated IDs; JSONL severity changes do not suppress SQLite execution records.
- Added live `nexa.logging.fileLevel` and bounded shutdown. Log sink failure does not block the project switch or chat. Per-writer rotation limits file count and size; there is no cross-launch pruning yet.

## Validation

- `pnpm lint`, `pnpm typecheck`, `pnpm test` (13 passed, including three logging tests), `pnpm build`, and `pnpm test:e2e` (one Chromium test with a stubbed host) passed.
- The production CommonJS extension entry loaded in Node with a stubbed `vscode` module. This did not exercise extension activation in VS Code or validate an installed VSIX.
- Windows logging tests verified datetime-prefixed project files, live thresholds on an existing logger, metadata-only output, rotation, project-switch routing and rejection of an escaping directory junction.

## Manual check

1. In a trusted workspace, press F5 and open a project in the Extension Development Host. Check its `.nexa\log` folder for a UTC datetime-prefixed `.jsonl` file and select **Nexa Harness** in the Output panel for native diagnostics.
2. Set `nexa.logging.fileLevel` to `debug`, run **Nexa: Open Chat**, and verify the command/view diagnostics appear in JSONL. Switch the file level back without reloading. The native output threshold and persisted execution records are independent.
3. If first-install publisher configuration is unavailable, exercise the configuration retry and inspect its diagnostic codes. Real provider tests remain opt-in.

## Remaining work before the logging foundation closes

Complete independent console and SQLite diagnostic sinks, module-level routing, cross-launch retention, sink health and worker isolation, the typed observer collector/journal, browser diagnostics, and the live inspector. Meet the design's real-host, packaged VSIX, failure and load gates before claiming readiness for the Visual Execution Watcher. The existing publisher configuration availability and live BYOK acceptance gates are unchanged.
