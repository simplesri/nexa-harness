# Phase 1 — Publisher configuration foundation

**Recorded:** December 22, 2026, 00:14 EST  
**Status:** Implementation foundation landed; Phase 1 exit criteria are blocked and not claimed complete.

## What landed

- Added strict publisher/user settings schemas, cumulative effective-setting resolution, the per-app `nexa-harness` namespace and version-folder sync integration.
- Added first-install gating, retry/update prompts, cached offline startup, SecretStorage provider credentials, atomic user-setting writes, safe model discovery and bounded config/prompt/model reads.
- Ensured HTTP redirects are rejected for config/model fetches. Explicitly unauthenticated OpenAI-compatible endpoints receive a non-secret placeholder so LangChain cannot silently read `OPENAI_API_KEY`; the provider receives an explicit empty organization value instead of an environment fallback.
- Added configuration resolver tests for user overrides, endpoint safety and rejection of unknown adapters.

## Validation

- `pnpm check` — passed formatting, lint, typechecks, 8 runtime tests, 2 extension tests and package builds.
- `pnpm test:e2e` — passed, 1 browser smoke test.
- The remote publisher namespace was checked during implementation: `version.txt` and `manifest.json` both returned HTTP 404 at the configured `nexa-harness` URL. No publisher repository was modified and nothing was published or deployed.

## Manual test steps

1. Publish a valid `nexa-harness` configuration folder and verify the expected `version.txt`, manifest, `app-config/app-config.json` and assistant prompt are available.
2. Start from a clean VS Code profile; confirm first-install sync blocks chat until configuration is valid.
3. Test retry, failed/partial update recovery, update prompt acceptance/decline, restart/offline startup and user-zone preservation.
4. Set a provider key through **Nexa: Set Provider API Key** and verify it exists only in VS Code SecretStorage.

Live publisher behavior has not been exercised; the current 404 blocks these steps.

## Remaining work

- Author and publish the namespace through the authorized publisher workflow; no local bundled fallback is allowed.
- Add service-level fake tests for first install, missing internet, update/decline, staged rollback, cache restart and user-zone preservation.
- Do not claim the Phase 1 exit gate passed until these flows are verified.
