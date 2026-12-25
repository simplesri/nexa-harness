# Configurable agent step limit

2026-12-24 15:35 EST (UTC-05:00)

Agent chat and Project Knowledge Discovery use the `budget.maxAgentSteps` value
from their run's settings snapshot. The validated range is 1–200 model rounds;
the fallback remains 24. The publisher supplies the recommendation and the
active project's override wins. Time, tool-call and token budgets are unchanged.

## Cross-repository audit

Reviewed exported runtime limits in Nexa Harness, Flex Chat and NexaCommons.
The comparable Flex Chat limit is already wired: the publisher's
`governor.askAfterSteps` flows into Config's Turn Limits section; the
`policy.maxSteps` safety clamp only tightens it. It prompts before continuing
rather than stopping outright. NexaCommons has no app agent-loop step cap; it
provides budget and preference mechanics, and shared operational defaults such
as command timeouts are already overridable through caller options.

Schema versions, parser and bridge bounds, file and tool-output ceilings, and
data-protection limits remain code-owned. Separate operational candidates not
migrated in this slice include Nexa Harness's Supervisor history-scan depth,
Flex Chat's global shell timeout default (already overridable per command),
Flex Chat's history archive size/age, and app-level wiring for shared MCP
handshake timeouts. These change different runtime boundaries and need their
own range, lifecycle and performance checks.

## Verification

- `pnpm --filter @nexa-harness/runtime build` and `pnpm typecheck` passed.
- Focused Vitest coverage for `agent.test.ts`, `harness.test.ts`, and
  `configurationService.test.ts`: 29 passed. Covers actual stop at step 27,
  publisher precedence, persisted override, invalid-value rejection and reset.
- `pnpm --filter @nexa-harness/webview test:e2e e2e/harness.spec.ts -g 'Agent step limit'`:
  1 passed. Focused ESLint and `git diff --check` passed. Prettier found
  unrelated pre-existing differences in three files; new hunks were not
  among them.
- Publisher `node apps\nexa-harness\publish.mjs --check` passed (18 manifest
  files, 4 signed script files verified). See the
  [publisher log](../../../publisher-config-mgmt/docs/20261224_1535_nexa-agent-step-limit.md).
  No live publish or live sync: older strict schemas may reject the new key.

Manual check: open **Config > Budgets > Agent steps per turn**, set 1, then
start a new discovery run that uses tools. Expect an agent-step-limit warning
after one model round; Reset restores the publisher/default value. After a
compatible publisher release, use Config sync to verify the publisher source.

Updated `KEY_FILES.md`, `CODEMAP.md`, `README.md`, and the Phase 7 roadmap.
No diagram changes.
