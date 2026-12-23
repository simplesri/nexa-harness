# Install verified publisher scripts in the app configuration directory

2026-12-23 11:57 EST (UTC-05:00)

The local configuration was at 1.5.0 with no `scripts` directory. The signed release was hosted beside the config manifest, but the client only wrote downloaded bytes to VS Code global storage. The new startup flow stages the verified files in `%USERPROFILE%\.nexa\configs\apps\nexa-harness\scripts` and keeps global storage as a separate fallback. Cached files are re-verified before restoring the app directory. The user zone and the development override folder are not installation targets.

The folder-sync SDK reports the publisher as reachable even when a newer update is declined. The extension now defers hosted script downloads in that case. Missing and incomplete releases are retryable, including for previously accepted configuration versions.

Validation:

- `pnpm --filter ./apps/vscode-extension exec vitest run`: 63 passed across 14 files, including installation, offline recovery, retry after disk failure, and rejected updates.
- `pnpm typecheck` and `pnpm build`: passed.
- Targeted ESLint and Prettier checks for the four edited TypeScript files and `git diff --check`: passed.
- A read-only fetch of the production Worker verified signed snapshot 1 and all three scripts with the compiled-in public keys. No scripts from the Worker were executed.

Manual check: Reload the rebuilt extension host and run **Nexa: Retry Configuration Sync**. Check the `scripts` directory for `release.json`, `release.json.sig`, `catalog.json`, and the three files under `javascript`. A GUI reload against the existing user profile was not run during development.
