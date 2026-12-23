# Publisher script delivery and production keys

**Date:** 2026-12-23 11:21 EST (UTC-05:00)
**Scope:** Local Script Toolbox: production signing keys, the publisher-side signing and publish checks, and hosted delivery to the extension. This follows [the Windows script toolbox log](20261223_1003_windows-script-toolbox.md).

## What landed

### Keys

Ed25519 release and backup keys were generated with the repository CLI, under `%USERPROFILE%\.nexa-publisher\keys\nexa-harness`, with a user-only ACL:

| Role    | Key ID             |
| ------- | ------------------ |
| Release | `9c3fd4fe8f9fdcbd` |
| Backup  | `80921e9de0a3df4e` |

The exact commands are in [the signing know-how, §10.2](../KNOW-HOW/Publisher-Script-Signing-and-Key-Management.md#102-commands-used-to-create-them). The public keys are compiled into `TRUSTED_SCRIPT_KEYS` in [scriptTrust.ts](../../apps/vscode-extension/src/scriptTrust.ts). No private key is in either repository.

### Extension

- [configurationService.ts](../../apps/vscode-extension/src/configurationService.ts) gains `readPublisherScriptFile(path, limit)`:
  - It makes a bounded GET of `<publisher>/scripts/<path>` with a 15 s timeout and redirects refused.
  - It returns `undefined` on 404 and throws on other failures.
- [scriptToolbox.ts](../../apps/vscode-extension/src/scriptToolbox.ts): `refresh({ remote })` tries the hosted release first, then the optional publisher folder, then the verified cache. It returns `skipped | applied | absent | failed`.
  - A verified hosted release is cached in global storage.
  - A tampered, rolled-back or unreachable release keeps the previous verified snapshot.
  - The logs `scripts.remote.absent` and `scripts.remote.failed` are metadata only.
- [chatHost.ts](../../apps/vscode-extension/src/chatHost.ts) (Windows only) fetches once per accepted publisher config version (`nexa.scripts.fetchedConfigVersion`).
  - If the user declines a config update, the scripts for that version are deferred too.
  - A failed fetch is retried on the next start.

### Publisher (`publisher-config-mgmt`; uncommitted, not deployed)

- `apps/nexa-harness/scripts/` holds snapshot 1: the three reviewed measurement scripts, signed with the release key, `minExtensionVersion` 0.3.0.
- `sign-scripts.mjs`/`.bat` wrap `tools/script-release/cli.mjs sign` and `verify`.
- `script-release-check.mjs` and `publish.mjs`:
  - verify the signature and the exact file set against the public `script-keys.json`;
  - refuse a lower or re-signed snapshot;
  - stage only the signed files to `cloudflare-pre-push/scripts/`.
- `.gitignore` blocks `*.pem`, `*.key` and `*.private.*`.
- `version.txt` is now 1.5.0, ready to publish.
- The new doc is `docs/SCRIPT-SIGNING.md`; `AGENTS.md` and `README.md` were updated.

## Key decisions

- **Not in `manifest.json`.**
  - NexaCommons validates manifest paths against a fixed allowlist of top-level folders, so a `scripts/` entry would break every client's config sync.
  - The release is therefore served beside the manifest, and its signature authenticates it.
  - Changing NexaCommons was not authorized.
- **Cache, not the synced folder.** `versionFolderSync` replaces the app configuration tree on each update, so hosted releases live in the extension's verified cache. `publisherScriptsDir()` remains an optional drop-in folder.
- **One signing implementation.** The publisher repository wraps the CLI in this repository instead of copying it. The publish-time check uses `node:crypto` only.

## Validation

Run from `nexa-harness`:

| Command                                                                       | Result                                                           |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `pnpm typecheck`                                                              | Passed (runtime, webview, extension)                             |
| `pnpm lint`                                                                   | Passed                                                           |
| `pnpm --filter ./apps/vscode-extension exec vitest run`                       | 14 files, 61 tests passed, including the new hosted-release test |
| `pnpm --filter @nexa-harness/runtime exec vitest run`                         | 52 tests passed                                                  |
| `pnpm build`                                                                  | Passed                                                           |
| `npx prettier --check --end-of-line auto <changed files>`; `git diff --check` | Clean after formatting                                           |

Run from `publisher-config-mgmt/apps/nexa-harness`:

| Command or test                                                                            | Result                                                                                       |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `node publish.mjs --check` on the unsigned folder                                          | Failed as expected                                                                           |
| `sign-scripts.bat`                                                                         | Signed snapshot 1 with `9c3fd4fe8f9fdcbd`, then verified 3 scripts                           |
| `node publish.mjs --check` at 1.5.0                                                        | Manifest covers 3 files; scripts snapshot 1 verified; no `scripts/` entry in `manifest.json` |
| On a temporary copy: `--dry-run`, then an added `evil.js`, then a tampered `word-count.js` | `--dry-run` staged `scripts/*` correctly; both rejections worked                             |

## Manual test steps

1. Copy `backup.private.pem` to offline media, then delete it from the PC.
2. In `publisher-config-mgmt\apps\nexa-harness`, run `publish.bat` to deploy.
3. Check that `https://flex-coding-agent-config.sriyell.workers.dev/config/nexa-harness/scripts/release.json` returns JSON and that `.../scripts/missing.json` returns 404.
4. Launch the rebuilt extension with no development script variables, and accept config 1.5.0. In Agent mode, ask it to count the words in a workspace file. Expect `search_scripts` and then an approved `run_script`.
5. Restart offline: the cached snapshot should still load.

## Remaining work

- The live end-to-end test against the deployed Worker (steps 2–5).
- Passphrase-encrypted or hardware-held private keys.
- Freshness and recovery statements, OS isolation and network blocking. These are tracked in [Local Script Toolbox deferred work](../DIFFERED/Local-Script-Toolbox-Deferred.md).
