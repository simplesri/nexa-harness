import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Logger } from "./logging.js";
import {
  lastMemoryBootstrap,
  planMemoryBootstrap,
  resetMemoryBootstrap,
  runMemoryBootstrap,
  type BootstrapTarget,
} from "./memoryBootstrap.js";
import { MemoryService } from "./memoryService.js";

const logger = { log: () => undefined } as unknown as Logger;
const noGit = { runGit: () => Promise.reject(new Error("no git")) };

function modelReply(candidates: readonly unknown[]): typeof fetch {
  return (async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify({ candidates }) },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 30 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )) as typeof fetch;
}

describe("Project Memory Bootstrap", () => {
  let dir: string;
  let memory: MemoryService;
  let target: BootstrapTarget;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nexa-bootstrap-"));
    const root = join(dir, "project");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "README.md"),
      "# Demo\nUse pnpm for every task.\n",
    );
    writeFileSync(join(root, "src", "index.ts"), "export const answer = 42;\n");
    memory = new MemoryService({
      projectRoot: join(dir, "memory", "project"),
      userRoot: join(dir, "memory", "user"),
      logger,
    });
    target = {
      root,
      runsDir: join(dir, "runs"),
      route: {
        provider: "deepseek",
        model: "deepseek-chat",
        endpoint: "https://api.example.test",
        apiKey: "test-key",
      },
    };
  });

  afterEach(async () => {
    await memory.dispose();
    rmSync(dir, { recursive: true, force: true });
  });

  it("saves grounded facts once, rejects invented citations and resets only its own facts", async () => {
    const plan = await planMemoryBootstrap(target.root, "light", noGit);
    expect(plan.sources.map((source) => source.path).sort()).toEqual([
      "README.md",
      "src/index.ts",
    ]);
    const reply = modelReply([
      {
        content: "The project uses pnpm for installs and scripts.",
        category: "convention",
        sourcePath: "README.md",
      },
      {
        content: "Configuration lives in a file nobody read.",
        sourcePath: "missing/config.ts",
      },
    ]);
    await memory.remember({
      content: "The user prefers short commit messages.",
      scope: "project",
      category: "preference",
      source: "user",
    });

    const first = await runMemoryBootstrap(target, plan, memory, {
      fetchImpl: reply,
    });
    expect(first).toMatchObject({ status: "ok", saved: 1, rejected: 1 });
    const saved = (await memory.projectRecords()).find(
      (record) => record.origin === "bootstrap",
    );
    expect(saved).toMatchObject({
      source: "bootstrap",
      sourcePath: "README.md",
      sourceFingerprint: plan.sources.find((s) => s.path === "README.md")
        ?.fingerprint,
    });
    expect(lastMemoryBootstrap(target.runsDir)).toMatchObject({
      accepted: 1,
      filesExamined: 2,
    });

    const again = await runMemoryBootstrap(target, plan, memory, {
      fetchImpl: reply,
    });
    expect(again).toMatchObject({ status: "ok", saved: 0, duplicates: 1 });

    expect(await resetMemoryBootstrap(target.runsDir, memory)).toBe(1);
    expect(
      (await memory.projectRecords()).map((record) => record.content),
    ).toEqual(["The user prefers short commit messages."]);
    expect(lastMemoryBootstrap(target.runsDir)).toBeUndefined();
  });

  it("saves nothing and writes no run record when the model call fails", async () => {
    const plan = await planMemoryBootstrap(target.root, "light", noGit);
    const outcome = await runMemoryBootstrap(target, plan, memory, {
      fetchImpl: (async () =>
        new Response("unauthorized", { status: 401 })) as typeof fetch,
    });
    expect(outcome.status).toBe("failed");
    expect(await memory.projectRecords()).toEqual([]);
    expect(lastMemoryBootstrap(target.runsDir)).toBeUndefined();
  });
});
