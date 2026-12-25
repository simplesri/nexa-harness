// Observability SQLite writer. Runs in a worker thread so synchronous
// node:sqlite calls never block the extension host. Self-contained: it must
// only import node: modules so the bundle and the test runner can load it.
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { parentPort } from "node:worker_threads";

export interface WorkerLogRecord {
  readonly logId: string;
  readonly timeMs: number;
  readonly level: number;
  readonly module: string;
  readonly producerId: string;
  readonly hostSessionId: string;
  readonly sessionId?: string;
  readonly runId?: string;
  readonly operationId?: string;
  readonly eventId?: string;
  readonly code: string;
  readonly attrsJson: string;
}

export interface WorkerEventRecord {
  readonly eventId: string;
  readonly streamId: string;
  readonly sequence: number;
  readonly producerId: string;
  readonly producerSequence: number;
  readonly timeMs: number;
  readonly receivedMs: number;
  readonly hostSessionId: string;
  readonly sessionId?: string;
  readonly runId?: string;
  readonly operationId?: string;
  readonly parentOperationId?: string;
  readonly type: string;
  readonly category: string;
  readonly source: string;
  readonly envelopeJson: string;
}

export interface WorkerLogQuery {
  readonly minLevel: number;
  readonly modulePrefix?: string;
  readonly runId?: string;
  readonly before?: { readonly timeMs: number; readonly logId: string };
  readonly limit: number;
}

export type WorkerRequest =
  | {
      readonly type: "open";
      readonly requestId: number;
      readonly path: string;
      readonly logRetentionDays: number;
      readonly eventRetentionDays: number;
      readonly maxBytes: number;
    }
  | {
      readonly type: "write";
      readonly requestId: number;
      readonly logs: readonly WorkerLogRecord[];
      readonly events: readonly WorkerEventRecord[];
    }
  | {
      readonly type: "query";
      readonly requestId: number;
      readonly query: WorkerLogQuery;
    }
  | {
      readonly type: "queryEvents";
      readonly requestId: number;
      readonly query: WorkerEventQuery;
    }
  | { readonly type: "close"; readonly requestId: number };

export type WorkerResponse =
  | {
      readonly requestId: number;
      readonly ok: true;
      readonly rows?: readonly WorkerLogRow[];
      readonly events?: readonly WorkerEventRow[];
      readonly skipped?: number;
    }
  | {
      readonly requestId: number;
      readonly ok: false;
      readonly errorCode: string;
    };

export interface WorkerEventQuery {
  readonly types: readonly string[];
  readonly limit: number;
}

export interface WorkerEventRow {
  readonly eventId: string;
  readonly type: string;
  readonly timeMs: number;
  readonly envelopeJson: string;
}

export interface WorkerLogRow {
  readonly logId: string;
  readonly timeMs: number;
  readonly level: number;
  readonly module: string;
  readonly code: string;
  readonly attrsJson: string;
}

const SCHEMA_VERSION = 1;
const DAY_MS = 86_400_000;
const MAINTENANCE_INTERVAL_MS = 60_000;

const MIGRATION = `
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
`;

interface OpenDatabase {
  readonly path: string;
  readonly db: DatabaseSync;
  readonly insertLog: StatementSync;
  readonly insertEvent: StatementSync;
  readonly existingEvent: StatementSync;
  readonly logRetentionDays: number;
  readonly eventRetentionDays: number;
  readonly maxBytes: number;
  lastMaintenance: number;
}

let current: OpenDatabase | undefined;

function closeCurrent(): void {
  const open = current;
  current = undefined;
  if (open === undefined) return;
  try {
    open.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {
    // Checkpoint is best effort; close still releases the connection.
  }
  open.db.close();
}

function openDatabase(request: Extract<WorkerRequest, { type: "open" }>): void {
  if (current?.path === request.path) return;
  closeCurrent();
  const db = new DatabaseSync(request.path);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA busy_timeout = 2000");
    const version = Number(
      (db.prepare("PRAGMA user_version").get() as { user_version: number })
        .user_version,
    );
    if (version > SCHEMA_VERSION) throw new Error("schema.newer");
    db.exec("BEGIN");
    db.exec(MIGRATION);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec("COMMIT");
    current = {
      path: request.path,
      db,
      insertLog: db.prepare(
        `INSERT OR IGNORE INTO log_records (log_id, time_ms, level, component, module,
          producer_id, host_session_id, session_id, run_id, operation_id, event_id,
          message, schema_version, attrs_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ),
      insertEvent: db.prepare(
        `INSERT OR IGNORE INTO execution_events (event_id, stream_id, sequence, producer_id,
          producer_sequence, time_ms, received_ms, schema_version, host_session_id,
          session_id, run_id, operation_id, parent_operation_id, type, category, source,
          envelope_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ),
      existingEvent: db.prepare(
        "SELECT envelope_json FROM execution_events WHERE event_id = ?",
      ),
      logRetentionDays: request.logRetentionDays,
      eventRetentionDays: request.eventRetentionDays,
      maxBytes: request.maxBytes,
      lastMaintenance: 0,
    };
  } catch (error) {
    try {
      db.close();
    } catch {
      // Already closed or never opened.
    }
    throw error;
  }
}

function write(
  open: OpenDatabase,
  logs: readonly WorkerLogRecord[],
  events: readonly WorkerEventRecord[],
): number {
  let skipped = 0;
  open.db.exec("BEGIN");
  try {
    for (const log of logs) {
      open.insertLog.run(
        log.logId,
        log.timeMs,
        log.level,
        log.module.split(".")[0] ?? log.module,
        log.module,
        log.producerId,
        log.hostSessionId,
        log.sessionId ?? null,
        log.runId ?? null,
        log.operationId ?? null,
        log.eventId ?? null,
        log.code,
        SCHEMA_VERSION,
        log.attrsJson,
      );
    }
    for (const event of events) {
      const result = open.insertEvent.run(
        event.eventId,
        event.streamId,
        event.sequence,
        event.producerId,
        event.producerSequence,
        event.timeMs,
        event.receivedMs,
        SCHEMA_VERSION,
        event.hostSessionId,
        event.sessionId ?? null,
        event.runId ?? null,
        event.operationId ?? null,
        event.parentOperationId ?? null,
        event.type,
        event.category,
        event.source,
        event.envelopeJson,
      );
      if (Number(result.changes) === 0) {
        // Identical duplicates are expected on replay; conflicts are counted.
        const existing = open.existingEvent.get(event.eventId) as
          | { envelope_json: string }
          | undefined;
        if (existing?.envelope_json !== event.envelopeJson) skipped++;
      }
    }
    open.db.exec("COMMIT");
  } catch (error) {
    open.db.exec("ROLLBACK");
    throw error;
  }
  return skipped;
}

function maintain(open: OpenDatabase, force = false): void {
  const now = Date.now();
  if (!force && now - open.lastMaintenance < MAINTENANCE_INTERVAL_MS) return;
  open.lastMaintenance = now;
  open.db
    .prepare("DELETE FROM log_records WHERE time_ms < ?")
    .run(now - open.logRetentionDays * DAY_MS);
  open.db
    .prepare("DELETE FROM execution_events WHERE received_ms < ?")
    .run(now - open.eventRetentionDays * DAY_MS);
  const pages = open.db.prepare("PRAGMA page_count").get() as {
    page_count: number;
  };
  const size = open.db.prepare("PRAGMA page_size").get() as {
    page_size: number;
  };
  if (Number(pages.page_count) * Number(size.page_size) > open.maxBytes) {
    // Emergency cap: drop the oldest quarter of logs, then events.
    open.db
      .prepare(
        `DELETE FROM log_records WHERE log_id IN (
          SELECT log_id FROM log_records ORDER BY time_ms ASC
          LIMIT (SELECT COUNT(*) / 4 + 1 FROM log_records))`,
      )
      .run();
    open.db
      .prepare(
        `DELETE FROM execution_events WHERE event_id IN (
          SELECT event_id FROM execution_events ORDER BY received_ms ASC
          LIMIT (SELECT COUNT(*) / 4 + 1 FROM execution_events))`,
      )
      .run();
  }
  open.db.exec("PRAGMA wal_checkpoint(PASSIVE)");
}

function query(open: OpenDatabase, request: WorkerLogQuery): WorkerLogRow[] {
  const clauses = ["level >= ?"];
  const parameters: (string | number)[] = [request.minLevel];
  if (request.modulePrefix !== undefined) {
    clauses.push("(module = ? OR module LIKE ? ESCAPE '\\')");
    parameters.push(
      request.modulePrefix,
      `${request.modulePrefix.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}.%`,
    );
  }
  if (request.runId !== undefined) {
    clauses.push("run_id = ?");
    parameters.push(request.runId);
  }
  if (request.before !== undefined) {
    clauses.push("(time_ms < ? OR (time_ms = ? AND log_id < ?))");
    parameters.push(
      request.before.timeMs,
      request.before.timeMs,
      request.before.logId,
    );
  }
  parameters.push(Math.max(1, Math.min(200, request.limit)));
  const rows = open.db
    .prepare(
      `SELECT log_id, time_ms, level, module, message, attrs_json FROM log_records
       WHERE ${clauses.join(" AND ")}
       ORDER BY time_ms DESC, log_id DESC LIMIT ?`,
    )
    .all(...parameters) as {
    log_id: string;
    time_ms: number;
    level: number;
    module: string;
    message: string;
    attrs_json: string;
  }[];
  return rows.map((row) => ({
    logId: row.log_id,
    timeMs: Number(row.time_ms),
    level: Number(row.level),
    module: row.module,
    code: row.message,
    attrsJson: row.attrs_json,
  }));
}

function queryEvents(
  open: OpenDatabase,
  request: WorkerEventQuery,
): WorkerEventRow[] {
  const types = request.types
    .filter((type) => /^[a-z][a-z0-9._-]{0,95}$/u.test(type))
    .slice(0, 32);
  if (types.length === 0) return [];
  const placeholders = types.map(() => "?").join(", ");
  const rows = open.db
    .prepare(
      `SELECT event_id, type, time_ms, envelope_json FROM execution_events
       WHERE type IN (${placeholders})
       ORDER BY received_ms DESC LIMIT ?`,
    )
    .all(...types, Math.max(1, Math.min(5_000, request.limit))) as {
    event_id: string;
    type: string;
    time_ms: number;
    envelope_json: string;
  }[];
  return rows.map((row) => ({
    eventId: row.event_id,
    type: row.type,
    timeMs: Number(row.time_ms),
    envelopeJson: row.envelope_json,
  }));
}

function errorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "schema.newer") return "database.schema.newer";
  if (/SQLITE_FULL|disk/iu.test(message)) return "database.disk.full";
  if (/SQLITE_BUSY|locked/iu.test(message)) return "database.busy";
  return "database.write.failed";
}

function handle(request: WorkerRequest): WorkerResponse {
  try {
    switch (request.type) {
      case "open":
        openDatabase(request);
        if (current !== undefined) maintain(current, true);
        return { requestId: request.requestId, ok: true };
      case "write": {
        if (current === undefined) throw new Error("not open");
        const skipped = write(current, request.logs, request.events);
        maintain(current);
        return { requestId: request.requestId, ok: true, skipped };
      }
      case "query":
        if (current === undefined) throw new Error("not open");
        return {
          requestId: request.requestId,
          ok: true,
          rows: query(current, request.query),
        };
      case "queryEvents":
        if (current === undefined) throw new Error("not open");
        return {
          requestId: request.requestId,
          ok: true,
          events: queryEvents(current, request.query),
        };
      case "close":
        closeCurrent();
        return { requestId: request.requestId, ok: true };
    }
  } catch (error) {
    return {
      requestId: request.requestId,
      ok: false,
      errorCode: errorCode(error),
    };
  }
}

parentPort?.on("message", (request: WorkerRequest) => {
  parentPort?.postMessage(handle(request));
});
