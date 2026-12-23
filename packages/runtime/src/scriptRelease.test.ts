import { describe, expect, it } from "vitest";
import {
  createScriptRelease,
  generateScriptSigningKey,
  scriptKeyId,
  verifyScriptRelease,
  type ScriptReleasePolicy,
} from "./scriptRelease.js";

const encoder = new TextEncoder();
const catalog = [
  {
    id: "text.word_count",
    description: "Count words in a UTF-8 text file.",
    category: "text",
    file: "javascript/word-count.js",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
    readPathParams: ["path"],
  },
];
const release = generateScriptSigningKey();
const backup = generateScriptSigningKey();
const stranger = generateScriptSigningKey();

function files(
  catalogValue: unknown = catalog,
  script = "process.stdout.write('{}')",
): Map<string, Uint8Array> {
  return new Map([
    ["catalog.json", encoder.encode(JSON.stringify(catalogValue))],
    ["javascript/word-count.js", encoder.encode(script)],
  ]);
}

function policy(
  overrides: Partial<ScriptReleasePolicy> = {},
): ScriptReleasePolicy {
  return {
    app: "nexa-harness",
    extensionVersion: "0.1.0",
    trustedKeys: [
      { role: "release", publicKey: release.publicKey },
      { role: "backup", publicKey: backup.publicKey },
    ],
    revokedKeyIds: new Set(),
    minSnapshotVersion: 1,
    ...overrides,
  };
}

function signed(
  options: {
    readonly key?: string;
    readonly version?: number;
    readonly minExtensionVersion?: string;
    readonly revokedKeyIds?: readonly string[];
    readonly content?: Map<string, Uint8Array>;
  } = {},
) {
  const content = options.content ?? files();
  const result = createScriptRelease({
    app: "nexa-harness",
    snapshotVersion: options.version ?? 3,
    minExtensionVersion: options.minExtensionVersion ?? "0.1.0",
    files: content,
    privateKeyPem: options.key ?? release.privateKeyPem,
    ...(options.revokedKeyIds ? { revokedKeyIds: options.revokedKeyIds } : {}),
  });
  return {
    ...result,
    read:
      (served = content) =>
      (path: string) =>
        Promise.resolve(served.get(path)),
  };
}

async function rejection(
  promise: Promise<unknown>,
): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe("signed script releases", () => {
  it("verifies exact signed bytes and returns only listed files", async () => {
    const statement = signed();
    const verified = await verifyScriptRelease(
      {
        releaseBytes: statement.releaseBytes,
        signature: statement.signature,
        readFile: statement.read(),
      },
      policy(),
    );
    expect(verified.snapshotVersion).toBe(3);
    expect(verified.signerKeyId).toBe(scriptKeyId(release.publicKey));
    expect(verified.catalog.entries.map(({ id }) => id)).toEqual([
      "text.word_count",
    ]);
    expect([...verified.files.keys()].sort()).toEqual([
      "catalog.json",
      "javascript/word-count.js",
    ]);
  });

  it("rejects tampering, untrusted or revoked keys, rollback and unsupported extensions", async () => {
    const statement = signed();
    const input = {
      releaseBytes: statement.releaseBytes,
      signature: statement.signature,
      readFile: statement.read(),
    };
    const tampered = files(catalog, "require('child_process')");
    const changedRelease = new Uint8Array(statement.releaseBytes);
    changedRelease[20] ^= 1;
    const cases: Array<[Promise<unknown>, string]> = [
      [
        verifyScriptRelease(
          { ...input, readFile: statement.read(tampered) },
          policy(),
        ),
        "file.mismatch",
      ],
      [
        verifyScriptRelease(
          { ...input, releaseBytes: changedRelease },
          policy(),
        ),
        "signature.untrusted",
      ],
      [
        verifyScriptRelease(
          { ...input, readFile: () => Promise.resolve(undefined) },
          policy(),
        ),
        "file.missing",
      ],
      [
        verifyScriptRelease(
          input,
          policy({
            revokedKeyIds: new Set([scriptKeyId(release.publicKey)]),
          }),
        ),
        "signature.untrusted",
      ],
      [
        verifyScriptRelease(input, policy({ minSnapshotVersion: 4 })),
        "release.rollback",
      ],
      [
        verifyScriptRelease(input, policy({ extensionVersion: "0.0.9" })),
        "release.extension_version",
      ],
      [verifyScriptRelease(input, policy({ app: "other-app" })), "release.app"],
    ];
    const untrusted = signed({ key: stranger.privateKeyPem });
    cases.push([
      verifyScriptRelease(
        {
          releaseBytes: untrusted.releaseBytes,
          signature: untrusted.signature,
          readFile: untrusted.read(),
        },
        policy(),
      ),
      "signature.untrusted",
    ]);
    for (const [promise, code] of cases)
      expect(await rejection(promise)).toBe(code);
  });

  it("lets only the backup key revoke and rejects catalog entries outside the release", async () => {
    const strangerId = scriptKeyId(stranger.publicKey);
    const byRelease = signed({ revokedKeyIds: [strangerId] });
    expect(
      await rejection(
        verifyScriptRelease(
          {
            releaseBytes: byRelease.releaseBytes,
            signature: byRelease.signature,
            readFile: byRelease.read(),
          },
          policy(),
        ),
      ),
    ).toBe("release.revocation_not_allowed");

    const byBackup = signed({
      key: backup.privateKeyPem,
      revokedKeyIds: [scriptKeyId(release.publicKey)],
    });
    const verified = await verifyScriptRelease(
      {
        releaseBytes: byBackup.releaseBytes,
        signature: byBackup.signature,
        readFile: byBackup.read(),
      },
      policy(),
    );
    expect(verified.signerRole).toBe("backup");
    expect(verified.revokedKeyIds).toEqual([scriptKeyId(release.publicKey)]);

    const unlisted = new Map([
      [
        "catalog.json",
        encoder.encode(
          JSON.stringify([{ ...catalog[0], file: "javascript/other.js" }]),
        ),
      ],
    ]);
    const statement = signed({ content: unlisted });
    expect(
      await rejection(
        verifyScriptRelease(
          {
            releaseBytes: statement.releaseBytes,
            signature: statement.signature,
            readFile: statement.read(),
          },
          policy(),
        ),
      ),
    ).toBe("catalog.file_unlisted");
  });
});
