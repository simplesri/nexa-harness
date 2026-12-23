# Phases 6–8: MCP connections, context, budgets, execution tree and local memory

**Date:** 2026-12-23 12:40 EST · **Branch:** `mcp-visibilty-memory` (on top of `669a185`, the Phase 6 configuration/skills checkpoint)

None of Phases 6, 7 or 8 is closed. This slice delivers the core of each phase; the open items are listed at the end.

## What landed

### Configuration (all phases)

- New runtime module `packages/runtime/src/harnessSettings.ts` defines the preference fields for the publisher-tunable sections `context`, `budget`, `memory` and `mcp`. Each field has a range, a default, a label and a description.
  - The fields are merged into the existing strict publisher/user schemas in `configuration.ts`.
  - `resolveHarnessSettings` resolves the effective values in the existing configuration service, so there is still one source of truth. A user value overrides the publisher, which overrides the default.
- `memory.enabled` is a user-zone consent only. The publisher can only set `memory.available: false`.
- `ConfigurationService.savePreference` writes or removes exactly one user key, then reloads. The host revalidates the range.
- The Settings screen gains Flex Chat-style sections: **Context**, **Budgets**, **MCP servers**, **Skills** and **Memory** (`apps/webview/src/HarnessSettings.tsx`).
  - Each value shows a Default, Publisher or Your-setting badge, has **Reset**, and is checked in the field.
  - The sections are searchable with the existing settings search.

### Phase 6: MCP, context transparency and compaction

- `apps/vscode-extension/src/mcpManager.ts` connects enabled servers through the NexaCommons `McpClient` (Streamable HTTP), only after per-endpoint consent.
  - Consent is stored in globalState `nexa.mcp.consent.v1` and bound to the endpoint, so a changed endpoint asks again. Revoking consent disconnects.
  - Status covers needs-consent, connecting, connected (with tool count) and failed (with a static reason and **Reconnect**). It shows the origin only, never the full URL.
- Agent tools:
  - `mcp_search_tools` is a read operation with bounded results.
  - `mcp_call_tool` is the new `mcp` permission operation. Its arguments are validated against the tool's input schema, it uses the `mcp.callTimeoutSeconds` timeout, its results are bounded, and it counts against the tool-call budget.
  - Both are offered only when a consented, connected server exists.
- Permission presets for `mcp`: deny in Read-only; ask in Ask every time, Ask to run tools and Auto-edit; allow in the two unrestricted presets. Network stays denied.
- `packages/runtime/src/compaction.ts` handles summarization.
  - The selected model summarizes older messages and keeps `context.keepRecentMessages` verbatim.
  - Summaries are stored in the SQLite schema v6 `session_compactions` table. History is not rewritten.
  - Manual **Compact** sits in the model strip. Automatic compaction runs before a turn at `context.compactThresholdPercent`, only when the model's context window is known.
  - Compaction never runs during a turn. Failure leaves the conversation unchanged and is reported.
  - Its usage is recorded (`context.compacted`) and counted in the chat total.
- The context strip shows `~N context (est.) · P%`. It is a character-based estimate and is labelled as one.

### Phase 7: resource governor and execution tree

- `packages/runtime/src/budget.ts` adds `ResourceGovernor`.
  - A per-chat parent budget is shared with a per-turn child. It covers time, tool calls and provider-reported tokens.
  - Tool-call reservation is all-or-nothing across the chain, so concurrent reservations cannot exceed the limit.
  - Usage that a provider does not report is counted separately. Cost is reported as unknown (`costKnown: false`), never as zero.
  - When a budget is exhausted, the governor emits `budget.exhausted` and stops the turn with a `budget` stop reason.
- Diagnostics now opens on the **Execution** tab.
  - It shows an accessible `role="tree"` of the newest 30 runs, with parent/child operations built from the existing authoritative run-event projection (`apps/webview/src/executionTree.ts`). Depth is capped at 32 and cycles are guarded.
  - Each node shows status, duration and error code.
  - No second runtime or event store was added.

### Phase 8: local memory

- `apps/vscode-extension/src/memoryService.ts` wraps the NexaCommons `FileMemoryProvider`.
  - Project memory is stored in `<project>\.nexa\data\memory`, for trusted roots only.
  - User memory is stored in extension global storage.
  - Nothing is uploaded.
- Memory is off by default.
  - With memory on, Agent gets `memory_recall`, a read operation. Each result cites its ID, scope, category, source and date.
  - Agent also gets `memory_remember`, the new `memory` operation. It rejects content that looks like a credential.
  - Turning memory off stops recall and saving immediately.
- Settings lists, edits, pins, deletes and clears memories per scope. Clearing needs a second confirmation.
- Unpinned records older than `memory.retentionDays` are purged.

## Key decisions

- **MCP over a redirect-following transport.** The NexaCommons HTTP transport hard-codes `redirect: "follow"` and accepts no custom fetch.
  - I wired it anyway, because nothing connects without explicit per-endpoint user consent.
  - The README discloses the limitation and tells users to allow only trusted endpoints.
  - Proper refusal needs a NexaCommons change, which I did not make in this repo's scope.
- **No auth headers or stdio servers.** Configuration must not contain secrets or launch commands. SecretStorage-backed headers need a design first.
- **Compaction is a prompt-side summary, not a history rewrite.** It keeps History, export and search truthful, and makes compaction reversible.
- **Only provider-reported tokens are counted.** Estimates are shown in the UI but never charged against budgets.
- **Publisher defaults were not published.** The publisher schema is strict, and older extension builds would reject the new sections. `publisher-config-mgmt` was intentionally left unchanged.

## Validation

Run from the repository root on Windows:

| Command                                                         | Result                                                                    |
| --------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `pnpm typecheck`                                                | pass                                                                      |
| `pnpm build`                                                    | pass                                                                      |
| `pnpm test`                                                     | runtime 65 tests / 10 files; extension 72 / 16; webview 13 / 4 — all pass |
| `pnpm lint`                                                     | pass                                                                      |
| `pnpm test:e2e`                                                 | Playwright 17 / 17 pass, including the new `e2e/harness.spec.ts`          |
| `pnpm exec prettier --check --end-of-line auto <changed files>` | pass                                                                      |
| `git diff --check`                                              | clean                                                                     |

New focused coverage:

- runtime `harness.test.ts`: preference resolution and the governor.
- extension `harnessServices.test.ts`: MCP consent and memory.
- webview `executionTree.test.ts`: the execution tree.
- Playwright `harness.spec.ts`: provenance and reset, MCP consent, and two-step memory clear.

Updated specs: `diagnostics.spec.ts` (now checks the Execution tab) and `history.spec.ts`.

**Not tested:** F5 in the Extension Development Host, live MCP servers, and live provider compaction, recall or tool calling. These need explicit consent and cost disclosure.

## Manual test steps (F5)

1. **Settings sections.**
   1. Open **Settings** and check that Context, Budgets, MCP servers, Skills and Memory appear and are searchable.
   2. Change **Tool calls per turn**, check the **Your setting** badge, then **Reset**.
   3. Enter 0 and check that the field rejects it.
2. **MCP server.**
   1. Add an `mcpServers` entry (HTTPS, or `http://127.0.0.1`) to `user\settings.json` and enable it.
   2. Check that it shows **Allow connection** and that nothing connects before you allow it.
   3. Allow it and check that the tool count appears.
   4. In Agent mode, ask for a task that uses the server's tool. The call should ask for approval under **Ask to run tools**.
   5. Revoke permission and check that the server disconnects.
3. **Compaction.**
   1. In a long chat with a model that declares `contextWindowTokens`, click **Compact**.
   2. Check that the strip notes that earlier messages were summarized, that History still shows every message, and that the chat token total rose.
4. **Budget.**
   1. Set **Tool calls per turn** to 1 and give a task that needs several tool calls.
   2. Check that the turn stops with a budget reason, and that Diagnostics → Events shows `budget.exhausted`.
5. **Execution.** Open Diagnostics and check that **Execution** shows the turn tree with model and tool operations and their durations.
6. **Memory.**
   1. Turn on **Use local memory** and ask Agent to remember a project fact, then approve it.
   2. Start a new chat and ask about the fact. Recall should cite the memory ID.
   3. Edit, pin and delete the record in Settings, then clear the project memory (two steps).
   4. Check `<project>\.nexa\data\memory`.

## Remaining work

- **Phase 6:**
  - MCP redirect refusal, which needs NexaCommons.
  - SecretStorage-backed auth headers, and stdio servers.
  - Skill health/status, and separate skill-script authorization.
  - Publisher `app-config.json` defaults for the new sections, after a release that understands them.
  - Provider-native token counts.
  - F5 and live verification.
- **Phase 7:**
  - React Flow graphs, once graph or multi-agent runs exist.
  - LangGraph `createAgent` migration and checkpoint recovery.
  - Versioned artifacts, concurrency limits, and cost pricing.
  - Restart and reconnect tests for the execution projection.
- **Phase 8:**
  - Knowledge ingestion, retrieval and citations.
  - SQLite/LangGraph store.
  - Mem0 OSS and hosted Mem0, with separate cloud consent.
  - Recall modes beyond on-demand, and memory export or revision UI.
