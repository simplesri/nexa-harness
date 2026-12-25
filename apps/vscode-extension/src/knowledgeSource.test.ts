import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Logger } from "./logging.js";
import {
  KnowledgeSourceStore,
  knowledgeSourceStorePath,
  validSourceRoot,
} from "./knowledgeSource.js";

let userRoot: string;

const logger: Logger = {
  log: () => {},
  child: () => logger,
} as unknown as Logger;

beforeEach(() => {
  userRoot = mkdtempSync(join(tmpdir(), "nexa-user-"));
});

afterEach(() => {
  rmSync(userRoot, { recursive: true, force: true });
});

describe("knowledge source store", () => {
  it("accepts only absolute folder paths", () => {
    expect(validSourceRoot("C:\\work\\repo")).toBe("C:\\work\\repo");
    expect(validSourceRoot("/work/repo")).toBe("/work/repo");
    expect(validSourceRoot("relative\\folder")).toBeUndefined();
    expect(validSourceRoot("")).toBeUndefined();
    expect(validSourceRoot(undefined)).toBeUndefined();
    expect(validSourceRoot(42)).toBeUndefined();
    expect(validSourceRoot("C:\\bad\0path")).toBeUndefined();
  });

  it("persists, reloads and clears the chosen source folder", async () => {
    const path = knowledgeSourceStorePath(userRoot);
    expect(path).toBe(join(userRoot, "knowledge", "source.json"));
    const store = new KnowledgeSourceStore(path, logger);
    expect(await store.sourceRoot()).toBeUndefined();
    await store.set("C:\\work\\repo");
    expect(await store.sourceRoot()).toBe("C:\\work\\repo");
    expect(JSON.parse(readFileSync(path ?? "", "utf8"))).toEqual({
      schemaVersion: 1,
      sourceRoot: "C:\\work\\repo",
    });
    // A fresh instance reads the saved value back.
    expect(
      await new KnowledgeSourceStore(path, logger).sourceRoot(),
    ).toBe("C:\\work\\repo");
    await store.clear();
    expect(await store.sourceRoot()).toBeUndefined();
    // An invalid path is rejected and leaves the saved value untouched.
    await store.set("C:\\work\\again");
    await expect(store.set("not-absolute")).rejects.toThrow();
    expect(await store.sourceRoot()).toBe("C:\\work\\again");
  });

  it("has no store path without a project user zone", () => {
    expect(knowledgeSourceStorePath(undefined)).toBeUndefined();
  });
});
