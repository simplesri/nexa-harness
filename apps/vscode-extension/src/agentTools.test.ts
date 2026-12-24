import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentToolError, AgentWorkspace } from "./agentTools.js";

let root: string;
let outside: string;
let workspace: AgentWorkspace;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "nexa-agent-"));
  outside = mkdtempSync(join(tmpdir(), "nexa-outside-"));
  workspace = new AgentWorkspace(root);
  writeFileSync(join(root, "a.txt"), "one\ntwo\nthree\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AgentToolError) return error.code;
    throw error;
  }
  return "no-error";
}

describe("AgentWorkspace containment", () => {
  it("rejects absolute, escaping and protected paths", async () => {
    expect(await codeOf(workspace.readFile(join(root, "a.txt")))).toBe(
      "path-invalid",
    );
    expect(await codeOf(workspace.readFile("C:/Windows/win.ini"))).toBe(
      "path-invalid",
    );
    expect(await codeOf(workspace.readFile("../x.txt"))).toBe("path-outside");
    expect(await codeOf(workspace.stageCreate(".git/config", "x"))).toBe(
      "path-protected",
    );
    expect(await codeOf(workspace.stageCreate(".NEXA/data/x", "x"))).toBe(
      "path-protected",
    );
    writeFileSync(join(root, ".env.local"), "SECRET=1");
    expect(await codeOf(workspace.readFile(".env.local"))).toBe(
      "path-protected",
    );
  });

  it("rejects a junction that redirects outside the project", async () => {
    writeFileSync(join(outside, "secret.txt"), "secret");
    symlinkSync(outside, join(root, "link"), "junction");
    expect(await codeOf(workspace.readFile("link/secret.txt"))).toBe(
      "path-outside",
    );
    expect(await codeOf(workspace.stageCreate("link/new.txt", "x"))).toBe(
      "path-outside",
    );
  });

  it("follows a junction that stays inside the project and reports its real path", async () => {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "b.txt"), "inside");
    symlinkSync(join(root, "src"), join(root, "alias"), "junction");
    const result = await workspace.readFile("alias/b.txt");
    expect(result.content).toBe("inside");
    expect(result.target.relative).toBe("src/b.txt");
  });

  it("reads numbered line ranges and lists without protected folders", async () => {
    mkdirSync(join(root, ".git"));
    expect((await workspace.readFile("a.txt", 2, 3)).content).toBe(
      "2: two\n3: three",
    );
    expect((await workspace.listDirectory(".")).content).toBe("a.txt");
  });
});

describe("AgentWorkspace changes", () => {
  it("creates new files without overwriting existing ones", async () => {
    expect(await codeOf(workspace.stageCreate("a.txt", "x"))).toBe("exists");
    const change = await workspace.stageCreate("src/new.ts", "export {};\n");
    await workspace.apply(change);
    expect(readFileSync(join(root, "src", "new.ts"), "utf8")).toBe(
      "export {};\n",
    );
    // A file appearing between staging and applying is never overwritten.
    const raced = await workspace.stageCreate("late.txt", "mine");
    writeFileSync(join(root, "late.txt"), "theirs");
    expect(await codeOf(workspace.apply(raced))).toBe("exists");
    expect(readFileSync(join(root, "late.txt"), "utf8")).toBe("theirs");
  });

  it("requires a unique match and refuses stale edits", async () => {
    writeFileSync(join(root, "dup.txt"), "x\nx\n");
    expect(await codeOf(workspace.stageEdit("dup.txt", "x", "y"))).toBe(
      "edit-ambiguous",
    );
    expect(await codeOf(workspace.stageEdit("a.txt", "four", "4"))).toBe(
      "edit-not-found",
    );
    const edit = await workspace.stageEdit("a.txt", "two", "2");
    expect([edit.addedLines, edit.removedLines]).toEqual([1, 1]);
    writeFileSync(join(root, "a.txt"), "changed elsewhere\n");
    expect(await codeOf(workspace.apply(edit))).toBe("conflict");
    const fresh = await workspace.stageEdit("a.txt", "changed", "edited");
    await workspace.apply(fresh);
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe(
      "edited elsewhere\n",
    );
  });

  it("deletes only the content that was reviewed", async () => {
    const remove = await workspace.stageDelete("a.txt");
    await workspace.apply(remove);
    expect(await codeOf(workspace.readFile("a.txt"))).toBe("not-found");
  });
});
