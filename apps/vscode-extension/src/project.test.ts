import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProjectScope, resolveProjectRoot } from "./project.js";

let directory: string | undefined;

afterEach(async () => {
  if (directory !== undefined)
    await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

describe("project scope", () => {
  it("defaults to the first workspace root and keeps project storage isolated", async () => {
    directory = await mkdtemp(join(tmpdir(), "nexa-projects-"));
    const first = join(directory, "first");
    const second = join(directory, "second");
    await Promise.all([mkdir(first), mkdir(second)]);

    expect(resolveProjectRoot([first, second], undefined)).toBe(first);
    expect(resolveProjectRoot([first, second], second)).toBe(second);
    // A folder outside the open workspace folders is accepted (Flex Chat parity).
    expect(resolveProjectRoot([first, second], directory)).toBe(
      await realpath(directory),
    );

    const firstScope = createProjectScope(first, directory);
    const secondScope = createProjectScope(second, directory);
    const userScope = createProjectScope(undefined, directory);
    expect(firstScope.databasePath).toContain(join(first, ".nexa", "data"));
    expect(firstScope.workspaceId).not.toBe(secondScope.workspaceId);
    expect(userScope.databasePath).toContain(
      join(directory, "user-data", "data"),
    );
  });
});
