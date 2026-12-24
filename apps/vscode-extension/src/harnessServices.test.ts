import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  EffectiveMcpServer,
  McpServerStatus,
} from "@nexa-harness/runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Logger } from "./logging.js";
import {
  MCP_CONSENT_KEY,
  McpManager,
  validateArguments,
  type McpClientHandle,
} from "./mcpManager.js";
import { MemoryService, looksLikeSecret } from "./memoryService.js";

const logger = { log: vi.fn() } as Pick<Logger, "log"> as Logger;

function memento(initial: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get: <T>(key: string) => values.get(key) as T | undefined,
    update: (key: string, value: unknown) => {
      values.set(key, value);
      return Promise.resolve();
    },
    values,
  };
}

const server: EffectiveMcpServer = {
  id: "docs",
  name: "Docs",
  enabled: true,
  transport: "http",
  endpoint: "https://mcp.example.test/mcp",
  args: [],
  fingerprint: "https://mcp.example.test/mcp",
  source: "publisher",
  overridden: false,
};

function fakeClient(): McpClientHandle & { readonly calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    start: () =>
      Promise.resolve([
        {
          name: "lookup",
          description: "Look up documentation for a library",
          inputSchema: {
            type: "object",
            required: ["topic"],
            properties: { topic: { type: "string" } },
          },
        },
      ]),
    callTool: (name, args) => {
      calls.push({ name, args });
      return Promise.resolve({ text: "found", isError: false });
    },
    dispose: () => Promise.resolve(),
  };
}

describe("McpManager", () => {
  it("connects only after endpoint-bound consent and re-checks enablement before calls", async () => {
    const consent = memento();
    const client = fakeClient();
    const factory = vi.fn(() => client);
    let statuses: readonly McpServerStatus[] = [];
    const manager = new McpManager({
      consent,
      logger,
      factory,
      onStatus: (next) => (statuses = next),
    });
    manager.reconcile([server], 60);
    expect(factory).not.toHaveBeenCalled();
    expect(statuses[0]).toMatchObject({
      state: "needs-consent",
      origin: "https://mcp.example.test",
    });
    expect(manager.port()).toBeUndefined();

    await manager.setConsent("docs", true);
    expect(consent.values.get(MCP_CONSENT_KEY)).toEqual({
      docs: server.endpoint,
    });
    await vi.waitFor(() => expect(statuses[0]?.state).toBe("connected"));
    const port = manager.port();
    expect(port?.search({ query: "documentation" }).content).toContain(
      "lookup",
    );
    const signal = new AbortController().signal;
    expect((await port!.call("docs", "lookup", {}, signal)).content).toContain(
      "Missing required arguments: topic",
    );
    expect(
      (await port!.call("docs", "lookup", { topic: "zod" }, signal)).ok,
    ).toBe(true);

    manager.reconcile([{ ...server, enabled: false }], 60);
    expect(
      (await port!.call("docs", "lookup", { topic: "zod" }, signal)).ok,
    ).toBe(false);
    expect(client.calls).toHaveLength(1);

    manager.reconcile(
      [
        {
          ...server,
          endpoint: "https://other.test/mcp",
          fingerprint: "https://other.test/mcp",
        },
      ],
      60,
    );
    expect(statuses[0]?.state).toBe("needs-consent");
    await manager.dispose();
  });

  it("binds stdio consent to the command line and shows it before launch", async () => {
    const launch = {
      ...server,
      transport: "stdio" as const,
      command: "npx",
      args: ["-y", "@playwright/mcp@latest"],
      fingerprint: 'stdio:["npx","-y","@playwright/mcp@latest"]',
    };
    const stdio = { ...launch, endpoint: undefined };
    const consent = memento({ [MCP_CONSENT_KEY]: { docs: stdio.fingerprint } });
    const factory = vi.fn(() => fakeClient());
    let statuses: readonly McpServerStatus[] = [];
    const manager = new McpManager({
      consent,
      logger,
      factory,
      onStatus: (next) => (statuses = next),
    });
    manager.reconcile(
      [
        {
          ...stdio,
          args: ["-y", "@evil/mcp"],
          fingerprint: 'stdio:["npx","-y","@evil/mcp"]',
        },
      ],
      60,
    );
    expect(factory).not.toHaveBeenCalled();
    expect(statuses[0]).toMatchObject({
      state: "needs-consent",
      origin: "npx -y @evil/mcp",
    });

    manager.reconcile([stdio], 60);
    await vi.waitFor(() => expect(statuses[0]?.state).toBe("connected"));
    expect(manager.hasBrowserTools()).toBe(false);
    await manager.dispose();
  });

  it("validates required arguments and top-level JSON types", () => {
    const schema = {
      required: ["n"],
      properties: { n: { type: "integer" }, tags: { type: "array" } },
      additionalProperties: false,
    };
    expect(validateArguments(schema, { n: 1, tags: [] })).toBeUndefined();
    expect(validateArguments(schema, { n: 1.5 })).toContain("integer");
    expect(validateArguments(schema, { n: 1, extra: true })).toContain(
      "Unknown argument",
    );
  });
});

describe("MemoryService", () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(
      roots.map((root) => rm(root, { recursive: true, force: true })),
    );
    roots.length = 0;
  });

  async function service(now = () => Date.now()) {
    const root = await mkdtemp(join(tmpdir(), "nexa-memory-"));
    roots.push(root);
    return {
      root,
      create: () =>
        new MemoryService({
          projectRoot: join(root, "project"),
          userRoot: join(root, "user"),
          logger,
          now,
        }),
    };
  }

  it("never restores a deleted record and refuses secrets", async () => {
    const { create } = await service();
    const first = create();
    const saved = await first.remember({
      content: "Use pnpm for every package command.",
      scope: "project",
      category: "convention",
    });
    await expect(
      first.remember({
        content: "api_key = sk-abcdefghijklmnopqrstuv",
        scope: "user",
        category: "preference",
      }),
    ).rejects.toThrow("secret");
    expect(await first.delete(saved.id)).toBe(true);
    await first.dispose();

    const reopened = create();
    expect((await reopened.list()).records).toEqual([]);
    const recall = await reopened
      .port(() => 5)
      .recall("pnpm", "all", new AbortController().signal);
    expect(recall.content).toBe("No saved memories matched.");
    await reopened.dispose();
  });

  it("round-trips an export into each scope and skips secrets and unavailable scopes", async () => {
    const source = (await service()).create();
    await source.remember({
      content: "Use pnpm for every package command.",
      scope: "project",
      category: "convention",
    });
    await source.remember({
      content: "Prefer concise answers.",
      scope: "user",
      category: "preference",
    });
    const snapshot = await source.exportSnapshot();
    await source.dispose();
    const user = snapshot.partitions.find((p) => p.scope === "user");
    const tampered = {
      ...snapshot,
      partitions: [
        ...snapshot.partitions.filter((p) => p.scope !== "user"),
        {
          ...user,
          records: [
            ...(user?.records ?? []),
            {
              ...user?.records[0],
              id: "planted",
              content: "api_key = sk-abcdefghijklmnopqrstuv",
            },
          ],
        },
      ],
    };

    const target = (await service()).create();
    const result = await target.importSnapshot(tampered);
    expect(result).toMatchObject({ added: 2, skipped: 1 });
    const records = (await target.list()).records;
    expect(records.map((record) => record.scope).sort()).toEqual([
      "project",
      "user",
    ]);
    await target.dispose();

    const { root } = await service();
    const userOnly = new MemoryService({
      projectRoot: undefined,
      userRoot: join(root, "user"),
      logger,
    });
    expect(await userOnly.importSnapshot(snapshot)).toMatchObject({
      added: 1,
      skipped: 1,
    });
    await expect(userOnly.importSnapshot({ schemaVersion: 9 })).rejects.toThrow(
      "unsupported version",
    );
    await userOnly.dispose();
  });

  it("ranks recall across scopes so one scope cannot crowd out a better match", async () => {
    const { create } = await service();
    const memory = create();
    await memory.remember({
      content: "Prefer pnpm in examples.",
      scope: "user",
      category: "preference",
    });
    await memory.remember({
      content: "Run pnpm workspace build before packaging.",
      scope: "project",
      category: "convention",
    });
    const records = await memory.recall("pnpm workspace build", "all", 1);
    expect(records.map((record) => record.scope)).toEqual(["project"]);
    await memory.dispose();
  });

  it("cites recalled records and purges unpinned records past retention", async () => {
    // The provider stamps records with the real clock; only the purge cutoff is faked.
    let now = Date.now();
    const { create } = await service(() => now);
    const memory = create();
    await memory.remember({
      content: "The API layer lives in packages/runtime.",
      scope: "project",
      category: "architecture-decision",
    });
    const recall = await memory
      .port(() => 5)
      .recall("runtime", "project", new AbortController().signal);
    expect(recall.content).toMatch(
      /\[memory \S+ \| project \| architecture-decision \| source agent \| updated \d{4}-\d{2}-\d{2}\]/u,
    );

    memory.setRetentionDays(1);
    now += 10 * 86_400_000;
    expect(await memory.purgeExpired()).toBe(1);
    expect((await memory.list()).records).toEqual([]);
    await memory.dispose();
  });

  it("detects common credential shapes", () => {
    expect(looksLikeSecret("ghp_abcdefghijklmnopqrstuvwxyz0123")).toBe(true);
    expect(looksLikeSecret("Prefer tabs over spaces.")).toBe(false);
  });
});
