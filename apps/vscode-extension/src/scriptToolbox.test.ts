import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createScriptRelease,
  generateScriptSigningKey,
  scriptKeyId,
  type TrustedScriptKey,
} from "@nexa-harness/runtime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentWorkspace } from "./agentTools.js";
import type { Logger } from "./logging.js";
import { pinnedScriptPort } from "./scriptRunner.js";
import { ScriptToolbox, type ScriptToolboxState } from "./scriptToolbox.js";

const EXAMPLES = fileURLToPath(
  new URL("../../../tools/script-release/example-scripts", import.meta.url),
);
const releaseKey = generateScriptSigningKey();
const backupKey = generateScriptSigningKey();
const trustedKeys: TrustedScriptKey[] = [
  { role: "release", publicKey: releaseKey.publicKey },
  { role: "backup", publicKey: backupKey.publicKey },
];

let base: string;
let publisherDir: string;
let cacheDir: string;
let project: string;

function listFiles(dir: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (!entry.name.startsWith("release.json"))
        files.set(relative(dir, path).split(sep).join("/"), readFileSync(path));
    }
  };
  walk(dir);
  return files;
}

function publish(
  version: number,
  options: {
    key?: string;
    revokedKeyIds?: string[];
    scripts?: Record<string, string>;
  } = {},
): void {
  for (const [path, text] of Object.entries(options.scripts ?? {}))
    writeFileSync(join(publisherDir, ...path.split("/")), text);
  const signed = createScriptRelease({
    app: "nexa-harness",
    snapshotVersion: version,
    minExtensionVersion: "0.1.0",
    files: listFiles(publisherDir),
    privateKeyPem: options.key ?? releaseKey.privateKeyPem,
    ...(options.revokedKeyIds ? { revokedKeyIds: options.revokedKeyIds } : {}),
  });
  writeFileSync(join(publisherDir, "release.json"), signed.releaseBytes);
  writeFileSync(join(publisherDir, "release.json.sig"), signed.signature);
}

function memento(): ScriptToolboxState & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>();
  return {
    values,
    get: <T>(key: string) => values.get(key) as T | undefined,
    update: async (key: string, value: unknown) => {
      values.set(key, value);
    },
  };
}

const logs: unknown[][] = [];
const logger = {
  log: (...args: unknown[]) => logs.push(args),
  child: () => logger,
} as unknown as Logger;

function toolbox(state = memento(), keys = trustedKeys) {
  return new ScriptToolbox({
    app: "nexa-harness",
    extensionVersion: "0.1.0",
    publisherDir,
    cacheDir,
    state,
    trustedKeys: keys,
    revokedKeyIds: [],
    minSnapshotVersion: 1,
    logger,
  });
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "nexa-scripts-"));
  publisherDir = join(base, "publisher");
  cacheDir = join(base, "cache");
  project = join(base, "project");
  cpSync(EXAMPLES, publisherDir, { recursive: true });
  mkdirSync(project);
  writeFileSync(join(project, "notes.txt"), "one two  three\nfour\n");
  writeFileSync(join(base, "outside.txt"), "secret");
  logs.length = 0;
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("ScriptToolbox", () => {
  it("stays unavailable without trusted keys or a valid signature", async () => {
    publish(1);
    const noKeys = toolbox(memento(), []);
    await noKeys.refresh();
    expect(noKeys.current).toBeUndefined();

    writeFileSync(
      join(publisherDir, "javascript", "word-count.js"),
      "/* changed */",
    );
    const tampered = toolbox();
    await tampered.refresh();
    expect(tampered.current).toBeUndefined();
    expect(JSON.stringify(logs)).toContain("file.mismatch");
    expect(JSON.stringify(logs)).not.toContain(publisherDir);
  });

  it("caches the verified release, falls back to it and refuses rollback", async () => {
    const state = memento();
    publish(2);
    const first = toolbox(state);
    await first.refresh();
    expect(first.current?.snapshotVersion).toBe(2);
    expect(state.values.get("nexa.scripts.highestVersion")).toBe(2);

    // A tampered publisher copy falls back to the re-verified cache.
    writeFileSync(join(publisherDir, "catalog.json"), "[]");
    const second = toolbox(state);
    await second.refresh();
    expect(second.current?.snapshotVersion).toBe(2);

    // An older, validly signed release is rejected as a rollback.
    publish(1);
    rmSync(cacheDir, { recursive: true, force: true });
    const third = toolbox(state);
    await third.refresh();
    expect(third.current).toBeUndefined();
    expect(JSON.stringify(logs)).toContain("release.rollback");
  });

  it("records backup-signed revocations so the revoked key is refused afterwards", async () => {
    const state = memento();
    publish(3, {
      key: backupKey.privateKeyPem,
      revokedKeyIds: [scriptKeyId(releaseKey.publicKey)],
    });
    await toolbox(state).refresh();
    expect(state.values.get("nexa.scripts.revokedKeyIds")).toEqual([
      scriptKeyId(releaseKey.publicKey),
    ]);
    publish(4);
    rmSync(cacheDir, { recursive: true, force: true });
    const after = toolbox(state);
    await after.refresh();
    expect(after.current).toBeUndefined();
  });

  it("installs a verified hosted release and restores it from cache after config sync removes it", async () => {
    const state = memento();
    publish(7);
    const hosted = join(base, "hosted");
    cpSync(publisherDir, hosted, { recursive: true });
    rmSync(publisherDir, { recursive: true, force: true });
    const remote = async (path: string) => {
      try {
        return readFileSync(join(hosted, ...path.split("/")));
      } catch {
        return undefined;
      }
    };

    const first = toolbox(state);
    expect(await first.refresh({ remote })).toBe("applied");
    expect(first.current?.snapshotVersion).toBe(7);
    expect(listFiles(publisherDir)).toEqual(listFiles(hosted));
    for (const name of ["release.json", "release.json.sig"])
      expect(readFileSync(join(publisherDir, name))).toEqual(
        readFileSync(join(hosted, name)),
      );

    rmSync(publisherDir, { recursive: true, force: true });
    const offline = toolbox(state);
    expect(await offline.refresh()).toBe("skipped");
    expect(offline.current?.snapshotVersion).toBe(7);
    expect(listFiles(publisherDir)).toEqual(listFiles(hosted));
  });

  it("does not mark a hosted release applied when neither destination is writable", async () => {
    publish(7);
    const hosted = join(base, "hosted");
    cpSync(publisherDir, hosted, { recursive: true });
    rmSync(publisherDir, { recursive: true, force: true });
    writeFileSync(publisherDir, "publisher blocker");
    writeFileSync(cacheDir, "cache blocker");
    const box = toolbox();
    const remote = async (path: string) =>
      readFileSync(join(hosted, ...path.split("/")));

    expect(await box.refresh({ remote })).toBe("failed");
    expect(readFileSync(publisherDir, "utf8")).toBe("publisher blocker");
    expect(readFileSync(cacheDir, "utf8")).toBe("cache blocker");
    expect(JSON.stringify(logs)).toContain("scripts.publisher.install_failed");

    rmSync(publisherDir);
    rmSync(cacheDir);
    expect(await box.refresh({ remote })).toBe("applied");
    expect(listFiles(publisherDir)).toEqual(listFiles(hosted));
  });

  it("keeps the previous install when the hosted release is absent, partial, tampered or down", async () => {
    const state = memento();
    publish(7);
    const hosted = join(base, "hosted");
    cpSync(publisherDir, hosted, { recursive: true });
    const remote = async (path: string) => {
      try {
        return readFileSync(join(hosted, ...path.split("/")));
      } catch {
        return undefined;
      }
    };

    expect(
      await toolbox(state).refresh({ remote: async () => undefined }),
    ).toBe("absent");
    const partial = toolbox(state);
    expect(
      await partial.refresh({
        remote: (path) =>
          path === "release.json.sig"
            ? Promise.resolve(undefined)
            : remote(path),
      }),
    ).toBe("failed");
    expect(partial.current?.snapshotVersion).toBe(7);

    writeFileSync(join(hosted, "javascript", "word-count.js"), "/* evil */");
    const tampered = toolbox(state);
    expect(await tampered.refresh({ remote })).toBe("failed");
    expect(tampered.current?.snapshotVersion).toBe(7);
    expect(JSON.stringify(logs)).toContain("file.mismatch");

    const down = toolbox(state);
    expect(
      await down.refresh({
        remote: async () => {
          throw new Error("HTTP 503");
        },
      }),
    ).toBe("failed");
    expect(down.current?.snapshotVersion).toBe(7);
    expect(listFiles(publisherDir)).not.toEqual(listFiles(hosted));
  });
});

describe.runIf(process.platform === "win32")("pinned script port", () => {
  async function port(scripts?: Record<string, string>) {
    publish(5, scripts ? { scripts } : {});
    const box = toolbox();
    await box.refresh();
    const pinned = box.current!;
    return {
      box,
      port: pinnedScriptPort({
        pinned,
        current: () => box.current,
        workspace: new AgentWorkspace(project),
      }),
    };
  }
  const signal = new AbortController().signal;

  it("searches and runs a verified script under the Node permission model", async () => {
    const { port: scripts } = await port();
    expect(
      JSON.parse(scripts.search({ query: "word count" }).content).matches[0].id,
    ).toBe("text.word_count");
    const result = await scripts.run(
      "text.word_count",
      { path: "notes.txt" },
      signal,
    );
    expect(JSON.parse(result.content)).toEqual({
      ok: true,
      scriptId: "text.word_count",
      data: { words: 4 },
    });
  }, 20_000);

  it("rejects invalid arguments and paths outside the project before running", async () => {
    const { port: scripts } = await port();
    for (const args of [
      {},
      { path: "notes.txt", extra: true },
      { path: "../outside.txt" },
    ])
      expect(
        (await scripts.run("text.word_count", args, signal)).errorCode,
      ).toBe("invalid_arguments");
    expect((await scripts.run("missing", {}, signal)).errorCode).toBe(
      "not_found",
    );
  });

  it("denies reads outside the granted inputs and fails closed on bad output or time", async () => {
    const outside = join(base, "outside.txt").replace(/\\/gu, "\\\\");
    const catalog = JSON.parse(
      readFileSync(join(EXAMPLES, "catalog.json"), "utf8"),
    );
    catalog[2].timeoutMs = 500;
    const { port: scripts } = await port({
      "catalog.json": JSON.stringify(catalog),
      "javascript/word-count.js": `require("node:fs").readFileSync("${outside}"); process.stdout.write("{}");`,
      "javascript/line-count.js": `process.stdout.write("not json");`,
      "javascript/file-size.js": `setTimeout(() => {}, 60000);`,
    });
    const denied = await scripts.run(
      "text.word_count",
      { path: "notes.txt" },
      signal,
    );
    expect(denied.errorCode).toBe("execution_failed");
    expect(denied.content).not.toContain("secret");
    expect(
      (await scripts.run("text.line_count", { path: "notes.txt" }, signal))
        .errorCode,
    ).toBe("invalid_output");
    expect(
      (await scripts.run("file.size", { path: "notes.txt" }, signal)).errorCode,
    ).toBe("timeout");
  }, 30_000);

  it("fails closed when the release changes during the turn", async () => {
    const { box, port: scripts } = await port();
    publish(6);
    await box.refresh();
    expect(
      (await scripts.run("text.word_count", { path: "notes.txt" }, signal))
        .errorCode,
    ).toBe("stale_snapshot");
  });
});
