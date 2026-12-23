import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createWorkspaceFile,
  extensionForLanguage,
  extractWorkspaceCodeBlocks,
  readWorkspaceFile,
  statWorkspaceFile,
} from "./workspaceFiles.js";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "nexa-workspace-files-"));
  temporaryDirectories.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true, maxRetries: 5 })),
  );
});

describe("workspace file tools", () => {
  it("validates attachments by path and size without reading them", async () => {
    const root = await temporaryDirectory();
    const outside = await temporaryDirectory();
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "app.ts"), "12345");
    await writeFile(join(outside, "x.ts"), "x");

    await expect(
      statWorkspaceFile(root, join(root, "src", "app.ts")),
    ).resolves.toEqual({ path: "src/app.ts", bytes: 5 });
    await expect(statWorkspaceFile(root, join(root, "src"))).rejects.toThrow(
      /not folders/,
    );
    await expect(
      statWorkspaceFile(root, join(outside, "x.ts")),
    ).rejects.toThrow(/inside the current project/);
  });

  it("reads only regular files contained in the selected workspace", async () => {
    const root = await temporaryDirectory();
    const outside = await temporaryDirectory();
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "app.ts"), "export const answer = 42;");
    await writeFile(join(root, "invalid.txt"), new Uint8Array([0xff]));
    await writeFile(join(outside, "secret.ts"), "do not read");
    await symlink(outside, join(root, "escape"), "junction");

    await expect(readWorkspaceFile(root, "src/app.ts")).resolves.toMatchObject({
      path: join("src", "app.ts"),
      content: "export const answer = 42;",
    });
    await expect(readWorkspaceFile(root, "escape/secret.ts")).rejects.toThrow(
      /inside the current project/u,
    );
    await expect(readWorkspaceFile(root, "invalid.txt")).rejects.toThrow(
      /UTF-8/u,
    );
  });

  it("creates atomically without overwriting and rejects aliases or unsafe names", async () => {
    const root = await temporaryDirectory();
    const outside = await temporaryDirectory();
    await writeFile(join(outside, "outside.md"), "untouched");
    await symlink(join(outside, "outside.md"), join(root, "alias.md"), "file");
    await createWorkspaceFile(root, "answer.ts", "export const answer = 42;");
    await expect(readFile(join(root, "answer.ts"), "utf8")).resolves.toBe(
      "export const answer = 42;",
    );
    await expect(
      createWorkspaceFile(root, "answer.ts", "replacement"),
    ).rejects.toThrow(/already exists/u);
    await expect(
      createWorkspaceFile(root, "alias.md", "replacement"),
    ).rejects.toThrow(/already exists/u);
    await expect(readFile(join(outside, "outside.md"), "utf8")).resolves.toBe(
      "untouched",
    );
    await expect(
      createWorkspaceFile(root, "..\\outside.ts", "bad"),
    ).rejects.toThrow(/safe file name/u);
    await expect(createWorkspaceFile(root, ".env", "secret")).rejects.toThrow(
      /safe file name/u,
    );
    await expect(
      createWorkspaceFile(root, "script.exe", "binary"),
    ).rejects.toThrow(/text-file extension/u);

    const outcomes = await Promise.allSettled([
      createWorkspaceFile(root, "raced.md", "first"),
      createWorkspaceFile(root, "raced.md", "second"),
    ]);
    expect(
      outcomes.filter((outcome) => outcome.status === "fulfilled"),
    ).toHaveLength(1);
    expect(await readFile(join(root, "raced.md"), "utf8")).toMatch(
      /^(first|second)$/u,
    );
  });

  it("extracts Mermaid and sample-code blocks as bounded artifacts", () => {
    expect(
      extractWorkspaceCodeBlocks(
        "Plan\n```mermaid\ngraph TD\n```\n```ts\nconst x = 1;\n```",
      ),
    ).toEqual([
      { language: "mermaid", content: "graph TD" },
      { language: "ts", content: "const x = 1;" },
    ]);
    expect(extensionForLanguage("mermaid")).toBe("mmd");
    expect(extensionForLanguage("typescript")).toBe("ts");
    expect(extensionForLanguage("unknown")).toBe("txt");
  });
});
