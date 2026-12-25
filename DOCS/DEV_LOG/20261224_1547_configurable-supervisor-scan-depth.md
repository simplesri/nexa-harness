# Configurable Supervisor scan depth and tunable-limit audit

2026-12-24 15:47 EST (UTC-05:00)

Follow-up to the [agent step limit log](20261224_1535_configurable-agent-step-limit.md).
That log listed the Supervisor's history-scan depth and Flex Chat's history
archive size and age as unmigrated. This slice moves both into configuration and
records the audit result for the remaining exported constants.

## What landed

- **New preference `supervisor.syncSessions`** (integer 10–2000, default 200) in
  a new `supervisor` section of the harness preference engine
  (`packages/runtime/src/harnessSettings.ts`). It has publisher and user zone
  schemas, a source-attributed view and validated single-key writes, like the
  other harness preferences. `DEFAULT_SUPERVISOR_SYNC_SESSIONS` is the default.
- **Supervisor wiring.** `SupervisorOptions.syncSessions` is an optional getter
  that `#projectSessions()` reads on each report or re-score. `chatHost.ts`
  supplies the current effective snapshot value, or `undefined` before
  configuration is ready. The exported `SUPERVISOR_SYNC_SESSIONS` constant is
  now the private fallback `DEFAULT_SYNC_SESSIONS`, which has no external users.
- **Config tab.** A new **Supervisor** section with **Conversations scanned per
  report** shows its source (Default, Publisher or Your setting), validates the
  range and supports Reset.
- **Publisher template.** `apps/nexa-harness/templates/app-config/app-config.json`
  now has `"supervisor": { "syncSessions": 200 }`, and the README documents it.
- **Flex Chat** (cross-repository): the history rollover size and archive age
  now come from `app-config` → `history` and the user zone. See the
  [Flex Chat log](../../../../ws_my_apps/sri-vs-ext-dsh-local/docs/3_DEV_LOG/20261224_1547_configurable-history-rollover.md)
  and the
  [publisher log](../../../publisher-config-mgmt/docs/20261224_1547_supervisor-and-history-limits.md).

## Audit of remaining exported constants (all three repositories)

These are now configurable:

- `budget.maxAgentSteps` (previous slice).
- `supervisor.syncSessions` (this slice).
- Flex Chat `history.maxCurrentDbMegabytes` and `history.archiveMinAgeDays`
  (this slice).

These were already configurable: Nexa `mcp.callTimeoutSeconds` and the other
budget, context and memory preferences; Flex Chat `mcp.maxToolsPerServer`, the
`governor` turn limits, attachment ceilings and memory bootstrap.

The rest stay in code, by category:

- **Schema and protocol.** Schema versions, protocol and bridge message bounds,
  parser limits, and event and log field allowlists. These are protocol or
  safety invariants, which the repository rules keep in code.
- **Safety and size ceilings.** File, tool-output, memory-content and
  attachment hard caps that configuration may only tighten up to. Examples are
  `MAX_MCP_TOOLS_PER_SERVER` and the new history bounds.
- **Internal mechanics.** Flex Chat outbound-queue sizing, staleness and health
  sample rates, maintenance lock timeouts, and open-archive handle counts. These
  are not user-meaningful.
- **NexaCommons operational defaults.** Examples are `MCP_HANDSHAKE_TIMEOUT_MS`,
  `COMMAND_TIMEOUT_MS` and `DEFAULT_CHAT_TIMEOUT_MS`. These are library
  defaults that callers override through options. Commons does not own an
  application's publisher or user configuration, so each application exposes
  them only when needed.

## Decisions

- The Nexa preference applies on the next Supervisor report or re-score, with no
  reload, because it is read per sync.
- Flex Chat has publisher and user zones but no Config-tab control yet. Flex
  Chat Config sections exchange strict `@nexa-commons/sdk` protocol messages,
  for example `config.mcp.set` and `resourceViewModelSchema`. A history section
  needs a new commons message and view schema, then a commons commit and push,
  then a Flex Chat dependency update. Commit and push were not authorized, so
  this is recorded as open work rather than simulated.

## Validation

- `pnpm --filter @nexa-harness/runtime build`: passed.
- `pnpm typecheck`: passed (runtime, webview and extension).
- `vitest run src/harness.test.ts` in runtime: 10 passed. Covers default,
  publisher, user and out-of-range rejection.
- `vitest run src/supervisorAudit.test.ts src/configurationService.test.ts` in
  the extension: 12 passed. Covers the limit passed to `sessionIds` (200, then
  37 after a change) and publisher 400 → user 60 → Reset back to 400.
- `playwright test e2e/harness.spec.ts -g "Config"` in the webview: 2 passed.
  These are **Agent step limit** and **Supervisor scan depth**; the second
  checks that the field shows 400 and that 60 posts `config.preference.set`.
- ESLint on the changed files: clean. `prettier --check --end-of-line auto` on
  the changed files: clean.
- Publisher template parsed with the built runtime `publisherConfigSchema`:
  valid. `node apps/nexa-harness/publish.mjs --check`: OK, 18 files. Nothing was
  published live; older extensions with a strict schema would reject the new
  `supervisor` block.

## Manual test

1. Open **Config** and search for "Supervisor". The **Conversations scanned per
   report** field shows 200 from Default, or the publisher value after a
   compatible sync.
2. Set it to 10, then run **Nexa: Supervisor: Re-score History** or **Nexa:
   Supervisor: Export Report**. Only the 10 newest conversations are synced, so
   a project with more history adds fewer turns.
3. Select **Reset** and confirm the source badge returns to Default or
   Publisher.

## Remaining work

- Flex Chat Config-tab control for `history`. It is blocked on a NexaCommons
  protocol release, as described in Decisions.
- Publish both templates live once the extension builds that recognise the new
  keys are released.

Updated `README.md`, `KEY_FILES.md`, `CODEMAP.md` and the Phase 7 roadmap entry.
No diagram changes.
