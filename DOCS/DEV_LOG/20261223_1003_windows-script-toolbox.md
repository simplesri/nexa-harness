# Windows script toolbox: signed releases and script tools

**Date:** 2026-12-23 10:03 EST (-05:00)
**Scope:** [Local Script Toolbox](../DESIGN/TOOLING/Local-Scripts-Simple-Design.md#10-nexa-delivery-roadmap) slices B and C, Windows only. Built under the user's direction: Windows only, the simpler gateway, the publisher holds the release and backup keys, no full tooling architecture, and complex items deferred.

## What landed

- **Signed releases** in [scriptRelease.ts](../../packages/runtime/src/scriptRelease.ts):
  - Ed25519 over the exact bytes of `release.json`, with the signature in `release.json.sig`.
  - Release and backup key roles; key IDs are the first 16 hex characters of SHA-256 of the raw public key.
  - Size and SHA-256 checks for every listed file, plus validation of the catalog.
  - A rollback floor.
  - Revocations only in backup-signed releases, and never of the signer itself.
  - Static error codes.
- **Script tools and the permission operation:**
  - [agent.ts](../../packages/runtime/src/agent.ts) adds the `search_scripts` and `run_script` schemas. They are offered only through `agentToolDefinitions({ scripts: true })`.
  - [permissions.ts](../../packages/runtime/src/permissions.ts) adds the `script` operation: `read-only` denies it, the ask presets ask, and workspace-autonomous allows it.
  - [localScripts.ts](../../packages/runtime/src/localScripts.ts) adds argument validation.
- **Host trust and the toolbox:**
  - [scriptTrust.ts](../../apps/vscode-extension/src/scriptTrust.ts) holds the compiled-in keys (empty until the publisher supplies them) and the development-only overrides.
  - [scriptToolbox.ts](../../apps/vscode-extension/src/scriptToolbox.ts) verifies `%USERPROFILE%\.nexa\configs\apps\nexa-harness\scripts`. If that folder is missing or fails, it falls back to a re-verified cache in global storage.
  - It stores the highest accepted version and the accepted revocations in `globalState`.
  - It writes the cache atomically and keeps verified bytes in memory.
- **Execution** in [scriptRunner.ts](../../apps/vscode-extension/src/scriptRunner.ts):
  - The snapshot is pinned per turn; a change mid-turn returns `stale_snapshot`.
  - Inputs go through `AgentWorkspace` containment; each must be a regular file of at most 16 MiB.
  - The verified bytes are written to a `mkdtemp` folder and run with `process.execPath --permission --allow-fs-read=<script> --allow-fs-read=<inputs>`.
  - The environment is minimal (`SystemRoot`, `windir`, `TEMP`, `TMP`, `ELECTRON_RUN_AS_NODE=1`).
  - Timeout: 10 s by default, at most 30 s. Output caps: stdout 64 KiB, stderr 4 KiB.
  - The result must be JSON of at most 4 KiB.
- **Gateway:** the existing `AgentToolHost` approval flow. See the `script` branch in [agentExecutor.ts](../../apps/vscode-extension/src/agentExecutor.ts) and the wiring in [chatHost.ts](../../apps/vscode-extension/src/chatHost.ts). The tools are offered only on Windows, in Agent mode, with a verified snapshot, when the preset does not deny `script`. The webview labels them "Find script" and "Run script".
- **`run_command` hardening** in [commandRunner.ts](../../apps/vscode-extension/src/commandRunner.ts):
  - A shared `runProcess` with byte caps.
  - `commandEnvironment` removes secret-like variables and the `ELECTRON_`, `VSCODE_` and `NEXA_DEV_` variables from shell commands.
- **Publisher tooling:** the [CLI](../../tools/script-release/cli.mjs) (`keygen`, `sign`, `verify`) and three [example scripts](../../tools/script-release/example-scripts/): `file.size`, `text.word_count` and `text.line_count`.
- An ESLint block for the CommonJS example scripts.
- **Docs:**
  - The [deferred work](../DIFFERED/Local-Script-Toolbox-Deferred.md) file.
  - Updates to the [signing know-how](../KNOW-HOW/Publisher-Script-Signing-and-Key-Management.md), design §10, the roadmap, the inventory, the architecture non-goal, `KEY_FILES.md` and `CODEMAP.md`.

## Key decisions

- **Node permission model instead of OS isolation.** It denies reads outside the granted files, and denies writes, child processes and workers. It does **not** block the network and is not a boundary against malicious code. The signing and review process is the primary control.
- **Execution uses VS Code's own Node.** In production that is `Code.exe` with `ELECTRON_RUN_AS_NODE=1`, so there is no separate runtime dependency.
- **No freshness or recovery statements yet.** Offline clients keep their last verified snapshot until a newer release, a backup-signed revocation or an extension update arrives.
- **Delivery through publisher sync is not wired yet.** The folder is read at startup and on configuration retry.

## Validation (2026-12-23)

| Command                                                                                              | Result                                                                                                                              |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @nexa-harness/runtime test`                                                           | 9 files, **52 passed**                                                                                                              |
| `pnpm --filter @nexa-harness/vscode-extension test`                                                  | 14 files, **60 passed** (including 7 toolbox tests with real `--permission` runs)                                                   |
| `pnpm --filter @nexa-harness/webview test`                                                           | 3 files, **11 passed**                                                                                                              |
| `pnpm typecheck`                                                                                     | runtime, webview and extension pass                                                                                                 |
| `pnpm lint`                                                                                          | pass                                                                                                                                |
| `pnpm --filter @nexa-harness/runtime build` and `pnpm --filter @nexa-harness/vscode-extension build` | pass                                                                                                                                |
| `prettier --check --end-of-line auto` on changed files                                               | pass. The repository-wide `prettier --check` fails on the existing CRLF baseline, including unchanged files such as `agentTools.ts` |
| `git diff --check`                                                                                   | clean                                                                                                                               |

**Manual CLI round trip** against a temporary copy of the example scripts:

- `keygen` for the release and backup keys, then `sign --version 3`, then `verify`: **Verified snapshot 3 … 3 scripts**.
- After appending to `word-count.js`, `verify` fails with **`file.mismatch`**.
- Running `keygen` again on an existing key fails with **`EEXIST`**.

**`Code.exe` probe** (VS Code with `ELECTRON_RUN_AS_NODE=1`, Node v24.22.1):

- `word-count.js` under `--permission` returned `{"words":3}`.
- Reading `C:\Windows\win.ini` was denied with **`ERR_ACCESS_DENIED`**.

**Not run:**

- Playwright, because the only UI change is two tool labels.
- An Extension Development Host session with a live model.
- Live provider tests.

## Manual test steps

1. Run `pnpm --filter @nexa-harness/runtime build`.
2. Generate a throwaway key: `node tools/script-release/cli.mjs keygen --out <tmp>\keys --name release`.
3. Copy `tools/script-release/example-scripts` to `<tmp>\scripts`.
4. Sign it: `node tools/script-release/cli.mjs sign --dir <tmp>\scripts --key <tmp>\keys\release.private.pem --version 1`.
5. Set the user environment variables:
   - `NEXA_DEV_SCRIPT_RELEASE_KEY=<publicKey from step 2>`
   - `NEXA_DEV_SCRIPTS_DIR=<tmp>\scripts`
6. Restart VS Code so the Extension Development Host inherits the variables.
7. Launch the Extension Development Host and open a trusted folder that contains a text file.
8. In Agent mode with **Ask before tools**, ask: "How many words are in notes.txt? Use a publisher script."
   - Expect a **Find script** card, then a **Run script** card that asks for approval, then the count.
9. Switch to **Read-only**. The script tools should no longer be offered.
10. Edit a signed script in `<tmp>\scripts` and reload the window.
    - The release should be rejected (`scripts.release.rejected`).
    - The last cached verified snapshot stays in use.
11. Remove the variables and clean up `<tmp>`.

## Remaining work

See [Local Script Toolbox deferred work](../DIFFERED/Local-Script-Toolbox-Deferred.md), in particular:

- production public keys from the publisher;
- delivery through publisher sync;
- network blocking and OS isolation;
- Job Objects;
- freshness and recovery statements;
- an argv-only `run_command`;
- macOS and Linux support.
