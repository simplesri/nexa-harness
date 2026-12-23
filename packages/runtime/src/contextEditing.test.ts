import { describe, expect, it } from "vitest";
import {
  elideStaleToolResults,
  type ToolResultEntry,
} from "./contextEditing.js";

const policy = { keepRecentSteps: 2, triggerChars: 1_000, headChars: 10 };

function entry(step: number, size: number): ToolResultEntry {
  return { step, content: "x".repeat(size), elided: false };
}

describe("elideStaleToolResults", () => {
  it("waits until enough stale output accumulates, then elides the batch once", () => {
    const entries = [entry(1, 600), entry(2, 600), entry(3, 600)];
    expect(elideStaleToolResults(entries, 3, policy)).toEqual([]);
    expect(entries[0]!.elided).toBe(false);

    expect(elideStaleToolResults(entries, 4, policy)).toEqual([0, 1]);
    expect(entries[0]!.content).toMatch(
      /^x{10}\n\[Earlier tool output elided to save context \(590 characters\)/u,
    );
    expect(entries[2]).toMatchObject({ elided: false });
    expect(elideStaleToolResults(entries, 4, policy)).toEqual([]);
  });

  it("keeps small results whole", () => {
    const entries = [entry(1, 15), entry(1, 2_000)];
    expect(elideStaleToolResults(entries, 5, policy)).toEqual([1]);
    expect(entries[0]!.content).toHaveLength(15);
  });
});
