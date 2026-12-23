import type { OperationSummary } from "@nexa-harness/runtime/protocol";

export interface ExecutionNode {
  readonly operation: OperationSummary;
  readonly children: readonly ExecutionNode[];
}

export interface ExecutionRun {
  /** Undefined groups operations not tied to a run (e.g. MCP connections). */
  readonly runId: string | undefined;
  readonly roots: readonly ExecutionNode[];
  readonly startedAt: string | undefined;
}

const MAX_DEPTH = 32;

/**
 * Groups operations by run and nests them by `parentOperationId`. A missing
 * or cyclic parent makes the operation a root, so a partial capture still
 * renders every operation exactly once.
 */
export function buildExecutionTree(
  operations: Iterable<OperationSummary>,
): readonly ExecutionRun[] {
  const all = [...operations];
  const byId = new Map(
    all.map((operation) => [operation.operationId, operation]),
  );
  const children = new Map<string, OperationSummary[]>();
  const roots: OperationSummary[] = [];
  for (const operation of all) {
    const parent = operation.parentOperationId;
    if (
      parent !== undefined &&
      byId.has(parent) &&
      !reachesSelf(operation, byId)
    ) {
      const list = children.get(parent) ?? [];
      list.push(operation);
      children.set(parent, list);
    } else roots.push(operation);
  }

  const build = (
    operation: OperationSummary,
    depth: number,
  ): ExecutionNode => ({
    operation,
    children:
      depth >= MAX_DEPTH
        ? []
        : (children.get(operation.operationId) ?? [])
            .sort(byStart)
            .map((child) => build(child, depth + 1)),
  });

  const runs = new Map<string | undefined, ExecutionNode[]>();
  for (const root of roots.sort(byStart)) {
    const list = runs.get(root.runId) ?? [];
    list.push(build(root, 0));
    runs.set(root.runId, list);
  }
  return [...runs.entries()]
    .map(([runId, nodes]) => ({
      runId,
      roots: nodes,
      startedAt: nodes[0]?.operation.startedAt,
    }))
    .sort((left, right) =>
      (right.startedAt ?? "").localeCompare(left.startedAt ?? ""),
    );
}

function reachesSelf(
  operation: OperationSummary,
  byId: ReadonlyMap<string, OperationSummary>,
): boolean {
  let current = operation.parentOperationId;
  for (let step = 0; current !== undefined && step <= byId.size; step += 1) {
    if (current === operation.operationId) return true;
    current = byId.get(current)?.parentOperationId;
  }
  return false;
}

function byStart(left: OperationSummary, right: OperationSummary): number {
  return (left.startedAt ?? "").localeCompare(right.startedAt ?? "");
}
