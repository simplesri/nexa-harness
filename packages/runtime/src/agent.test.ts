import { describe, expect, it, vi } from "vitest";
import {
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
import {
  decidePermission,
  migratePermissionPreset,
  stricterPreset,
  type GrantableOperation,
} from "./permissions.js";

interface ScriptedStep {
  readonly chunks: readonly ModelChunk[];
  readonly calls: readonly ToolCall[];
}

function scripted(steps: readonly ScriptedStep[]): ToolCallingConversation & {
  readonly results: ToolResultMessage[][];
} {
  let index = 0;
  const results: ToolResultMessage[][] = [];
  return {
    results,
    async *step() {
      const step = steps[Math.min(index, steps.length - 1)]!;
      index += 1;
      for (const chunk of step.chunks) yield chunk;
      return step.calls;
    },
    addToolResults(batch) {
      results.push([...batch]);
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
});

describe("decidePermission", () => {
  it("applies each preset and lets chat grants relax only ask", () => {
    const none = new Set<GrantableOperation>();
    expect(decidePermission("read-only", "modify", none)).toBe("deny");
    expect(decidePermission("read-only", "modify", new Set(["modify"]))).toBe(
      "deny",
    );
    expect(decidePermission("ask-always", "read", none)).toBe("ask");
    expect(decidePermission("ask-always", "read", new Set(["read"]))).toBe(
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
    for (const preset of ["session-unrestricted", "autonomous"] as const) {
      expect(decidePermission(preset, "delete", none)).toBe("allow");
      expect(decidePermission(preset, "terminal", none)).toBe("allow");
      expect(decidePermission(preset, "script", none)).toBe("allow");
      expect(decidePermission(preset, "network", none)).toBe("deny");
    }
  });

  it("asks when the model requests confirmation, even when already allowed", () => {
    const granted = new Set<GrantableOperation>(["delete"]);
    expect(decidePermission("autonomous", "delete", granted, true)).toBe("ask");
    expect(decidePermission("ask-tools", "delete", granted, true)).toBe("ask");
    expect(decidePermission("read-only", "delete", granted, true)).toBe("deny");
  });

  it("orders presets by strictness and migrates the legacy ask preset", () => {
    expect(stricterPreset("autonomous", "ask-tools")).toBe("ask-tools");
    expect(stricterPreset("read-only", "ask-always")).toBe("read-only");
    expect(migratePermissionPreset("ask")).toBe("ask-tools");
    expect(migratePermissionPreset("autonomous")).toBe("autonomous");
    expect(migratePermissionPreset("bogus")).toBeUndefined();
  });
});
