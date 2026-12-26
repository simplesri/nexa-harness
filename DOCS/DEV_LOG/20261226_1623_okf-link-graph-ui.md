# OKF link graph UI (Nexa Harness)

Date: 2026-12-26 (local US Eastern, 16:23 EST).
Branch: `knowledge-hardening`.

## What landed

Completes OKF implementation roadmap Phase 5 (link graph) on top of the commons graph helpers.

- Commons pin bumped to `477de46885fa58b81909264b01b6919c8642b776`
  (`@nexa-commons/sdk/knowledge`: `resolveConceptLink`, `extractConceptLinks`,
  `buildKnowledgeGraph`, `KnowledgeService.graph`, protocol `knowledge.graph` + graph schemas).
- `packages/runtime/src/protocol.ts`: `knowledgeGraphNodeSchema` /
  `knowledgeGraphEdgeSchema` (`KnowledgeGraphNodeView` / `KnowledgeGraphEdgeView`), webview
  message `knowledge.graph { requestId, scope }` and event `knowledge.graph.result` (bounded to
  500 nodes / 2,000 edges).
- `apps/vscode-extension/src/knowledgeService.ts`: `graph(scope)` wraps
  `KnowledgeService.graph` on the UI scope (chosen source folder), emits
  `knowledge.ui.refresh` with `operation: "graph"` (count = nodes) and never returns file bodies.
- `apps/vscode-extension/src/chatHost.ts`: `knowledge.graph` handler with the same scope
  availability gate as list/search; slices notes/edges to the protocol bounds, sanitizes tags and
  truncates titles/types.
- `apps/webview/src/knowledgeGraphLayout.ts` (new): pure deterministic column layout
  (`layoutKnowledgeGraph`): BFS depth from root notes, rows sorted by title, broken/unknown edges
  ignored, cycles still placed.
- `apps/webview/src/KnowledgeGraph.tsx` (new): dependency-free SVG graph (no new UI dependency):
  curved arrow edges, hover/selection highlight, keyboard-activatable nodes (Enter/Space, ARIA
  label with in/out counts), node click opens the note in the reader, summary line with note/link/
  broken counts and truncation note, broken-link list.
- `apps/webview/src/KnowledgePanel.tsx`: List / Graph toggle in the header (both sidebar and full
  view); Graph requests `knowledge.graph` on demand (when shown or on scope change), has a
  **Refresh graph** button and reuses the reader for the clicked node.
- `apps/webview/src/styles.css`: graph styles using VS Code theme variables (high-contrast safe).
- Docs: `KEY_FILES.md`, `CODEMAP.md`, OKF curation roadmap deferred row and
  `DOCS/DIFFERED/Nexa-Design-Deferred-Items.md` updated.

## Validation

- `pnpm --filter @nexa-harness/runtime` typecheck/build/test: 90 passed.
- `pnpm --filter @nexa-harness/vscode-extension` typecheck/test: 129 passed (including the new
  graph case in `knowledgeService.test.ts`). `commandRunner.test.ts` timed out once on the
  first attempt (known timing flake) and the full run then passed.
- `pnpm --filter @nexa-harness/webview` typecheck/test/build: 17 passed (new
  `knowledgeGraphLayout.test.ts`: column depth, broken/unknown edges, cycles deterministic,
  shallowest path wins).
- `pnpm lint` clean; extension bundle load check passed.

## Manual test steps

1. Open a project whose OKF scope already has two or more notes that link to each other (for
   example after Build Project Knowledge).
2. Knowledge tab -> **Graph**: nodes appear in columns, arrows show links; click a node to open it;
   hover/selected edges highlight.
3. Add a note containing a link to a missing file: the graph shows a **Broken links** list and the
   source node outlined with a warning stroke.
4. Switch scope to User and back: the graph re-derives for the selected scope.

## Remaining

- Flex Chat mirrors the same view (next commit).
- Live-model/end-to-end visual testing remains the user's step.