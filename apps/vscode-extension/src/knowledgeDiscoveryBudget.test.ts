import { describe, expect, it } from "vitest";
import {
  MAX_CHECKPOINT_SUMMARY_CHARS,
  applyContinuationBudget,
  buildContinuationPrompt,
  buildFlushPrompt,
  flushBudget,
  parseCheckpoint,
  resolveDiscoveryBudget,
  type DiscoveryBudgetSettings,
  type KnowledgeDiscoveryCheckpoint,
} from "./knowledgeDiscoveryBudget.js";

const SETTINGS: DiscoveryBudgetSettings = {
  budget: {
    maxAgentSteps: 24,
    maxToolCalls: 60,
    maxTurnTokens: 2_000_000,
    maxTurnSeconds: 1_800,
  },
  knowledge: {
    discoveryMaxAgentSteps: 150,
    discoveryMaxToolCalls: 400,
    discoveryMaxTurnTokens: 12_000_000,
    discoveryMaxTurnSeconds: 14_400,
  },
};

function checkpoint(
  overrides: Partial<KnowledgeDiscoveryCheckpoint> = {},
): KnowledgeDiscoveryCheckpoint {
  return {
    version: 1,
    projectId: "p1",
    runId: "r1",
    sessionId: "s1",
    mode: "full",
    updatedAt: "2026-12-25T00:00:00.000Z",
    summary: "Upload flow saved; retry rules remain.",
    examinedFiles: ["src/a.ts", "src/b.ts"],
    counts: {
      examinedFiles: 2,
      created: 1,
      updated: 0,
      unchanged: 0,
      failed: 0,
    },
    segments: 1,
    ...overrides,
  };
}

describe("knowledge discovery budgets", () => {
  it("uses dedicated knowledge limits without touching regular Agent budgets", () => {
    expect(resolveDiscoveryBudget(SETTINGS, "knowledge")).toEqual({
      maxSteps: 150,
      maxToolCalls: 400,
      maxTokens: 12_000_000,
      maxSeconds: 14_400,
    });
    expect(resolveDiscoveryBudget(SETTINGS, "standard")).toEqual({
      maxSteps: 24,
      maxToolCalls: 60,
      maxTokens: 2_000_000,
      maxSeconds: 1_800,
    });
    expect(SETTINGS.budget.maxAgentSteps).toBe(24);
  });

  it("limits a continuation to the requested extra steps and tool calls", () => {
    const base = resolveDiscoveryBudget(SETTINGS, "knowledge");
    expect(applyContinuationBudget(base, 50)).toEqual({
      maxSteps: 50,
      maxToolCalls: 150,
      maxTokens: 12_000_000,
      maxSeconds: 14_400,
    });
    expect(applyContinuationBudget(base, 1).maxSteps).toBe(1);
    expect(applyContinuationBudget(base, 5_000).maxSteps).toBe(1_000);
  });

  it("keeps the flush pass bounded and smaller after cancellation", () => {
    const base = resolveDiscoveryBudget(SETTINGS, "knowledge");
    const limit = flushBudget(base, "limit");
    const cancelled = flushBudget(base, "cancelled");
    expect(limit.maxTokens).toBe(600_000);
    expect(limit.maxSteps).toBeLessThanOrEqual(3);
    expect(cancelled.maxTokens).toBeLessThanOrEqual(limit.maxTokens);
    expect(cancelled.maxSteps).toBeLessThanOrEqual(limit.maxSteps);
    expect(cancelled.maxToolCalls).toBeLessThanOrEqual(limit.maxToolCalls);
    expect(buildFlushPrompt("limit")).toContain("knowledge_save");
    expect(buildFlushPrompt("cancelled")).toContain("cancelled");
  });

  it("accepts only well-formed checkpoints", () => {
    expect(parseCheckpoint(checkpoint())).toMatchObject({
      projectId: "p1",
      mode: "full",
    });
    expect(parseCheckpoint({ ...checkpoint(), version: 2 })).toBeUndefined();
    expect(parseCheckpoint({ ...checkpoint(), mode: "other" })).toBeUndefined();
    expect(
      parseCheckpoint({
        ...checkpoint(),
        counts: { examinedFiles: 1, created: -1 },
      }),
    ).toBeUndefined();
    expect(parseCheckpoint("not a checkpoint")).toBeUndefined();
  });

  it("builds a bounded continuation prompt from the saved summary and files", () => {
    const prompt = buildContinuationPrompt(
      checkpoint({
        summary: "x".repeat(MAX_CHECKPOINT_SUMMARY_CHARS + 500),
      }),
      { extraSteps: 50 },
    );
    expect(prompt).toContain("Continue from saved discovery checkpoint");
    expect(prompt).toContain("50 additional agent steps");
    expect(prompt).toContain("src/a.ts");
    expect(prompt.length).toBeLessThan(MAX_CHECKPOINT_SUMMARY_CHARS + 2_000);
    expect(
      buildContinuationPrompt(checkpoint(), { untilComplete: true }),
    ).toContain("until the discovery work is complete");
  });
});
