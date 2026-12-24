# Config tab: every config type is shown and editable

**Date:** 2026-12-23 22:32 EST. **Branch:** `config-synch`. **Extension:** 0.4.0. **NexaCommons:** unchanged (`c9f99f7e06fbd725274c4e578019660ea5e0b403`). **Publisher namespace:** unchanged (`nexa-harness` 1.6.0).

Related logs:

- Previous slices: [Config sync parity](20261223_2218_config-folder-sync-parity.md) and [Config tab UX and theme](20261223_2218_config-tab-ux-theme.md).

The request was that the Config tab represent **all** configuration files in a user-friendly way and let the user update them. A review of the earlier slice found two gaps:

- **Recommended models** had only an "Edit my recommended models" link inside the Model card. There was no list, no source and no reset.
- **App-config** (`settings.json`) edit and reset sat inside an "Advanced" card that was not presented as a config type.

The earlier log also called voice providers "display-only". That was wrong: they already had Customize/Edit/Reset. They are editable now but unused until voice input ships.

## What landed

- **Model source.**
  - `resolveRecommendedModels` ([configuration.ts](../../packages/runtime/src/configuration.ts)) tags each merged model with `source: "publisher" | "user"`, taken from the zone whose entry won.
  - `config.state` accepts it as an optional field ([protocol.ts](../../packages/runtime/src/protocol.ts)), so older payloads still validate.
- **Recommended models card** ([HarnessSettings.tsx](../../apps/webview/src/HarnessSettings.tsx)):
  - A new first harness section lists every provider's suggestions. Each row shows the display name, provider, model id, an optional context window and a **Publisher**/**Yours** badge.
  - **Edit my models.json** and **Reset my models…** send `config.file.edit` / `config.file.reset` with group `models`; the host asks before resetting.
  - The card is searchable by model id or name and appears in the jump bar.
  - The duplicate link in the Model card was removed.
- **App config card** ([App.tsx](../../apps/webview/src/App.tsx)):
  - "Advanced" is renamed **App config** (jump id `app-config`). It explains that the user's `settings.json` overrides the publisher `app-config`.
  - **Edit settings.json** and **Reset all my settings…** use the new shared `ResetFileActions`.
  - The read-only effective-configuration inspector stays in this card.
- **Voice.**
  - The description now says entries can be customized, edited or reset now and take effect when voice input ships.
  - **Add a provider in voice/providers.json** opens (and creates if needed) the user's voice file.
- No host change was needed: `ChatHost` and `ConfigurationService.ensureUserFile` / `resetUserFile` already handled all six `ConfigFileGroup` values.

With this, all six types (prompts, skills, MCP, models, voice and app-config) show their source and can be customized, edited and reset from the Config tab.

## Validation

| Command | Result |
| --- | --- |
| `pnpm --filter @nexa-harness/runtime build` | passed |
| `pnpm -r typecheck` | passed |
| `pnpm lint` | passed |
| `pnpm -r test` | runtime 73/73 and webview 13/13 passed; extension 78/79 in the parallel run (one `configurationService` test hit the 5 s timeout under load) |
| `pnpm --filter @nexa-harness/vscode-extension test` (rerun alone) | 79/79 passed |
| `apps/webview`: `pnpm build` then `pnpm test:e2e` | 18/18 Playwright tests passed |
| `pnpm --filter @nexa-harness/vscode-extension build` | passed; bundle load check passed |
| `prettier --check --end-of-line auto` on the changed files | passed |

The runtime test asserts that both `user` and `publisher` sources are attributed. The extended Playwright test (`shows config sources, applies a theme and edits files in the user zone`) covers four things:

- The models list, its context window and its **Yours** badge.
- **Reset my models…** sends `{group: "models"}`.
- Voice **Customize** sends `{group: "voice", id}`.
- **Edit settings.json** sends `{group: "settings"}`, and the jump bar includes **App config**.

## Manual test

1. Open **Config**. The jump bar lists Model, Recommended models, Prompts, Skills, MCP servers, Voice, …, App config.
2. In **Recommended models**, check that the publisher models show **Publisher**. Click **Edit my models.json**, add an entry for a configured provider and save. After the refresh it shows **Yours**.
3. Click **Reset my models…** and confirm. The user entry disappears.
4. In **Voice**, click **Customize** on a provider. `voice/providers.json` opens in the user folder with that entry, and the row then shows **Yours · replaces publisher**.
5. In **App config**, use **Edit settings.json**, **Reset all my settings…** and the effective-configuration inspector.

## Indexes and docs

- [CODEMAP.md](../../CODEMAP.md): protocol and runtime `source`; `ResetFileActions`, `RecommendedModels` and the new section list.
- [KEY_FILES.md](../../KEY_FILES.md): App and HarnessSettings roles.
- [README.md](../../README.md): Config tab description and the models instructions.
- No diagrams changed.

## Remaining work

- Voice entries are not consumed at runtime until voice input is implemented.
- The models card edits the whole `models.json`; there is no per-model Customize (the user adds or hides entries in the file).
