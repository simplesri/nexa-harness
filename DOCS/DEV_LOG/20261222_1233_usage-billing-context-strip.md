# Usage, DeepSeek billing and context strip

Date: 2026-12-22 12:33 EST (-05:00)

## What landed

The chat model strip now shows these items after **Change**, separated by `|`:

1. **DeepSeek billing** (DeepSeek provider only)
   - Shows `Peak · off-peak in 2h 45m` or `Off-peak · peak in 37h`.
   - It is highlighted during peak and refreshed on every wall-clock minute.
   - The tooltip shows the peak windows in local time.
   - Ported from Flex Chat's `deepseek-billing.ts`, with these improvements:
     - The local window conversion now uses today's date, so it is correct during daylight saving time. Flex Chat used a fixed January date, which was off by an hour in summer.
     - The output is structured (`peak` and `nextChangeAt`).
     - Countdowns round up.
     - The tooltip discloses that off-peak is half price and that Chinese public-holiday off-peak is not modelled.
   - The schedule was checked against current DeepSeek pricing references: 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday.
2. **Conversation tokens**
   - Provider-reported input + output, summed across all turns, including cancelled and failed ones, plus usage already reported by the in-flight turn.
   - The tooltip gives the input/output breakdown.
   - Turns that reported no usage are counted rather than estimated, and the label then gets a `≥` prefix.
3. **Context (the "compression" indicator)**
   - Occupancy is the last _completed_ request's input + output, which is roughly what the next turn re-sends. It is shown as `ctx 86% of 1M` with a meter, warned at 80% or more.
   - When the model catalog does not declare a window, it shows `ctx 860K`.
   - The tooltip separates occupancy from spend, names the measuring model if it differs from the current one, and states that automatic compression (compaction) is not available until roadmap Phase 6.

Supporting changes:

- **Runtime catalog and protocol**
  - The catalog gains an optional `contextWindowTokens` (integer, 1,024–100,000,000) in `recommendedModelsSchema`, which passes through `resolveRecommendedModels` and `config.state`.
  - New host event `session.usage` (`sessionUsageSchema`/`SessionUsage`).
- **Extension host**
  - `run.cancelled` and `run.failed` events now persist the tokens the provider reported, so aborted spend is not lost.
  - `SessionStore.sessionUsage` totals the durable run events.
  - `ChatHost` sends `session.usage` after every snapshot (open, new or restore) and when every turn ends: finished, cancelled or failed.
  - The extension version is bumped to **0.3.0**. Older clients reject the new catalog field because the schema is strict.
- **Webview**
  - New `UsageStrip.tsx` and `deepseekBilling.ts`, with strip styles that wrap in narrow sidebars and use theme warning colours.
  - Each item has screen-reader detail text.
  - Vitest now includes only `src/**/*.test.ts`, so it no longer picks up Playwright specs.
- **Publisher (`publisher-config-mgmt\apps\nexa-harness`, not deployed)**
  - Catalog windows: DeepSeek V4 Flash/Pro 1,000,000; GPT-4.1 1,047,576; Claude Sonnet 4.5 200,000; Gemini 2.5 Pro 1,048,576; Grok 4 256,000. Kimi K3.1 Pro is omitted because its window was not verified.
  - `version.txt` is now 1.2.0.
  - `publish.mjs` now defaults `--min-ext` to the last staged manifest's value instead of `0.1.0`, so a plain publish can no longer lower the client floor.
  - `publish.bat` forwards `--min-ext`.

## Decisions (made autonomously; the user was unavailable)

- "Total compression" is implemented as an honest context-fullness indicator only. Nexa has no history trimming or compaction yet; every turn re-sends the full conversation, so nothing is claimed.
- No hard-coded context windows in code. The window comes from configuration, and an unknown window shows a raw count.
- Spend and occupancy are separate items; they are never merged into one number.

## Validation

- `pnpm check`: format, lint, typecheck, tests and build all pass.
  - Runtime: 34 tests, including the new catalog window pass-through and rejection cases.
  - Extension: 20 tests, including the new `sessionUsage` totals, unreported-turn and last-context test.
  - Webview: 4 Vitest billing tests covering the peak window, the gap, the weekend skip and DST time zones.
- `pnpm test:e2e` (in `apps/webview`): 9 passed.
  - The new strip test uses a fixed clock (Tuesday 07:15 UTC) and covers billing, `≥` tokens, `ctx 86% of 1M` with the warning, pipe separators, placement after Change, the non-DeepSeek provider and the undeclared window.
  - Screenshot: `apps/webview/test-results/usage-strip.png`.
- `node publish.mjs --check --min-ext 0.3.0` → manifest covers 3 files, version 1.2.0, check OK (nothing written). The template also passed `recommendedModelsSchema`.

## Manual test (F5)

1. Publish the catalog when authorized: `publish.bat --min-ext 0.3.0` (or `node publish.mjs --min-ext 0.3.0`), then reload the Extension Development Host and accept the 1.2.0 update.
2. Select DeepSeek and check that the billing item appears after Change with the correct peak state. Hover over it to see the local windows.
3. Send two prompts and check that the token count grows and that `ctx N% of 1M` appears after the first reply.
4. Cancel a streaming reply. Tokens remain counted if the provider reported usage before the cancellation.
5. Switch to OpenAI and check that the billing item disappears and the context percentage uses GPT-4.1's window.
6. Reopen a history conversation and check that its totals are restored. A new chat shows `0 tokens` and `ctx —`.

## Remaining work

- Compaction, manual or automatic, and its status (Phase 6).
- Per-turn latency in the UI and labelling of estimated usage.
- Chinese public-holiday off-peak (would need a published calendar).
- Phase 3/4 manual F5 checks are still outstanding.
