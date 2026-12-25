import { describe, expect, it, vi } from "vitest";
import {
  agentToolDefinitions,
  runAgentLoop,
  type AgentToolExecutor,
  type ValidatedToolCall,
} from "./agent.js";
import type {
  ModelChunk,
  ToolCall,
  ToolCallingConversation,
  ToolResultMessage,
} from "./chat.js";
import { ResourceGovernor } from "./budget.js";
import { resolveHarnessSettings } from "./harnessSettings.js";
import {
  decidePermission,
  effectivePermissionPolicy,
  migratePermissionPreset,
  type GrantableOperation,
} from "./permissions.js";

interface ScriptedStep {
  readonly chunks: readonly ModelChunk[];
  readonly calls: readonly ToolCall[];
}

function scripted(steps: readonly ScriptedStep[]): ToolCallingConversation & {
  readonly results: ToolResultMessage[][];
  readonly userNotes: string[];
} {
  let index = 0;
  const results: ToolResultMessage[][] = [];
  const userNotes: string[] = [];
  return {
    results,
    userNotes,
    async *step() {
      const step = steps[Math.min(index, steps.length - 1)]!;
      index += 1;
      for (const chunk of step.chunks) yield chunk;
      return step.calls;
    },
    addToolResults(batch) {
      results.push([...batch]);
    },
    addUserMessage(content) {
      userNotes.push(content);
    },
  };
}

function executor(
  outcome: (call: ValidatedToolCall) => {
    status: "succeeded" | "failed" | "rejected" | "denied";
    content: string;
  },
): AgentToolExecutor & { readonly calls: ValidatedToolCall[] } {
  const calls: ValidatedToolCall[] = [];
  return {
    calls,
    execute: async (call) => {
      calls.push(call);
      return outcome(call);
    },
  };
}

describe("runAgentLoop", () => {
  it("reports each model request with per-step usage and result sizes only", async () => {
    const conversation = scripted([
      {
        chunks: [
          { text: "secret-canary" },
          { usage: { inputTokens: 100, outputTokens: 5 } },
        ],
        calls: [
          { id: "c1", name: "read_file", args: { path: "a.ts" } },
          { id: "c2", name: "read_file", args: { path: "b.ts" } },
        ],
      },
      { chunks: [{ text: "Done." }], calls: [] },
    ]);
    const records: unknown[] = [];
    await runAgentLoop(conversation, {
      executor: executor(() => ({ status: "succeeded", content: "12345" })),
      signal: new AbortController().signal,
      onStep: (record) => records.push({ ...record, durationMs: 0 }),
    });
    expect(records).toEqual([
      {
        step: 1,
        durationMs: 0,
        toolCalls: 2,
        resultChars: 10,
        inputTokens: 100,
        outputTokens: 5,
        elidedResults: 0,
      },
      {
        step: 2,
        durationMs: 0,
        toolCalls: 0,
        resultChars: 0,
        elidedResults: 0,
      },
    ]);
    expect(JSON.stringify(records)).not.toContain("secret-canary");
  });

  it("executes validated tool calls and returns tool results until the model finishes", async () => {
    const conversation = scripted([
      {
        chunks: [{ text: "Reading." }, { reasoning: "plan" }],
        calls: [{ id: "c1", name: "read_file", args: { path: "a.ts" } }],
      },
      {
        chunks: [{ text: "Done." }, { usage: { outputTokens: 3 } }],
        calls: [],
      },
    ]);
    const tools = executor(() => ({ status: "succeeded", content: "file" }));
    const chunks: ModelChunk[] = [];
    const result = await runAgentLoop(conversation, {
      executor: tools,
      signal: new AbortController().signal,
      onChunk: (chunk) => chunks.push(chunk),
    });
    expect(result).toEqual({
      text: "Reading.\n\nDone.",
      steps: 2,
      toolCalls: 1,
      stopReason: "completed",
      usage: {
        inputTokens: 0,
        outputTokens: 3,
        cachedInputTokens: 0,
        peakStepInputTokens: 0,
        elidedResults: 0,
        repeatedReads: 0,
      },
    });
    expect(tools.calls[0]).toMatchObject({
      name: "read_file",
      operation: "read",
      args: { path: "a.ts" },
    });
    expect(conversation.results).toEqual([[{ callId: "c1", content: "file" }]]);
    expect(chunks.map((chunk) => chunk.text ?? "").join("")).toBe(result.text);
  });

  it("rejects unknown tools and invalid arguments without executing them", async () => {
    const onInvalidCall = vi.fn();
    const conversation = scripted([
      {
        chunks: [],
        calls: [
          { id: "c1", name: "format_disk", args: {} },
          { id: "c2", name: "edit_file", args: { path: "a.ts" } },
        ],
      },
      { chunks: [{ text: "ok" }], calls: [] },
    ]);
    const tools = executor(() => ({ status: "succeeded", content: "" }));
    await runAgentLoop(conversation, {
      executor: tools,
      signal: new AbortController().signal,
      onInvalidCall,
    });
    expect(tools.calls).toHaveLength(0);
    expect(onInvalidCall.mock.calls.map((call) => call[1])).toEqual([
      "unknown-tool",
      "invalid-arguments",
    ]);
    expect(conversation.results[0]?.[0]?.content).toContain("unknown tool");
    expect(conversation.results[0]?.[1]?.content).toContain(
      "invalid arguments",
    );
  });

  it("reports rejections to the model and stops at the step limit", async () => {
    const conversation = scripted([
      {
        chunks: [],
        calls: [
          { id: "c", name: "run_command", args: { command: "npm test" } },
        ],
      },
    ]);
    const tools = executor(() => ({ status: "rejected", content: "" }));
    const result = await runAgentLoop(conversation, {
      executor: tools,
      signal: new AbortController().signal,
      maxSteps: 2,
    });

    expect(result.stopReason).toBe("max-steps");
    expect(result.toolCalls).toBe(2);
    expect(conversation.results[0]?.[0]?.content).toContain(
      "user rejected this run_command",
    );
  });

  it("uses the resolved step limit above the legacy 24-step fallback", async () => {
    const conversation = scripted([
      { chunks: [], calls: [{ id: "c", name: "list_directory", args: {} }] },
    ]);
    const settings = resolveHarnessSettings(
      { budget: { maxAgentSteps: 27 } },
      undefined,
    );
    const result = await runAgentLoop(conversation, {
      executor: executor(() => ({ status: "succeeded", content: "" })),
      signal: new AbortController().signal,
      maxSteps: settings.budget.maxAgentSteps,
      // The no-progress governor would stop this repeated-read loop early; this
      // test is about the step cap, so disable it.
      maxNoProgressSteps: 0,
    });
    expect(result).toMatchObject({ stopReason: "max-steps", steps: 27 });
  });

  it("stops before executing tools after cancellation", async () => {
    const controller = new AbortController();
    const conversation = scripted([
      {
        chunks: [{ text: "x" }],
        calls: [{ id: "c", name: "delete_file", args: { path: "a" } }],
      },
    ]);
    const tools = executor(() => ({ status: "succeeded", content: "" }));
    const promise = runAgentLoop(conversation, {
      executor: tools,
      signal: controller.signal,
      onChunk: () => controller.abort(),
    });
    await expect(promise).rejects.toThrow();
    expect(tools.calls).toHaveLength(0);
  });

  it("bounds a tool result to head+tail, preserving the tail", async () => {
    const conversation = scripted([
      {
        chunks: [],
        calls: [{ id: "c1", name: "read_file", args: { path: "a.ts" } }],
      },
      { chunks: [{ text: "ok" }], calls: [] },
    ]);
    const content = `${"H".repeat(100)}${"M".repeat(1000)}${"T".repeat(100)}`;
    await runAgentLoop(conversation, {
      executor: executor(() => ({ status: "succeeded", content })),
      signal: new AbortController().signal,
      resultLimit: { headChars: 10, tailChars: 10 },
    });
    const sent = conversation.results[0]?.[0]?.content ?? "";
    expect(sent.length).toBeLessThan(content.length);
    expect(sent.startsWith("HHHHHHHHHH")).toBe(true);
    expect(sent.endsWith("TTTTTTTTTT")).toBe(true);
    expect(sent).toContain("omitted from the middle");
    expect(sent).not.toContain("M");
  });

  it("short-circuits a repeated identical read but not a changed result", async () => {
    const conversation = scripted([
      {
        chunks: [],
        calls: [
          { id: "c1", name: "read_file", args: { path: "a.ts" } },
          { id: "c2", name: "read_file", args: { path: "a.ts" } },
          { id: "c3", name: "read_file", args: { path: "a.ts" } },
        ],
      },
      { chunks: [{ text: "ok" }], calls: [] },
    ]);
    let call = 0;
    const result = await runAgentLoop(conversation, {
      executor: executor(() => ({
        status: "succeeded",
        content: call++ === 2 ? "CHANGED" : "same-content",
      })),
      signal: new AbortController().signal,
    });
    const sent = conversation.results[0] ?? [];
    // First read sends the full result.
    expect(sent[0]?.content).toBe("same-content");
    // Second identical read is collapsed to a note (repeatReadLimit defaults to 1).
    expect(sent[1]?.content).toContain("same result as an earlier identical call");
    expect(sent[1]?.content).not.toBe("same-content");
    // Third read returns different content, so it is sent in full again.
    expect(sent[2]?.content).toBe("CHANGED");
    expect(result.usage.repeatedReads).toBe(1);
  });

  it("disables the repeat short-circuit when repeatReadLimit is 0", async () => {
    const conversation = scripted([
      {
        chunks: [],
        calls: [
          { id: "c1", name: "read_file", args: { path: "a.ts" } },
          { id: "c2", name: "read_file", args: { path: "a.ts" } },
        ],
      },
      { chunks: [{ text: "ok" }], calls: [] },
    ]);
    const result = await runAgentLoop(conversation, {
      executor: executor(() => ({ status: "succeeded", content: "same" })),
      signal: new AbortController().signal,
      repeatReadLimit: 0,
    });
    expect(conversation.results[0]?.[1]?.content).toBe("same");
    expect(result.usage.repeatedReads).toBe(0);
  });

  it("stops with no-progress when a turn keeps re-reading unchanged", async () => {
    const conversation = scripted([
      {
        chunks: [],
        calls: [{ id: "c", name: "read_file", args: { path: "a.ts" } }],
      },
    ]);
    const result = await runAgentLoop(conversation, {
      executor: executor(() => ({ status: "succeeded", content: "same" })),
      signal: new AbortController().signal,
      maxSteps: 20,
      // First read is new evidence; the second is collapsed to a note; the
      // third, fourth and fifth are no-progress. Stops before the 6th request.
      maxNoProgressSteps: 3,
    });
    expect(result.stopReason).toBe("no-progress");
    expect(result.steps).toBeLessThan(6);
    expect(result.usage.repeatedReads).toBeGreaterThan(0);
  });

  it("resets no-progress when a step produces new evidence (a new file)", async () => {
    const conversation = scripted([
      { chunks: [], calls: [{ id: "c", name: "read_file", args: { path: "a.ts" } }] },
      { chunks: [], calls: [{ id: "c", name: "read_file", args: { path: "a.ts" } }] },
      { chunks: [], calls: [{ id: "c", name: "read_file", args: { path: "b.ts" } }] },
      { chunks: [{ text: "done" }], calls: [] },
    ]);
    const result = await runAgentLoop(conversation, {
      executor: executor((call) => ({
        status: "succeeded",
        content: `content of ${String(call.args["path"])}`,
      })),
      signal: new AbortController().signal,
      maxSteps: 10,
      maxNoProgressSteps: 2,
    });
    // a.ts (new), a.ts (repeat -> no progress), b.ts (new -> reset), then done.
    expect(result.stopReason).toBe("completed");
  });

  it("nudges the model after many steps with no file change", async () => {
    const conversation = scripted([
      {
        chunks: [],
        calls: [{ id: "c", name: "read_file", args: { path: "a.ts" } }],
      },
    ]);
    const result = await runAgentLoop(conversation, {
      executor: executor((call) => ({
        status: "succeeded",
        content: `file ${call.args["path"]}`,
      })),
      signal: new AbortController().signal,
      maxSteps: 4,
      nudgeAfterSteps: 2,
      renudgeEvery: 2,
      maxNoProgressSteps: 0,
      repeatReadLimit: 0,
    });
    expect(result.stopReason).toBe("max-steps");
    expect(conversation.userNotes.length).toBeGreaterThan(0);
    expect(conversation.userNotes[0]).toMatch(/no file has been changed/u);
  });
});

describe("runAgentLoop budgets", () => {
  it("sums per-step usage and reports the largest step input", async () => {
    const conversation = scripted([
      {
        chunks: [{ usage: { inputTokens: 1_000, cachedInputTokens: 0 } }],
        calls: [{ id: "c1", name: "read_file", args: { path: "a.ts" } }],
      },
      {
        chunks: [
          {
            usage: {
              inputTokens: 4_000,
              cachedInputTokens: 900,
              outputTokens: 20,
            },
          },
        ],
        calls: [],
      },
    ]);
    const result = await runAgentLoop(
      { ...conversation, elidedResults: () => 2 },
      {
        executor: executor(() => ({ status: "succeeded", content: "x" })),
        signal: new AbortController().signal,
      },
    );
    expect(result.usage).toEqual({
      inputTokens: 5_000,
      outputTokens: 20,
      cachedInputTokens: 900,
      peakStepInputTokens: 4_000,
      elidedResults: 2,
      repeatedReads: 0,
    });
  });

  it("stops with a budget reason before exceeding the tool-call limit", async () => {
    const conversation = scripted([
      {
        chunks: [{ usage: { inputTokens: 5 } }],
        calls: [
          { id: "c1", name: "read_file", args: { path: "a.ts" } },
          { id: "c2", name: "read_file", args: { path: "b.ts" } },
        ],
      },
    ]);
    const session = new ResourceGovernor({ maxToolCalls: 10 });
    const turn = session.child({ maxToolCalls: 1 });
    const tools = executor(() => ({ status: "succeeded", content: "x" }));
    const result = await runAgentLoop(conversation, {
      executor: tools,
      signal: new AbortController().signal,
      governor: turn,
    });
    expect(result.stopReason).toBe("budget");
    expect(result.budgetResource).toBe("toolCalls");
    expect(tools.calls).toHaveLength(1);
    expect(session.snapshot()).toMatchObject({
      toolCalls: 1,
      tokens: 5,
      active: 0,
      costKnown: false,
    });
  });

  it("offers MCP and memory tools only when their groups are enabled", () => {
    const names = (options: Parameters<typeof agentToolDefinitions>[0]) =>
      agentToolDefinitions(options).map(({ name }) => name);
    expect(names({ scripts: false })).not.toContain("mcp_call_tool");
    expect(names({ scripts: false })).not.toContain("memory_remember");
    expect(names({ scripts: false, mcp: true, memory: true })).toEqual(
      expect.arrayContaining([
        "mcp_search_tools",
        "mcp_call_tool",
        "memory_recall",
        "memory_remember",
      ]),
    );
  });

  it("offers the OKF knowledge tools only when the knowledge group is enabled", () => {
    const names = (options: Parameters<typeof agentToolDefinitions>[0]) =>
      agentToolDefinitions(options).map(({ name }) => name);
    expect(names({ scripts: false })).not.toContain("knowledge_save");
    expect(names({ scripts: false })).not.toContain("knowledge_search");
    expect(names({ scripts: false, knowledge: true })).toEqual(
      expect.arrayContaining([
        "knowledge_search",
        "knowledge_read",
        "knowledge_save",
      ]),
    );
    const operations = new Map(
      agentToolDefinitions({ scripts: false, knowledge: true }).map(
        ({ name, operation }) => [name, operation],
      ),
    );
    expect(operations.get("knowledge_search")).toBe("read");
    expect(operations.get("knowledge_read")).toBe("read");
    expect(operations.get("knowledge_save")).toBe("create");
  });
});

describe("decidePermission", () => {
  it("governs MCP calls and memory writes per preset", () => {
    const none = new Set<GrantableOperation>();
    expect(decidePermission("read-only", "mcp", none)).toBe("deny");
    expect(decidePermission("read-only", "memory", none)).toBe("deny");
    expect(decidePermission("ask-tools", "mcp", none)).toBe("ask");
    expect(decidePermission("ask-tools", "mcp", new Set(["mcp"]))).toBe(
      "allow",
    );
    expect(decidePermission("auto-edit", "mcp", none)).toBe("ask");
    expect(decidePermission("auto-edit", "memory", none)).toBe("allow");
    expect(decidePermission("unrestricted", "mcp", none)).toBe("allow");
  });

  it("applies each preset and lets chat grants relax only ask", () => {
    const none = new Set<GrantableOperation>();
    expect(decidePermission("read-only", "modify", none)).toBe("deny");
    expect(decidePermission("read-only", "modify", new Set(["modify"]))).toBe(
      "deny",
    );
    expect(decidePermission("ask-everything", "read", none)).toBe("ask");
    expect(decidePermission("ask-everything", "read", new Set(["read"]))).toBe(
      "allow",
    );
    expect(decidePermission("ask-tools", "read", none)).toBe("allow");
    expect(decidePermission("ask-tools", "modify", none)).toBe("ask");
    expect(
      decidePermission("ask-tools", "terminal", new Set(["terminal"])),
    ).toBe("allow");
    expect(decidePermission("auto-edit", "create", none)).toBe("allow");
    expect(decidePermission("auto-edit", "delete", none)).toBe("ask");
    expect(decidePermission("auto-edit", "terminal", none)).toBe("ask");
    expect(decidePermission("read-only", "script", none)).toBe("deny");
    expect(decidePermission("auto-edit", "script", none)).toBe("ask");
    expect(decidePermission("ask-tools", "script", new Set(["script"]))).toBe(
      "allow",
    );
    for (const preset of ["session-unrestricted", "unrestricted"] as const) {
      expect(decidePermission(preset, "delete", none)).toBe("allow");
      expect(decidePermission(preset, "terminal", none)).toBe("allow");
      expect(decidePermission(preset, "script", none)).toBe("allow");
      expect(decidePermission(preset, "network", none)).toBe("deny");
    }
  });

  it("asks when the model requests confirmation, even when already allowed", () => {
    const granted = new Set<GrantableOperation>(["delete"]);
    expect(decidePermission("unrestricted", "delete", granted, true)).toBe(
      "ask",
    );
    expect(decidePermission("ask-tools", "delete", granted, true)).toBe("ask");
    expect(decidePermission("read-only", "delete", granted, true)).toBe("deny");
  });

  it("combines presets cell by cell and migrates legacy identifiers", () => {
    const none = new Set<GrantableOperation>();
    const combined = effectivePermissionPolicy("read-only", "ask-everything");
    expect(decidePermission(combined, "read", none)).toBe("ask");
    expect(decidePermission(combined, "modify", new Set(["modify"]))).toBe(
      "deny",
    );
    expect(
      decidePermission(
        effectivePermissionPolicy("unrestricted", "ask-tools"),
        "terminal",
        none,
      ),
    ).toBe("ask");
    expect(migratePermissionPreset("ask")).toBe("ask-tools");
    expect(migratePermissionPreset("ask-always")).toBe("ask-everything");
    expect(migratePermissionPreset("autonomous")).toBe("unrestricted");
    expect(migratePermissionPreset("workspace-safe")).toBeUndefined();
    expect(migratePermissionPreset("bogus")).toBeUndefined();
  });
});
