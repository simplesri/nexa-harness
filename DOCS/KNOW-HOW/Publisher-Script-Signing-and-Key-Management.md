# Publisher script signing and key management

**Status:** Partly implemented (Windows) for [Local Script Toolbox](../DESIGN/TOOLING/Local-Scripts-Simple-Design.md#10-nexa-delivery-roadmap) slices B and C.

- **Implemented:**
  - Release and backup keys (Ed25519), signed `release.json` and the compiled-in trust anchors (`apps/vscode-extension/src/scriptTrust.ts`).
  - Verification (`packages/runtime/src/scriptRelease.ts`).
  - A rollback floor and backup-signed revocations, stored per machine.
  - The signing CLI (`tools/script-release/cli.mjs`; see §9).
  - **Production keys generated on 2026-12-23** and compiled into the extension (§10).
  - **Delivery:** `publisher-config-mgmt` verifies and publishes the signed release at `/config/nexa-harness/scripts/`, and the extension downloads, verifies and caches it (§10.3).
- **Not implemented:**
  - The freshness key and statements (§3.2).
  - Recovery statements (§3.3).
  - The renewal job.

  These are tracked in [Local Script Toolbox deferred work](../DIFFERED/Local-Script-Toolbox-Deferred.md). Until freshness exists, an offline client keeps using its last verified snapshot indefinitely. It stops only when it receives a newer release, a backup-signed revocation, or an extension update that raises the floor.

Signing does not make a script safe to run. Scripts currently run under the Node permission model, which limits file access but not the network. See the deferred work.

### Implemented subset at a glance

| Topic                        | Current behavior                                                                                                                                                                                                            |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Key holders                  | **The publisher holds both the release key and the backup key**, in separate offline custody                                                                                                                                |
| File paths in `release.json` | Relative to the release folder: `catalog.json`, `javascript/<name>.js` (not `scripts/...` as in the §3.1 example)                                                                                                           |
| Revocation                   | Listed in `revokedKeyIds` of a release statement **signed by the backup key**. A release key cannot revoke, and no key can revoke itself. Accepted revocations are kept in VS Code `globalState` and survive later releases |
| Rollback                     | A release must have `snapshotVersion` ≥ max(compiled-in floor, highest version accepted on this machine). The same version can be re-verified                                                                               |
| Emergency disable            | Publish a higher-version release whose catalog drops the scripts, or a backup-signed release that revokes the release key                                                                                                   |

## 1. Why this exists

Publisher configuration sync (NexaCommons `versionFolderSync`) downloads `manifest.json` and checks each file's SHA-256 against it. The manifest comes from the same Cloudflare endpoint as the files. That detects corrupted or partial downloads but does not prove the publisher produced them: whoever can change what the endpoint serves can replace a file **and** its hash.

For prompts and model lists that risk is limited. For executable scripts it means attacker-chosen code on every installed machine. The extension therefore accepts script bytes only when they are signed by keys that the endpoint and its deployment credentials do not hold.

Signing and isolation answer different questions and both are required:

| Gate                | Question answered                                                          | Does not protect against                                                 |
| ------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Signing + freshness | Are these exactly the bytes the publisher reviewed and currently approves? | Bugs in a reviewed script, malicious input files, model-chosen arguments |
| Isolation           | What can this code reach while it runs?                                    | Running code the publisher never approved                                |

## 2. Roles and keys

Keep the people who can **upload** configuration separate from the keys that can **approve** executable content.

| Key                   | Holder (decision pending)                  | Storage                                                             | Signs                                               | Used                |
| --------------------- | ------------------------------------------ | ------------------------------------------------------------------- | --------------------------------------------------- | ------------------- |
| Release key           | Publisher maintainer(s) who review scripts | Offline: hardware key or encrypted vault; never in CI or Cloudflare | Release statements                                  | Each script release |
| Freshness key         | Automated job                              | CI/Cloudflare secret, lower privilege                               | Freshness statements                                | Every few days      |
| Backup (recovery) key | Owner, separate custody                    | Offline, separate from the release key                              | Key revocations, emergency disable, key replacement | Only in incidents   |

- Algorithm: Ed25519, verified with `node:crypto` (`crypto.verify(null, bytes, publicKey, signature)`); no new dependency.
- Each key has a stable short **key ID** (for example the first 16 hex characters of the SHA-256 of its raw public key).
- Public keys and their roles are **compiled into the extension**. A downloaded file can never add a trusted key or change a key's role.
- The freshness key cannot sign releases and the release key cannot extend freshness; the client checks the role, not only the signature.

## 3. Signed artifacts

Sign the **exact bytes** of each JSON statement and ship the signature beside it (`<name>.json` + `<name>.json.sig`, base64). Signing exact bytes avoids JSON canonicalization rules: the client verifies the signature over the bytes it downloaded, then parses those same bytes.

### 3.1 Release statement (`scripts/release.json`, release key)

```json
{
  "type": "nexa.scripts.release",
  "schemaVersion": 1,
  "app": "nexa-harness",
  "snapshotVersion": 43,
  "minExtensionVersion": "0.4.0",
  "issuedAt": "2026-12-23T14:00:00Z",
  "keyId": "rel-2026-a1b2c3d4",
  "catalog": { "path": "scripts/catalog.json", "size": 5120, "sha256": "…" },
  "files": [
    { "path": "scripts/javascript/word-count.js", "size": 812, "sha256": "…" }
  ]
}
```

It binds the app, an integer snapshot version that only increases, the catalog and **every** executable or supporting file. Files not listed are ignored and never executed.

### 3.2 Freshness statement (`scripts/freshness.json`, freshness key)

```json
{
  "type": "nexa.scripts.freshness",
  "app": "nexa-harness",
  "snapshotVersion": 43,
  "releaseSha256": "<sha256 of release.json bytes>",
  "revokedKeyIds": ["rel-2025-deadbeef"],
  "scriptsEnabled": true,
  "issuedAt": "2026-12-23T14:00:00Z",
  "expiresAt": "2026-12-30T14:00:00Z",
  "keyId": "fresh-2026-1234abcd"
}
```

Re-issued on a schedule (for example daily, with a 7-day expiry) so clients can prove they hold the **current** release. Withholding updates or replaying an old snapshot only works until the statement expires.

### 3.3 Recovery statement (`scripts/recovery.json`, backup key; only when needed)

Used to revoke a compromised release or freshness key, or to set `scriptsEnabled: false` when no other trusted key is usable. Clients honor a valid recovery statement over any release or freshness statement.

## 4. Client verification (extension host)

Run during sync **before** replacing the active script snapshot, and again when loading a cached snapshot at startup. Any failure leaves the last verified snapshot in place; if there is none, the toolbox is unavailable while ordinary chat continues.

1. Verify `release.json.sig` with a compiled-in key whose role is _release_, whose key ID is not in the compiled-in revocation list, the latest accepted freshness/recovery revocations, or any received recovery statement.
2. Check `app`, `schemaVersion`, `minExtensionVersion` and that `snapshotVersion` ≥ both the compiled-in floor and the highest version previously accepted on this machine.
3. Check the size and SHA-256 of the catalog and every listed file. Reject unexpected paths, extra executable files and path aliases.
4. Verify `freshness.json` with a _freshness_ key: same app and `snapshotVersion`, `releaseSha256` matches the downloaded release bytes, `scriptsEnabled` is true and `expiresAt` is in the future.
5. Activate the complete verified tree atomically, then record the new highest accepted version.
6. At each run, re-check freshness expiry and that the bytes being executed still match the verified hashes (cache tampering between sync and use).

Freshness can be refreshed independently of a release: a new freshness statement for the already-active version extends availability without re-downloading scripts.

## 5. Procedures

### 5.1 Initial setup (once)

1. Decide holders for the release and backup keys (see §8).
2. Generate the release, freshness and backup key pairs offline. Record key IDs.
3. Store the release and backup private keys in separate offline custody; store the freshness private key as a CI secret only.
4. Compile all three public keys, their roles, an empty revocation list and the initial snapshot floor into the extension.
5. Document custody and contacts in the publisher repository (not in this repository, and never the private keys).

### 5.2 Publishing a script release

1. Review the script and any bundled dependency; record license, source revision and reviewer.
2. Build `release.json` with the next `snapshotVersion` and all file hashes.
3. Review the diff of `release.json` against the previous release — this is the approval of the exact bytes.
4. Sign offline with the release key; produce `release.json.sig`.
5. Issue a matching freshness statement.
6. Publish files, release and freshness statements together through the normal publisher flow and bump `version.txt` so clients are offered the update.

### 5.3 Routine freshness renewal

The freshness job signs a new statement for the current release well before the previous one expires (for example daily with a 7-day window). Monitor it: if the job stops, scripts become unavailable on all clients when the last statement expires — failing safe, but visible.

### 5.4 Disabling a bad script

- **Normal:** publish a new release (higher version) that disables or removes the script, plus fresh freshness. Online clients stop using it after sync; offline clients stop within the freshness window.
- **Emergency (all scripts):** publish a freshness statement with `scriptsEnabled: false`, or a recovery statement if the freshness key is unavailable.

### 5.5 Planned key rotation

1. Generate the next release key and ship an extension release that trusts **both** current and next keys.
2. After adoption, sign new releases with the next key.
3. Remove the old key in a later extension release. Optionally add it to the revocation list.

Rotate the freshness key the same way; it is lower risk and can rotate more often.

### 5.6 Compromised or lost key

| Situation                          | Response                                                                                                                                                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release key compromised            | Backup key signs a recovery statement revoking it; publish a new release signed with a replacement key that the next extension release trusts. Until then, keep `scriptsEnabled: false`. Add the revoked key to the compiled-in list in that release. |
| Freshness key compromised          | Attacker can extend an old snapshot or withhold updates but cannot sign new scripts. The compiled-in floor and stored highest version limit replay. Revoke via recovery statement; ship a replacement key.                                            |
| Release key lost (not compromised) | No new releases until an extension release trusts a replacement key; existing releases stay valid while freshness continues.                                                                                                                          |
| Backup key compromised or lost     | Ship an extension release with a new backup key immediately; this is why it is kept separately and rarely used.                                                                                                                                       |

## 6. Known limits

- **Offline use vs. revocation:** scripts work offline only until freshness expires. A longer window means slower revocation for offline clients. The window is a product decision.
- **Clock dependence:** expiry relies on the local clock; a user can extend their own window by moving the clock back. This does not let a remote attacker deliver new code.
- **Floor lag:** the compiled-in floor and revocation list are only as current as the installed extension.
- **Fresh installs** rely on the compiled-in floor plus the freshness check, since there is no stored highest version yet.
- **Local administrator** or malware already running as the user can alter the extension itself; signing does not defend against that.

## 7. Required tests (when implemented)

Tampered catalog or script bytes; extra unlisted file; wrong key role; revoked key; older snapshot replay (with and without stored state); expired, mismatched or disabled freshness; recovery statement precedence; partial download; cache tampering between sync and execution; offline startup with valid and expired freshness. Each failure keeps the last verified snapshot and reports a static diagnostic code without paths or contents.

## 8. Open decisions

- ~~Who holds the release key and the backup key~~ **Decided:** the publisher holds both, in separate offline custody.
- Freshness window length and renewal frequency (deferred with freshness).
- Where the freshness job runs (publisher CI vs. a Cloudflare scheduled worker) and how its failure is alerted.
- Whether NexaCommons should gain a reusable verifier (currently in this repository). **Decided for the signing tool:** it stays here as the single implementation; `publisher-config-mgmt` wraps it (`apps/nexa-harness/sign-scripts.mjs`).

## 9. Signing CLI and local testing

Build the runtime first: `pnpm --filter @nexa-harness/runtime build`. The CLI uses only `node:` modules and the built verifier.

```powershell
# Once: generate keys (refuses to overwrite). Prints the public key and key ID; the private PEM stays in --out.
node tools/script-release/cli.mjs keygen --out <offline-folder> --name release
node tools/script-release/cli.mjs keygen --out <offline-folder> --name backup

# Each release: <dir> holds catalog.json and javascript/*.js; writes release.json and release.json.sig into it.
node tools/script-release/cli.mjs sign --dir <dir> --key <offline-folder>\release.private.pem --version 2 --min-extension 0.3.0

# Revocation (backup key only):
node tools/script-release/cli.mjs sign --dir <dir> --key <offline-folder>\backup.private.pem --version 3 --revoke <oldReleaseKeyId>

# Check before publishing:
node tools/script-release/cli.mjs verify --dir <dir> --release-key <base64> --backup-key <base64>
```

To ship keys, put both public keys in `TRUSTED_SCRIPT_KEYS` in `apps/vscode-extension/src/scriptTrust.ts` with their roles, and release the extension. Never commit private keys.

**Testing in the Extension Development Host:** this applies only to non-production extension modes; production ignores these variables.

1. Sign a copy of `tools/script-release/example-scripts` with a throwaway release key.
2. Before launching, set:
   - `NEXA_DEV_SCRIPT_RELEASE_KEY` to that key's base64 public key;
   - `NEXA_DEV_SCRIPTS_DIR` to the signed folder.
3. In Agent mode, ask Nexa to count the words in a workspace file. It should call `search_scripts`, then `run_script` (with an approval under the ask presets), and return the count.

## 10. Production keys and publishing (set up 2026-12-23)

### 10.1 Keys that exist

| Role    | Key ID             | Public key (base64, safe to share)             | Private key file (publisher machine only)                             |
| ------- | ------------------ | ---------------------------------------------- | --------------------------------------------------------------------- |
| Release | `9c3fd4fe8f9fdcbd` | `pepVhKtB03YyUiZAV6//9y2cXIQ8NKZTN6bF3ssAs04=` | `%USERPROFILE%\.nexa-publisher\keys\nexa-harness\release.private.pem` |
| Backup  | `80921e9de0a3df4e` | `YpFsBq5KEJGGX64vKIDCgSd1nXv7kRzyo5kv2E3/8b0=` | `%USERPROFILE%\.nexa-publisher\keys\nexa-harness\backup.private.pem`  |

The public keys are compiled into `TRUSTED_SCRIPT_KEYS` (`apps/vscode-extension/src/scriptTrust.ts`) and copied, as public data only, to `publisher-config-mgmt/apps/nexa-harness/script-keys.json`. The folder also holds `public-keys.json` for reference. The private PEM files are unencrypted PKCS#8 and exist **only** in that folder. No repository, CI secret or Cloudflare setting contains them, and `publisher-config-mgmt/.gitignore` ignores `*.pem`, `*.key` and `*.private.*`.

### 10.2 Commands used to create them

Run from the `nexa-harness` repository root after `pnpm --filter @nexa-harness/runtime build`:

```powershell
$dir = Join-Path $env:USERPROFILE ".nexa-publisher\keys\nexa-harness"
node tools\script-release\cli.mjs keygen --out $dir --name release
node tools\script-release\cli.mjs keygen --out $dir --name backup

# Node's file mode is ignored on Windows: restrict the folder and each file to the current user.
$root = Join-Path $env:USERPROFILE ".nexa-publisher"
icacls $root /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F"
Get-ChildItem -Force $dir -File | ForEach-Object { icacls $_.FullName /inheritance:r /grant:r "${env:USERNAME}:F" }
icacls $dir   # expect only <machine>\<user>:(OI)(CI)(F)
```

`keygen` refuses to overwrite an existing file, so the keys cannot be replaced by accident. Each file grant is applied separately because a recursive `/T` grant left the files with an empty ACL that no one could read.

**Publisher custody tasks still to do (manual):**

1. Copy `backup.private.pem` to offline media, such as an encrypted USB drive or a password-manager attachment, kept apart from this PC. Then delete it from the folder. It is only needed for revocations and emergency releases.
2. Keep a second offline copy of `release.private.pem`. Losing it is recoverable: backup-signed releases are also accepted, and a new extension release can trust a replacement key. But recovery is slower.
3. These files are restricted to the user account only, so backup software running as SYSTEM cannot read them. Take the offline copies by hand.

### 10.3 Publishing a script release

The source of truth is `publisher-config-mgmt/apps/nexa-harness/scripts/`, holding `catalog.json` and `javascript/*.js`.

```bat
cd C:\SRI\DEV\PROJECTS\publisher-config-mgmt\apps\nexa-harness
rem 1. Edit scripts\catalog.json and scripts\javascript\*.js, then review the diff.
rem 2. Sign: next snapshot number, release key from %USERPROFILE%\.nexa-publisher\keys\nexa-harness.
sign-scripts.bat
rem 3. Bump version.txt (e.g. 1.5.0 -> 1.6.0) so clients are offered the update.
rem 4. Validate without writing, then publish (wrangler deploy).
node publish.mjs --check
publish.bat
```

`sign-scripts.bat` calls `nexa-harness/tools/script-release/cli.mjs`. It looks for the repository in `NEXA_HARNESS_REPO` or the sibling checkout, so build the runtime there first. It signs and then runs the full product verifier. Options: `--version <n>`, `--min-ext <x.y.z>`, `--key <pem>`, `--harness <repo>`.

Before staging, `publish.mjs` runs the following checks; any failure stops the publish:

- the signature must verify with a key in `script-keys.json`;
- `scripts/` must contain exactly the signed files, with no unsigned additions or edits;
- revocations require the backup key;
- the snapshot cannot drop below the staged one or be re-signed with different content.

It then copies only the signed files to `cloudflare-pre-push/scripts/`, which is served at `https://flex-coding-agent-config.sriyell.workers.dev/config/nexa-harness/scripts/`.

**Why the release is not in `manifest.json`:** the NexaCommons folder-manifest schema only accepts known top-level folders (`prompts`, `skills`, `mcp`, `models`, `app-config`, `voice`, `agent-nexus`). A `scripts/...` entry would fail validation and break the whole config sync. The signature, not the manifest hash, authenticates scripts.

**Client side:**

1. On startup or **Nexa: Retry Configuration Sync**, when the publisher is reachable and no newer configuration is pending, the extension downloads the hosted release unless it already applied a release for that config version.
   - It fetches `release.json`, then `release.json.sig`, then only the listed files.
   - Each response is size-bounded, and redirects are refused.
2. It verifies the download with the compiled-in keys, rollback floor and revocations.
3. It installs the verified files in `%USERPROFILE%\.nexa\configs\nexa-harness\scripts` (before 0.4.0: `configs\apps\nexa-harness\scripts`) and keeps a separate verified copy in VS Code global storage (`verified-scripts/v<n>`). If config sync removes the app's `scripts` directory, the toolbox can restore it from the re-verified cache without downloading or executing any scripts.
4. An absent, partial, or rejected release is retried on the next start and does not replace the previous verified cache. If writing the app directory fails, look for `scripts.publisher.install_failed` in the logs. Config sync never writes scripts into the `user` directory.
5. Declining a config update also defers the hosted scripts while the newer config is pending.

### 10.4 Emergency revocation of the release key

```bat
sign-scripts.bat --key "%USERPROFILE%\.nexa-publisher\keys\nexa-harness\backup.private.pem" --revoke 9c3fd4fe8f9fdcbd
```

Then bump `version.txt` and publish. Clients that accept this backup-signed release permanently refuse the revoked key. Ship an extension release that trusts a replacement release key and adds the revoked ID to `REVOKED_SCRIPT_KEY_IDS`; see §5.5 and §5.6.
