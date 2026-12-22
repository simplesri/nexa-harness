# Publisher provider list and recommended-model catalog

Date: December 22, 2026, 10:39 EST (-05:00).

## What landed

- **Runtime** (`configuration.ts`)
  - Publisher providers may use any valid id. The `deepseek` adapter stays reserved for the `deepseek` provider.
  - OpenAI-compatible providers may declare `defaultBaseUrl`, which must be HTTPS, or HTTP on loopback, with no credentials, query or fragment.
  - A user endpoint override is still allowed only when `supportsCustomBaseUrl` is true.
  - New `recommendedModelsSchema`, `resolveRecommendedModels` and `providerDefaultBaseUrl`.
- **Extension**
  - `ConfigurationService` reads the optional `models/recommended-models.json` from both the publisher and user zones. An invalid catalog is logged (`models.catalog.invalid.<zone>`) and ignored; it never blocks chat.
  - Model discovery uses the provider's publisher endpoint.
  - The SDK now receives the real extension version, which is bumped to 0.2.0.
- **Protocol and webview**
  - `config.state` providers carry `recommendedModels`.
  - The Model dropdown lists the recommended models as "Display name (id)", then the provider default and any discovered and selected models, with duplicates removed.
- **Publisher** (`publisher-config-mgmt/apps/nexa-harness`, version 1.1.0, published with `--min-ext 0.2.0`)
  - Providers: DeepSeek, OpenAI, Anthropic, Google, xAI (Grok), Moonshot (Kimi), and Custom (OpenAI-compatible).
  - `models/recommended-models.json` is copied from Flex Chat: 7 models.

## Decisions

- No new SDK dependency was added. Anthropic uses its OpenAI-compatibility endpoint, with model discovery disabled. A native Anthropic adapter is possible later work.
- Moonshot defaults to `kimi-k3.1-pro`, the catalog's model, rather than Flex Chat's `kimi-latest`.
- Flex Chat's Ollama, LM Studio and Qwen providers were not added. They have no catalog entries, and the Custom provider covers local endpoints.
- `minimumExtensionVersion` 0.2.0 stops older builds, whose schema rejects the new provider ids, from applying this config.

## Validation

- `pnpm check` passed: format, lint, typecheck, tests and build. The runtime ran 30 tests and the extension 16.
- `pnpm test:e2e` (Playwright) passed 6 of 6, including a new recommended-models dropdown test.
- The publisher templates were parsed with the compiled runtime schema, and every provider resolved its expected endpoint and suggestions.
- `node publish.mjs --min-ext 0.2.0` deployed. The live `version.txt` and `manifest.json` report 1.1.0 with minimum extension 0.2.0, and the live `models/recommended-models.json` has 7 models.

## Manual test

1. Press F5. Accept the configuration 1.1.0 update prompt, or run **Nexa: Retry Configuration Sync**.
2. In Settings, the Provider list shows the 7 providers. Each provider's Model list shows its display-name suggestions.
3. Set an API key for a provider and send a prompt. This incurs provider cost.

## Remaining

- No live chat with OpenAI, Anthropic, Google, xAI or Moonshot was run.
