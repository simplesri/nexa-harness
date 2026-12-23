import { describe, expect, it } from "vitest";
import type { OperationSummary } from "@nexa-harness/runtime/protocol";
import { buildExecutionTree } from "./executionTree.js";

function op(
  operationId: string,
  extra: Partial<OperationSummary> = {},
): OperationSummary {
  return {
    operationId,
    status: "completed",
    startMissing: false,
    anomaly: false,
    ...extra,
  };
}

describe("buildExecutionTree", () => {
  it("nests operations under their parent within each run, newest run first", () => {
    const runs = buildExecutionTree([
      op("turn", { runId: "r1", startedAt: "2026-01-01T00:00:00Z" }),
      op("tool-b", {
        runId: "r1",
        parentOperationId: "turn",
        startedAt: "2026-01-01T00:00:02Z",
      }),
      op("tool-a", {
        runId: "r1",
        parentOperationId: "turn",
        startedAt: "2026-01-01T00:00:01Z",
      }),
      op("later", { runId: "r2", startedAt: "2026-01-02T00:00:00Z" }),
    ]);
    expect(runs.map((run) => run.runId)).toEqual(["r2", "r1"]);
    const turn = runs[1]?.roots[0];
    expect(turn?.children.map((child) => child.operation.operationId)).toEqual([
      "tool-a",
      "tool-b",
    ]);
  });

  it("keeps orphaned and cyclic operations visible as roots", () => {
    const runs = buildExecutionTree([
      op("orphan", { parentOperationId: "missing" }),
      op("a", { parentOperationId: "b" }),
      op("b", { parentOperationId: "a" }),
    ]);
    const ids = runs.flatMap((run) =>
      run.roots.map((root) => root.operation.operationId),
    );
    expect(ids).toContain("orphan");
    expect(ids).toEqual(expect.arrayContaining(["a", "b"]));
  });
});
