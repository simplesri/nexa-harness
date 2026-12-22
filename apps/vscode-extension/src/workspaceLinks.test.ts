import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveWorkspaceReference } from "./workspaceLinks.js";

let directory: string | undefined;

afterEach(async () => {
  if (directory !== undefined)
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    });
  directory = undefined;
});

describe("resolveWorkspaceReference", () => {
  it("opens files inside the project and rejects escapes", async () => {
    directory = await mkdtemp(join(tmpdir(), "nexa-links-"));
    const root = join(directory, "project");
    const outside = join(directory, "outside");
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(outside);
    await writeFile(join(root, "src", "app.ts"), "export {};\n");
    await writeFile(join(outside, "secret.txt"), "secret\n");
    await symlink(outside, join(root, "linked"), "junction");

    const ok = await resolveWorkspaceReference(root, "src/app.ts");
    expect(ok.status).toBe("ok");
    expect(ok.status === "ok" && ok.path.endsWith(join("src", "app.ts"))).toBe(
      true,
    );
    expect(
      (await resolveWorkspaceReference(root, "`src\\app.ts`")).status,
    ).toBe("ok");
    expect(
      (await resolveWorkspaceReference(root, "../outside/secret.txt")).status,
    ).toBe("outside-project");
    expect(
      (await resolveWorkspaceReference(root, join(outside, "secret.txt")))
        .status,
    ).toBe("outside-project");
    expect(
      (await resolveWorkspaceReference(root, "linked/secret.txt")).status,
    ).toBe("outside-project");
    expect((await resolveWorkspaceReference(root, "src")).status).toBe(
      "not-found",
    );
    expect((await resolveWorkspaceReference(root, "missing.ts")).status).toBe(
      "not-found",
    );
    expect(
      (await resolveWorkspaceReference(undefined, "src/app.ts")).status,
    ).toBe("no-project");
  });
});
