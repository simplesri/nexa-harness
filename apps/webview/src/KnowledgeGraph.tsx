import { useMemo, useState, type ReactElement } from "react";
import type {
  KnowledgeGraphEdgeView,
  KnowledgeGraphNodeView,
} from "@nexa-harness/runtime/protocol";
import { layoutKnowledgeGraph } from "./knowledgeGraphLayout.js";

/**
 * Dependency-free link graph for the Knowledge tab: nodes are notes, edges are
 * their internal Markdown links. Laid out deterministically in columns by link
 * depth so the same notes always draw the same picture; clicking a node opens
 * the note in the reader. Broken links (target note absent) are listed beneath
 * the graph rather than drawn to a phantom node.
 */
export interface KnowledgeGraphProps {
  readonly nodes: readonly KnowledgeGraphNodeView[];
  readonly edges: readonly KnowledgeGraphEdgeView[];
  readonly truncated: boolean;
  readonly selectedPath: string | undefined;
  readonly onOpen: (path: string) => void;
}

const COLUMN_WIDTH = 200;
const ROW_HEIGHT = 46;
const NODE_WIDTH = 176;
const NODE_HEIGHT = 32;
const PADDING = 16;
const LABEL_CHARS = 26;

function shortLabel(text: string): string {
  return text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS - 3)}...` : text;
}

export function KnowledgeGraph(props: KnowledgeGraphProps): ReactElement {
  const [hovered, setHovered] = useState<string | undefined>(undefined);
  const { nodes, edges } = props;
  const { placed, columns, rows } = useMemo(
    () => layoutKnowledgeGraph(nodes, edges),
    [nodes, edges],
  );
  const width = PADDING * 2 + columns * COLUMN_WIDTH - (COLUMN_WIDTH - NODE_WIDTH);
  const height = PADDING * 2 + rows * ROW_HEIGHT;
  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    for (const item of placed) {
      map.set(item.node.path, {
        x: PADDING + item.column * COLUMN_WIDTH,
        y: PADDING + item.row * ROW_HEIGHT,
      });
    }
    return map;
  }, [placed]);
  const broken = edges.filter((edge) => edge.broken);
  const brokenSources = new Set(broken.map((edge) => edge.source));

  if (nodes.length === 0) {
    return (
      <p className="field-hint">
        No notes in this scope yet. Create a note or build project knowledge
        first.
      </p>
    );
  }

  return (
    <div className="knowledge-graph" aria-label="Knowledge link graph">
      <div className="knowledge-graph-scroll">
        <svg
          role="group"
          aria-label={`Knowledge link graph: ${nodes.length} notes, ${edges.length - broken.length} links`}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
        >
          <defs>
            <marker
              id="knowledge-graph-arrow"
              viewBox="0 0 8 8"
              refX="8"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0,0 L8,4 L0,8 z" className="knowledge-graph-arrow" />
            </marker>
          </defs>
          {edges
            .filter((edge) => !edge.broken)
            .map((edge) => {
              const from = positions.get(edge.source);
              const to = positions.get(edge.target);
              if (from === undefined || to === undefined) return null;
              const highlighted =
                hovered === edge.source ||
                hovered === edge.target ||
                props.selectedPath === edge.source ||
                props.selectedPath === edge.target;
              const startX = from.x + NODE_WIDTH;
              const startY = from.y + NODE_HEIGHT / 2;
              const endX = to.x;
              const endY = to.y + NODE_HEIGHT / 2;
              const middle = (startX + endX) / 2;
              return (
                <path
                  key={`${edge.source}->${edge.target}`}
                  d={`M ${startX} ${startY} C ${middle} ${startY}, ${middle} ${endY}, ${endX} ${endY}`}
                  className={
                    highlighted
                      ? "knowledge-graph-edge active"
                      : "knowledge-graph-edge"
                  }
                  markerEnd="url(#knowledge-graph-arrow)"
                />
              );
            })}
          {placed.map(({ node }) => {
            const position = positions.get(node.path);
            if (position === undefined) return null;
            const label = shortLabel(node.title ?? node.path);
            const selected = props.selectedPath === node.path;
            const hasBroken = brokenSources.has(node.path);
            return (
              <g
                key={node.path}
                role="button"
                tabIndex={0}
                aria-label={`${node.title ?? node.path}: ${node.path}, ${node.linksIn} incoming, ${node.linksOut} outgoing${hasBroken ? ", has broken links" : ""}`}
                transform={`translate(${position.x}, ${position.y})`}
                className={[
                  "knowledge-graph-node",
                  selected ? "selected" : "",
                  hasBroken ? "has-broken" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => props.onOpen(node.path)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    props.onOpen(node.path);
                  }
                }}
                onMouseEnter={() => setHovered(node.path)}
                onMouseLeave={() =>
                  setHovered((current) =>
                    current === node.path ? undefined : current,
                  )
                }
              >
                <title>
                  {`${node.title ?? node.path}\n${node.path}${node.type === undefined ? "" : `\n${node.type}`}\nin: ${node.linksIn}, out: ${node.linksOut}`}
                </title>
                <rect
                  width={NODE_WIDTH}
                  height={NODE_HEIGHT}
                  rx={6}
                  className="knowledge-graph-box"
                />
                <text x={10} y={NODE_HEIGHT / 2 + 4} className="knowledge-graph-label">
                  {label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="field-hint" role="status">
        {nodes.length} note{nodes.length === 1 ? "" : "s"} and {edges.length - broken.length} link
        {edges.length - broken.length === 1 ? "" : "s"}
        {broken.length > 0 ? `, ${broken.length} broken` : ""}. Click a note to
        open it.
        {props.truncated ? " Showing the first 500 notes; the scope has more." : ""}
      </p>
      {broken.length > 0 && (
        <div className="knowledge-graph-broken" aria-label="Broken links">
          <strong>Broken links</strong>
          <ul>
            {broken.slice(0, 50).map((edge) => (
              <li key={`${edge.source}->${edge.target}`}>
                <code>{edge.source}</code> to <code>{edge.target}</code>
              </li>
            ))}
          </ul>
          {broken.length > 50 && (
            <p className="field-hint">
              ... and {broken.length - 50} more broken links.
            </p>
          )}
        </div>
      )}
    </div>
  );
}