import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CONFIG_BUNDLE_FORMAT,
  applyConfigBundle,
  collectUserZone,
  parseConfigBundle,
} from "./configBundle.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.map((root) => rm(root, { recursive: true, force: true })),
  );
  roots.length = 0;
});

async function zone(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nexa-bundle-"));
  roots.push(root);
  return root;
}

const bundle = (files: unknown) => ({
  format: CONFIG_BUNDLE_FORMAT,
  schemaVersion: 1,
  exportedAt: "2026-12-23T00:00:00.000Z",
  files,
});

describe("configuration bundle", () => {
  it("exports the user zone without credentials and imports it elsewhere", async () => {
    const source = await zone();
    await writeFile(join(source, "settings.json"), '{"schemaVersion":1}\n');
    await mkdir(join(source, "prompts"));
    await writeFile(join(source, "prompts", "style.md"), "Be brief.\n");
    await writeFile(
      join(source, "prompts", "leak.md"),
      "api_key = sk-abcdefghijklmnopqrstuv\n",
    );
    await writeFile(join(source, "unrelated.txt"), "not configuration");

    const { bundle: exported, skippedSecrets } = await collectUserZone(source);
    expect(exported.files.map((file) => file.path)).toEqual([
      "settings.json",
      "prompts/style.md",
    ]);
    expect(skippedSecrets).toBe(1);

    const target = await zone();
    await mkdir(join(target, "prompts"));
    await writeFile(join(target, "prompts", "keep.md"), "Mine.\n");
    const parsed = parseConfigBundle(JSON.parse(JSON.stringify(exported)));
    expect(await applyConfigBundle(target, parsed)).toBe(2);
    expect(await readFile(join(target, "prompts", "style.md"), "utf8")).toBe(
      "Be brief.\n",
    );
    expect(await readFile(join(target, "prompts", "keep.md"), "utf8")).toBe(
      "Mine.\n",
    );
  });

  it.each([
    ["traversal", "../outside.json"],
    ["absolute", "C:/outside.json"],
    ["backslash", "prompts\\x.md"],
    ["unknown folder", "scripts/run.json"],
    ["executable", "skills/demo/run.ps1"],
  ])("refuses a %s path", (_name, path) => {
    expect(() => parseConfigBundle(bundle([{ path, content: "" }]))).toThrow(
      "outside the user zone",
    );
  });

  it("refuses foreign files, duplicates and embedded credentials", () => {
    expect(() => parseConfigBundle({ files: [] })).toThrow("not a Nexa");
    expect(() =>
      parseConfigBundle(
        bundle([
          { path: "models/a.json", content: "{}" },
          { path: "models/A.json", content: "{}" },
        ]),
      ),
    ).toThrow("twice");
    expect(() =>
      parseConfigBundle(
        bundle([
          {
            path: "mcp/mcp.json",
            content: '{"token":"api_key = sk-abcdefghijklmnopqrstuv"}',
          },
        ]),
      ),
    ).toThrow("credential");
  });

  it("does not write through a link planted in the user zone", async () => {
    const target = await zone();
    const outside = await zone();
    try {
      await symlink(outside, join(target, "prompts"), "junction");
    } catch {
      return; // Link creation is not permitted on this machine.
    }
    await expect(
      applyConfigBundle(
        target,
        parseConfigBundle(bundle([{ path: "prompts/x.md", content: "x" }])),
      ),
    ).rejects.toThrow("link");
  });
});
