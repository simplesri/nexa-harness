import { describe, expect, it } from "vitest";
import { formatDuration, replyStats, turnSummary } from "./turnSummary.js";

describe("turn summary", () => {
  it("counts lines, code blocks and distinct referenced files", () => {
    const content = [
      "Edit `src/app.ts` and src\\App.ts, then docs/readme.md.",
      "```ts",
      "const a = 1;",
      "const b = 2;",
      "```",
      "",
    ].join("\n");
    expect(replyStats(content)).toEqual({
      lines: 5,
      codeBlocks: 1,
      codeLines: 2,
      files: 2,
    });
  });

  it("formats durations and omits unknown parts", () => {
    expect(formatDuration(850)).toBe("850ms");
    expect(formatDuration(4_240)).toBe("4.2s");
    expect(formatDuration(75_000)).toBe("1m 15s");
    expect(
      turnSummary({
        id: "m",
        role: "assistant",
        content: "one\ntwo",
        createdAt: "2026-01-01T00:00:00.000Z",
        modelId: "deepseek-v4-flash",
        durationMs: 4_240,
        inputTokens: 1_234,
        outputTokens: 350,
      }),
    ).toBe("deepseek-v4-flash · 4.2s · 1.2K in / 350 out · 2 lines");
    expect(
      turnSummary({
        id: "m",
        role: "assistant",
        content: "x",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe("1 line");
  });

  it("appends agent change counts", () => {
    expect(
      turnSummary({
        id: "m",
        role: "assistant",
        content: "done",
        createdAt: "2026-01-01T00:00:00.000Z",
        changes: { files: 2, linesAdded: 10, linesRemoved: 3, commands: 1 },
      }),
    ).toBe("1 line · 2 files changed (+10 −3) · 1 command");
  });
});
