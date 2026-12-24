import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyEvent,
  createProjection,
  markProjectionGap,
  summarizeProjection,
  type AcceptedEvent,
  type ExecutionProjection,
  type LogRecordView,
  type ObservabilityHealth,
  type OperationSummary,
  type RuntimeEvent,
} from "@nexa-harness/runtime/protocol";
import { buildExecutionTree, type ExecutionNode } from "./executionTree.js";
import {
  OBSERVER_PROTOCOL_VERSION,
  reportDiagnostic,
  send,
  subscribe,
} from "./bridge.js";

const MAX_VISIBLE_EVENTS = 2_000;
const LOG_PAGE_SIZE = 100;
const LEVEL_NAMES: Readonly<Record<number, string>> = {
  10: "trace",
  20: "debug",
  30: "info",
  40: "warn",
  50: "error",
  60: "fatal",
};
const MIN_LEVELS = [
  "trace",
  "debug",
  "info",
  "warn",
  "error",
  "fatal",
] as const;
type MinLevel = (typeof MIN_LEVELS)[number];

interface InspectorState {
  readonly projection: ExecutionProjection;
  readonly events: readonly AcceptedEvent[];
  readonly health?: ObservabilityHealth;
  readonly connected: boolean;
  readonly revision: number;
}

/**
 * Local execution inspector. It renders only the metadata-only event and
 * log views the host validates; there is no prompt, response or tool content
 * to display.
 */
export function Diagnostics() {
  const [tab, setTab] = useState<"execution" | "events" | "logs">("execution");
  const [state, setState] = useState<InspectorState>(() => ({
    projection: createProjection(),
    events: [],
    connected: false,
    revision: 0,
  }));
  const [runFilter, setRunFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [selectedEventId, setSelectedEventId] = useState<string>();

  useEffect(() => {
    const stop = subscribe((event) => {
      setState((current) => reduceObserver(current, event));
    });
    send({ type: "observer.subscribe", version: OBSERVER_PROTOCOL_VERSION });
    reportDiagnostic("webview.inspector.opened");
    return () => {
      stop();
      send({ type: "observer.unsubscribe" });
    };
  }, []);

  useEffect(() => {
    if (state.connected) return;
    if (state.revision === 0) return;
    send({ type: "observer.subscribe", version: OBSERVER_PROTOCOL_VERSION });
  }, [state.connected, state.revision]);

  const summary = summarizeProjection(state.projection);
  const runs = useMemo(
    () =>
      [...new Set(state.events.flatMap((event) => event.runId ?? []))].slice(
        -50,
      ),
    [state.events],
  );
  const visibleEvents = state.events.filter(
    (event) =>
      (runFilter === "" || event.runId === runFilter) &&
      (typeFilter === "" || event.type.startsWith(typeFilter)),
  );
  const selected = state.events.find(
    (event) => event.eventId === selectedEventId,
  );

  return (
    <section className="diagnostics-panel" aria-labelledby="diagnostics-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Local only</p>
          <h1 id="diagnostics-title">Diagnostics</h1>
          <p>
            Metadata-only execution events and diagnostic logs for this window.
            Prompts, responses, code and tool output are never captured here.
          </p>
        </div>
      </div>

      <HealthSummary
        health={state.health}
        incomplete={state.projection.incomplete}
      />

      <div className="diagnostics-counts" aria-label="Operation summary">
        <span>Active {summary.active}</span>
        <span>Completed {summary.completed}</span>
        <span>Failed {summary.failed}</span>
        <span>Cancelled {summary.cancelled}</span>
        <span>Unknown {summary.unknown}</span>
      </div>

      <div
        className="diagnostics-tabs"
        role="tablist"
        aria-label="Diagnostics view"
      >
        <button
          role="tab"
          aria-selected={tab === "execution"}
          className={tab === "execution" ? "nav-button active" : "nav-button"}
          onClick={() => setTab("execution")}
        >
          Execution
        </button>
        <button
          role="tab"
          aria-selected={tab === "events"}
          className={tab === "events" ? "nav-button active" : "nav-button"}
          onClick={() => setTab("events")}
        >
          Events
        </button>
        <button
          role="tab"
          aria-selected={tab === "logs"}
          className={tab === "logs" ? "nav-button active" : "nav-button"}
          onClick={() => setTab("logs")}
        >
          Logs
        </button>
      </div>

      {tab === "execution" ? (
        <ExecutionView
          projection={state.projection}
          revision={state.revision}
        />
      ) : tab === "events" ? (
        <div role="tabpanel" aria-label="Events" className="diagnostics-body">
          <div className="diagnostics-filters">
            <label>
              Run
              <select
                aria-label="Run filter"
                value={runFilter}
                onChange={(event) => setRunFilter(event.currentTarget.value)}
              >
                <option value="">All runs</option>
                {runs.map((runId) => (
                  <option key={runId} value={runId}>
                    {runId.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Type prefix
              <input
                aria-label="Event type filter"
                value={typeFilter}
                placeholder="e.g. llm."
                onChange={(event) => setTypeFilter(event.currentTarget.value)}
              />
            </label>
          </div>
          {visibleEvents.length === 0 ? (
            <p className="empty-state">No execution events captured yet.</p>
          ) : (
            <ol className="event-list" aria-label="Execution events">
              {visibleEvents
                .slice(-300)
                .reverse()
                .map((event) => (
                  <li key={event.eventId}>
                    <button
                      className={
                        event.eventId === selectedEventId
                          ? "event-row selected"
                          : "event-row"
                      }
                      onClick={() => setSelectedEventId(event.eventId)}
                    >
                      <span className="event-sequence">#{event.sequence}</span>
                      <span className="event-type">{event.type}</span>
                      <span className="event-source">{event.source}</span>
                      <time dateTime={event.timestamp}>
                        {new Date(event.timestamp).toLocaleTimeString()}
                      </time>
                    </button>
                  </li>
                ))}
            </ol>
          )}
          {selected !== undefined && <EventDetail event={selected} />}
        </div>
      ) : (
        <LogsView />
      )}
    </section>
  );
}

const STATUS_LABELS: Readonly<Record<OperationSummary["status"], string>> = {
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  unknown: "Unknown",
};

/** Run → operation tree from the same metadata-only projection. */
function ExecutionView({
  projection,
  revision,
}: {
  readonly projection: ExecutionProjection;
  readonly revision: number;
}) {
  const runs = useMemo(
    () => buildExecutionTree(projection.operations.values()).slice(0, 30),
    // The projection is mutated in place; the revision marks each change.
    [projection, revision],
  );
  if (runs.length === 0)
    return (
      <div role="tabpanel" aria-label="Execution" className="diagnostics-body">
        <p className="empty-state">
          No operations captured yet. Send a message to see its turn, model
          calls, tools, compaction and memory operations here.
        </p>
      </div>
    );
  return (
    <div role="tabpanel" aria-label="Execution" className="diagnostics-body">
      {runs.map((run) => (
        <details
          key={run.runId ?? "background"}
          className="execution-run"
          open={run === runs[0]}
        >
          <summary>
            {run.runId === undefined
              ? "Background operations"
              : `Run ${run.runId.slice(0, 8)}`}
            {run.startedAt !== undefined &&
              ` · ${new Date(run.startedAt).toLocaleTimeString()}`}
          </summary>
          <ul className="execution-tree" role="tree" aria-label="Operations">
            {run.roots.map((node) => (
              <ExecutionItem key={node.operation.operationId} node={node} />
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}

function ExecutionItem({ node }: { readonly node: ExecutionNode }) {
  const { operation } = node;
  return (
    <li
      role="treeitem"
      aria-expanded={node.children.length > 0 ? true : undefined}
    >
      <span className={`execution-op ${operation.status}`}>
        <span className="event-type">
          {operation.name ?? operation.kind ?? "operation"}
        </span>
        <span className="execution-status">
          {STATUS_LABELS[operation.status]}
        </span>
        {operation.durationMs !== undefined && (
          <span className="event-source">
            {formatDuration(operation.durationMs)}
          </span>
        )}
        {operation.errorCode !== undefined && (
          <span className="diagnostics-warning">{operation.errorCode}</span>
        )}
        {operation.anomaly && (
          <span className="diagnostics-warning">conflicting outcome</span>
        )}
      </span>
      {node.children.length > 0 && (
        <ul role="group">
          {node.children.map((child) => (
            <ExecutionItem key={child.operation.operationId} node={child} />
          ))}
        </ul>
      )}
    </li>
  );
}

function formatDuration(ms: number): string {
  return ms < 1_000 ? `${Math.round(ms)} ms` : `${(ms / 1_000).toFixed(1)} s`;
}

function HealthSummary({
  health,
  incomplete,
}: {
  readonly health: ObservabilityHealth | undefined;
  readonly incomplete: boolean;
}) {
  if (health === undefined)
    return (
      <p className="diagnostics-health" role="status">
        Connecting to the extension host…
      </p>
    );
  const degraded = health.sinks.filter((sink) => sink.state === "degraded");
  return (
    <div className="diagnostics-health" role="status" aria-live="polite">
      <span>
        Capture {health.capturing ? "on" : "off"} · logs{" "}
        {health.logLocation === "project"
          ? "in project .nexa\\log"
          : health.logLocation === "host"
            ? "in VS Code host log folder"
            : "unavailable"}
      </span>
      <span>
        {health.collector.accepted} events · {health.collector.gaps} gaps ·{" "}
        {health.collector.rejected} rejected
      </span>
      {degraded.length > 0 && (
        <span className="diagnostics-warning">
          Degraded: {degraded.map((sink) => sink.id).join(", ")}
        </span>
      )}
      {incomplete && (
        <span className="diagnostics-warning">
          History is partial; earlier events were not retained.
        </span>
      )}
    </div>
  );
}

function EventDetail({ event }: { readonly event: AcceptedEvent }) {
  const fields: [string, string][] = [
    ["Type", event.type],
    ["Category", event.category],
    ["Source", event.source],
    ["Sequence", String(event.sequence)],
    ["Time", event.timestamp],
    ...optionalField("Run", event.runId),
    ...optionalField("Session", event.sessionId),
    ...optionalField("Operation", event.operationId),
    ...optionalField("Parent operation", event.parentOperationId),
    ...optionalField("Operation name", event.operationName),
    ...Object.entries(event.payload).map(([key, value]): [string, string] => [
      key,
      String(value),
    ]),
  ];
  return (
    <dl className="event-detail" aria-label="Event detail">
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function optionalField(
  label: string,
  value: string | undefined,
): [string, string][] {
  return value === undefined ? [] : [[label, value]];
}

function LogsView() {
  const [minLevel, setMinLevel] = useState<MinLevel>("info");
  const [modulePrefix, setModulePrefix] = useState("");
  const [records, setRecords] = useState<readonly LogRecordView[]>([]);
  const [next, setNext] = useState<{ time: string; logId: string }>();
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(false);
  const pendingRequest = useRef<{ id: string; append: boolean }>(undefined);

  useEffect(
    () =>
      subscribe((event) => {
        if (event.type !== "diagnostics.logs.result") return;
        const pending = pendingRequest.current;
        if (pending === undefined || pending.id !== event.requestId) return;
        pendingRequest.current = undefined;
        setLoading(false);
        setAvailable(event.available);
        setRecords((current) =>
          pending.append ? [...current, ...event.records] : event.records,
        );
        setNext(event.next);
      }),
    [],
  );

  function query(append: boolean) {
    const requestId = crypto.randomUUID();
    pendingRequest.current = { id: requestId, append };
    setLoading(true);
    const prefix = modulePrefix.trim();
    send({
      type: "diagnostics.logs.query",
      requestId,
      minLevel,
      limit: LOG_PAGE_SIZE,
      ...(prefix === "" ? {} : { modulePrefix: prefix }),
      ...(append && next !== undefined ? { before: next } : {}),
    });
  }

  useEffect(() => {
    query(false);
  }, []);

  return (
    <div role="tabpanel" aria-label="Logs" className="diagnostics-body">
      <form
        className="diagnostics-filters"
        onSubmit={(event) => {
          event.preventDefault();
          query(false);
        }}
      >
        <label>
          Minimum level
          <select
            aria-label="Minimum level"
            value={minLevel}
            onChange={(event) =>
              setMinLevel(event.currentTarget.value as MinLevel)
            }
          >
            {MIN_LEVELS.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
        <label>
          Module prefix
          <input
            aria-label="Module prefix"
            value={modulePrefix}
            placeholder="e.g. harness"
            onChange={(event) => setModulePrefix(event.currentTarget.value)}
          />
        </label>
        <button type="submit" className="quiet-button" disabled={loading}>
          Search
        </button>
      </form>
      {!available ? (
        <p className="empty-state">
          The local diagnostics database is unavailable. Logs are still written
          to the JSONL files; run "Nexa: Open Logs Folder".
        </p>
      ) : records.length === 0 ? (
        <p className="empty-state">
          {loading ? "Loading…" : "No matching log records."}
        </p>
      ) : (
        <table className="log-table">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Level</th>
              <th scope="col">Module</th>
              <th scope="col">Code</th>
              <th scope="col">Attributes</th>
            </tr>
          </thead>
          <tbody>
            {records.map((record) => (
              <tr key={record.logId}>
                <td>
                  <time dateTime={record.time}>
                    {new Date(record.time).toLocaleTimeString()}
                  </time>
                </td>
                <td>{LEVEL_NAMES[record.level] ?? record.level}</td>
                <td>{record.module}</td>
                <td>{record.code}</td>
                <td>
                  {Object.entries(record.attrs)
                    .map(([key, value]) => `${key}=${String(value)}`)
                    .join(" ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {next !== undefined && (
        <button
          className="quiet-button"
          disabled={loading}
          onClick={() => query(true)}
        >
          Load older
        </button>
      )}
    </div>
  );
}

function reduceObserver(
  current: InspectorState,
  event: RuntimeEvent,
): InspectorState {
  switch (event.type) {
    case "observer.snapshot": {
      const projection = createProjection();
      projection.streamId = event.streamId;
      for (const accepted of event.events) applyEvent(projection, accepted);
      projection.lastSequence = event.watermark;
      if (event.incomplete) markProjectionGap(projection);
      return {
        projection,
        events: event.events.slice(-MAX_VISIBLE_EVENTS),
        health: event.health,
        connected: true,
        revision: current.revision + 1,
      };
    }
    case "observer.events": {
      const projection = current.projection;
      if (
        projection.streamId !== event.streamId ||
        event.fromSequence !== projection.lastSequence + 1
      ) {
        markProjectionGap(projection);
        return { ...current, connected: false, revision: current.revision + 1 };
      }
      for (const accepted of event.events) applyEvent(projection, accepted);
      return {
        ...current,
        events: [...current.events, ...event.events].slice(-MAX_VISIBLE_EVENTS),
        revision: current.revision + 1,
      };
    }
    case "observer.resetRequired":
      markProjectionGap(current.projection);
      return { ...current, connected: false, revision: current.revision + 1 };
    case "observer.health":
      return { ...current, health: event.health };
    default:
      return current;
  }
}
