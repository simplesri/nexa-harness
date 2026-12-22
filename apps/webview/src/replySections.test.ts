import { describe, expect, it } from "vitest";
import { sectionCopyText, splitReplySections } from "./replySections.js";

const join = (content: string) =>
  splitReplySections(content)
    .flatMap((section) => section.segments.map((segment) => segment.text))
    .join("");

describe("splitReplySections", () => {
  it("splits by headings, keeps code blocks nested, and loses no text", () => {
    const reply =
      "Intro line.\n\n## Plan\n\n- step one\n\n```ts\nconst a = 1;\n\n# not a heading\n```\n\n### Risks\nNone.\n";
    const sections = splitReplySections(reply);
    expect(sections.map((section) => section.title)).toEqual([
      undefined,
      "Plan",
      "Risks",
    ]);
    const code = sections[1]?.segments.find(
      (segment) => segment.kind === "code",
    );
    expect(code).toMatchObject({
      language: "ts",
      code: "const a = 1;\n\n# not a heading",
    });
    expect(sectionCopyText(sections[1] ?? { text: "", segments: [] })).toBe(
      "## Plan\n\n- step one\n\n```ts\nconst a = 1;\n\n# not a heading\n```",
    );
    expect(join(reply)).toBe(reply);
  });

  it("folds leading blank lines into the first heading section", () => {
    const reply = "\n\n# Title\nBody";
    const sections = splitReplySections(reply);
    expect(sections).toHaveLength(1);
    expect(sections[0]?.title).toBe("Title");
    expect(join(reply)).toBe(reply);
  });

  it("treats an unclosed fence mid-stream as code and supports tildes and CRLF", () => {
    const streaming = "## Code\r\n~~~python\r\nprint(1)\r\n";
    const [section] = splitReplySections(streaming);
    expect(section?.segments.at(-1)).toMatchObject({
      kind: "code",
      language: "python",
      code: "print(1)",
    });
    expect(join(streaming)).toBe(streaming);
  });

  it("ignores '#' without a space and returns nothing for empty text", () => {
    expect(splitReplySections("#tag\nplain")).toHaveLength(1);
    expect(splitReplySections("#tag\nplain")[0]?.title).toBeUndefined();
    expect(splitReplySections("")).toEqual([]);
  });
});
