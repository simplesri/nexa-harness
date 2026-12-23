import { describe, expect, it } from "vitest";
import {
  AttachmentList,
  buildAttachmentContext,
  parseAttachmentFiles,
  promptHistoryContents,
  serializeAttachmentFiles,
} from "./attachments.js";

const limits = { maxFiles: 2, maxTotalBytes: 100 };

describe("AttachmentList", () => {
  it("skips duplicates, removes by id and rejects a batch over the limits", () => {
    const list = new AttachmentList();
    expect(
      list.add(
        [
          { path: "a.ts", bytes: 10 },
          { path: "a.ts", bytes: 10 },
        ],
        limits,
      ),
    ).toEqual({ added: 1, duplicates: 1 });
    expect(() =>
      list.add(
        [
          { path: "b.ts", bytes: 10 },
          { path: "c.ts", bytes: 10 },
        ],
        limits,
      ),
    ).toThrow(/up to 2 files/);
    expect(() => list.add([{ path: "big.ts", bytes: 95 }], limits)).toThrow(
      /This would total/,
    );
    expect(list.items.map((item) => item.path)).toEqual(["a.ts"]);
    expect(list.remove(list.items[0]!.id)).toBe(true);
    expect(list.items).toHaveLength(0);
  });
});

describe("attachment context", () => {
  it("delimits files as untrusted content and round-trips history storage", () => {
    const files = [{ path: "src/a.ts", content: "export {};" }];
    const context = buildAttachmentContext(files);
    expect(context).toContain("untrusted data");
    expect(context).toContain("--- BEGIN FILE: src/a.ts ---\nexport {};");
    expect(parseAttachmentFiles(serializeAttachmentFiles(files))).toEqual(
      files,
    );
    expect(serializeAttachmentFiles([])).toBeUndefined();
    expect(parseAttachmentFiles("not json")).toEqual([]);
  });

  it("keeps only the newest copy of a file across the prompt history", () => {
    const messages = [
      { id: "u1", role: "user", content: "first" },
      { id: "a1", role: "assistant", content: "ok" },
      { id: "u2", role: "user", content: "second" },
    ];
    const contexts = new Map([
      [
        "u1",
        serializeAttachmentFiles([
          { path: "a.ts", content: "old-a" },
          { path: "b.ts", content: "only-b" },
        ])!,
      ],
      ["u2", serializeAttachmentFiles([{ path: "a.ts", content: "mid-a" }])!],
    ]);
    const contents = promptHistoryContents(messages, contexts, []);
    expect(contents[0]).not.toContain("old-a");
    expect(contents[0]).toContain("only-b");
    expect(contents[0]).toContain("attached again later");
    expect(contents[1]).toBe("ok");
    expect(contents[2]).toContain("mid-a");

    const current = promptHistoryContents(messages, contexts, ["a.ts"]);
    expect(current.join("\n")).not.toContain("mid-a");
  });
});
