# Publisher namespace published

**Recorded:** December 22, 2026, 09:30 EST  
**Status:** The `nexa-harness` publisher namespace is live at version 1.0.0. This removes the clean-install HTTP 404 blocker recorded in earlier logs.

## What landed

### Publisher repository

In `C:\SRI\DEV\PROJECTS\publisher-config-mgmt\apps\nexa-harness` (not committed):

- `publish.bat` and `publish.mjs` are copied unchanged from `flex-chat`. They are generic: the project name comes from the folder.
- `version.txt` is set to `1.0.0`.
- `templates\app-config\app-config.json`:
  - The default is DeepSeek / `deepseek-v4-flash`, the initial selection the roadmap specifies, with temperature 0.2 and 8,192 maximum output tokens.
  - An `openai-compatible` provider defaults to `gpt-4.1` and supports a custom endpoint and model discovery.
  - Both providers require an API key.
- `templates\prompts\assistant.md` is a chat-only system prompt. It states that this version cannot read files, run commands or browse.
- The repository's README and AGENTS project lists now include `nexa-harness`.

### Extension

The extension needed no URL change. `PUBLISHER_BASE_URL` (`.../config`) plus `APP_NAMESPACE` resolves through `resolvePublisherFolderRoot` to `https://flex-coding-agent-config.sriyell.workers.dev/config/nexa-harness`. This is the same per-project folder convention Flex Chat uses through its `.../config/v1/latest.json` setting.

## Validation

1. The template `app-config.json` passed `publisherConfigSchema` and `resolveEffectiveSettings`, resolving to `deepseek` / `deepseek-v4-flash` at `https://api.deepseek.com`.
2. `publish.bat /check` and `node publish.mjs --dry-run` both passed. The generated staging was then removed so the real publish would not be refused as already staged.
3. `publish.bat /y` deployed Worker version `decc347d-65b8-4524-b990-ec1f390cf823`:
   - all three namespaces were assembled;
   - 25 assets were uploaded.
4. The live `version.txt` files report:
   - `flex-chat` 1.2.5, unchanged;
   - `agent-nexus` 1.0.3, unchanged;
   - `nexa-harness` 1.0.0.
5. A Node script used the extension's real `@nexa-commons/sdk/config` functions, `versionFolderSync` and `fetchPublisherFolderManifest`, with `redirect: "error"`, into a temporary root:
   - It completed a first sync with `remoteAvailable: true`, downloading `version.txt`, `app-config/app-config.json` and `prompts/assistant.md`.
   - The downloaded configuration validated and resolved to DeepSeek / `deepseek-v4-flash`.
   - The temporary root was deleted.
   - A first attempt immediately after the deploy saw a short-lived 404 while the edge was propagating. The retry succeeded.

## Manual test steps

1. Press **F5**. No local cache exists under `%USERPROFILE%\.nexa\configs\apps\nexa-harness`, so this exercises the first-install download.
2. Confirm the chat screen loads. The cache should then hold `version.txt` 1.0.0, `app-config\` and `prompts\`.
3. Set a DeepSeek API key with the provider settings action, then send a message. Live provider calls incur provider cost.
4. To test the update prompt, change a template, bump `version.txt` to `1.0.1`, run `publish.bat`, then reload the window and accept or dismiss the prompt.

## Remaining work

- These have not been exercised inside a real Extension Development Host:
  - the in-VS Code first install;
  - the update prompt;
  - offline cached startup.
- Live provider chat is unverified.
- The `openai-compatible` entry always requires an API key, so keyless local servers need a future publisher or schema decision.
