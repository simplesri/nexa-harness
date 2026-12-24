import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Logger } from "./logging.js";
import { mcpCatalogTools, ToolCatalogStore } from "./toolCatalog.js";

const logger = { log: () => {}, child: () => logger } as unknown as Logger;
let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nexa-catalog-"));
  path = join(dir, "tool-policies.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const github = mcpCatalogTools([
  {
    serverId: "gh",
    serverName: "GitHub",
    name: "create_issue",
    description: "Create an issue. Requires a token.",
  },
]);

describe("ToolCatalogStore", () => {
  it("narrows the preset per tool and persists only user changes", async () => {
    const store = new ToolCatalogStore(path, logger);
    const editFile = (await store.rows("unrestricted", [])).find(
      ({ name }) => name === "edit_file",
    )!;
    await store.set(editFile, { policy: "ask" });
    await store.set(
      (await store.rows("unrestricted", [])).find(
        ({ name }) => name === "run_command",
      )!,
      { enabled: false },
    );

    const reopened = new ToolCatalogStore(path, logger);
    const rows = await reopened.rows("unrestricted", []);
    expect(rows.find(({ name }) => name === "edit_file")).toMatchObject({
      presetDecision: "allow",
      effective: "ask",
    });
    expect(rows.find(({ name }) => name === "read_file")?.effective).toBe(
      "allow",
    );
    expect([...(await reopened.disabledBuiltins())]).toEqual(["run_command"]);
    // "Always ask" never relaxes a preset that already denies.
    expect(
      (await reopened.rows("read-only", [])).find(
        ({ name }) => name === "edit_file",
      )?.effective,
    ).toBe("deny");
    expect(JSON.parse(readFileSync(path, "utf8")).entries).toHaveLength(2);
  });

  it("keeps an MCP tool's setting while its server is disconnected", async () => {
    const store = new ToolCatalogStore(path, logger);
    await store.set(github[0]!, { policy: "deny" });

    const reopened = new ToolCatalogStore(path, logger);
    expect(await reopened.rule(["mcp_call_tool", "gh/create_issue"])).toEqual({
      disabled: false,
      decision: "deny",
    });
    expect(await reopened.rule(["mcp_call_tool", "gh/other"])).toEqual({
      disabled: false,
    });
    expect(
      (await reopened.rows("unrestricted", github)).find(
        ({ source }) => source === "mcp",
      ),
    ).toMatchObject({ serverName: "GitHub", effective: "deny" });
  });
});
