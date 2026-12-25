import { randomUUID } from "node:crypto";
import {
  EventCollector,
  LOG_SEVERITY,
  MAX_LOG_PAGE,
  createInstrumentation,
  logRecordViewSchema,
  sanitizeLogFields,
  type Instrumentation,
  type LogRecordView,
  type LogThreshold,
  type LoggingConfig,
  type ObservabilityHealth,
  type RuntimeEvent,
  type SinkHealth,
  type WebviewMessage,
} from "@nexa-harness/runtime";
import { DatabaseSink, type WorkerLike } from "./databaseSink.js";
import {
  createLoggingService,
  type LogLocation,
  type LogOutput,
  type LoggingService,
  type OutputChannelId,
} from "./logging.js";

export interface ObservabilityOptions {
  readonly outputs: Readonly<Record<OutputChannelId, LogOutput>>;
  readonly editorThreshold: (channel: OutputChannelId) => LogThreshold;
  readonly location: LogLocation | undefined;
  readonly config: LoggingConfig;
  /** Omit to run without the SQLite sink (e.g. tests of other boundaries). */
  readonly workerPath?: string;
  readonly createWorker?: (path: string) => WorkerLike;
  readonly consoleWrite?: (line: string) => void;
}

type LogsQuery = Extract<WebviewMessage, { type: "diagnostics.logs.query" }>;
type LogsResult = Extract<RuntimeEvent, { type: "diagnostics.logs.result" }>;

export interface Observability {
  readonly hostSessionId: string;
  readonly logging: LoggingService;
  readonly collector: EventCollector;
  readonly instrumentation: Instrumentation;
  health(): ObservabilityHealth;
  queryLogs(query: LogsQuery): Promise<LogsResult>;
  queryKnowledgeEvents(limit?: number): Promise<
    readonly {
      readonly type: string;
      readonly payload: Readonly<Record<string, unknown>>;
    }[]
  >;
  setConfig(config: LoggingConfig): void;
  dispose(): Promise<void>;
}

/**
 * Composes the event collector, producer instrumentation, routed logger and
 * single-writer SQLite sink. Events are never gated by log severity.
 */
export function createObservability(
  options: ObservabilityOptions,
): Observability {
  const hostSessionId = randomUUID();
  let config = options.config;
  const collector = new EventCollector({
    ringSize: config.events.ringBufferRecords,
  });
  const instrumentation = createInstrumentation({
    hostSessionId,
    publish: (event) => collector.publish(event),
  });
  const reportSinkHealth = (health: SinkHealth) => {
    instrumentation.emit(
      health.state === "ok"
        ? "observability.sink.recovered"
        : "observability.sink.degraded",
      {
        sinkId: health.id,
        droppedCount: health.dropped,
        ...(health.lastErrorCode === undefined
          ? {}
          : { errorCode: health.lastErrorCode }),
      },
      { source: "observability.sinks" },
    );
  };
  const database =
    options.workerPath === undefined
      ? undefined
      : new DatabaseSink({
          workerPath: options.workerPath,
          ...(options.createWorker === undefined
            ? {}
            : { createWorker: options.createWorker }),
          onHealthChange: reportSinkHealth,
        });
  const logging = createLoggingService({
    outputs: options.outputs,
    editorThreshold: options.editorThreshold,
    location: options.location,
    hostSessionId,
    config,
    context: () => instrumentation.currentContext(),
    onSinkHealthChange: reportSinkHealth,
    ...(database === undefined ? {} : { database }),
    ...(options.consoleWrite === undefined
      ? {}
      : { consoleWrite: options.consoleWrite }),
  });
  let eventGaps = 0;
  const unsubscribe = collector.subscribe((batch) => {
    if (batch.gap !== undefined) eventGaps++;
    const location = logging.databaseLocation();
    if (
      !config.events.persist ||
      database === undefined ||
      location === undefined
    )
      return;
    for (const event of batch.events) database.writeEvent(location, event);
  });

  return {
    hostSessionId,
    logging,
    collector,
    instrumentation,
    health() {
      const collectorHealth = collector.health();
      const location = logging.location;
      return {
        capturing: true,
        logLocation:
          location === undefined
            ? "unavailable"
            : location.project
              ? "project"
              : "host",
        collector: collectorHealth,
        sinks: [
          ...logging.health(),
          {
            id: "events",
            state:
              config.events.persist && database !== undefined
                ? eventGaps > 0
                  ? "degraded"
                  : "ok"
                : "disabled",
            accepted: collectorHealth.accepted,
            dropped: eventGaps + collectorHealth.rejected,
            queueDepth: 0,
          },
        ],
      };
    },
    async queryLogs(query) {
      const unavailable: LogsResult = {
        type: "diagnostics.logs.result",
        requestId: query.requestId,
        available: false,
        records: [],
      };
      const location = logging.databaseLocation();
      if (
        database === undefined ||
        location === undefined ||
        !config.sinks.database.enabled
      )
        return unavailable;
      const limit = Math.min(query.limit, MAX_LOG_PAGE);
      const rows = await database.query(location, {
        minLevel: LOG_SEVERITY[query.minLevel],
        limit,
        ...(query.modulePrefix === undefined
          ? {}
          : { modulePrefix: query.modulePrefix }),
        ...(query.runId === undefined ? {} : { runId: query.runId }),
        ...(query.before === undefined
          ? {}
          : {
              before: {
                timeMs: Date.parse(query.before.time),
                logId: query.before.logId,
              },
            }),
      });
      if (rows === undefined) return unavailable;
      const records: LogRecordView[] = [];
      for (const row of rows) {
        let attrs: unknown;
        try {
          attrs = JSON.parse(row.attrsJson);
        } catch {
          attrs = {};
        }
        // Re-validate on read: the database is not trusted as a source of shape.
        const parsed = logRecordViewSchema.safeParse({
          logId: row.logId,
          time: new Date(row.timeMs).toISOString(),
          level: row.level,
          module: row.module,
          code: row.code,
          attrs: sanitizeLogFields(attrs),
        });
        if (parsed.success) records.push(parsed.data);
      }
      const last = rows.at(-1);
      return {
        type: "diagnostics.logs.result",
        requestId: query.requestId,
        available: true,
        records,
        ...(rows.length === limit && last !== undefined
          ? {
              next: {
                time: new Date(last.timeMs).toISOString(),
                logId: last.logId,
              },
            }
          : {}),
      };
    },
    setConfig(next) {
      config = next;
      logging.setConfig(next);
    },
    async queryKnowledgeEvents(limit = 1_000) {
      const location = logging.databaseLocation();
      if (database === undefined || location === undefined) return [];
      const rows = await database.queryEvents(location, {
        types: [
          "knowledge.search",
          "knowledge.read",
          "knowledge.save",
          "knowledge.error",
          "knowledge.discovery.requested",
          "knowledge.discovery.started",
          "knowledge.discovery.progress",
          "knowledge.discovery.completed",
          "knowledge.discovery.cancelled",
          "knowledge.discovery.failed",
          "knowledge.ui.open",
          "knowledge.ui.document.edit",
          "knowledge.ui.document.save",
          "knowledge.ui.refresh",
        ],
        limit,
      });
      if (rows === undefined) return [];
      const events: {
        readonly type: string;
        readonly payload: Readonly<Record<string, unknown>>;
      }[] = [];
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.envelopeJson) as {
            readonly type?: unknown;
            readonly payload?: unknown;
          };
          if (
            typeof parsed.type !== "string" ||
            typeof parsed.payload !== "object" ||
            parsed.payload === null ||
            Array.isArray(parsed.payload)
          )
            continue;
          events.push({
            type: parsed.type,
            payload: parsed.payload as Record<string, unknown>,
          });
        } catch {
          // Skip a malformed row rather than failing the whole report.
        }
      }
      return events;
    },
    async dispose() {
      unsubscribe();
      await logging.dispose();
      await database?.dispose();
    },
  };
}
