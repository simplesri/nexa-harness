# Nexa-Harness — Phase 1: Logging and Instrumentation Foundation

**Implementation design / coding assistant brief** · 2026-12-22  
**Status:** Proposed baseline; implement now after repository assessment  
**Companion:** `Nexa-Harness-Phase-2-Visual-Execution-and-Advanced-Observability.md`

## 1. Purpose and outcome

Nexa-Harness is a TypeScript-first, LangChain/LangGraph-based coding assistant, with a VS Code reference extension (NexaCode if that remains its repository/product name). It should be possible to inspect how the harness runs without turning the codebase into a collection of ad hoc console statements, and later build a live, interactive execution graph without retrofitting every subsystem.

The goal of Phase 1 is **instrument once, consume many ways**. Establish an inexpensive, local-first, framework-aware foundation; deliver production-quality logging to console, files, and SQLite now, separately instrument both the core runtime and the VS Code extension, publish typed execution events as work happens, and validate those events using a small live inspector. Phase 2 adds the full Visual Execution Watcher using React Flow and advanced consumers. Do not build the ambitious Phase 2 UI or external telemetry infrastructure prematurely.

This document is a design and implementation prompt, not a claim that the repository already contains these features. Inspect package versions, bundling, execution topology, existing logger/telemetry/event bus, storage ownership, IPC, configuration, permissions, and tests before changing code. Prefer adapting good existing foundations to creating parallel services. Preserve user-facing behavior and backward compatibility; explain any intentional deviation from this design.

### 1.1 In scope now

- Pino-based structured logging; Log4j-like severity, module scopes, dynamic filtering per module and destination, readable console/output channel, JSON Lines file, queryable database records.
- A small frontend/host logging bridge and full VS Code extension lifecycle coverage, not just agent logging.
- Typed application events, operation tracking, IDs, timing, explicit dependencies, context propagation, subscriptions, simple projections, optional local event history (implemented; configurable), gap detection, lightweight inspector, and test fixtures.
- LangChain/LangGraph integration at already-existing hooks/streaming boundaries; avoid double instrumentation and account for retries, parallelism, interrupts, cancellation and subagents.
- Bounded queues, batching, I/O isolation, retention, redaction, health reporting, graceful shutdown, packaging and automated tests.
- Trace-compatible interfaces, useful basic counters, optional no-op trace adapter, without requiring a tracing backend or cloud service.

### 1.2 Out of scope in Phase 1

Full React Flow watcher, sophisticated graph layout, historical playback UI, persistent workflow resumption, cross-host distributed tracing infrastructure, Grafana/Jaeger/Tempo deployment, automatic Advisor recommendations, rich dashboards, A2A/federation, global scheduler, advanced evaluation platform. Do not add Kafka, Redis, RxJS, a database server, or a custom logging engine merely because they could be useful later. Phase 2 is incremental and must use the same contracts.

### 1.3 Non-negotiable architectural rules

1. Backend packages must not import `vscode`, React, webview APIs or direct UI state. VS Code is a host adapter. Browser/webview code must not import Node-only Pino transports, filesystem or database modules.
2. Logs, domain execution events, traces, metrics and audit records are related but distinct. Do not parse logs to infer execution. Do not force one event per log or one log per event. Do not place orchestration logic or UI control commands on the observability bus.
3. Diagnostic log levels do not filter structural graph events. Switching to `error` must not hide operation starts, successful completions or dependency edges.
4. Capture intentional, observable facts, not hidden model reasoning or chain-of-thought. Record selected model, rationale codes, token counts, tool identifiers, policy outcomes and durations; raw prompts/code/tool results are not default telemetry.
5. Keep provider-independent execution contracts and local-first/BYOK behavior. No network telemetry without explicit opt-in; tracing credentials are not permission to export sensitive data. Do not require an account/backend for logging or the watcher.
6. Instrument central operation boundaries rather than every statement; ordinary diagnostics continue using a logger. Observability must not change results, retries, cancellation semantics or permission enforcement.
7. Apply least privilege, bounded storage, fault isolation, and a single writer per local database. No unbounded queues or synchronous disk/SQL work on the extension host or agent request path.

## 2. Technology decisions and alternatives

| Technology | Decision | Benefit | Trade-off / guardrail |
|---|---|---|---|
| Pino | Use for Node runtime and extension host | Fast structured output, levels, child bindings, redaction, transport support | Worker assets complicate packaged VSIX; Pino does not provide all of Log4j's hierarchical routing or rotation; benchmark actual load. |
| pino-pretty | Dev-only console formatter, optional shipped support if intentionally packaged | Readable diagnostics | Preserve canonical JSON independently; formatting consumes resources; never use pretty output as data contract. |
| Winston | Alternative if existing code is already mature on it | Flexible formats/transports, separate sink levels | Default level names differ (e.g. no default trace); migrate only with measurable benefit. |
| Log4js | Alternative for teams prioritizing Log4j-like categories/appenders | Familiar config model | Pino's structured records and worker-compatible approach fit this product; no reason to run both. |
| Bunyan / TSLog / debug | Evaluate only for existing dependencies or very narrow use | Useful structured or namespace diagnostics | Avoid fragmented frameworks. `debug` is not a replacement for durability, correlation and severity routing. |
| Node EventEmitter / a small typed bus | Use typed API over local dispatch; reuse existing suitable bus, e.g. Cordis if already present | Minimal dependency and simple testing | EventEmitter listeners run synchronously [S4]; isolate subscriber exceptions, schedule async consumers and bound queues yourself or reuse tested components. |
| AsyncLocalStorage | Use for Node context propagation | Avoid threading all correlation fields through every function | Explicitly propagate across workers, IPC, webview and remote boundaries; use scoped `run`. |
| LangChain middleware/callbacks; LangGraph streams | Use installed version's native facilities first | Reuse framework lifecycle and normalized provider events | Stream updates are not a complete start/end ledger; verify pinned versions, reconcile IDs, avoid duplicate events and raw payload capture. |
| SQLite | Use as local diagnostics and event store with worker/sidecar ownership | Queryable, portable, lightweight | One writer per WAL; native/sync APIs must not run on UI/harness main thread; check actual embedded Node/Electron capabilities. |
| `node:sqlite` / better-sqlite3 / existing SQLite layer | Prefer existing tested driver; otherwise choose compatible one in isolated worker | Node built-in may avoid native addon distribution; better-sqlite3 mature and fast | `DatabaseSync` is synchronous; native addon ABI and Electron packaging/WSL/SSH need verification. Never infer host Node version from `node -v` in shell. |
| OpenTelemetry API & SDK | Trace-compatible IDs and optional adapter now; export/backend deferred | Portable correlation, standardized spans/metrics | GenAI conventions evolve; pin versions and keep domain taxonomy independent. SDK and exporter overhead must be measured. |
| RxJS | Defer unless complex stream transformations already justify it | Windowing, throttling, multicasting | Dependency and subscription lifecycle complexity; avoid using it as a durability guarantee. |
| LangSmith / Studio | Optional developer comparison and debug aid | Existing LangChain-native traces and graph debugging | Not a substitute for embedded local execution watcher, external data controls and licensing depend on deployment; keep tracing opt-in. |
| React Flow (`@xyflow/react`) | Reserve for Phase 2 | Custom interactive nodes/edges and existing React skills | Needs a graph projection and layout engine; not an execution engine. |

Use current official guidance in §16 as the baseline, but pin and test actual versions in the repository, not blindly upgrade. For a local VS Code product, mature small dependencies are usually preferable to infrastructure intended for large distributed services.

## 3. System boundaries and logical architecture

```mermaid
flowchart TD
    subgraph Host[VS Code extension host / future host adapters]
        CMD[Commands and activation]
        HB[Webview message bridge]
        OUT[Native LogOutputChannel]
    end
    subgraph Core[Host-independent Nexa-Harness]
        RT[Runtime and agent loop]
        LC[LangChain / LangGraph adapter]
        SVC[Context / tools / MCP / memory / skills / storage]
        CTX[Correlation context]
        INS[Instrumentation API: track and emit]
        LOG[Logging facade: scoped Pino logger]
        BUS[Typed execution event collector and bus]
        RT --> LC
        RT --> INS
        LC --> INS
        SVC --> INS
        SVC --> LOG
        CTX --> INS
        CTX --> LOG
        INS --> BUS
        INS -->|Selected diagnostic records| LOG
    end
    subgraph Consumers[Independent consumers]
        CON[Console / stderr]
        FILE[Rotating JSONL files]
        DBW[Isolated writer queue / worker]
        DB[(SQLite diagnostics database)]
        PROJ[Run and operation projection]
        VIEW[Phase 1 basic event inspector]
        MET[Bounded health counters]
        OT[Optional trace adapter]
    end
    CMD --> LOG
    CMD --> INS
    HB --> LOG
    HB --> INS
    LOG --> CON
    LOG --> FILE
    LOG --> DBW
    LOG --> OUT
    BUS --> DBW
    BUS --> PROJ
    BUS --> MET
    INS --> OT
    DBW --> DB
    PROJ --> HB
    HB --> VIEW
```

Arrows are logical data flows, not mandatory process boundaries. If runtime lives in the extension host, use in-process calls across the boundaries; if runtime is a child process/worker, use an authenticated local IPC bridge. All producers share contracts, not a singleton JavaScript object across processes. Phase 1 uses one authoritative event collector per runtime/host session; the collector assigns the event cursor only after receiving validated, redacted facts. No cross-process global ordering is inferred from clocks.

### 3.1 Suggested module layout (adapt to existing monorepo)

```text
packages/
  observability-contracts/   # runtime-validated schemas, TS types, redaction policy, IPC protocol
  observability-node/        # Pino adapter, context, instrumentation, bus, health, queues
  observability-storage/     # SQLite repository, migrations, writer worker, retention
  harness/                   # actual LangChain/LangGraph runtime; adapter and operation hooks
  vscode-extension/          # activation/commands, output sink, IPC, settings, diagnostics view
  webview/                   # browser-safe logger client, initial event inspector
  test-fixtures/             # deterministic mock traces, integration fixtures
```

Do not create new packages if simple internal modules fit the existing repo. Use dependency injection for `Logger`, event publisher/reader, clocks, IDs, configuration, and optional trace implementation. Keep interfaces small; no generalized multi-harness abstraction or required cross-product common SDK. A future standalone reuse effort can extract the well-tested pieces; this is not a reintroduction of obsolete shared agent-core decisions.

## 4. Logging design (all sinks delivered now)

### 4.1 Severity contract

| Level | Pino number | Meaning | Examples |
|---|---:|---|---|
| fatal | 60 | Unrecoverable component/process failure | Cannot start runtime after recovery; corruption blocking required operation |
| error | 50 | Failed operation, caught or propagated exception | LLM call fails after retries, webview bridge error |
| warn | 40 | Recoverable degradation/risk | MCP reconnect scheduled, queue nearing cap, malformed settings fallback |
| info | 30 | Routine meaningful lifecycle | Extension activated, model selected, run completed |
| debug | 20 | Developer diagnostic detail | Tool discovery statistics, message routing decisions |
| trace | 10 | Detailed flow, low-level detail | Timing of individual context stages; carefully bounded metadata |
| silent | — | Disable diagnostic output | Sink or module opt-out |

Use lowercase names in config, normalized severity numbers in records; human-friendly labels rendered by the view. `fatal` is not an instruction to exit VS Code's extension host. Cancellation is often an expected outcome (info/debug); log real errors separately. Never log raw user questions, code, tool payloads, reasoning blocks, secrets, API keys or prompt content by default, including at TRACE.

### 4.2 API and structured records

Expose `getLogger(module)` and a lightweight logger facade (`trace/debug/info/warn/error/fatal`, `child(bindings)`, `isLevelEnabled`, `withContext` if needed). Use Pino's existing format/serializer and redaction machinery; do not implement its internals. Standalone diagnostic logs remain appropriate inside operations. Module naming uses dotted namespaces (`harness.context.retrieval`, `extension.webview.bridge`, `storage.writer`). Module bindings and correlation fields are controlled by the application, never arbitrary user data. Reserve fields against overwrite.

```ts
const log = logging.getLogger('harness.mcp.discovery');
log.info({ eventName: 'mcp.tools.discovered', serverId, count }, 'Tool discovery complete');
if (log.isLevelEnabled('trace')) {
  log.trace({ stats: collectBoundedContextStats() }, 'Context diagnostics');
}
try { await connect(); }
catch (err) {
  log.error({ err: toSafeError(err), serverId }, 'MCP connection failed');
  throw err;
}
```

`toSafeError` must normalize safe class/code, bounded and scrubbed messages/stacks, not expand causes or embedded requests indefinitely. Use an error serializer and avoid interpolation of confidential values. `isLevelEnabled` should reflect whether *any enabled sink* accepts the candidate for that module; lazy expensive diagnostic generation follows that gate. Pino has its own enabled check; a facade with live sink filters may need to combine the two.

Example canonical record (pretty console format separate):

```json
{
  "schemaVersion": 1,
  "logId": "log-01j-example",
  "time": "2026-12-22T12:30:01.120Z",
  "level": 30,
  "levelName": "info",
  "msg": "Tool discovery complete",
  "service": "nexa-harness",
  "component": "harness",
  "module": "harness.mcp.discovery",
  "producerId": "runtime-instance-01",
  "hostSessionId": "host-01",
  "sessionId": "session-123",
  "runId": "run-456",
  "turnId": "turn-1",
  "operationId": "op-10",
  "eventId": "evt-1042",
  "attrs": { "serverId": "workspace-mcp", "count": 72 }
}
```

Use an ISO UTC timestamp with millisecond precision. Include `traceId`, `spanId` when genuinely supplied by a tracing implementation; do not fabricate OTel IDs by relabeling application IDs. Optional fields omitted outside a run. Never infer a global run ID from mutable global state. A timestamp alone is not unique or causal. Every stored log has a generated ID, correlatable to operation/event if applicable. Pino's default field layout can be adapted via tested serializers and a normalizer; preserve numeric `level` for multi-target routing.

### 4.3 Configuration and hot reload

Config is declarative, validated with existing schema tooling (e.g. Zod), versioned and not hardcoded at log sites. Example *proposed local defaults*, adjustable after benchmarking:

```json
{
  "schemaVersion": 1,
  "logging": {
    "defaultLevel": "info",
    "moduleLevels": {
      "harness.mcp": "debug",
      "harness.context": "trace",
      "harness.skills": "warn",
      "extension.webview": "debug",
      "storage": "warn"
    },
    "sinks": {
      "console": { "enabled": true, "level": "info", "format": "pretty", "stream": "stderr" },
      "file": { "enabled": true, "level": "debug", "format": "jsonl", "maxFileMiB": 20, "maxFiles": 10, "retentionDays": 14 },
      "database": { "enabled": true, "level": "info", "retentionDays": 14, "maxMiB": 200, "moduleLevels": { "harness.context": "debug" } },
      "vscodeOutput": { "enabled": true, "level": "info", "followEditorLevel": true }
    },
    "limits": { "maxRecordBytes": 16384, "maxStringBytes": 2048, "maxDepth": 5 },
    "redaction": { "mode": "metadata-only", "allowContentCapture": false }
  },
  "events": {
    "enabled": true,
    "persist": true,
    "retentionDays": 7,
    "maxMiB": 100,
    "ringBufferRecords": 5000,
    "maxEventBytes": 16384,
    "persistProgress": false,
    "progressIntervalMs": 200,
    "captureCategories": ["lifecycle", "decision", "dependency", "resource", "approval", "diagnostic-summary"]
  },
  "queues": { "maxRecords": 10000, "maxMiB": 32, "batchRecords": 200, "flushIntervalMs": 100, "shutdownDeadlineMs": 3000 },
  "telemetry": { "externalExportEnabled": false }
}
```

Configuration example intentionally demonstrates module overrides, not the required default shipping verbosity (ship all modules INFO unless a troubleshooting preset is chosen). Specify deterministic gate semantics:

1. Resolve longest matching dotted module prefix (exact match or segment prefix, not substring); use default if none. `silent` for module suppresses all its diagnostic logs.
2. Each enabled sink has its minimum level for that module; use longest sink-specific prefix if present, otherwise sink default. If `followEditorLevel` is true, the native VS Code output channel's effective threshold is used for that sink in place of its configured default (unless explicitly overridden by sink module rule; document native channel can still reject more verbose records). A record passes when severity >= both module and sink thresholds. To enable file TRACE while console remains INFO, lower the module threshold to TRACE and file threshold to TRACE. Sink-specific rules cannot bypass a `silent` module or disabled sink.
3. Apply an early generation gate and independent final destination filters. Root logger must not discard DEBUG/TRACE before sinks which should receive them. Pino multi-target levels differ from single-target behavior; do not assume parent-level mutation updates existing children, worker target filters or editor settings. Maintain registered logger scopes and explicit generation thresholds; set/rebuild affected children/sink routing atomically on config changes [S1]. Test live changes with cached logger instances.
4. Load defaults → app config → user config/VS Code user settings → explicit launch-time env/CLI overrides → in-memory temporary diagnostic override. Define workspace override policy: untrusted workspace config may not enable content capture, external export, arbitrary transport code or paths outside approved storage. Validate and atomically apply immutable snapshots; malformed values retain last known good and emit one safe warning. Record effective config version and source, not secret values. No restart for severity changes; path/driver changes can require orderly sink recreation with a visible message.
5. Event collection has its own policy; essential lifecycle, dependency, gap, approval outcome and terminal events cannot be sampled by log/filter config. Explicitly disabling all observability is supported only as a user-level decision; show watcher unavailable, and maintain any independently required audit/permission records. Never imply a replay is complete after disabled capture.

Expose VS Code settings and commands (choose actual extension namespace): `nexa.logging.level`, `nexa.logging.modules`, destination enable/level, retention, `nexa.events.persist`, “Set diagnostics level”, “Open logs folder”, “Show Runtime Logs”, “Show Extension Logs”, “Show Diagnostics”, “Reset troubleshooting override”. Use `onDidChangeConfiguration` and native channel `onDidChangeLogLevel`; avoid feedback loops. Include a documented configuration example in repository and test default and override behavior.

```mermaid
flowchart LR
    CALL[Scoped logger call] --> G{Module generation gate}
    G -->|No accepted sink| STOP[Return without expensive diagnostics]
    G -->|Accepted somewhere| SAFE[Allowlist / Pino serialization / redact / size bound]
    SAFE --> ROUTE[Sink dispatcher]
    ROUTE --> C{Console threshold}
    ROUTE --> F{File threshold}
    ROUTE --> D{Database threshold}
    ROUTE --> V{VS Code output threshold}
    C -->|Pass| STDERR[Readable console or JSON to stderr]
    F -->|Pass| JSONL[Async rotated JSONL]
    D -->|Pass| Q[Bounded SQLite writer queue]
    V -->|Pass| OUTPUT[Native log channel]
```

### 4.4 Destination specifics

For the Nexa Harness VS Code extension, trusted selected projects store diagnostics in `<project-root>\.nexa\log`; filenames begin with a Windows-safe sortable UTC datetime. With no trusted project, use the extension host's `logUri`. This project-path choice supersedes the generic host storage example below. Project history is a different store.

- Console: human timestamp, level, module, concise correlation and message for development; JSON in machine mode. Never emit diagnostic console output to stdout when stdout carries MCP stdio or other protocol messages; use stderr with correct backpressure. Pretty formatting optional; do not depend on a dev-only package in installed VSIX unless bundled.
- File: canonical one-record-per-line JSON (UTF-8, newline), names with UTC sortable timestamp and process/instance discriminator; size/day rotation, byte/file count/age retention, no clobbering writer instances, secure permissions. Use existing vetted rotating sink or a small tested rotation adapter only if needed. Pino `pino/file` is not a complete rotation/retention policy. Handle rename on Windows (close/reopen), disk full, corrupt final partial line, and long path. No path under untrusted workspace by default. `context.logUri` can serve extension-host logs; persistent app-owned paths use resolved host storage (`globalStorageUri` / runtime storage root). Document that native Logs view retention differs from app retention. Do not hardcode Windows `%APPDATA%` in core.
- Database: independently configurable sink capturing structured log records through an async worker, with indexed filter and pagination. Store safe attrs as JSON, not rendered text alone. Support levels INFO and above by default; opt into DEBUG/TRACE. Never log each successful database insert recursively. Keep file sink independently useful if DB disabled/down; DB queries do not read JSONL by default.
- VS Code native channel: send sanitized concise text/fields at corresponding native level (`fatal` maps to error with prefix). Separate host/runtime output channels or one explicit prefix-based combined view; recommend separate channels plus correlated IDs. Use proper disposal. Native channel cannot be the only persistence sink. It can be filtered by editor independent of application gates. Don't write to it twice via mirrored logs and event subscription.
- Transport implementation: Pino transport targets can route on severity, but live module-specific/sink-level rules may require tested routing adapter. Choose a single canonical ingress with bounded sink dispatch or a verified multi-target design. Keep worker-based file/DB failures isolated from agent path. Pino documents worker transport errors as fatal to that transport/process; isolate fallible targets or supervise/reinitialize safely rather than assuming error events can be ignored [S1]. Never call `process.exit()` from extension code. In an extension process, use a small safe fallback to stderr/native channel with rate limiting; isolate critical transport in an owned worker/sidecar if necessary. Flush on shutdown within deadline; document potential buffered loss on forced termination.

## 5. Application execution events and context

### 5.1 Three concepts to keep distinct

- A semantic event is a fact (e.g. tool started, model selected, tool failed), append-only and correlated.
- An operation is a timed work unit; start/progress/wait/resume/terminal events refer to the same stable ID. A span is a tracing representation if enabled; not every event is a span.
- A dependency is explicitly observed causality between operations. Parent-child means containment, not sequential dependency. Do not use observed time order as an edge. Multiple dependencies, joins, retries, interruption, and repeated logical graph node visits must remain representable.

### 5.2 Versioned envelope / type safety

Use a shared schemas module, discriminated union or typed name→payload map and runtime validation at IPC/storage/inbound plugin boundaries. The following is the target shape (illustrative TypeScript; implement concrete mapped unions, branded IDs and runtime schemas as appropriate):

```ts
type OperationKind = 'run' | 'agent' | 'intent' | 'context' | 'llm' |
  'tool' | 'mcp' | 'memory' | 'skill' | 'file' | 'approval' | 'storage' |
  'extension' | 'webview' | 'router' | 'evaluation';
type Relation = 'depends-on' | 'retry-of' | 'caused-by' | 'spawns' | 'resumes';
interface CorrelationContext {
  hostSessionId: string;
  sessionId?: string;
  runId?: string;
  turnId?: string;
  agentId?: string;
  operationId?: string;
  parentOperationId?: string;
  traceId?: string;
  spanId?: string;
}
interface EventEnvelope<T extends string, P> extends CorrelationContext {
  schemaVersion: 1;
  eventId: string;               // stable on retry/re-delivery
  type: T;
  category: 'lifecycle' | 'decision' | 'dependency' | 'resource' |
            'approval' | 'diagnostic-summary' | 'system';
  timestamp: string;             // producer UTC wall clock
  producerId: string;            // unique process/instance lifetime ID
  producerSequence: number;      // monotonic within that producer
  source: string;                // controlled module namespace
  operationKind?: OperationKind;
  operationName?: string;        // safe display label, not arbitrary prompt
  logicalNodeId?: string;        // LangGraph node/static step key (if available)
  attempt?: number;              // 1-based execution attempt
  payload: P;                    // JSON-safe, bounded, schema-specific
}
interface AcceptedEvent<T extends string, P> extends EventEnvelope<T, P> {
  streamId: string;              // changes on collector reset
  sequence: number;              // collector-assigned monotonic stream cursor
  receivedAt: string;
}
```

Stable event names: use consistent dotted names, e.g. `tool.execution.started` / `tool.execution.completed`. For each operation family document lifecycle types in a registry and associate them to normalized phase (`started`, `progress`, `waiting`, `resumed`, `completed`, `failed`, `cancelled`, optionally `skipped`). Do not invent two events for the same occurrence when aliasing external framework names. Generic instrumentation derives the registered names, not string concatenation on user input. Require `runId` and `operationId` for run-scoped operation events (extension lifecycle can have an operationId without runId). Include duration in terminal payload, measured with monotonic clock on same producer; do not compare monotonic times across processes. Include `status`, `errorCode`, sanitized summary, usage counters or result classification as needed. `operation.linked` has `{ fromOperationId, toOperationId, relation }` where `depends-on` means **to depends on from**; `retry-of` means **to is the new attempt of from**. Parent membership is in `parentOperationId`. Explicit IDs refer to concrete occurrences, not reused logical graph node keys.

Registry sample:

| Events | Payload (minimal safe fields) |
|---|---|
| `run.started`, `run.completed`, `run.failed`, `run.cancelled` | run kind, outcome, duration, aggregate counts, safe error code |
| `agent.started`, `agent.completed`, `agent.failed`, `agent.cancelled` | agent ID, role/name, outcome |
| `tool.execution.started`, `.progress`, `.completed`, `.failed`, `.cancelled` | toolName, serverId, toolCallId, duration, result classification, optional byte counts |
| `llm.request.started`, `.completed`, `.failed`, `.cancelled` | provider/model ID, attempt, normalized token usage, latency, safe error code |
| `operation.waiting`, `operation.resumed`, `operation.linked`, `operation.skipped` | waiting reason, stable interrupt ID if applicable, explicit edge, reason code |
| `model.selected`, `model.fallback`, `intent.classified` | selected ID, bounded rationale/strategy code, confidence only if measured |
| `context.build.started`, `.completed`, `.failed`, `context.compacted` | token counts, source counts, selection strategy; no content |
| `mcp.connected`, `mcp.disconnected`, `mcp.tools.discovered`, `mcp.discovery.failed` | server ID, duration, count, transport family, sanitized error |
| `tool.selected`, `tool.discovery.completed` | tool ID/count, policy and selection reason |
| `memory.retrieved`, `memory.stored`, `skill.discovered`, `skill.activated` | ID/category, result counts, outcome |
| `approval.requested`, `approval.resolved` | request/interrupt ID, permission category, decision and actor type, no secret arguments |
| `file.created`, `file.modified`, `file.deleted` | opaque workspace-relative file ref or redacted path, safe byte counts, outcome; audit recorded separately if required |
| `budget.threshold.reached`, `budget.exceeded`, `retry.scheduled` | resource name/unit, usage and limit, attempt, reason code |
| `extension.activation.started`, `.completed`, `.failed`, `extension.command.started`, `.completed`, `.failed`, `.cancelled` | extension/version/command ID, duration, outcome, safe code |
| `webview.connected`, `webview.disconnected`, `webview.message.rejected`, `config.reloaded` | instance/message kind, protocol version, counters, config revision |
| `observability.gap`, `observability.sink.degraded`, `observability.sink.recovered` | scope/stream, missing range or dropped counts, reason, safe sink ID |

Registry names with `.` shorthand mean repeated full prefix. Add explicit lifecycle families for any long-running component discovered in the repository, including context stages, model routing, memory, skills, MCP discovery, file I/O, storage, extensions and evaluation. Reuse safe IDs. Do not assume a plain `memory.retrieved` implies a start event; use operation wrapper when timed visualization is needed.

Use schemaVersion and additive compatible changes; validate unknown versions at ingress, reject malformed known versions safely, tolerate future event types in readers with explicit unknown representation, retain event IDs when normalizing. Store only sanitized bounded data. Set max bytes for nested JSON and reject cycles/BigInt unless normalized. Use stable fixtures for protocol tests.

### 5.3 Lifecycle state machine

```mermaid
stateDiagram-v2
    [*] --> Running: started
    Running --> Running: progress
    Running --> Waiting: waiting / interrupt
    Waiting --> Running: resumed confirmed
    Running --> Completed: completed
    Running --> Failed: failed
    Running --> Cancelled: cancelled confirmed
    Waiting --> Cancelled: cancelled confirmed
    Waiting --> Failed: failed
    Waiting --> Completed: completion confirmed
    [*] --> Skipped: explicit skip
    Completed --> [*]
    Failed --> [*]
    Cancelled --> [*]
    Skipped --> [*]
```

One start and at most one terminal semantic result for each attempt, except explicit skipped operation can be reported without start. Exactly one terminal fact in ordinary completed wrapper execution; process crash, forced kill or capture loss can leave incomplete operations. On restart/view reconciliation, mark stale as `unknown/interrupted` in projection, not fabricated failures. Duplicate delivery is tolerated; a conflicting terminal outcome is a protocol anomaly. Cancellation must be confirmed by runtime, not inferred from a requested abort. A retry creates a new operation attempt ID and links to old attempt; no overwriting a failed node. Duration, token usage and cost (when sourced) must not double count nested callbacks, retry attempts, or cumulative/chunk usage. Wait/resume handles existing LangGraph interrupt/continuation semantics without changing behavior.

### 5.4 Context propagation and explicit links

Use `AsyncLocalStorage<Readonly<CorrelationContext>>` scoped per request/run/child operation. `run()` creates a fresh object and preserves parent context for each parallel branch; no mutable global current agent/session. Inject app context into structured log records at call time, not logger construction. Capture context before enqueue; consumers must not accidentally use their own active context. Across IPC, carry allowlisted correlation envelope explicitly, validate against session/run ownership, re-establish local context. Across LangChain/LangGraph use approved metadata/configurable fields and map native run/task/tool call IDs; never put IDs into user prompts just to propagate. For external MCP servers, instrument client send/receive boundaries; do not claim visibility into server internals unless integrated and authorized.

```mermaid
sequenceDiagram
    participant UI as VS Code webview
    participant H as Extension host
    participant R as Harness runtime
    participant C as AsyncLocalStorage
    participant A as LangChain / LangGraph
    participant B as Event collector
    UI->>H: Validated start command + request ID
    H->>R: Start run with validated correlation
    R->>C: run(new root context)
    R->>B: run.started
    R->>A: Agent invocation in root context
    par Model work
        A->>C: scope child operation A
        A->>B: llm.request.started
        A->>B: llm.request.completed
    and Other independent work
        A->>C: scope child operation B
        A->>B: context.build.started / completed
    end
    R->>B: operation.linked only for actual dependency
    R->>B: run.completed
    B-->>H: Safe event batch and cursor
    H-->>UI: events batch
```

Parallel model and context work here are illustrative independent tasks, not a required harness plan. Never parallelize dependent work for logging.

### 5.5 Instrumentation API

Public API (adapt to installed framework and existing code style):

```ts
interface OperationSpec {
  kind: OperationKind;
  source: string;
  name: string;
  logicalNodeId?: string;
  attempt?: number;
  parentOperationId?: string;
  dependencies?: readonly string[];
  safeAttributes?: Record<string, unknown>;
}
interface OperationHandle {
  readonly operationId: string;
  progress(summary: SafeProgress): void;
  waiting(reason: SafeWait): void;
  resumed(): void;
  linkFrom(fromOperationId: string, relation: Relation): void;
}
interface Instrumentation {
  track<T>(spec: OperationSpec, fn: (h: OperationHandle) => Promise<T>): Promise<T>;
  emit<K extends keyof EventPayloadMap>(type: K, payload: EventPayloadMap[K]): void;
}
```

`OperationHandle`, `SafeProgress`, `SafeWait`, `EventPayloadMap` are design contracts to define in code, not imports from a library. For framework callbacks where wrapping is impossible, implement internal start/end/outcome handle API with idempotent finalization. For async generators/streams, operation remains active while iteration/consumption is in progress; finalize on normal end, thrown error or explicit aborted/closed stream according to runtime semantics. Do not complete when a promise returns a stream handle. Keep `track` transparent: do not retry, alter data, swallow business exception, or impose control behavior.

```ts
const result = await instrumentation.track({
  kind: 'tool', source: 'harness.mcp', name: toolName,
  safeAttributes: { toolCallId, serverId }
}, async (op) => {
  return await executeTool(input); // preserve original authorization and cancellation
});
instrumentation.emit('context.compacted', { previousTokens: 48000, currentTokens: 12000 });
```

Illustrative tracking algorithm: allocate IDs and immutable child context; publish validated start; invoke work in child scope; publish terminal success or failure/cancellation once in try/catch/finalization; measure duration via `performance.now`; rethrow original exception; isolate internal telemetry faults with bounded health counter. Inspect tool return protocol (e.g. MCP `isError` or framework tool error messages) as well as thrown exceptions; report failed result without inventing thrown exceptions or changing the result. Optional trace adapter creates/ends span within same scope. For progress, known totals are optional; do not fabricate percentage. Design a recursion guard so Pino emitting health warnings cannot cause an infinite logger/bus/persistence loop.

## 6. Leverage LangChain and LangGraph instead of rebuilding their internals

Implementation starts by inventorying exact APIs, versions, agent creation code, stream consumption, callbacks, middleware registration, graph nodes, interrupt behavior and existing tracing. Create one adapter package with contract tests per supported version. Prefer the existing single stream consumption path; do not invoke agent a second time simply to observe it. This is a critical correctness requirement.

| Boundary | Recommended owner | Required facts |
|---|---|---|
| User turn and graph invocation | Nexa root runtime wrapper | start/end, run ID, status, cancellation |
| Agent execution | Agent wrapper/middleware, native IDs mapped | parent, agent name, logical step, subagent relationship |
| Model call | Existing `wrapModelCall` / suitable callback or provider gateway | actual attempt, selected model, elapsed, usage, stop/error outcome |
| Tool execution | Existing `wrapToolCall` / tool invocation boundary | actual start/end, toolCall ID, parent, retries/errors |
| LangGraph nodes/tasks | Existing node wrapper or supported task/debug events (verify installed version) | concrete occurrence ID, node key, route/dependency, subgraph namespace |
| Graph state progress | `streamMode` updates | safe state transition summaries/route when authoritative; not full graph state |
| LLM stream | `messages` | UI tokens through existing chat channel; observability gets throttled counts/timing rather than raw text |
| Custom tool feedback | `custom` | validated metadata-only progress; arbitrary custom content is not auto-trusted |
| Pause/interrupt/resume | Actual runtime interruption/checkpoint/control handling | wait reason, interrupt ID, confirmed resume, completion/cancellation |
| Non-framework modules | Nexa instrumentation API | decisions, context building, memory, skills, provider routing, local aggregate tools, storage |

LangChain official middleware hooks and streaming modes are documented in [S6–S8]. Graph versions differ in signatures and task/debug event availability; check compiled types and tests. A stream `updates` event can occur after node completion and cannot independently supply accurate start time. Middleware wrapping a call may see one logical call above retries; place actual-attempt instrumentation at appropriate lower boundary or record attempt as unknown rather than guessing. Callback and middleware may represent same call: choose authoritative source per event kind. Use native reference IDs (`run_id`, tool-call ID, task/execution ID, subgraph namespace when provided) mapped to Nexa IDs. Track streaming usage deltas vs cumulative stats, record unknown tokens when providers omit them, normalize cost with pricing source and version only if available. Ensure no duplicate counts across LLM chunks, final usage and aggregated run events.

```mermaid
flowchart TD
    R[One actual agent execution] --> M[Middleware and chosen callbacks]
    R --> S[Existing LangGraph stream consumer]
    R --> A[Explicit instrumentation outside framework]
    M --> N[Normalize lifecycle / native ID mapping]
    S --> U[Extract safe updates and custom progress]
    A --> N
    U --> N
    N --> K{Authoritative source and deduplication}
    K -->|Already represented| IGN[Ignore duplicate observation]
    K -->|New valid fact| E[Typed Nexa-Harness event with correlation]
    E --> BUS[Collector and subscribers]
    S --> CHAT[Existing response streaming channel]
```

The normalized event is local to Nexa-Harness, not integration with the separate Agent Nexus product. Keep adapters local-first; disable LangSmith tracing by default (`LANGSMITH_TRACING=false` where applicable), ensure no automatic OTLP endpoint or analytics is activated by ambient credentials, and validate user opt-in explicitly. Existing user chat streaming continues independently even when diagnostics are off.

## 7. Event collector, bus, queues and initial projection

Use `publish/subscribe`, not business-coupled listeners. A typed publisher validates/redacts event payloads at source, records producer sequence, sends to authoritative collector, which deduplicates by eventId, stamps streamId/sequence/receivedAt and fans out independent copies or immutable records. Stream cursor contiguous for accepted events in stream, not per run. Filtered subscriptions must preserve cursor watermarks; missing event cursor is not automatically loss if the server intentionally filtered it. Keep bounded recent-event ring with earliest/latest cursor and streamId; reader returns explicit `resetRequired` when unavailable. Duplicate transport messages with same eventId are acknowledged/ignored; different content for same ID surfaces protocol anomaly. In-memory dedup cache bounded; persistent uniqueness prevents DB duplicates, projector uses cursor plus bounded IDs. No guarantee of total ordering across producers or lossless delivery on abrupt crash.

Async consumers (DB, file transport, UI, optional logger adapter, health) each have bounded queues, configurable batch windows and isolation. Keep producer critical path small. If using EventEmitter, listener does not await SQLite or call rendering; it enqueues or schedules, catches synchronous and asynchronous consumer failures, unsubscribes on disposal. Do not introduce Kafka/Redis for one local process.

```mermaid
flowchart TD
    P[Producer publishes safe fact] --> V[Validate / redact / assign producer sequence]
    V --> C[Collector dedup / assign stream cursor]
    C --> R[Bounded ring and projection]
    C --> DQ[Database queue with reserved lifecycle capacity]
    C --> UQ[Inspector batch queue]
    C --> LQ[Selected diagnostic log mapping]
    DQ -->|Worker batch insert| DB[(SQLite)]
    UQ --> UI[VS Code message bridge]
    DQ --> H[Health counters and gap reporting]
    UQ --> H
    R --> H
    H --> FALL[Rate-limited safe fallback; no recursive publish]
```

Reserve capacity for starts, terminal lifecycle, dependency, approval outcomes and gaps; lower priority raw diagnostics and progress first to coalesce/drop as policy. In extreme overload, bounded capacity and non-blocking execution imply potential loss even for structural events; never promise otherwise. Record lost ranges/counts per sink/stream (health path reserved), mark projections incomplete, support resync with authoritative run snapshot where possible. Required security/audit actions are not governed by best-effort observability; keep dedicated audit policy and durability, if such a feature exists. No silent losses.

Basic Phase 1 read model: `Map<runId, RunSummary>`, `Map<operationId, OperationSummary>` and explicit link map; bounded active runs plus recent history. Deterministic reducer keyed by IDs, tolerate event reordering (terminal before start → partial placeholder; merge fields), duplicate, conflict and missing parents. On gaps show unknown/incomplete. Do not mutate graph from logger output. Minimum live inspector chronological list with filters by run, component, event type and log severity (for log tab only), safe detail panel, active counts and drop health. It must subscribe without restarting/reinvoking the agent and show “not captured” if events disabled. This is a functional validation of the event contract, not Phase 2 full React Flow screen.

## 8. SQLite persistence and reliability

### 8.1 Storage ownership and schema

Recommend a separate local `observability.sqlite` database from chat history/agent checkpoint tables, to isolate retention, reduce lock contention and avoid accidental exposure. Both diagnostic logs and execution events use separate logical tables in this DB with one owned writer; if existing storage architecture uses a dedicated worker, reuse it with separate connection/queues rather than introduce competing writers. No duplicate event ledger if one currently exists: migrate/extend it. Events and logs can reference one another by ID but no cross-record foreign keys requiring arrival order. Do not use the observability database as authoritative execution/checkpoint state.

Reference migration (adapt SQL types, JSON support, paths and existing migrations):

```sql
CREATE TABLE IF NOT EXISTS log_records (
  log_id TEXT PRIMARY KEY,
  time_ms INTEGER NOT NULL,
  level INTEGER NOT NULL,
  component TEXT NOT NULL,
  module TEXT NOT NULL,
  producer_id TEXT NOT NULL,
  host_session_id TEXT NOT NULL,
  session_id TEXT, run_id TEXT, turn_id TEXT,
  operation_id TEXT, event_id TEXT, trace_id TEXT, span_id TEXT,
  message TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  attrs_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_logs_time ON log_records(time_ms DESC, log_id);
CREATE INDEX IF NOT EXISTS ix_logs_run ON log_records(run_id, time_ms, log_id);
CREATE INDEX IF NOT EXISTS ix_logs_module_level ON log_records(module, level, time_ms);
CREATE INDEX IF NOT EXISTS ix_logs_operation ON log_records(operation_id, time_ms);

CREATE TABLE IF NOT EXISTS execution_events (
  event_id TEXT PRIMARY KEY,
  stream_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  producer_id TEXT NOT NULL,
  producer_sequence INTEGER NOT NULL,
  time_ms INTEGER NOT NULL,
  received_ms INTEGER NOT NULL,
  schema_version INTEGER NOT NULL,
  host_session_id TEXT NOT NULL,
  session_id TEXT, run_id TEXT, turn_id TEXT, agent_id TEXT,
  operation_id TEXT, parent_operation_id TEXT,
  trace_id TEXT, span_id TEXT,
  type TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL,
  envelope_json TEXT NOT NULL,
  UNIQUE(stream_id, sequence),
  UNIQUE(producer_id, producer_sequence)
);
CREATE INDEX IF NOT EXISTS ix_events_run ON execution_events(run_id, stream_id, sequence);
CREATE INDEX IF NOT EXISTS ix_events_op ON execution_events(operation_id, stream_id, sequence);
CREATE INDEX IF NOT EXISTS ix_events_time ON execution_events(received_ms);
```

Store full sanitized canonical envelope in `envelope_json` for evolution and indexed columns for query; derive them atomically from same validated record. Persist schema version and migrations; transactions parameterized, no SQL interpolation, duplicate event insert ignored only after identity/content conflict checks. Bound input sizes and pagination limits. Logs queries support keyset pagination by `(time_ms, log_id)`, filters by level/module/run; event range reads by `(stream_id, sequence)`. If persistence deliberately omits progress, persist policy/gap metadata and watermarks so replay knows what is intentionally absent. Retain event/operation ancestry or explicitly mark missing parents on pruning. Do not claim historical completeness from latest timestamp alone.

### 8.2 I/O and queue behavior

- One writer worker/sidecar owns DB connection; batches logs/events under short transactions (start with 100–200 records/100ms, adapt by load). Sync DB APIs permitted inside isolated worker only; passing a sync call through an async function does not make it non-blocking.
- Enable WAL for local filesystem when driver/version policy supports; busy timeout bounded, checkpoint monitoring, short read transactions, prepared statements, query worker if needed. Verify current SQLite patch/security guidance and file-system constraints; WAL not intended for sharing DB across network filesystem. Multiple simultaneous VS Code windows use per-instance DB or single writer service with IPC, never multiple unsupervised writers. Remote extension host means files live on that host; show location and export through host.
- Treat queues, driver and DB as bounded resources. Report queue depth/drop count, write latency, connection failure, disk cap and checkpoint/WAL size. Recovery with bounded backoff; do not recursively log failures into same unhealthy DB. Return nonblocking queries while writing; keyset pages, no million-record UI fetch. Batch delete old rows and run checkpoint/maintenance off hot path. File size caps include WAL and temp overhead; logical quotas are not guaranteed physical bytes without maintenance; emergency stop at configured disk quota, visible degradation.
- Retention proposed defaults: logs 14 days, events 7 days, rotating files max 10 × 20MiB, DB logical caps 200/100MiB; track total folder cap (start 400MiB plus measured overhead or policy). Prefer preserve complete recent runs on pruning when feasible, cap huge active run retention with explicit gaps. Purge oldest or user-requested records; SQLite deletion is not secure erasure; protect OS permissions and disclose backup behavior. User can disable sinks and clear retained diagnostics safely; do not delete chat, checkpoint or user project data.
- Graceful shutdown: stop accepting optional new diagnostics, finalize known runtime outcomes where possible, flush queues by deadline, await writer transaction acknowledgement/close, then native channel disposal. Forced termination may lose last buffered records, report incomplete history on restart. No reliance on `process.exit` or blocking synchronous flush in VS Code.

```mermaid
sequenceDiagram
    participant P as Producer
    participant Q as Bounded queue
    participant W as SQLite writer worker
    participant DB as SQLite WAL database
    participant U as Inspector / query worker
    P->>Q: Enqueue sanitized record (fast)
    Q-->>P: Accepted / dropped with health counter
    loop Timed or size-based batch
        Q->>W: Send batch
        W->>DB: BEGIN; prepared inserts; COMMIT
        alt Success
            DB-->>W: Committed
            W-->>Q: Ack batch
        else Busy / full / error
            DB-->>W: Error
            W-->>Q: Bounded retry or explicit degradation/gap
        end
    end
    U->>DB: Short indexed page read on owned reader
    DB-->>U: Results with cursor
```

## 9. VS Code extension and webview logging — first-class requirement

### 9.1 Integration and coverage matrix

Instrument extension host independently of harness. Some actions occur before a chat run and may not have `runId`. Use `hostSessionId`, `producerId`, extension instance ID, window/webview instance IDs, request ID and command operation IDs. Carry a validated link from an extension command to the run it launches. Browser client uses a safe logger proxy, not Node file/DB APIs. Host centrally redacts and validates client data before routing. Distinguish source (`extension.*`, `webview.*`, `harness.*`, `storage.*`) so users can isolate an issue with per-module levels. Do not use VS Code machineId or unneeded personal identifiers.

| Area | Coverage and examples (metadata only) |
|---|---|
| Activation/deactivation | Extension version, host kind, platform, initialization stages and duration, dependency startup result, graceful disposal, activation errors; bootstrap logger before loading heavy modules |
| Command handlers | command ID, request/operation ID, execution time, outcome, invalid arguments/classification, permission result; no raw command args |
| Configuration and storage | validated revision, changed keys/classes not values, migrations/cache init, local path category, settings fallback, worker health |
| Webview lifecycle | create/show/hide/dispose/reconnect/handshake, protocol version, pending requests, render-ready duration; no screen content |
| Webview message bridge | message type/ID, direction, byte size, response/timeout, unknown message rejection, queue backpressure, correlation, roundtrip time |
| Chat/stream rendering | submission accepted, stream started/ended, received chunk counters, batching latency, rendering errors, cancellation; avoid per-token logs |
| UI interactions | meaningful view load/commands/settings action, safe identifiers; no keystroke capture or blanket click tracking |
| Workspace integration | workspace trust transition, workspace open/change count, file watchers aggregate, editor command outcome, diff/patch application success/failure, safe URI category |
| Secret storage and providers | key present/missing status (never value), credential validation outcome, provider connection errors scrubbed |
| Runtime orchestration/IPC | startup/handshake, version compatibility, connection loss, restart policy, exit status, timeouts, explicit propagation of run and request IDs |
| MCP, terminals, external processes | lifecycle and failures, sanitized command family (not full args/env/output), stdout protocol separation; never log arbitrary tool stdout as diagnostic facts |
| Resource usage | queue size, extension activation time, pending requests, stream/render lag, worker restart health |
| Error reports | normalized caught errors, webview error boundary, unhandled promise rejection reports only via safe scoped handlers; avoid hijacking shared extension-host process handlers |

### 9.2 Native VS Code log output and files

```ts
const runtimeChannel = vscode.window.createOutputChannel('Nexa Runtime', { log: true });
const extensionChannel = vscode.window.createOutputChannel('Nexa Extension', { log: true });
context.subscriptions.push(runtimeChannel, extensionChannel);
// Adapt sanitized records to channel.trace/debug/info/warn/error.
// Read channel.logLevel; subscribe to onDidChangeLogLevel.
```

Choose single authoritative output mapping; no double entries. Native `LogOutputChannel` handles editor log-level behavior; map VS Code `Off` to silent, `Trace/Debug/Info/Warning/Error` to Pino equivalents. Host adapter observes editor settings changes, independently of file/DB gates. Do not block diagnostics when panel hidden. Bootstrap logger for failures prior to Pino init: concise safe native warning/stderr, then hand over; include degraded state if storage unavailable. Use `context.logUri`, `globalStorageUri`, native path handling, `workspace.fs` for supported URI cases; if actual worker needs filesystem path verify scheme/host. Remote VS Code variants require correct owner process and host filesystem rather than assuming UI machine storage. Desktop workspace extension initially; web-only vscode.dev would need different storage/transport and is not promised in this phase.

### 9.3 Message bridge protocol and live inspector

```ts
// Shared browser-safe protocol, illustrative shapes.
type ObserverMessage =
  | { kind: 'observer.hello'; version: 1; viewId: string }
  | { kind: 'observer.subscribe'; version: 1; viewId: string; runId?: string; cursor?: { streamId: string; sequence: number } }
  | { kind: 'observer.snapshot'; version: 1; streamId: string; watermark: number; state: SafeRunSnapshot; incomplete: boolean }
  | { kind: 'observer.events'; version: 1; streamId: string; fromCursor: number; toCursor: number; events: SafeEvent[] }
  | { kind: 'observer.ack'; version: 1; streamId: string; cursor: number }
  | { kind: 'observer.resetRequired'; version: 1; reason: string }
  | { kind: 'observer.unsubscribe'; version: 1; viewId: string }
  | { kind: 'diagnostics.log'; version: 1; requestId: string; module: string; level: 'trace'|'debug'|'info'|'warn'|'error'; messageCode: string; fields: SafeDiagnosticFields };
```

Define concrete runtime validators and schemas for `SafeRunSnapshot`, `SafeEvent`, `SafeDiagnosticFields`. Host accepts only allowlisted client methods; binds view/request/run to actual owner; ignores client attempts to set trusted host fields or arbitrary sink paths/levels. Use appropriate CSP, escape rendered content (text not HTML), limit sizes and request rate, no raw content injection. The runtime sends sanitized messages via `webview.postMessage`; webview calls `acquireVsCodeApi()` once and uses message passing [S9]. Batch events, track acks/watermarks, report slow/hidden/disposed views; use bounded live queue. New view requests snapshot and incremental tail without race (capture watermark and attach subscription atomically, buffer later facts; details Phase 2). If ring overflow or stream restart, request snapshot/reset. `postMessage` delivery alone is not application acknowledgement. Finalize subscriptions on panel dispose, extension reload, host disconnect. User chat content channel remains separate from diagnostics and event transport. Prevent logging diagnostic bridge messages in a way that causes echo loops.

```mermaid
sequenceDiagram
    participant W as React webview
    participant H as Extension host adapter
    participant R as Runtime collector
    participant L as Pino logging service
    W->>H: observer.hello and validated subscribe
    H->>R: Snapshot + cursor subscription
    R-->>H: Snapshot at watermark and later events
    H-->>W: observer.snapshot
    loop Batched updates while subscribed
        R-->>H: Sanitized events
        H-->>W: observer.events (cursor range)
        W-->>H: observer.ack
    end
    W->>H: diagnostics.log (allowlisted fields)
    H->>L: Host-stamped sanitized record
    H-->>W: resetRequired if gap or stream changed
    W->>H: Unsubscribe / close
    H->>R: Release subscription
```

## 10. Health, trace compatibility and minimal performance measurements

Implement a small `ObservabilityHealth` snapshot and actual counters for records accepted/dropped by sink/priority, queue size/cap, last flush, DB latency, transport error state, subscriber lag, active operations, unmatched lifecycle events and gaps. Expose debug inspector health, not just logs. Make exporter interface optional/no-op by default; map internal operation start/end to spans using active OTel context when installed; attach existing OTel trace/span IDs to logs/events without duplicating them. Trace sampling must never decide whether application lifecycle events are collected. Keep actual app IDs stable through future OTel adoption. No high-cardinality run IDs as metric labels; put them in logs/events/spans. Record tokens, timing, retry counts and model/cost fields when reliably known, using explicit units, source, unknown/null when not. Advanced aggregations and external exporters deferred.

Performance targets are proposed acceptance budgets, not measured claims: benchmark against baseline on representative Windows desktop/WSL setups. On synthetic sustained 500 safe events/second and bursts of 2,000/second, no unbounded memory growth or noticeable extension host freezes; aim p95 instrumentation enqueue <1ms and p95 UI diagnostics batch delivery <500ms while visible, with no external export. CPU/memory/event-loop delay comparisons baseline vs instrumented, including both all sinks enabled and degraded sink; set final thresholds based on observed data. Never force arbitrary lossless throughput guarantees; explicitly test overload policy. Measure p95/p99 tool-call impact, writer latency, webview lag/heap, GC, activation time, and flush behavior. `trace` enabled stress test and disabled costly diagnostics guard test required.

## 11. Security, privacy and audit

- Local by default. Do not collect source code, full prompts, conversation content, model reasoning, embeddings, tool args/results, auth headers, URL query credentials, environment dumps, terminal output or clipboard contents. Allowlist event-specific metadata. Redact nested keys (`apiKey`, `authorization`, `password`, `token` when credential, cookie, secret, privateKey) and scrub accidental raw secrets from message/error strings; Pino path-based redaction alone cannot scrub arbitrary free text. Never record secret values even in troubleshooting mode. Prefer labels/IDs over absolute paths; redact home/usernames and sensitive repo paths. Test nested arrays, URLs, circular values, errors and large values.
- Sanitize before any queue, file, DB, UI, log export or optional tracer. Reject/drop oversize or unsafe fields with safe reason counts. Cap bytes and depth, normalize types, use allowlists and safe serialization. Avoid placing telemetry content into LLM prompts automatically (token bloat/injection risk). Supervisor/Advisor consume safe aggregated facts only when later added.
- A future explicit, time-limited local diagnostic content capture must be a separate user-approved mode with clear scope, secure storage and no automatic external export; not necessary in Phase 1. Enable external sharing only through dedicated user consent and a preview of sanitized bundle. Respect VS Code telemetry preference when applicable, distinct from local diagnostics. No external networks by default; test with external tracer env vars pre-set.
- Observability is best effort; it does not replace the permission system, source-control history, or required audit ledger. Any mandated file modification/approval audit needs explicit ownership, retention and failure semantics. Telemetry failures must not bypass approvals or make an operation appear authorized.
- Include safe logs export / clear action only as existing app policy permits; confirmation before deleting local diagnostics; use bounded timeframe/filters and redacted manifest; no raw DB export by default. User trust boundaries apply to workspace settings/paths, inbound webview/plugin messages and events.

## 12. Implementation order and tasks for the coding assistant

| Milestone | Work | Exit gate |
|---|---|---|
| P1.0 Assess | Inventory existing packages/flows, instrumentation APIs/version, logger, config, native host runtime/OS, existing event tables and worker, current output channels; establish performance baseline and risks | Short assessment + dependency/architecture delta; no duplicated services |
| P1.1 Logging | Scoped facade, level config, console/file/native sinks, Pino serializers and gating, runtime settings reload, bootstrap logging, rotation | Direct log tests, live level changes, packaged VSIX console/file verified |
| P1.2 Storage | Dedicated diagnostics migration, writer queue, DB logging sink, reads/pagination, quotas/retention, health and recovery | All sinks independent; writer failures do not block extension; Windows packaging verified |
| P1.3 Events | Typed registry/schema/context, operation wrapper, collector, ring and bounded subscriptions, reducer, persistence policy and correlation | Deterministic test graph with parent/parallel/retry/cancel/gap and no log-level dependence |
| P1.4 Integrations | Runtime adapter, LangChain/LangGraph boundaries, source coverage, safely instrument context/MCP/provider/skills/memory/tools/permissions/file ops; extension + webview logging | Event trace on actual sample run matches framework call counts; no duplicate invocations or token logging |
| P1.5 Inspector | Native output controls, diagnostics page/live event list, safe details, snapshot/tail, health | Attach mid-run, disconnect/reconnect, clear retention, inspect correlated logs |
| P1.6 Hardening | Packaging, performance/load, fault tests, stable contract fixture export and documentation | Acceptance checklist passes; phase 2 can be built without altering core logging call sites |

Recommended order is not a hard restriction on small commits; introduce contracts alongside log facade if convenient. Replace direct `console.*` diagnostic calls gradually; allow deliberate CLI output/protocol stdout and existing test harness output with explicit exceptions. Enforce lint rule against uncontrolled console in product modules. Preserve test coverage and run existing regression suite. Deliver ADRs for sink routing, storage worker topology, event authority matrix, retention and privacy decisions; simple developer guide to add module loggers/events.

## 13. Testing strategy and acceptance criteria

Use existing test stack (Vitest/Jest/node:test as appropriate) and fixtures; no live LLM keys in normal CI. Unit, integration, runtime harness and real VS Code extension tests must all exist. A separate opt-in manual suite with user-supplied BYOK key can validate real provider streaming/usage (small contexts/token caps, sanitized artifacts), never log credentials or auto-run paid calls. Add mocked provider/MCP server with known counts and deterministic delay/error paths.

| Test class | Required cases |
|---|---|
| Log levels and routing | All six severities + silent; hierarchy/prefix specificity; module and per-destination overrides; hot reload existing children; native level changes; no eager costly computation when disabled; numeric severity preserved; MCP stdout protocol clean |
| Configuration | Precedence, invalid config fallback, trusted/untrusted workspace restriction, no arbitrary path/transport code, hot reload with pending records |
| Sink reliability | File rotation on Windows/reopen, retention, inaccessible path/disk full, native channel disposed, DB disabled/locked, worker crash, batch rollback, duplicate inserts, graceful and forced shutdown |
| Context | Concurrent turns, parallel tools, nested agents, retry contexts, worker/IPC correlation and restoration, no cross-run contamination |
| Events | Start/progress/end, failure returned as value, thrown exception and cancel, async iterable termination, interrupt/wait/resume, explicit links, sequence/stream handling, idempotency, unknown schema, out-of-order, conflicting terminal, deliberate capture gaps |
| Framework | Real configured LangChain/LangGraph with fake model/tool, retries/fallbacks and subgraphs where supported, one invocation, no duplicate callbacks, exact attempt counts, usage from final stats, no unsupported APIs assumed |
| Storage | Migrations from prior schema if present, parameterized reads, keyset pagination, retention/cap, WAL checkpoint, worker throughput, concurrent windows/ownership |
| Privacy | Nested secrets, raw strings/errors, paths/URL query, malicious events, huge/cyclic payloads, no content or BYOK secret sinks, external export disabled under ambient ENV |
| VS Code end-to-end | Activation/deactivation, commands, settings, native output, webview boot/handshake, request/reply, live event inspector, hidden/disposed/reopened webview, error boundary, actual installed VSIX on Windows; smoke WSL/remote where supported |
| Load/fault | Baseline vs all sinks vs disabled; burst/coalesce/drop health; slow sink/consumer throw; disk full; queue overflow; UI slow; reconnection; no event-loop stalls/heap growth |
| Manual live LLM | Explicit trigger only, short real streaming tool run, usage present/absent/provider variations, abort/fallback behavior when safely testable |

Acceptance checklist:

- [ ] Console, rotating JSONL files, SQLite diagnostic records and native VS Code logs independently configurable and actually receive correct levels.
- [ ] Extension host, browser/webview and harness have clear component namespaces and cross-boundary correlation; content and secrets never logged by default.
- [ ] Log-level change at runtime does not change event completeness; observer can attach after execution starts; basic inspector renders a known event fixture live.
- [ ] Typed lifecycle contract includes parent/explicit dependencies, attempts, duration, success/error/cancel and wait/resume; actual framework boundaries and custom modules use central instrumentation.
- [ ] Single actual execution with deterministic model/tool counts and sanitized usage; no duplicate logging/event tracking of same semantic event.
- [ ] DB writer isolated from hot path, transport fault isolation and retention proven; health counters/gaps visible under overload; no deadlocks, recursive error loops or infinite history.
- [ ] Versioned schema, mock trace fixture and observer protocol documented; Phase 2 has enough data to build its graph without re-instrumenting existing code.
- [ ] Packaged VSIX includes required Pino worker/transport assets/native driver as needed, works outside dev checkout, no shell Node version assumptions.
- [ ] Regression tests, privacy tests, measured performance budgets, docs, ADRs and known limitations delivered; no external telemetry by default.

## 14. Handoff to Phase 2

Phase 2 should depend on the shared event registry, accepted event cursor/stream protocol, stable IDs, explicit dependencies, current run snapshot, journal range reads, correlation search on logs, lifecycle reducer, extension bridge, limits and privacy policy. Do not require a graph renderer dependency in runtime. A trace adapter should be additive. Preserve phase 1 event fixtures as regression compatibility tests. Check that no execution path remains uninstrumented at its semantic boundary before building UI, but don't add per-line tracing.

## 15. Known assumptions and decisions to confirm during repository assessment

- Concrete module names, package boundaries, use of NexaCode as the extension name, and storage file locations are proposed, not observed from code.
- Default thresholds, queue limits, quotas and retention periods are starting recommendations. Tune against actual workload, package constraints and user requirements; do not hardcode them across call sites.
- File rotation strategy and SQLite driver selected after testing packaged VSIX and native/remote compatibility. No guarantee of lossless diagnostics through sudden termination. If event storage is disabled, replay is unavailable; if intentional progress omission or loss, replay is partial.
- The references below establish current capabilities, not compatibility with repository lockfiles. All snippets and diagrams are design illustrations, not yet compiled/tested against your implementation.

## 16. Technical references (official documentation; reviewed 2026-12-22)

- [S1] Pino API, levels and worker transports: https://github.com/pinojs/pino/blob/main/docs/api.md and https://github.com/pinojs/pino/blob/main/docs/transports.md
- [S2] Pino redaction and child logger semantics: https://github.com/pinojs/pino/blob/main/docs/redaction.md and https://github.com/pinojs/pino/blob/main/docs/child-loggers.md
- [S3] Pino bundling requirements: https://github.com/pinojs/pino/blob/main/docs/bundling.md
- [S4] Node.js EventEmitter semantics: https://nodejs.org/api/events.html
- [S5] Node.js async context propagation: https://nodejs.org/api/async_context.html
- [S6] LangChain JS middleware: https://docs.langchain.com/oss/javascript/langchain/middleware/overview
- [S7] LangChain JS streaming: https://docs.langchain.com/oss/javascript/langchain/streaming
- [S8] LangChain JS changelog (verify version-specific APIs): https://docs.langchain.com/oss/javascript/releases/changelog
- [S9] VS Code API and webview message bridge: https://code.visualstudio.com/api/references/vscode-api and https://code.visualstudio.com/api/extension-guides/webview
- [S10] SQLite WAL, trade-offs/checkpoints: https://sqlite.org/wal.html
- [S11] Node SQLite API (sync connection): https://nodejs.org/api/sqlite.html
- [S12] OpenTelemetry JS signals, context and instrumentation: https://opentelemetry.io/docs/languages/js/ and https://opentelemetry.io/docs/languages/js/propagation/ and https://opentelemetry.io/docs/languages/js/instrumentation/
- [S13] LangSmith local data and tracing settings: https://docs.langchain.com/langsmith/telemetry-and-local-data
- [S14] React Flow: https://reactflow.dev/
- [S15] Winston level/transport alternatives: https://github.com/winstonjs/winston
