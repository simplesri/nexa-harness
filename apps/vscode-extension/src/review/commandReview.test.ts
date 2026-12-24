import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Logger } from "../logging.js";
import { CommandReview, type ReviewMemento } from "./commandReview.js";

const logger = { log: () => {}, child: () => logger } as unknown as Logger;
let base: string;

function repo(name: string): string {
  const dir = join(base, name);
  mkdirSync(dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  git("init", "-q");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git("add", ".");
  git(
    "-c",
    "user.email=test@example.com",
    "-c",
    "user.name=test",
    "commit",
    "-q",
    "-m",
    "init",
  );
  return dir;
}

function memento(): ReviewMemento {
  const values = new Map<string, unknown>();
  return {
    get: <T>(key: string) => values.get(key) as T | undefined,
    update: async (key, value) => void values.set(key, value),
  };
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "nexa-cmd-review-"));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("CommandReview", () => {
  it("records command changes in the project and in added folders", async () => {
    const project = repo("app");
    const sibling = repo("lib");
    const state = memento();
    const onChange = vi.fn();
    const review = new CommandReview({
      workspaceFolders: () => [project],
      state,
      enabled: () => true,
      onChange,
      logger,
    });
    expect((await review.addRoot(sibling))?.kind).toBe("external");
    expect(await review.addRoot(sibling)).toBeUndefined();

    await review.observe(async () => {
      writeFileSync(join(project, "a.txt"), "two\n");
      writeFileSync(join(sibling, "new.txt"), "x\n");
    });
    expect(review.changes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ root: "app", path: "a.txt", kind: "modify" }),
        expect.objectContaining({
          root: "lib",
          path: "new.txt",
          kind: "create",
        }),
      ]),
    );
    expect(onChange).toHaveBeenCalled();

    // Persisted per workspace: a new instance restores roots and changes.
    const restored = new CommandReview({
      workspaceFolders: () => [project],
      state,
      enabled: () => true,
      onChange: () => {},
      logger,
    });
    expect(restored.rootInfo()).toEqual([
      { name: "app", kind: "workspace" },
      { name: "lib", kind: "external" },
    ]);
    expect(restored.count).toBe(2);

    expect(await restored.undo("app", "a.txt")).toBe(true);
    expect(readFileSync(join(project, "a.txt"), "utf8")).toMatch(/^one\r?\n$/u);
    expect(await restored.removeRoot("app")).toBe(false);
    expect(await restored.removeRoot("lib")).toBe(true);
    expect(restored.count).toBe(0);
  }, 30_000);

  it("observes nothing when disabled and only opens files inside a root", async () => {
    const project = repo("app");
    const review = new CommandReview({
      workspaceFolders: () => [project],
      state: memento(),
      enabled: () => false,
      onChange: () => {},
      logger,
    });
    await review.observe(async () =>
      writeFileSync(join(project, "a.txt"), "two\n"),
    );
    expect(review.count).toBe(0);
    expect(review.absolutePath("app", "a.txt")).toBeDefined();
    expect(review.absolutePath("app", "../outside.txt")).toBeUndefined();
    expect(review.absolutePath("other", "a.txt")).toBeUndefined();
  });
});
