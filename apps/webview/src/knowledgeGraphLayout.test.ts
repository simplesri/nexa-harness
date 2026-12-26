import { describe, expect, it } from "vitest";
import { layoutKnowledgeGraph } from "./knowledgeGraphLayout.js";

const node = (path: string, title?: string) => ({ path, title });

describe("layoutKnowledgeGraph", () => {
  it("places nodes in columns by link depth from a root", () => {
    const layout = layoutKnowledgeGraph(
      [node("overview.md", "Overview"), node("rules.md", "Rules"), node("deep.md", "Deep"), node("orphan.md", "Orphan")],
      [
        { source: "overview.md", target: "rules.md", broken: false },
        { source: "rules.md", target: "deep.md", broken: false },
      ],
    );
    const at = (path: string) => layout.placed.find((item) => item.node.path === path);
    expect(at("overview.md")?.column).toBe(0);
    expect(at("rules.md")?.column).toBe(1);
    expect(at("deep.md")?.column).toBe(2);
    expect(at("orphan.md")?.column).toBe(0);
    expect(layout.columns).toBe(3);
    // Rows sorted by title within a column: Orphan before Overview.
    expect(at("orphan.md")?.row).toBe(0);
    expect(at("overview.md")?.row).toBe(1);
    expect(layout.rows).toBe(2);
  });

  it("ignores broken edges and edges to unknown targets", () => {
    const layout = layoutKnowledgeGraph(
      [node("a.md", "A"), node("b.md", "B")],
      [
        { source: "a.md", target: "missing.md", broken: true },
        { source: "a.md", target: "ghost.md", broken: false },
        { source: "a.md", target: "a.md", broken: false },
      ],
    );
    expect(layout.placed.map((item) => item.column)).toEqual([0, 0]);
    expect(layout.columns).toBe(1);
  });

  it("still places a pure cycle and is deterministic", () => {
    const nodes = [node("a.md", "A"), node("b.md", "B")];
    const edges = [
      { source: "a.md", target: "b.md", broken: false },
      { source: "b.md", target: "a.md", broken: false },
    ];
    const first = layoutKnowledgeGraph(nodes, edges);
    const second = layoutKnowledgeGraph(nodes, edges);
    expect(first).toEqual(second);
    expect(first.placed).toHaveLength(2);
    expect(first.placed.map((item) => item.node.path)).toEqual(["a.md", "b.md"]);
    expect(first.placed.map((item) => item.column)).toEqual([0, 1]);
  });

  it("keeps the shallowest depth for a node reachable by two paths", () => {
    const layout = layoutKnowledgeGraph(
      [node("a.md", "A"), node("b.md", "B"), node("c.md", "C")],
      [
        { source: "a.md", target: "b.md", broken: false },
        { source: "b.md", target: "c.md", broken: false },
        { source: "a.md", target: "c.md", broken: false },
      ],
    );
    const at = (path: string) => layout.placed.find((item) => item.node.path === path);
    expect(at("c.md")?.column).toBe(1);
  });
});