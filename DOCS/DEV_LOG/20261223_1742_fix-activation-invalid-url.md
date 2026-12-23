# Fix: extension activation failed with "Invalid URL"

**Date:** 2026-12-23 17:42 EST · **Branch:** `mcp-visibilty-memory`

## Symptom

`Activating extension 'simplesri.@nexa-harness/vscode-extension' failed: Invalid URL.`

## Cause

`configurationService.ts` imports `parseSkillMetadata` from the `@nexa-commons/sdk/resources` barrel (added in `669a185`). That barrel also loads `resources/recommended-baseline.js`, which runs `new URL("./bundled-config/", import.meta.url)` at module load. esbuild's CommonJS output replaces `import.meta` with `{}`, so the URL base was `undefined` and loading the bundle threw before `activate` ran. Vitest runs the ESM source, so unit tests did not catch it.

## Fix

`apps/vscode-extension/build.mjs` now defines `import.meta.url` as the bundle's own file URL (`pathToFileURL(__filename)`, injected by a banner) for both the extension and worker bundles. This covers any bundled ESM dependency that resolves files relative to itself.

## Validation

- Loading `dist/extension.cjs` in Node with a stubbed `vscode` module: the old build config fails with `ERR_INVALID_URL Invalid URL`; with the fix, it loads and exports `activate`.
- `pnpm --filter @nexa-harness/vscode-extension test`: 72 / 72 pass. `pnpm lint`: pass.

## Manual test

Rebuild (`pnpm build`), press F5, and confirm the extension activates and the Nexa view opens.

## Remaining

- ~~Add a bundle-load smoke check~~ Done at 17:50 EST: `build.mjs` now loads the bundle with a stub `vscode` module after every build and exits 1 if it fails (verified: removing the fix makes the build fail with `ERR_INVALID_URL`). F5 runs `pnpm build` as its `preLaunchTask`, so a broken bundle stops the launch.
