import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { z } from "zod";
import {
  LOCAL_SCRIPT_FILE_PATTERN,
  parseLocalScriptCatalog,
  type LocalScriptCatalog,
} from "./localScripts.js";

export const SCRIPT_RELEASE_FILE = "release.json";
export const SCRIPT_SIGNATURE_FILE = "release.json.sig";
export const SCRIPT_CATALOG_FILE = "catalog.json";
export const MAX_SCRIPT_RELEASE_BYTES = 64 * 1024;
export const MAX_SCRIPT_FILE_BYTES = 1024 * 1024;
export const MAX_SCRIPT_RELEASE_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_RELEASE_FILES = 101;

export type ScriptKeyRole = "release" | "backup";

/** A compiled-in publisher key: Ed25519 raw public key, base64. */
export interface TrustedScriptKey {
  readonly role: ScriptKeyRole;
  readonly publicKey: string;
}

export type ScriptReleaseErrorCode =
  | "release.too_large"
  | "release.invalid"
  | "signature.invalid"
  | "signature.untrusted"
  | "release.app"
  | "release.extension_version"
  | "release.rollback"
  | "release.revocation_not_allowed"
  | "file.missing"
  | "file.mismatch"
  | "file.too_large"
  | "catalog.invalid"
  | "catalog.file_unlisted";

/** Carries only a static code so callers can log it without paths or contents. */
export class ScriptReleaseError extends Error {
  readonly code: ScriptReleaseErrorCode;

  constructor(code: ScriptReleaseErrorCode) {
    super(`Script release rejected: ${code}.`);
    this.code = code;
  }
}

const keyIdSchema = z.string().regex(/^[0-9a-f]{16}$/);
const releasePath = z
  .string()
  .max(120)
  .refine(
    (path) =>
      path === SCRIPT_CATALOG_FILE || LOCAL_SCRIPT_FILE_PATTERN.test(path),
  );
const releaseSchema = z.strictObject({
  type: z.literal("nexa.scripts.release"),
  schemaVersion: z.literal(1),
  app: z.string().min(1).max(64),
  snapshotVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  minExtensionVersion: z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
  issuedAt: z.string().max(40),
  keyId: keyIdSchema,
  revokedKeyIds: z.array(keyIdSchema).max(32).optional(),
  files: z
    .array(
      z.strictObject({
        path: releasePath,
        size: z.number().int().min(0).max(MAX_SCRIPT_FILE_BYTES),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1)
    .max(MAX_RELEASE_FILES),
});
export type ScriptReleaseStatement = z.infer<typeof releaseSchema>;

export interface ScriptReleasePolicy {
  readonly app: string;
  readonly extensionVersion: string;
  readonly trustedKeys: readonly TrustedScriptKey[];
  /** Compiled-in revocations plus those accepted from earlier backup-signed releases. */
  readonly revokedKeyIds: ReadonlySet<string>;
  /** max(compiled-in floor, highest version accepted on this machine). */
  readonly minSnapshotVersion: number;
}

export interface VerifiedScriptRelease {
  readonly snapshotVersion: number;
  readonly signerKeyId: string;
  readonly signerRole: ScriptKeyRole;
  readonly revokedKeyIds: readonly string[];
  readonly catalog: LocalScriptCatalog;
  /** Exact verified bytes keyed by release path, including the catalog. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly releaseBytes: Uint8Array;
  readonly signature: string;
}

function rawPublicKey(publicKey: string): Buffer {
  const raw = Buffer.from(publicKey, "base64");
  if (raw.length !== 32 || raw.toString("base64") !== publicKey.trim())
    throw new Error("Invalid Ed25519 public key.");
  return raw;
}

function publicKeyObject(publicKey: string): KeyObject {
  return createPublicKey({
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: rawPublicKey(publicKey).toString("base64url"),
    },
    format: "jwk",
  });
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Stable short identifier: the first 16 hex characters of SHA-256 over the raw public key. */
export function scriptKeyId(publicKey: string): string {
  return sha256(rawPublicKey(publicKey)).slice(0, 16);
}

function publicKeyOf(key: KeyObject): string {
  const publicKey = key.type === "public" ? key : createPublicKey(key);
  const jwk = publicKey.export({ format: "jwk" });
  if (typeof jwk.x !== "string") throw new Error("Not an Ed25519 key.");
  return Buffer.from(jwk.x, "base64url").toString("base64");
}

/** Generates a publisher key pair. The private key must stay in publisher custody. */
export function generateScriptSigningKey(): {
  readonly publicKey: string;
  readonly keyId: string;
  readonly privateKeyPem: string;
} {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKeyOf(publicKey);
  return {
    publicKey: raw,
    keyId: scriptKeyId(raw),
    privateKeyPem: privateKey
      .export({ format: "pem", type: "pkcs8" })
      .toString(),
  };
}

export interface CreateScriptReleaseInput {
  readonly app: string;
  readonly snapshotVersion: number;
  readonly minExtensionVersion: string;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly privateKeyPem: string;
  readonly revokedKeyIds?: readonly string[];
  readonly issuedAt?: string;
}

/** Builds and signs a release statement over the exact bytes it returns. */
export function createScriptRelease(input: CreateScriptReleaseInput): {
  readonly releaseBytes: Uint8Array;
  readonly signature: string;
  readonly keyId: string;
} {
  const privateKey = createPrivateKey(input.privateKeyPem);
  const keyId = scriptKeyId(publicKeyOf(privateKey));
  const statement = releaseSchema.parse({
    type: "nexa.scripts.release",
    schemaVersion: 1,
    app: input.app,
    snapshotVersion: input.snapshotVersion,
    minExtensionVersion: input.minExtensionVersion,
    issuedAt: input.issuedAt ?? new Date().toISOString(),
    keyId,
    ...(input.revokedKeyIds?.length
      ? { revokedKeyIds: [...input.revokedKeyIds] }
      : {}),
    files: [...input.files.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, bytes]) => ({
        path,
        size: bytes.byteLength,
        sha256: sha256(bytes),
      })),
  });
  const releaseBytes = new TextEncoder().encode(
    `${JSON.stringify(statement, null, 2)}\n`,
  );
  const signature = sign(null, releaseBytes, privateKey).toString("base64");
  return { releaseBytes, signature, keyId };
}

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function decodeSignature(text: string): Buffer {
  const trimmed = text.trim();
  const bytes = Buffer.from(trimmed, "base64");
  if (bytes.length !== 64 || bytes.toString("base64") !== trimmed)
    throw new ScriptReleaseError("signature.invalid");
  return bytes;
}

function findSigner(
  releaseBytes: Uint8Array,
  signature: Buffer,
  policy: ScriptReleasePolicy,
): { readonly keyId: string; readonly role: ScriptKeyRole } {
  for (const key of policy.trustedKeys) {
    const keyId = scriptKeyId(key.publicKey);
    if (policy.revokedKeyIds.has(keyId)) continue;
    if (verify(null, releaseBytes, publicKeyObject(key.publicKey), signature))
      return { keyId, role: key.role };
  }
  throw new ScriptReleaseError("signature.untrusted");
}

/**
 * Verifies a signed script release before any of its bytes are used.
 * Only files listed in the signed statement are read; everything else is ignored.
 */
export async function verifyScriptRelease(
  input: {
    readonly releaseBytes: Uint8Array;
    readonly signature: string;
    readonly readFile: (path: string) => Promise<Uint8Array | undefined>;
  },
  policy: ScriptReleasePolicy,
): Promise<VerifiedScriptRelease> {
  if (input.releaseBytes.byteLength > MAX_SCRIPT_RELEASE_BYTES)
    throw new ScriptReleaseError("release.too_large");
  const signer = findSigner(
    input.releaseBytes,
    decodeSignature(input.signature),
    policy,
  );

  let statement: ScriptReleaseStatement;
  try {
    statement = releaseSchema.parse(
      JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(input.releaseBytes),
      ),
    );
  } catch {
    throw new ScriptReleaseError("release.invalid");
  }
  const revoked = statement.revokedKeyIds ?? [];
  if (statement.keyId !== signer.keyId || revoked.includes(signer.keyId))
    throw new ScriptReleaseError("release.invalid");
  // Only the backup key may revoke, so a stolen release key cannot revoke its replacement.
  if (revoked.length > 0 && signer.role !== "backup")
    throw new ScriptReleaseError("release.revocation_not_allowed");
  if (statement.app !== policy.app) throw new ScriptReleaseError("release.app");
  if (
    compareVersions(statement.minExtensionVersion, policy.extensionVersion) > 0
  )
    throw new ScriptReleaseError("release.extension_version");
  if (statement.snapshotVersion < policy.minSnapshotVersion)
    throw new ScriptReleaseError("release.rollback");

  const paths = statement.files.map((file) => file.path);
  if (
    new Set(paths).size !== paths.length ||
    !paths.includes(SCRIPT_CATALOG_FILE)
  )
    throw new ScriptReleaseError("release.invalid");
  if (
    statement.files.reduce((total, file) => total + file.size, 0) >
    MAX_SCRIPT_RELEASE_TOTAL_BYTES
  )
    throw new ScriptReleaseError("file.too_large");

  const files = new Map<string, Uint8Array>();
  for (const file of statement.files) {
    const bytes = await input.readFile(file.path);
    if (bytes === undefined) throw new ScriptReleaseError("file.missing");
    if (bytes.byteLength !== file.size || sha256(bytes) !== file.sha256)
      throw new ScriptReleaseError("file.mismatch");
    files.set(file.path, bytes);
  }

  let catalog: LocalScriptCatalog;
  try {
    catalog = parseLocalScriptCatalog(
      String(statement.snapshotVersion),
      JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          files.get(SCRIPT_CATALOG_FILE),
        ),
      ),
    );
  } catch {
    throw new ScriptReleaseError("catalog.invalid");
  }
  if (catalog.entries.some((entry) => !files.has(entry.file)))
    throw new ScriptReleaseError("catalog.file_unlisted");

  return {
    snapshotVersion: statement.snapshotVersion,
    signerKeyId: signer.keyId,
    signerRole: signer.role,
    revokedKeyIds: revoked,
    catalog,
    files,
    releaseBytes: input.releaseBytes,
    signature: input.signature.trim(),
  };
}
