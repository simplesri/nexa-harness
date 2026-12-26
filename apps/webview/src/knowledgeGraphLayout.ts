/**
 * Deterministic column layout for the Knowledge link graph: nodes sit in
 * columns by shortest link depth from a root (a node with no incoming links),
 * so the same notes always draw the same picture. Pure and dependency-free so
 * it can be unit-tested and shared by any graph view.
 */

export interface GraphNodeLike {
  readonly path: string;
  readonly title?: string | undefined;
}

export interface GraphEdgeLike {
  readonly source: string;
  readonly target: string;
  readonly broken: boolean;
}

export interface PlacedGraphNode<T extends GraphNodeLike> {
  readonly node: T;
  readonly column: number;
  readonly row: number;
}

export interface GraphLayout<T extends GraphNodeLike> {
  readonly placed: readonly PlacedGraphNode<T>[];
  readonly columns: number;
  readonly rows: number;
}

export function layoutKnowledgeGraph<T extends GraphNodeLike>(
  nodes: readonly T[],
  edges: readonly GraphEdgeLike[],
): GraphLayout<T> {
  const byPath = new Map(nodes.map((node) => [node.path, node]));
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.broken || !byPath.has(edge.target) || edge.source === edge.target)
      continue;
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge.source]);
  }
  const depth = new Map<string, number>();
  const order: string[] = [];
  // Roots first (no incoming links, in input order), then any remaining nodes
  // (cycles with no root still get a place).
  const roots = nodes
    .filter((node) => (incoming.get(node.path) ?? []).length === 0)
    .map((node) => node.path);
  const rootSet = new Set(roots);
  const seeds = [
    ...roots,
    ...nodes.map((node) => node.path).filter((path) => !rootSet.has(path)),
  ];
  for (const seed of seeds) {
    if (depth.has(seed)) continue;
    const queue: string[] = [seed];
    depth.set(seed, 0);
    while (queue.length > 0) {
      const current = queue.shift() as string;
      order.push(current);
      for (const next of outgoing.get(current) ?? []) {
        if (depth.has(next)) continue;
        depth.set(next, (depth.get(current) ?? 0) + 1);
        queue.push(next);
      }
    }
  }
  const columns = new Map<number, T[]>();
  for (const path of order) {
    const node = byPath.get(path);
    if (node === undefined) continue;
    const column = depth.get(path) ?? 0;
    columns.set(column, [...(columns.get(column) ?? []), node]);
  }
  const placed: PlacedGraphNode<T>[] = [];
  let maxRow = 0;
  for (const [column, list] of [...columns.entries()].sort(([a], [b]) => a - b)) {
    list
      .slice()
      .sort((left, right) =>
        (left.title ?? left.path).localeCompare(right.title ?? right.path),
      )
      .forEach((node, row) => {
        placed.push({ node, column, row });
        maxRow = Math.max(maxRow, row);
      });
  }
  return {
    placed,
    columns: Math.max(1, ...[...columns.keys()].map((column) => column + 1)),
    rows: maxRow + 1,
  };
}