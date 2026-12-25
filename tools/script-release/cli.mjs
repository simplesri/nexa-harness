#!/usr/bin/env node
// Publisher-side signing for Nexa script releases. Requires `pnpm --filter @nexa-harness/runtime build`.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import {
  createScriptRelease,
  generateScriptSigningKey,
  verifyScriptRelease,
} from "../../packages/runtime/dist/scriptRelease.js";

const USAGE = `Usage:
  node tools/script-release/cli.mjs keygen --out <dir> --name <release|backup>
  node tools/script-release/cli.mjs sign --dir <scripts> --key <private.pem> --version <n>
      [--app <app>] [--min-extension <x.y.z>] [--revoke <keyId,...>]
  node tools/script-release/cli.mjs verify --dir <scripts> --release-key <base64>
      [--app <app>] [--backup-key <base64>] [--extension-version <x.y.z>]`;

function fail(message) {
  process.stderr.write(`${message}\n\n${USAGE}\n`);
  process.exit(1);
}

async function releaseFiles(dir) {
  const files = new Map([
    ["catalog.json", await readFile(join(dir, "catalog.json"))],
  ]);
  let names = [];
  try {
    names = await readdir(join(dir, "javascript"));
  } catch {
    // A release without scripts is valid but unusual.
  }
  for (const name of names.filter((entry) => entry.endsWith(".js")).sort())
    files.set(
      `javascript/${name}`,
      await readFile(join(dir, "javascript", name)),
    );
  return files;
}

async function keygen(values) {
  if (!values.out || !values.name) fail("keygen needs --out and --name.");
  const key = generateScriptSigningKey();
  await mkdir(values.out, { recursive: true });
  const path = join(values.out, `${values.name}.private.pem`);
  await writeFile(path, key.privateKeyPem, { flag: "wx", mode: 0o600 });
  process.stdout.write(
    `${JSON.stringify({ role: values.name, keyId: key.keyId, publicKey: key.publicKey }, null, 2)}\n` +
      `Private key written to ${path}. Keep it offline; never commit or publish it.\n`,
  );
}

async function sign(values) {
  if (!values.dir || !values.key || !values.version)
    fail("sign needs --dir, --key and --version.");
  const snapshotVersion = Number(values.version);
  if (!Number.isSafeInteger(snapshotVersion) || snapshotVersion < 1)
    fail("--version must be a positive integer.");
  const signed = createScriptRelease({
    app: values.app ?? "nexa-harness",
    snapshotVersion,
    minExtensionVersion: values["min-extension"] ?? "0.0.0",
    files: await releaseFiles(values.dir),
    privateKeyPem: await readFile(values.key, "utf8"),
    ...(values.revoke
      ? { revokedKeyIds: values.revoke.split(",").map((id) => id.trim()) }
      : {}),
  });
  await writeFile(join(values.dir, "release.json"), signed.releaseBytes);
  await writeFile(
    join(values.dir, "release.json.sig"),
    `${signed.signature}\n`,
  );
  process.stdout.write(
    `Signed snapshot ${snapshotVersion} with key ${signed.keyId}.\n`,
  );
}

async function verify(values) {
  if (!values.dir || !values["release-key"])
    fail("verify needs --dir and --release-key.");
  const trustedKeys = [{ role: "release", publicKey: values["release-key"] }];
  if (values["backup-key"])
    trustedKeys.push({ role: "backup", publicKey: values["backup-key"] });
  const release = await verifyScriptRelease(
    {
      releaseBytes: await readFile(join(values.dir, "release.json")),
      signature: await readFile(join(values.dir, "release.json.sig"), "utf8"),
      readFile: (path) =>
        readFile(join(values.dir, ...path.split("/"))).catch(() => undefined),
    },
    {
      app: values.app ?? "nexa-harness",
      extensionVersion: values["extension-version"] ?? "999.0.0",
      trustedKeys,
      revokedKeyIds: new Set(),
      minSnapshotVersion: 1,
    },
  );
  process.stdout.write(
    `Verified snapshot ${release.snapshotVersion} signed by ${release.signerRole} key ${release.signerKeyId}: ${release.catalog.entries.length} scripts.\n`,
  );
}

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    out: { type: "string" },
    name: { type: "string" },
    dir: { type: "string" },
    key: { type: "string" },
    version: { type: "string" },
    app: { type: "string" },
    "min-extension": { type: "string" },
    revoke: { type: "string" },
    "release-key": { type: "string" },
    "backup-key": { type: "string" },
    "extension-version": { type: "string" },
  },
});

try {
  if (command === "keygen") await keygen(values);
  else if (command === "sign") await sign(values);
  else if (command === "verify") await verify(values);
  else fail(`Unknown command: ${command ?? "(none)"}`);
} catch (error) {
  process.stderr.write(
    `Failed: ${error && typeof error === "object" && "code" in error ? error.code : error instanceof Error ? error.message : "unknown error"}\n`,
  );
  process.exit(1);
}
