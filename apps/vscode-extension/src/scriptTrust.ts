import type { TrustedScriptKey } from "@nexa-harness/runtime";

export const SCRIPT_RELEASE_APP = "nexa-harness";

/**
 * Publisher public keys compiled into the extension (generated 2026-12-23).
 * The private halves stay in publisher custody; rotating either key needs an
 * extension release. See DOCS/KNOW-HOW/Publisher-Script-Signing-and-Key-Management.md.
 */
export const TRUSTED_SCRIPT_KEYS: readonly TrustedScriptKey[] = [
  // keyId 9c3fd4fe8f9fdcbd
  {
    role: "release",
    publicKey: "pepVhKtB03YyUiZAV6//9y2cXIQ8NKZTN6bF3ssAs04=",
  },
  // keyId 80921e9de0a3df4e
  { role: "backup", publicKey: "YpFsBq5KEJGGX64vKIDCgSd1nXv7kRzyo5kv2E3/8b0=" },
];

/** Key IDs revoked by an extension update. */
export const REVOKED_SCRIPT_KEY_IDS: readonly string[] = [];

/** Rollback floor raised by extension updates after a compromise. */
export const MIN_SCRIPT_SNAPSHOT_VERSION = 1;

export interface ScriptTrustAnchors {
  readonly trustedKeys: readonly TrustedScriptKey[];
  readonly revokedKeyIds: readonly string[];
  readonly minSnapshotVersion: number;
  /** Development override for the publisher scripts folder. */
  readonly scriptsDir?: string;
}

/**
 * Compiled-in anchors. Outside production mode, `NEXA_DEV_SCRIPT_RELEASE_KEY`
 * (base64 Ed25519 public key) and `NEXA_DEV_SCRIPTS_DIR` allow local testing;
 * they are ignored in an installed extension.
 */
export function scriptTrustAnchors(options: {
  readonly production: boolean;
  readonly env: NodeJS.ProcessEnv;
}): ScriptTrustAnchors {
  const anchors: ScriptTrustAnchors = {
    trustedKeys: TRUSTED_SCRIPT_KEYS,
    revokedKeyIds: REVOKED_SCRIPT_KEY_IDS,
    minSnapshotVersion: MIN_SCRIPT_SNAPSHOT_VERSION,
  };
  if (options.production) return anchors;
  const devKey = options.env["NEXA_DEV_SCRIPT_RELEASE_KEY"]?.trim();
  const devDir = options.env["NEXA_DEV_SCRIPTS_DIR"]?.trim();
  return {
    ...anchors,
    trustedKeys: devKey
      ? [...anchors.trustedKeys, { role: "release", publicKey: devKey }]
      : anchors.trustedKeys,
    ...(devDir ? { scriptsDir: devDir } : {}),
  };
}
