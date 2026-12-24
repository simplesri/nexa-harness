import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PromptVersions } from "./promptVersions.js";

const logger = { log: () => undefined } as never;

describe("PromptVersions", () => {
  let directory: string;
  let path: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "nexa-prompt-versions-"));
    path = join(directory, "prompts", "versions.json");
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("saves a version as active and persists it for the next instance", async () => {
    const versions = new PromptVersions(path, logger);
    expect(await versions.activeText()).toBe("");
    await Promise.all([
      versions.create("First", "Be terse."),
      versions.create("Second", "Be thorough."),
    ]);
    const reopened = new PromptVersions(path, logger);
    expect((await reopened.list()).map(({ label }) => label).sort()).toEqual([
      "First",
      "Second",
    ]);
    expect(await reopened.activeText()).toBe("Be thorough.");
    await reopened.deactivate();
    expect(await versions.activeText()).toBe("");
  });

  it("picks up a replaced file and ignores an unreadable one", async () => {
    const versions = new PromptVersions(path, logger);
    const saved = await versions.create("Mine", "Use tabs.");
    const state = JSON.parse(await readFile(path, "utf8"));
    await writeFile(
      path,
      JSON.stringify({
        ...state,
        versions: [
          ...state.versions,
          {
            id: "imported",
            label: "Imported",
            text: "Imported text.",
            createdAt: "2099-01-01T00:00:00.000Z",
          },
        ],
        activeId: "imported",
      }),
    );
    expect(await versions.activeText()).toBe("Imported text.");
    await writeFile(path, "{ not json");
    expect(await versions.activeText()).toBe("");
    expect(saved.label).toBe("Mine");
  });
});
