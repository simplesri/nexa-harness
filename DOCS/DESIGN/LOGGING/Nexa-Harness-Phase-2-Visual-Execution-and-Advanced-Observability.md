# Nexa-Harness — Phase 2: Visual Execution Watcher and Advanced Observability

**Deferred implementation design / coding assistant brief** · 2026-12-22  
**Status:** Future implementation; preserve the contract during Phase 1, do not implement this whole phase now  
**Prerequisite:** `Nexa-Harness-Phase-1-Logging-and-Instrumentation.md`

## 1. Vision and boundary

The Visual Execution Watcher (VEW) is a professional, live, interactive view of what is actually happening inside Nexa-Harness, a TypeScript and LangChain/LangGraph-based coding assistant. It should explain what work the harness is doing, which components are active, how decisions and parallel work relate, how long each operation takes, what resources are being consumed, what failed or is awaiting attention, and which corresponding diagnostic logs help troubleshoot it.

The VS Code reference extension (NexaCode if that remains the current name) should present the primary experience as a dedicated editor-area webview, with optional compact right-side progress/command. Keep the runtime independent of VS Code and React Flow so future standalone/IntelliJ adapters may use the same event data. The watcher is not a workflow designer or separate orchestration engine. It observes actual operations and optionally issues authorized control requests through a separate runtime API. The ordinary chat UI remains useful with the watcher closed.

**Key decision:** Phase 2 is a set of consumers and projections, not replacement logging. Pino logs to the console, rotating files, SQLite and the VS Code output channels remain as implemented in Phase 1. The event system continues independently of severity. Never rebuild a graph by regex-parsing log lines; never run the agent twice to discover its execution topology; never graph private chain-of-thought. Only show factual, observable control/data dependencies and safe summaries.

### 1.1 Deliverables

- Watcher UI with live execution graph (React Flow), optional static planned topology comparison, chronological timeline, flame/waterfall timing, selected-node inspector, correlated logs, live resource/status strip, filters and search.
- Correct projection for sequential/parallel work, nested agents, branching, repeated nodes/retries, interrupt/wait/resume and failures. Explicit plan-vs-observed distinction.
- Stable incremental layout, bounded memory, group/collapse, accessibility, event batches, reconnect and snapshot+tail protocol.
- Historical visualization replay where retained data allows, timeline scrubbing, gap/incomplete indication, versioned projection snapshots and optional derived run summaries.
- Opt-in OpenTelemetry integration for traces and metrics, health/performance views, Supervisor integration and optional Advisor analysis. External exports remain disabled unless authorized.
- Optional human control for pause/abort/resume/approval and budget extension only if supported by runtime; preserve permissions and framework semantics. Implement after read-only watcher is robust.

Not in scope as default: remote multi-tenant dashboard, telemetry-as-a-service, autonomous self-modification, arbitrary event bus commands, workflow authoring, guaranteed execution replay/resumption after crash, or custom distributed scheduler. The independent Agent Nexus product's orchestration domain is not imported into Nexa-Harness.

## 2. Prerequisites and stop/go gate

Before creating graph UI, confirm Phase 1 acceptance: versioned typed events and sanitized payloads; authoritative collector streamId/sequence; per-producer identity and ordering; run, operation, parent and dependency identifiers; started/terminal outcomes, wait/resume, attempt/agent/logical node IDs; safe timings/usage, deduplication; ring buffer, captured run snapshot and cursor; DB event journal/range reads, log store filter by correlation; health counters and gaps; worker ownership; extension message bridge; stable fixtures covering representative operations and privacy.

If one prerequisite is missing, make the smallest compatible instrumentation-layer extension and add a test/ADR. Do not invent events from GUI state or copy log text into graph. If a backend truly cannot expose a certain action, render unknown/unobserved, do not infer exact operations. Confirm installed LangChain, LangGraph, React, VS Code and OpenTelemetry versions. Use existing UI primitives/theme/state library; verify native editor/webview packaging and performance before adding dependencies.

## 3. Technology choices and proactive alternatives

| Candidate | Where useful | Advantage | Cost/limitation / decision |
|---|---|---|---|
| React Flow (`@xyflow/react`) | Live node/edge execution graph | Custom nodes, interaction, viewport, groups; fits existing TypeScript/React expertise | Not a layout or execution engine; need projection and stable layout. Recommended. Verify installed version/licensing of add-ons. |
| `@dagrejs/dagre` | Initial simple left-to-right / top-to-bottom dependency layout | Small straightforward layered DAG layout | Less sophisticated compound graphs/edge routing; not ideal for many nested groups. Start here for simple graph if tests suffice. |
| `elkjs` (ELK) | Nested compound/grouped layouts, more control of routing | Powerful configurable layout | Larger bundle and async layout complexity; lazy load/run worker and benchmark; adopt only if Dagre insufficient. |
| D3 hierarchy / d3-force | Tree layout or exploratory dependency graph | Flexible and useful for pure trees | Trees cannot model multi-parent joins; force-directed movement can disrupt live mental map. Not default. |
| Cytoscape.js | Very large network analysis | Mature graph algorithms and graph rendering | Less aligned with React Flow node UI; extra integration. Consider only if benchmark proves React Flow insufficient. |
| Mermaid | Architecture documentation, static export/plans | Readable version-controlled diagrams | Not the interactive live graph engine. Use diagrams in design/docs and reproducible fixtures; optional sanitized export. |
| Existing app state / Zustand / Redux | Read model and selectors | Fine-grained subscriptions, memoization | Avoid parallel UI store. Pick existing solution; if none, lightweight normalized Zustand/store or reducer. Projection independent of UI store. |
| TanStack Virtual / existing virtualizer | Long event/log lists | Bounded DOM | Requires stable item sizing/keys; don't render entire run history. |
| OpenTelemetry | Spans/metrics/trace correlation | Vendor-neutral ecosystem, compatible distributed context | SDK and semantic conventions evolve, sampling/transport management and privacy needed. Optional adapter, not source of truth for app lifecycle. |
| LangSmith / Studio | Development/debug comparison | LangChain ecosystem-native traces and graph debugging | Deployment, privacy, optional accounts/licensing and product-fit limitations. Evaluate before building features already available; not a mandatory user dependency. |
| Jaeger, Grafana Tempo, Grafana, local OTel Collector | Optional developer/enterprise backends | Mature traces/dashboards/export pipeline | Operability/hosting cost, local-first user friction. Defer unless real need; no mandatory service. |
| OpenInference / Arize Phoenix | Optional AI tracing/evaluation ecosystem | LLM-oriented trace conventions and local/self-hosted tooling possibilities | More dependencies, local deployment/privacy configuration and competing conventions; evaluate as opt-in debugging, not core event schema. |
| RxJS | Complex stream aggregation when existing stack benefits | Windowing and multicast | Not needed for simple bounded queue and reducer; no built-in durable event journal. |

The official React Flow layout guide describes external layout choices, and its performance guide discusses memoization [R1–R2]. Verify APIs/licensing against lockfile. No claim that any single tool is universally fastest; measure actual graph size/complexity and packaging. Avoid building an observability vendor product inside a coding extension when existing tools can already meet developer-only needs.

## 4. End state architecture

```mermaid
flowchart LR
    subgraph Runtime[Host-independent Phase 1 runtime]
        OP[Agent / model / tool / context operations]
        LA[LangChain / LangGraph observation adapter]
        EXT[VS Code host and webview diagnostic producer]
        INST[Instrumentation and correlation]
        BUS[Authoritative event collector]
        LOG[Pino diagnostic service]
        OP --> INST
        LA --> INST
        EXT --> INST
        EXT --> LOG
        INST --> BUS
        INST -->|Selected messages| LOG
    end
    subgraph Data[Local data layer]
        EV[(Retained execution events)]
        LG[(Diagnostic logs)]
        RP[Deterministic run projector]
        SH[(Optional versioned snapshots)]
        BUS --> EV
        BUS --> RP
        EV --> RP
        RP --> SH
        LOG --> LG
    end
    subgraph UI[VS Code editor-area webview]
        BR[Snapshot + cursor bridge]
        STORE[Normalized view store]
        RF[React Flow execution graph]
        TL[Timeline / waterfall]
        INSP[Node inspector / correlated logs]
        RES[Resource and health strip]
        BR --> STORE
        STORE --> RF
        STORE --> TL
        STORE --> INSP
        STORE --> RES
    end
    RP --> BR
    SH --> BR
    LG -->|Paged query| BR
    BUS --> SUP[Supervisor safe aggregations]
    SUP --> ADV[Advisor optional recommendations]
    INST --> OT[Optional OTel trace/metric adapters]
    OT -->|Explicit opt-in| BACKEND[Local collector or authorized backend]
    RF -.->|Authorized command request| CTRL[Separate execution control API]
    CTRL --> OP
    CTRL -->|Confirmed outcome events| BUS
```

### 4.1 Component roles

- Event collector: primary producer acceptance/order, validation, stream cursors, health, batching and journal according to Phase 1. Does not manage visual coordinates.
- Run projector: pure, deterministic reduction from facts to execution read model, independent of React/VS Code/DB. Can be shared with basic inspector from Phase 1. Store authoritative read model host-side; optional client reducer for deltas with same version.
- Graph adapter: maps execution read model to React Flow nodes/edges/visual presentation; layout and view filters must not mutate domain facts.
- Query API: read recent/current runs, snapshot at watermark, range events, correlated logs, usage and safe operation details; not direct DB access from webview.
- UI: renders, filters, selects, navigates, visualizes observed facts. Commands separate, require actual capability and runtime acknowledgement.
- Trace/metric integration, Supervisor and Advisor: independent consumers and adapters; no UI dependency, no mandatory external services.

## 5. Execution graph model: graph of occurrences, not just code flow

A LangGraph definition shows *possible* states/edges. A run shows *what happened*. A node in the execution graph represents an operation occurrence/attempt, not simply a static function name. The same logical node can appear several times in one execution, and a planned branch may never execute. Do not draw an edge just because two events are adjacent in time. Parent groups express containment; explicit `operation.linked` facts establish causal/dependency edges. Structural graph events are unsampled regardless of log level (unless user explicitly disables event collection, which changes view availability).

### 5.1 Data contracts and read model

Reuse the Phase 1 `AcceptedEvent`, `CorrelationContext`, streamId/cursor protocol, operation registry and explicit link conventions. Proposed normalized projection shape:

```ts
type ExecutionStatus = 'running' | 'waiting' | 'completed' | 'failed' |
  'cancelled' | 'skipped' | 'unknown';
interface ExecutionNode {
  id: string;                    // operationId, stable across UI sessions
  runId: string;
  parentId?: string;             // containment only
  logicalNodeId?: string;        // stable static node key, if known
  agentId?: string;
  kind: OperationKind;
  source: string;
  label: string;                 // bounded safe label
  attempt?: number;
  status: ExecutionStatus;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  waitingReason?: string;
  interruptId?: string;
  progress?: { completed: number; total?: number; unit: string };
  usage?: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number; cost?: { amount: number; currency: string; estimated: boolean; priceSource?: string } };
  safeSummary?: string;
  partial: boolean;
  lastSequence: number;
}
interface ExecutionEdge {
  id: string;                    // stable deterministic relation + endpoints
  fromId: string;
  toId: string;
  kind: 'depends-on' | 'retry-of' | 'caused-by' | 'spawns' | 'resumes';
  observedAtSequence: number;
}
interface RunSnapshot {
  projectionVersion: 1;
  runId: string;
  streamId: string;
  watermark: number;
  nodes: Record<string, ExecutionNode>;
  edges: Record<string, ExecutionEdge>;
  status: ExecutionStatus;
  incomplete: boolean;
  gaps: Array<{ reason: string; fromCursor?: number; toCursor?: number }>;
  resources: RunResourceSummary;
}
```

`RunResourceSummary`, `OperationKind` and safe attributes referenced here build on Phase 1 schemas, not magical external APIs. Use keyed maps in memory, serializable arrays/records over IPC. A separate `PlannedNode` shape may have `planned`, `not-visited`, `skipped` statuses when an authoritative plan/status exists; it never invents actual operation IDs. Display planned and observed layers clearly (e.g. dashed planned edges, separate tabs). Unknown future event types remain in safe timeline and may set partial state; do not silently break older viewers. Version the projection separately from event schema. Reconstruct old journal records with version-aware upcasters; no rewriting original events solely for UI.

### 5.2 Event-to-graph translation rules

| Fact | Projection update |
|---|---|
| `run.started` | Add/select run root; status running; show start timestamp |
| `agent.started` / `llm.request.started` / `tool.execution.started` / other registered starts | Upsert occurrence by operationId, parent membership, kind, safe label, attempt, start time; running status |
| Registered progress | Patch only safe progress summary; coalesce high-rate changes; total unknown if omitted |
| `operation.waiting` | Same occurrence waiting; show reason/interrupt reference; no false completion |
| `operation.resumed` | Set running after confirmed resume; do not allocate new occurrence unless actual execution restarted and emits new start |
| `*.completed`, `*.failed`, `*.cancelled` | Terminal update same attempt, actual duration and outcome; no retroactive root completion guess |
| `operation.skipped` | Explicitly skipped occurrence/planned node if known, not a claim of executed operation |
| `operation.linked` | Upsert edge by endpoint IDs and relation; unresolved endpoints placeholder; `depends-on` flows prerequisite → dependent |
| `retry.scheduled` | Timeline/pending retry indication; create next attempt only when actual start observed; `retry-of` edge from old attempt to new |
| Decisions (`intent.classified`, `model.selected`, `context.compacted`) | Badge/annotation on correlated occurrence or explicit decision node if separately tracked; no fabricated data path |
| Resource/budget facts | Update aggregate counters based on authoritative source; not a graph edge; show units and unknown values |
| Extension commands/webview events | Separate host activity lane or attached run root via explicit correlation; do not treat arbitrary UI events as execution dependencies |
| Gap/loss/unknown schema | Mark affected view incomplete; unknown placeholder or gap marker in timeline; resync if possible; never synthesize successful terminals |

### 5.3 Example sequential execution graph

User requests review of a Java project. All nodes and sample timings below are illustrative, not measurements. In real data only render nodes whose starts/links are observed. The response node becomes visible when actual operation begins unless shown separately as planned.

```mermaid
flowchart TD
    U[Run: review Java project] --> I[Intent classification]
    I --> C[Context builder]
    C --> R[Model router]
    R --> L1[LLM request 1]
    L1 --> T[Tool execution: search code]
    T --> A[Aggregate safe tool results]
    A --> L2[LLM request 2]
    L2 --> F[Final response]
    classDef done fill:#dff3e8,stroke:#21865b,color:#143d2b
    classDef running fill:#e1edff,stroke:#2563eb,color:#183b73,stroke-width:3px
    classDef planned fill:#f4f4f5,stroke:#8b8b95,color:#4b4b55,stroke-dasharray:4 3
    class U,I,C,R,L1,T,A done
    class L2 running
    class F planned
```

Legend: green completed, blue running, dashed grey planned (if available). An actual observed final response would not be dashed. This diagram uses dependency edges; root membership may be a separate group rather than each node connecting to root.

### 5.4 Parallel execution and fan-in

Do not force execution into a single linear timeline. Show concurrency distinctly. A fan-in edge must come from actual dependency facts emitted by orchestration (or explicit provider/tool mapping), not from timestamps. In a dependency view, hide containment edges by default to reduce clutter; render membership visually with group nodes.

```mermaid
flowchart LR
    P[LLM tool selection] --> A[Tool group dispatch]
    subgraph G[Parallel tool group: run-456]
        direction TB
        T1[read_file attempt 1]
        T2[search_code attempt 1]
        T3[memory lookup]
    end
    A --> T1
    A --> T2
    A --> T3
    T1 --> J[Join / aggregation]
    T2 --> J
    T3 --> J
    J --> L[LLM synthesis]
    classDef done fill:#dff3e8,stroke:#21865b,color:#143d2b
    classDef active fill:#e1edff,stroke:#2563eb,color:#183b73,stroke-width:3px
    classDef pending fill:#f4f4f5,stroke:#8b8b95,color:#4b4b55,stroke-dasharray:4 3
    class P,A,T1,T3 done
    class T2 active
    class J,L pending
```

Here join/synthesis are planned future nodes; real observed edges to planned nodes belong to plan layer only, not fact layer. If join exists as a waiting operation, show `waiting` and explicit dependencies already emitted. Never claim the tool group itself has finished while required work remains.

### 5.5 Branch, fallback, retry and loop representation

```mermaid
flowchart TD
    C[Context assessment] --> D{Authoritative route decision}
    D -->|Small context selected| M1[Model call A: attempt 1]
    D -.->|Large context path not taken| P[Planned compaction]
    M1 --> E[Provider error: attempt 1 failed]
    E -->|Retry scheduled| M2[Model call A: attempt 2]
    M2 -->|Fallback selected| M3[Model call B: attempt 1]
    M3 --> T[Tool execution]
    T --> X[Model call B: next logical visit]
    X --> F[Completed response]
    classDef failed fill:#fde4e4,stroke:#c24141,color:#662525
    classDef planned fill:#f4f4f5,stroke:#8b8b95,color:#4b4b55,stroke-dasharray:4 3
    class M1,E,M2 failed
    class P planned
```

The failed attempt is retained, not overwritten by green after retry. A provider fallback/cycle is a new occurrence, with original logicalNodeId/attempt policy and explicit retry/causal relations. Error marker `E` can be rendered as a badge on M1 rather than extraneous node; actual operation nodes reflect tracked calls. Conditional plan nodes not visited must not be mistaken for completed or failed operations. Layout concrete occurrences as an acyclic time-expanded dependency graph when causality permits, while static LangGraph definition may contain cycles. Invalid cyclic dependency facts are an anomaly; retain them as diagnostic/alternate-edge evidence without inventing a topological order. Do not reject legitimate containment or retry relation just because static topology loops.

### 5.6 Nested agents and subgraphs

```mermaid
flowchart TD
    subgraph ROOT[Main run]
        A[Main agent: coordinate review]
        P[Planning step]
        A --> P
        subgraph CHILD1[Subagent: code architecture]
            C1[Read project structure]
            C2[Architecture model call]
            C1 --> C2
        end
        subgraph CHILD2[Subagent: testing]
            T1[Inspect test files]
            T2[Test findings model call]
            T1 --> T2
        end
        P --> C1
        P --> T1
        C2 --> J[Combine findings]
        T2 --> J
        J --> F[Main agent final response]
    end
```

Group by actual parent/agent IDs and optional LangGraph subgraph namespace. Collapsing a group preserves boundary links and summary (running count, incomplete count, errors, elapsed, exclusive vs inclusive resources). Expand on click; do not duplicate child token usage in parent totals. If subagent instrumentation unavailable, display a single opaque observed child operation, with no imagined internal nodes.

### 5.7 Human-in-the-loop and interruption

```mermaid
flowchart TD
    A[Operation proposes edit] --> W[Waiting: actual approval request]
    W --> D{Runtime approval resolved}
    D -->|Approved| R[Resume confirmed]
    R --> T[Authorized file operation]
    T --> C[Completed]
    D -->|Denied| N[Denied policy outcome]
    N --> F[Safe alternative or run completion]
    W -->|Abort confirmed| Z[Cancelled]
    classDef waiting fill:#fff2cc,stroke:#cc8b12,color:#684900
    class W,D waiting
```

Distinguish request pending, action requested, action acknowledged and state confirmed. Approval denial is not necessarily an execution error. A graph is an observer; it cannot itself run a tool or apply a patch. Any command integration must respect permission policy, capability, ownership and runtime status (see §10).

## 6. Deterministic projection and event transport

### 6.1 Reducer and layout pipeline

```mermaid
flowchart TD
    E[Accepted event batch] --> V[Schema, stream and cursor validation]
    V --> D{Seen / duplicate?}
    D -->|Yes| IGN[Idempotent no-op]
    D -->|No| G{Missing range or mismatch?}
    G -->|Yes| GAP[Mark incomplete, request resync if possible]
    G -->|No| P[Reduce normalized operation / link maps]
    GAP --> P
    P --> U[Patch changed nodes, edges, counters]
    U --> ST{Structural topology changed?}
    ST -->|No| PATCH[Update status/progress data only]
    ST -->|Yes| LA[Coalesced incremental layout job]
    LA --> CHK{Layout revision still current?}
    CHK -->|No| OLD[Discard obsolete layout result]
    CHK -->|Yes| APPLY[Apply coordinate patch preserving anchors]
    PATCH --> RENDER[React Flow and inspector selectors]
    APPLY --> RENDER
```

`reduce(previousSnapshot, eventBatch)` pure, clock-independent except injected comparison/reference time. Never use arrival timestamp to invent causal edges. Apply per-producer sequence and accepted collector cursor; store out-of-order references as placeholders, merge late start fields without rolling back terminal outcome. Duplicate event ID/cursor ignored; conflicting events set anomaly flag. Do not overwrite confirmed terminal state with late progress. Parent may be absent due to filtered capture/pruning; show unresolved group/edge rather than connecting to arbitrary root. Cursor advances through acknowledged filtered ranges; range omissions are classified as intentional selection vs actual loss. Replay reducer deterministic across same schema/projection versions.

### 6.2 Attach mid-run and reconnect without losing events

Use Phase 1 `observer.*` protocol; add only compatible optional fields or negotiate version. Host serializes snapshot+subscribe handoff: in collector turn capture projection and watermark S, register subscriber for cursor > S, buffer updates while snapshot sent, then flush tail. Alternatively journal-backed consistent read plus buffer with validated overlap. Send `observer.snapshot` with streamId, watermark, completeness. `observer.events` includes from/to cursor range, event list, optional filtered/watermark metadata; client validates, applies in stream order and sends ack. Hidden view can unsubscribe and reconnect instead of accumulating unbounded messages. Slow consumers get resetRequired, not arbitrary silent drops. Snapshot includes enough state for active runs even when ring history not complete; timeline can indicate truncated history. Read model snapshots cannot repair missing facts not observed in first place.

```mermaid
sequenceDiagram
    participant V as Watcher webview
    participant H as VS Code host observer bridge
    participant C as Event collector / projector
    participant DB as Retained journal
    V->>H: hello(v1), subscribe(runId, cursor?)
    H->>C: Atomically attach tail and capture watermark S
    C-->>H: snapshot at S, buffered tail > S
    H-->>V: observer.snapshot(streamId, S, state)
    C-->>H: Live events S+1 ... K
    H-->>V: observer.events(range, records)
    V->>V: Validate, reduce, render batch
    V-->>H: observer.ack(K)
    Note over V,H: Panel closed / hidden / disconnect
    V->>H: Reopen with last streamId and cursor K
    H->>C: Check streamId and retained range
    alt Tail retained and compatible
        C-->>H: Tail from ring or DB
        H-->>V: Buffered tail and live batches
    else Reset or unavailable
        C->>DB: Optional bounded history query
        DB-->>C: Retained events and known gaps
        H-->>V: resetRequired, fresh snapshot and tail
    end
    V-->>H: unsubscribe on dispose
```

When resuming from K only, client must actually retain projection at K; if webview reset/closed and state is not retained, request fresh snapshot. Stream ID changes on collector restart; do not reuse old cursor against new stream. Cross-stream completed-run history remains queryable with stream IDs; prefer one active collector for a given run. Acks are read model progress not durable runtime acknowledgement. Bridge envelope never includes credentials, raw chat/model text, or untrusted HTML. Validate on both sides, allowlisted command endpoints only, rate limits and CSP.

### 6.3 Historical replay design

Replay is visualization of recorded execution, not replaying LLM calls, redoing file edits or restoring live graph state. Historical run records are immutable (except retention and explicit user deletion); replay uses same reducer and safe event facts in accepted stream cursor order. Timeline timestamps are approximate for simultaneous/cross-process actions; durations from monotonic per-operation measurements are preferred. Missing progress or gaps show incomplete, not successful status invented from reconstruction.

```mermaid
sequenceDiagram
    participant U as History / replay UI
    participant Q as Query service
    participant S as Snapshot store
    participant J as Event journal
    participant P as Pure projector
    U->>Q: Select run and target cursor T
    Q->>S: Nearest compatible snapshot <= T
    alt Compatible snapshot exists
        S-->>Q: Snapshot at S plus completeness
    else No compatible snapshot
        S-->>Q: Empty; start from retained beginning
    end
    Q->>J: Paged events after S up to T
    J-->>Q: Retained events, gaps/watermarks
    Q->>P: Apply records in collector order
    P-->>U: Graph state at T, timeline and incomplete markers
    U->>U: Scrub or play next event batches locally
```

Pure projection supports repeatable tests, time travel within available history and analysis of run changes. Playback controls play/pause, step, speed, jump to error/event, seek cursor; never call actual runtime control endpoints from playback. Use optional compatible snapshots keyed by runId, streamId, watermark, projectionVersion to accelerate seeking; snapshots derived from same sanitized event data, not a second canonical state. Invalidate stale projection snapshot when reducer semantics change; rebuild from retained journal when possible. For compacted history, keep retention manifest/completeness and show unavailable portions. If user deletes history, remove related summaries/snapshots. Do not imply guaranteed full replay when Phase 1 intentionally omits progress/no durable event sink.

## 7. React Flow implementation and visual UX

### 7.1 Primary layout (VS Code editor area)

Use VS Code theme tokens and existing design system, not an exact proprietary interface clone. Dense but readable; color plus icons/text for status, keyboard nav and search, high contrast and dark/light themes. No decorative copy or unnecessarily repeated headers. Wire UI to actual projection/actions, not static sample data. Provide empty/loading/degraded/reconnecting, no selection, no data captured, and completed/failed run states.

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ EXECUTION WATCHER    Run: Review Java project ▼    LIVE • 3 active    ⋯     │
│ Elapsed  8.2s       Input  4,120   Output  760     Tools  12/14     Budget │
├─────────────────┬─────────────────────────────────────┬────────────────────┤
│ Runs / filters  │          Execution graph            │  Operation details │
│ Today           │      [Intent] → [Context] → [LLM]    │  search_code       │
│ • Run 456       │                  ↙    ↓    ↘         │  Running           │
│ • Run 455       │             [Read] [Search] [Memory]│  Tool / MCP server │
│ Status          │                  ↘    ↓    ↙         │  Start / elapsed   │
│   Running       │                   [Synthesis]       │  Parent / attempt  │
│   Errors        │                                     │  Safe summary      │
│ Modules         │  Zoom   Fit   Follow active   Layout │  Correlated logs   │
├─────────────────┴─────────────────────────────────────┴────────────────────┤
│ Timeline / Logs / Waterfall    [Search] [Level] [Jump to selected node]    │
│ 12:30:01  INFO    model.selected                Provider / model         │
│ 12:30:02  EVENT   tool.execution.started        search_code              │
│ 12:30:04  WARN    mcp.connection.slow           Retry scheduled          │
└────────────────────────────────────────────────────────────────────────────┘
```

This is a layout proposal, not a frozen visual design or actual run data. Responsive layout: left run/filter panel can collapse, details drawer on narrow widths, bottom panel resizable, editor tab opens via command or chat progress link and returns focus sensibly. Remember user's viewport preferences per run (not sensitive data) with existing webview state handling. Make keyboard focus visible, use accessible names for custom nodes/buttons, don't rely on color alone. No raw prompts/tool results in inspector by default; link to existing authorized chat/file/diff views for content rather than duplicating sensitive material into telemetry.

### 7.2 Graph view controls

- Current run selector, recent/historical runs; switch without restarting agent. Badges live/completed/failed/waiting/incomplete/capture-disabled with freshness time.
- Pan, zoom, fit active/whole graph, follow active toggle, mini-map optional, layout orientation, filter by operation kind/module/agent/status, search by safe label/ID/token stats, isolate selected operation and dependency neighborhood. Pause visual updates without pausing actual agent (show buffered count/stale status; resync if buffer overflow).
- Click node: operation detail (safe metadata, attempt, parent, link types, progress/known totals, timings, source, outcome/error code, usage availability, sanitized summary), associated event timeline and paginated diagnostic logs. Jump from log/event to graph node if operationId exists; otherwise show unassociated diagnostics. Show plan vs actual and containment vs explicit dependency modes. Avoid render of every trace log as graph node.
- Custom node types: run/agent group, generic operation, model, tool, context, memory/skills, decision, approval/wait, fallback/retry, collapsed group, incomplete placeholder. For decisions without operation ID attach annotation to relevant node rather than invent new operation. Edges: dependency solid directional, retry dashed explicit label, causal/other distinct style; containment via grouping or toggled edges. Arrow direction documented (Phase 1 `to` depends on `from`).
- Live motion: subtle pulse or animated edge only for actual observed active operations/connections; turn off reduced motion and when panel hidden. Pending/not-visited plan dashed; observed unknown/no start is not pending. `running`, `waiting`, `completed`, `failed`, `cancelled`, `skipped`, `unknown` use text/icon/color; root status authoritative, not calculated merely from child percentage. Time-to-update, data freshness and queue health visible.
- State display: show counts of known/active/completed operations and actual resource usage. If total tasks denominator unavailable, show indeterminate progress and completed count, not invented 75%. Dynamic work discovery can grow denominator; label plan revisions and actual totals. Token/cost estimates marked as such, currency/source/time, missing values unknown. Budget extension controls only after explicit runtime control support.

### 7.3 Incremental projection and React Flow adapter

```ts
// Pure UI adapter, illustrative. Use actual @xyflow/react types from pinned version.
function toFlowNode(op: ExecutionNode, position: { x: number; y: number }) {
  return {
    id: op.id,
    type: nodeTypeFor(op.kind),
    position,
    // parentId only when parent is represented by a compatible visible group node.
    data: { label: op.label, status: op.status, durationMs: op.durationMs, partial: op.partial }
  };
}
```

Build node/edge selectors independently. Stable `id=operationId`, stable group IDs for actual parent or agent groups (`group:<id>` UI-only with collision-safe namespace); not eventId or static node name. Keep React Flow nodeTypes/edgeTypes references stable; memoize/custom selective subscription as appropriate for installed version. Use `parentId`/containment only when grouping valid; calculate relative positions for children and ensure group parent nodes precede children per installed library semantics. Store layout positions/expanded state separately from execution facts. Use incremental updates preserve object references for unchanged nodes. No edits/connect actions on read-only watcher; if allowing manual positioning, never emit runtime domain facts for drag. Use safe display fields only and retrieve larger details via bounded query on selection. Virtualize timeline/log lists. Apply filters and group collapse at projection/view layer, not producer capture policy.

### 7.4 Layout strategy and performance

Start with a deterministic layered layout for observed dependency edges, with orphan containment fallback. Dagre is straightforward for small DAGs. For richer nested groups, investigate ELK with edge routing and worker execution; layout library not bundled until needed. Use stable per-occurrence order from accepted sequence for tie-breaking; anchor existing nodes where possible, position new siblings close to parent, preserve user pan/zoom and selection. For graph with causal cycles/incomplete edges, separate dependency-layout subset from richly styled extra edges; never remove actual facts from inspector/timeline. Group repeated tool/LLM occurrences under logical node/agent but preserve distinct attempts for expansion. Collapse completed subtrees by threshold, display counts/errors/usage and boundary edges. Never pretend aggregated group is a single real operation.

```mermaid
flowchart LR
    P[Normalized run projection] --> F[Apply filters / groups / detail level]
    F --> T[Topology key and revision]
    T --> C{Changed topology?}
    C -->|No| D[Status-only node data patch]
    C -->|Yes| B[Debounce structural layout request]
    B --> W[Layout engine in worker if available]
    W --> G{Revision and view still current?}
    G -->|No| X[Discard stale result]
    G -->|Yes| A[Anchor and apply positions]
    D --> RF[React Flow render]
    A --> RF
    RF --> I[Selection / fit / pan / collapse]
    I --> F
```

The layout worker carries only safe graph IDs/sizes/topology; no access to runtime credentials/tool code. VS Code webview CSP/worker asset limitations require testing packaged deployment (if worker cannot be loaded, fall back to chunked/deferred small graph or simpler layout). Separate structural revision from status revision to avoid relayout for token counters/progress. Suggested batch 100–200ms or max 200 records from Phase 1 adjusted to benchmark; update local elapsed clock separately, not backend events per second. Avoid auto-fit every event; explicit fit or follow when enabled; layout not queued unboundedly. Performance goals proposed: typical 100–300 visible nodes smooth pan/zoom, 1,000 operations via collapse/grouping, 10,000+ events in timeline via virtualization/paged queries; measured p95 visible event-to-UI <500ms under representative workload with health indicators. Use tests for low-end machines/Windows extension host and actual browser runtime. Don't promise these numbers until benchmark.

## 8. Resource metrics, timelines and deep diagnostics

Use precise data rather than estimated progress masquerading as fact. Resource strip and details should show run elapsed wall time, operation duration, input/output tokens, cache token units if provider reports, counts by tool/agent/model, estimated cost only from versioned pricing source and actual usage (separate unknown/currency), active concurrency, configured budget and usage/limit, queue depth and dropped events. Avoid summing parent-inclusive durations to compute wall time. Use interval union or explicit wait/active accounting only when clocks and semantics support it. Show exclusive cost/usage aggregation based on leaf or designated authoritative records; do not double count retries vs repeated cumulative stats. Retries that incur actual usage count once each. For critical path show only complete, observed dependency subset; unknown missing edges disable precise claim.

### 8.1 Timeline and waterfall

- Chronological timeline: accepted order with source timestamps and sequence, filters and type icons, safe metadata; distinguish log severity from event status. Correlate logs via operationId/runId/traceId, with indexed range requests. Don't merge two sources into fake total causal order; timestamps can differ.
- Waterfall view: intervals aligned to run start using recorded timestamps and durations; parallel bars overlap, child indentation and wait periods; clock skew/unknown duration shown explicitly. Optional flame/tree view inclusive vs exclusive time; do not add overlapping durations. Selected row highlights operation on graph and associated logs. Hover shows exact timestamp kind, safe duration and attempt.
- Health diagnostics: display connection loss, last event time, queue backlog, sink failure, producer sequence gap, filtered/omitted details. Never show green 'healthy' based on silence alone.

```mermaid
gantt
    title Illustrative run timing - not measured data
    dateFormat HH:mm:ss
    axisFormat %H:%M:%S
    section Main
    Context building      :c, 12:30:00, 2s
    Model request         :m, after c, 3s
    Synthesis             :s, 12:30:09, 2s
    section Parallel tools
    Read files            :t1, 12:30:05, 2s
    Search code           :t2, 12:30:05, 4s
    Memory lookup         :t3, 12:30:05, 1s
```

The Gantt diagram conveys intended visual comparison of durations and parallelism; production UI should use actual event timing not Mermaid live rendering. Older Markdown renderers may not display every Mermaid diagram until a Mermaid-enabled preview is used.

## 9. Advanced OpenTelemetry, Supervisor and Advisor integration

### 9.1 OpenTelemetry adapter (local-first)

Prefer existing Phase 1 trace interface to spread OTel calls across modules. On operation start, create correctly scoped span and attributes (service name/version, component, operation type, model/provider/tool names where allowed), use OTel context propagation across supported local processes and real remote services with explicit authorization. End span on confirmed terminal with status and duration, record normalized error code/event and redact attributes. Parent/links reflect actual relationships; span links can model joins where a single parent is insufficient. One wrapper owns each span to avoid duplicate instrumentation with automatic provider/framework integrations. Existing event IDs and app operation IDs remain stable; record traceId/spanId in correlated records. Use canonical `traceId` (32 hex) and `spanId` (16 hex) supplied by OTel; if absent leave unknown; never coerce app identifiers. Sample traces and high-volume diagnostic span events independently of mandatory application execution events; trace exporter failure doesn't compromise live graph.

OTel semantic conventions, including Generative AI-specific conventions, may be experimental/versioned; map via adapter and pin adopted version. Use stable application schema as source of truth. Redact before span/log export; no prompt, completion, embedding, source code, body or reasoning recording by default. Avoid adding sensitive/high-cardinality values to metric labels; use bounded categories. Start with traces + metrics (OTel JS documentation lists their stability independently from logs [R5]); Pino remains primary logger. Optional OTLP exporter to user-configured local collector or authorized destination, disabled by default, no ambient credentials enabling export, confirm endpoint and data scope. Respect VS Code telemetry prefs where applicable. Test export opt-in using in-memory exporter and local stub; no CI remote outbound. SDK/checkpoint and shutdown separate from runtime authority.

```mermaid
flowchart TD
    I[Instrumented operation] --> E[Semantic execution event]
    I --> S[Optional OTel span]
    I --> L[Structured diagnostic log]
    E --> G[Live graph and replay]
    S --> C[Trace processor and sampler]
    L --> DB[(Local diagnostic records)]
    C --> B[Bounded export batch]
    B --> P{Authorized external / local endpoint?}
    P -->|Disabled| NONE[No network export]
    P -->|Enabled and sanitized| OT[User-configured OTLP collector]
    E --> M[Local metrics aggregator]
    M --> SUP[Supervisor]
    G -.->|Trace and operation correlation| DB
```

Candidate advanced metric set, with units and dimensions:

| Metric | Type / units | Aggregation + bounded tags |
|---|---|---|
| Agent/run started/completed/failed/cancelled | Counter, runs | Outcome, run kind |
| Operation latency | Histogram, ms | Kind, component, outcome |
| Model request latency/first token | Histogram, ms | Supported model/provider categories, outcome |
| Tool execution latency | Histogram, ms | Bounded tool category or controlled tool IDs; not free-form names |
| Token usage | Counter, tokens | input/output/cache with provider semantics; known values only |
| Estimated model cost | Counter per currency, amount | Pricing version stored in correlated facts; label estimate explicitly |
| Retry/fallback count | Counter | Component, reason code |
| Active agent/operation count | Gauge/up-down counter | Kind |
| Queue depth and drops | Gauge/counter | Sink, priority, reason |
| DB batch duration | Histogram, ms | Outcome |
| Webview ack lag | Histogram, ms or event cursors | View category, not individual user ID |

Never label metrics with unique run/session/operation IDs, paths, user content or arbitrary error messages. Observability-health events must not recursively generate themselves.

### 9.2 Supervisor and Advisor

Supervisor consumes sanitized records and deterministic aggregates to surface latency hotspots, retries, LLM token consumption, tool failure rate, MCP availability, context compaction, budget, degraded sinks, event completeness and extension/UI performance. Define denominators/time windows, minimum samples and confidence/unknown state. Supervisor's decisions are not privileged control commands. For future guardrails, explicit existing policy enforcement in runtime determines whether a limit blocks an operation.

Advisor consumes bounded summaries or queries, not all raw traces in LLM context. Examples: persistent expensive context stage, MCP server loading hundreds of tool definitions, repeated model fallback, or slow database writes; recommend evidence-linked troubleshooting actions with counts/time window/qualification. Prefer deterministic rules and existing diagnosis first (low/no model cost). Optional LLM analysis explicit, model/key choice and token budget; redact aggregate and never execute recommendation automatically. Separate observed evidence vs heuristic inference; show incomplete-event caveat. A suggestion is reviewable, not auto applied to code/policy. Evaluate accuracy offline against fixtures, compare baseline, track false alarms. Do not require network research for local performance analysis.

```mermaid
flowchart LR
    EV[Events / metrics / diagnostics] --> A[Deterministic aggregation by run and time window]
    A --> S[Supervisor health and bottleneck report]
    S --> R[Evidence-linked rules]
    R --> RECO[Advisor recommendations]
    S -->|Optional explicitly permitted bounded summary| LLM[Advisor model analysis]
    LLM --> RECO
    RECO --> USER[User review]
    USER -->|Explicit approved action only| CTRL[Existing runtime / config API]
```

## 10. Human control, budgets and safety boundary (optional later substage)

Read-only watcher is Phase 2 priority. Add control UI only once runtime supports authoritative semantics. Differentiate observer pause (freeze render) from actual execution pause. An API conceptually accepts `commandId`, runId, optional target operationId, `type` (`cancel`, `requestPause`, `resume`, `resolveApproval`, `extendBudget`), expected revision/status, safe parameters. Extension host authenticates view/context, authorizes action, validates run ownership, request/interrupt ID and current status, checks capability and idempotency, and delegates to runtime. Do not rely on event bus to mutate execution. No direct dispatch of arbitrary tool requests from observer. UI shows requested/acknowledged/rejected plus confirmed result; disable unsupported controls and explain. Cancel via actual AbortController/provider/tool cancellation only if supported; do not label cancel as terminal until outcome. Pausing an arbitrary in-flight remote tool may not be possible; expose cooperative pause at safe boundary rather than misleading universal pause. Resume after LangGraph interrupt requires real continuation/checkpoint semantics, same thread/run mapping and correct interrupt ID for installed version. Checkpointing is an execution feature separate from event journal/replay, defer durability until specifically designed. Budget extension must be explicit user action, validated units, scope, max and current spent/limit; confirm actual runtime acceptance and log/audit approval status.

```mermaid
sequenceDiagram
    participant W as Live watcher
    participant H as Trusted extension host
    participant C as Runtime control API
    participant P as Permission and budget policy
    participant A as Actual agent / tool runtime
    participant E as Observation event collector
    W->>H: cancel/pause/resume/approve request + commandId
    H->>C: Validated authorized request
    C->>P: Check capability, ownership, status, revision and policy
    alt Rejected or unsupported
        P-->>C: Reason code
        C-->>H: Rejected / unsupported
        H-->>W: Display reason, keep authoritative status
    else Accepted
        P-->>C: Allowed
        C->>A: Real control operation
        C-->>H: Acknowledged / pending confirmation
        H-->>W: Action pending
        A->>E: Actual waiting/resumed/terminal or budget outcome
        E-->>W: Event batch via host bridge
        W->>W: Update confirmed state
    end
```

In historical mode control UI unavailable. On disconnect, no auto-resend destructive command unless deliberately idempotent/queryable with confirmation. Approval UI displays safe summary or links existing trusted review UI; never makes second permission implementation. Audit retention independent of telemetry drops. This is the natural incremental path toward a richer execution control plane without designing a new workflow engine.

## 11. Data evolution, retention, export and performance

Retain Phase 1 tables as canonical source. Optional derived tables after measuring replay cost:

```sql
CREATE TABLE IF NOT EXISTS run_summaries (
  run_id TEXT PRIMARY KEY,
  started_ms INTEGER,
  ended_ms INTEGER,
  status TEXT NOT NULL,
  projection_version INTEGER NOT NULL,
  incomplete INTEGER NOT NULL,
  summary_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS execution_snapshots (
  run_id TEXT NOT NULL,
  stream_id TEXT NOT NULL,
  watermark INTEGER NOT NULL,
  projection_version INTEGER NOT NULL,
  created_ms INTEGER NOT NULL,
  incomplete INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  PRIMARY KEY(run_id, stream_id, watermark, projection_version)
);
CREATE INDEX IF NOT EXISTS ix_snapshots_created ON execution_snapshots(created_ms);
```

Only add tables if needed by measured latency; snapshots are caches/derived, not replacement source of truth. Store via Phase 1 writer ownership and batch policies; large snapshots capped, periodic e.g. after 500 structural events or run completion, not per event. Event history retention can prune old run facts; reconcile summaries and snapshot availability, record policy and incomplete range, evict orphaned derived rows on purge. Explicit user delete/export operations must apply to all retained related data; don't undermine privacy. If DB disabled, live graph can still run from in-memory snapshot; historical mode disabled or marked limited.

Portable safe export proposal: JSON file containing schema/projection versions, safe events/graph summaries, known missing ranges and optional correlated log excerpts selected by user. No credentials/code/LLM content; preview redacted bundle and consent, no auto external upload. Optional static Mermaid export for bounded graph with escaped safe IDs/labels; test injection in labels, avoid emitting unsupported syntax. Keep logs and metrics separately labeled; no false chain of causality. User preferences (layout, filters) stored separately from journal and never alter reconstructed history.

Backpressure: respect Phase 1 capped queues. Batch and coalesce progress, prioritize structural events, protect active snapshot/terminal status, display missing facts; no promise that overload cannot lose events. UI performance must not affect runtime. Measure on actual packaged extension with real-shaped workloads, all sinks on, hidden and reopened panel, many tabs, cancellation, disabled history, slow disk. Test file rotation, DB retention, history query load while live run, multiple windows/remote ownership. Optional external exporter separate resource budget and failure health. No unbounded memory from retained graph nodes/callbacks; evict inactive runs by policy; cap queries and detail payloads; no giant snapshot over IPC without chunking/pagination/version handshake.

## 12. Deferred implementation milestones

| Milestone | Deliverables | Gate |
|---|---|---|
| P2.0 Readiness | Validate Phase 1 event families, correlation, gaps, retention, bridge; inspect latest lockfile/graph APIs and existing UI libraries | Known fixture reproduces expected actual dependencies; no speculative inferred events |
| P2.1 Projection | Pure reducer, normalized graph model, explicit relation mapping, tests for lifecycle/retry/parallel/unknown; paged correlation API | Deterministic output and no regressions in Phase 1 inspector |
| P2.2 Read-only live graph | React Flow editor-area webview, snapshot/tail/ack, safe node inspector, status/groups, basic stable layout, run selection and health | Actual deterministic fixture plus live mocked run; reconnect mid-run works |
| P2.3 UX and scalability | Incremental layout, optional ELK based on evidence, filters/grouping, accessible/keyboard controls, timeline/waterfall/log search, detail pagination and performance | No significant runtime slowdown; tested graph sizes and memory limits; state preserved |
| P2.4 History | Optional snapshots/summary, retention reconciliation, cursor replay/scrub, safe export, incomplete markers | Deterministic replay without invoking runtime, retention/gaps visible |
| P2.5 Advanced observability | OTel trace/metric adapter and optional exporters, health/resource views, Supervisor and rule-based Advisor | No implicit remote export, resource aggregation verified, addon optional |
| P2.6 Optional human control | Runtime capability audit; authorized cancellation/wait/resume/approval/budget API, command status, safeguards | Actual runtime acknowledgement, no control in historical mode, no permission bypass |

Implement as independently shippable commits/features. Phase 2 priority is read-only accurate live graph, not speculative distributed telemetry or automatic controls. If Phase 1 already provides a sufficient built-in inspector or LangSmith debugging for engineering, use it to validate contracts before committing to the full product UI. The end-user live execution experience is where custom UI adds value.

## 13. Testing and acceptance

### 13.1 Deterministic reducer test fixtures

Create fixture event JSON/JSONL (shared with Phase 1), simple IDs and explicit cursors. Fixture examples below show minimal fields for readability; real records must include common envelope, source/time/streamId, kind/name/metadata and every attempt start/terminal fact. `links` indicates Phase 1 `operation.linked` events, not inferred by reducer.

```json
{
  "runId": "run-demo",
  "operations": [
    { "id": "a", "kind": "agent", "status": "running" },
    { "id": "m1", "parentId": "a", "kind": "llm", "status": "completed" },
    { "id": "t1", "parentId": "a", "kind": "tool", "status": "completed" },
    { "id": "t2", "parentId": "a", "kind": "tool", "status": "failed", "attempt": 1 },
    { "id": "t2r", "parentId": "a", "kind": "tool", "status": "running", "attempt": 2 }
  ],
  "links": [
    { "fromOperationId": "m1", "toOperationId": "t1", "relation": "depends-on" },
    { "fromOperationId": "m1", "toOperationId": "t2", "relation": "depends-on" },
    { "fromOperationId": "t2", "toOperationId": "t2r", "relation": "retry-of" }
  ]
}
```

This is a target projection at a cursor, not a valid event batch; tests generate versioned full events using Phase 1 registry. Assert node status, links, group membership, attempt counts, terminal semantics and metrics. Also serialize/reload snapshot and replay to same watermark, compare canonical state. Check expected relation direction and count; snapshots use deterministic ordering.

| Scenario | Assertion |
|---|---|
| Simple sequential run | One node per actual operation, correct dependencies, no inferred edges from log lines |
| Parallel tools then join | Multiple active children and explicit multi-parent dependency; independent durations, no fake order |
| Failed attempt then retry/fallback | Failed occurrence retained, new ID/attempt linked, actual usage counted once per attempt |
| Repeated LangGraph logical node, subagent | Separate occurrence IDs, stable group, no duplicate names mistaken as identity |
| Interrupt and resume | Same occurrence waits/resumes unless actual new attempt; only runtime confirmed state |
| Tool error returned as result, abort | Correct failure/cancel semantics from actual runtime |
| Terminal before start/missing parent | Partial placeholder, later merge without rollback; unresolved edge evidence |
| Duplicate, conflicting events, unsupported schema | Idempotence, anomaly/unknown, no false completion |
| Filtered ranges / missing sequence / reset | Intentional omission distinguished, incomplete and resync; no fabricated facts |
| Late attach/reconnect | Snapshot+tail no duplicate/loss in retained range; gap/reset where unavailable |
| Replay scrub | Same canonical projection, no real model/tool invocation, no controls |
| Token counters | Cumulative and delta normalized once, retries counted correctly, unknown unit/source shown |
| High-rate progress | Layout not recomputed for every status update, batch limits, no growing queues |
| Disabled log levels | Structural graph identical with INFO/ERROR/OFF if events enabled |
| DB disabled/retention/deletion | Live view remains, history constrained and derived summaries purged |
| Extension unrelated logs | Correct component and hostSession ID; no fabricated run linkage |

### 13.2 UI, performance, platform and security testing

- Unit test projector, graph mapping, relations, layout revision cancellation, resource aggregation and protocol schema. Integration tests bridge `hello/snapshot/events/ack/reset/unsubscribe`, simulated disconnect and slow consumer, DB range reads, OTel in-memory/no-op exporter, Supervisor counters, Advisor evidence citations (links to actual safe records).
- React component/browser tests for selection, search/filter, groups, detail pagination, status legend, keyboard nav, reduced motion, safe rendering, resize/theme, empty/error/reconnecting/incomplete states. Use existing Playwright or test framework as appropriate for browser-safe view; extension integration uses `@vscode/test-electron`/existing VS Code harness and real packaged VSIX, not only a mock browser. Verify dev/prod Pino worker/React Flow assets, Windows, WSL/remote supported environment. No untrusted content rendered as HTML or arbitrary command payload. Test malformed client messages and cross-run access denial.
- Deterministic integration run with fake model + local mock MCP; agent invoked once, graph/projection check against observed authoritative operations, log correlation and counts. Optional explicit user-triggered real LLM suite with keys kept secret, bounded token budget, short contexts; compare provider usage behavior and real streaming timing without logging inputs/outputs.
- Benchmark baseline Phase 1 vs watcher closed/open, 100/300/1000+ operations, 10k+ timeline items, high-rate progress, disk lock/failure, CPU-heavy layout, slow view, multiple simultaneous runs/windows, disposal/reopen. Track p95 delivery and render delay, memory, agent latency, activation/IPC overhead and worker CPU. Document thresholds and results. Verify stale layout jobs discarded and no listener leak after repeated webview disposal. Accessibility and layout checks at editor-area and narrow pane sizes.
- Test privacy: no raw code/prompts/keys/hidden reasoning in graph, spans, exports, DB or logs even under errors or TRACE; opt-in external exporter confirmation, no ambient auto export, unsanitized data rejected; histories deleted across caches; remote host path shown accurately. Optional control phase tests authorization, unsupported actions, idempotent command IDs, race with run completion, UI state after acknowledgement, denial and cancellation confirmation; no bypass of existing approval policy.

### 13.3 Final checklist

- [ ] React Flow displays live actual execution without parsing logs or reinvoking agent; planned vs observed mode clear.
- [ ] Sequential, parallel, nested, retry/fallback/cycle, conditional branches, interrupts, cancel/failure correctly represented with stable IDs and explicit edges.
- [ ] Logs from harness AND VS Code host/webview queryable and correlatable; file/console/DB logging unchanged, independent log thresholds.
- [ ] Reconnect/late attach, gaps, filtered cursors, no history and stale status handled; no fabricated future work or resource percentages.
- [ ] Incremental layout, grouping, virtualized lists and batching validated on packaged VS Code extension; observer does not block runtime or leak subscriptions.
- [ ] Historical replay deterministic for retained facts, no execution replay; retention and incomplete history visible.
- [ ] Optional OTel/metrics, Supervisor and Advisor operate on safe bounded data; no external telemetry by default; user-approved actions separate from event bus.
- [ ] Tests demonstrate each supported control is authorized, runtime-confirmed and unavailable in historical mode; unsupported controls omitted or disabled with explanation.
- [ ] Document actual SDK versions, performance results, decisions and limitations; Phase 1 contracts backward compatible or migrated explicitly.

## 14. Decisions deferred until implementation

The proposed UI arrangement, layout algorithm (Dagre first, ELK if required), size/performance targets, snapshot cadence, metric source, optional backend/SDK and exact names are recommendations. Validate with measured graph workloads, chosen libraries, packaged VS Code host, provider metadata, existing runtime, intended user workflow and the Phase 1 outputs. Runtime pause/resume and crash recovery are not derivable from the event store; they need tested runtime features. A static graph plan may not be available for dynamically routed work. External tools cannot expose internal steps without cooperation. Historical retention and asynchronous delivery imply possible incomplete observations. All Mermaid diagrams, sample IDs, timings and payloads in this document are design illustrations, not rendered/tested output from your actual project. The full graph feature is intentionally deferred, not omitted from the vision.

## 15. References and implementation research checklist

Official/current documentation consulted for design direction (2026-12-22); verify actual versions when Phase 2 begins. Some advanced candidates are options to evaluate, not selected dependencies.

- [R1] React Flow layout choices: https://reactflow.dev/learn/layouting/layouting and https://reactflow.dev/examples/layout/auto-layout
- [R2] React Flow performance: https://reactflow.dev/learn/advanced-use/performance
- [R3] LangChain JS streaming and custom progress: https://docs.langchain.com/oss/javascript/langchain/streaming
- [R4] VS Code webview/message APIs: https://code.visualstudio.com/api/extension-guides/webview and https://code.visualstudio.com/api/references/vscode-api
- [R5] OTel JS instrumentation and signal status/context: https://opentelemetry.io/docs/languages/js/ and https://opentelemetry.io/docs/languages/js/instrumentation/ and https://opentelemetry.io/docs/languages/js/propagation/
- [R6] OTel semantic conventions (check current GenAI status and adopted version): https://opentelemetry.io/docs/specs/semconv/gen-ai/
- [R7] LangSmith Studio/local-data behavior and settings: https://docs.langchain.com/langsmith/quick-start-studio and https://docs.langchain.com/langsmith/telemetry-and-local-data
- [R8] LangChain JS changelog (middleware / LangGraph release changes): https://docs.langchain.com/oss/javascript/releases/changelog
- [R9] Optional ecosystem evaluation pointers: https://github.com/dagrejs/dagre ; https://github.com/kieler/elkjs ; https://js.cytoscape.org/ ; https://opentelemetry.io/docs/collector/ ; https://phoenix.arize.com/ ; https://www.jaegertracing.io/ ; https://grafana.com/oss/tempo/ . Re-evaluate these candidates' release status, bundle sizes, data/privacy implications and licenses before selection.

See Phase 1 companion for Pino, SQLite, Node event/context, privacy and extension packaging references. Preserve the Phase 1 event contract as the single integration seam across both documents.
