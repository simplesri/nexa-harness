import { describe, expect, it } from "vitest";
import {
  PROMPT_CONDITIONS,
  mcpCatalogSchema,
  resolveMcpServers,
  resolvePrompts,
} from "./configFolders.js";

const catalog = (servers: unknown[]) =>
  mcpCatalogSchema.parse({ schemaVersion: 1, servers });

describe("folder catalogs", () => {
  it("accepts the knowledge availability condition for prompt sources", () => {
    expect(PROMPT_CONDITIONS).toContain("knowledge");
  });

  it("rejects stdio launch text a Windows shim would interpret", () => {
    expect(() =>
      catalog([
        {
          id: "x",
          name: "X",
          transport: "stdio",
          command: "npx",
          args: ["pkg & calc"],
        },
      ]),
    ).toThrow("Shell metacharacters");
  });

  it("lets a user entry replace the publisher entry and toggles override defaults", () => {
    const servers = resolveMcpServers({
      publisherCatalog: catalog([
        {
          id: "pw",
          name: "Playwright",
          transport: "stdio",
          command: "npx",
          args: ["-y", "@playwright/mcp"],
        },
        {
          id: "docs",
          name: "Docs",
          transport: "http",
          url: "https://d.test/mcp",
        },
      ]),
      userCatalog: catalog([
        {
          id: "docs",
          name: "My docs",
          transport: "http",
          url: "https://m.test/mcp",
        },
      ]),
      overrides: { pw: true },
    });
    expect(servers).toEqual([
      expect.objectContaining({
        id: "pw",
        enabled: true,
        source: "publisher",
        overridden: false,
        fingerprint: 'stdio:["npx","-y","@playwright/mcp"]',
      }),
      expect.objectContaining({
        id: "docs",
        name: "My docs",
        enabled: false,
        source: "user",
        overridden: true,
        fingerprint: "https://m.test/mcp",
      }),
    ]);
  });

  it("keeps the persona on even when a toggle turns it off", () => {
    const entries = [
      { id: "persona", order: 0, kind: "persona", enabled: "always" },
      { id: "style", order: 1, kind: "section", enabled: "always" },
    ] as never;
    expect(
      resolvePrompts(entries, { persona: false, style: false }).map(
        ({ id, enabled }) => [id, enabled],
      ),
    ).toEqual([
      ["persona", true],
      ["style", false],
    ]);
  });
});
