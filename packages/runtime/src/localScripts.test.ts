import { describe, expect, it } from "vitest";
import {
  parseLocalScriptArguments,
  parseLocalScriptCatalog,
  searchLocalScripts,
} from "./localScripts.js";

const wordCount = {
  id: "text.word_count",
  description: "Count whitespace-separated words in a UTF-8 text file.",
  category: "text",
  aliases: ["word count"],
  file: "javascript/word-count.js",
  parameters: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
    additionalProperties: false,
  },
  readPathParams: ["path"],
};

describe("local script catalog and discovery", () => {
  it("rejects ambiguous IDs, unsafe entrypoints, and invalid path declarations", () => {
    expect(() => parseLocalScriptCatalog("42", [wordCount, wordCount])).toThrow(
      "Duplicate",
    );
    for (const file of [
      "javascript/../word-count.js",
      "javascript\\word-count.js",
      "javascript/nul.js",
      "javascript/word-count.js:other",
      "python/word-count.py",
    ]) {
      expect(() =>
        parseLocalScriptCatalog("42", [{ ...wordCount, file }]),
      ).toThrow();
    }
    expect(() =>
      parseLocalScriptCatalog("42", [
        {
          ...wordCount,
          readPathParams: ["missing"],
        },
      ]),
    ).toThrow("declared string parameters");
    expect(() =>
      parseLocalScriptCatalog("42", [
        {
          ...wordCount,
          parameters: { ...wordCount.parameters, required: ["missing"] },
        },
      ]),
    ).toThrow("Invalid required");
  });

  it("ranks exact IDs and aliases, applies admission and category filters, and only returns descriptors", () => {
    const catalog = parseLocalScriptCatalog("42", [
      { ...wordCount, id: "text.word.count", enabled: true },
      wordCount,
      { ...wordCount, id: "text.disabled", enabled: false },
      { ...wordCount, id: "text.unavailable" },
      { ...wordCount, id: "file.words", category: "file" },
    ]);
    const allow = (entry: { id: string }) => entry.id !== "text.unavailable";
    expect(
      searchLocalScripts(
        catalog,
        { query: "TEXT.WORD_COUNT", limit: 1 },
        allow,
      ),
    ).toEqual({
      snapshotVersion: "42",
      matches: [
        {
          id: wordCount.id,
          description: wordCount.description,
          category: wordCount.category,
          parameters: wordCount.parameters,
        },
      ],
    });
    expect(
      searchLocalScripts(
        catalog,
        { query: "word count", category: "text" },
        allow,
      ).matches.map(({ id }) => id),
    ).toEqual(["text.word.count", "text.word_count"]);
    expect(
      searchLocalScripts(
        catalog,
        { query: "whitespace", category: "file" },
        allow,
      ).matches.map(({ id }) => id),
    ).toEqual(["file.words"]);
    expect(
      searchLocalScripts(catalog, { query: "unrelated" }, allow).matches,
    ).toEqual([]);
    expect(() =>
      searchLocalScripts(catalog, { query: "words", limit: 1.5 }, allow),
    ).toThrow();
  });

  it("caps the UTF-8 response without cutting a descriptor and rejects oversized descriptors", () => {
    const entries = Array.from({ length: 5 }, (_, i) => ({
      ...wordCount,
      id: `text.count_${i}`,
      description: `words ${"界".repeat(220)}`,
      parameters: {
        ...wordCount.parameters,
        properties: { path: { type: "string", description: "界".repeat(220) } },
      },
    }));
    const result = searchLocalScripts(
      parseLocalScriptCatalog("42", entries),
      { query: "words" },
      () => true,
    );
    expect(result.matches.map(({ id }) => id)).toEqual([
      "text.count_0",
      "text.count_1",
    ]);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(4096);
    expect(result.matches[1]?.parameters).toEqual(entries[1]?.parameters);
    expect(() =>
      parseLocalScriptCatalog("42", [
        {
          ...wordCount,
          parameters: {
            ...wordCount.parameters,
            properties: Object.fromEntries(
              Array.from({ length: 7 }, (_, i) => [
                `field${i}`,
                { type: "string", description: "界".repeat(240) },
              ]),
            ),
            required: [],
          },
          readPathParams: [],
        },
      ]),
    ).toThrow("descriptor exceeds");
  });

  it("validates script arguments against the closed parameter schema", () => {
    const [entry] = parseLocalScriptCatalog("42", [
      {
        ...wordCount,
        parameters: {
          ...wordCount.parameters,
          properties: {
            path: { type: "string" },
            limit: { type: "integer" },
            strict: { type: "boolean" },
          },
        },
      },
    ]).entries;
    expect(
      parseLocalScriptArguments(entry!, { path: "a.txt", limit: 2 }),
    ).toEqual({ path: "a.txt", limit: 2 });
    for (const bad of [
      {},
      { path: "a.txt", limit: 1.5 },
      { path: "a.txt", strict: "yes" },
      { path: "a.txt", extra: 1 },
      { path: "x".repeat(4097) },
    ]) {
      expect(() => parseLocalScriptArguments(entry!, bad)).toThrow();
    }
  });
});
