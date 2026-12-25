import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  EventCollector,
  type SubscriberBatch,
} from "./observability/collector.js";
import {
  EVENT_SCHEMA_VERSION,
  sanitizeLogFields,
  type AcceptedEvent,
  type EventEnvelope,
} from "./observability/events.js";
import { createInstrumentation } from "./observability/instrumentation.js";
import {
  acceptsRecord,
  loggingConfigSchema,
  parseLoggingConfig,
  resolveModuleRule,
  withDiagnosticsOverride,
} from "./observability/levels.js";
import {
  applyEvent,
  createProjection,
  markProjectionGap,
} from "./observability/projection.js";

const hostSessionId = randomUUID();

function envelope(overrides: Partial<EventEnvelope> = {}): EventEnvelope {
  return {
    schemaVersion: EVENT_SCHEMA_VERSION,
    eventId: randomUUID(),
    type: "config.reloaded",
    category: "system",
    timestamp: new Date().toISOString(),
    producerId: randomUUID(),
    producerSequence: 1,
    source: "extension.config",
    hostSessionId,
    payload: {},
    ...overrides,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("log routing", () => {
  it("uses the longest dotted-segment prefix and never a partial segment", () => {
    const rules = { harness: "warn", "harness.llm": "trace" } as const;
    expect(resolveModuleRule(rules, "harness.llm.stream")).toBe("trace");
    expect(resolveModuleRule(rules, "harness.llmx")).toBe("warn");
    expect(resolveModuleRule(rules, "storage.db")).toBeUndefined();
  });

  it("gates by module and sink, and silent disables a sink", () => {
    const config = loggingConfigSchema.parse({
      level: "info",
      modules: { "storage.history": "debug" },
      sinks: {
        file: { enabled: true, level: "debug" },
        database: { enabled: true, level: "silent" },
      },
    });
    expect(acceptsRecord(config, "file", "storage.history", "debug")).toBe(
      true,
    );
    expect(acceptsRecord(config, "file", "extension.chat", "debug")).toBe(
      false,
    );
    expect(acceptsRecord(config, "database", "storage.history", "error")).toBe(
      false,
    );
  });

  it("merges partial per-sink settings over defaults and rejects unknown keys", () => {
    const config = parseLoggingConfig({ sinks: { file: { level: "trace" } } });
    expect(config?.sinks.file).toMatchObject({
      enabled: true,
      level: "trace",
      maxFileMiB: 20,
    });
    expect(config?.sinks.database.enabled).toBe(true);
    expect(
      parseLoggingConfig({ sinks: { file: { path: "C:\\x" } } }),
    ).toBeUndefined();
    expect(parseLoggingConfig({ sinks: { remote: {} } })).toBeUndefined();
  });

  it("output follows the editor level and the override never enables disabled sinks", () => {
    const config = loggingConfigSchema.parse({
      sinks: { console: { enabled: false, level: "info" } },
    });
    expect(
      acceptsRecord(config, "output", "extension.chat", "info", "warn"),
    ).toBe(false);
    const debug = withDiagnosticsOverride(config, "trace");
    expect(acceptsRecord(debug, "file", "extension.chat", "trace")).toBe(true);
    expect(acceptsRecord(debug, "console", "extension.chat", "error")).toBe(
      false,
    );
  });

  it("drops non-allowlisted and malformed log fields", () => {
    expect(
      sanitizeLogFields({
        errorCode: "net.timeout",
        prompt: "secret",
        durationMs: -1,
        runId: "x",
        bytes: 1_024,
      }),
    ).toEqual({ errorCode: "net.timeout", bytes: 1_024 });
  });

  it("keeps build timestamps and version strings but nothing else free-form", () => {
    expect(
      sanitizeLogFields({
        buildTime: "2026-12-25T17:40:42.263Z",
        version: "1.6.1",
        prompt: "C:\\Users\\simpl",
      }),
    ).toEqual({
      buildTime: "2026-12-25T17:40:42.263Z",
      version: "1.6.1",
    });
    // Malformed values in those two fields are still dropped.
    expect(sanitizeLogFields({ buildTime: "not a timestamp", version: "x" }))
      .toEqual({});
  });
});

describe("EventCollector", () => {
  it("assigns monotonic sequences and distinguishes duplicates from conflicts", () => {
    const collector = new EventCollector();
    const first = envelope();
    expect(collector.publish(first)).toBe("accepted");
    expect(collector.publish(first)).toBe("duplicate");
    expect(collector.publish({ ...first, source: "extension.other" })).toBe(
      "conflict",
    );
    expect(collector.publish(envelope({ type: "unknown.event" }))).toBe(
      "rejected",
    );
    expect(
      collector.publish(envelope({ payload: { prompt: "x" } as never })),
    ).toBe("rejected");
    expect(collector.publish(envelope())).toBe("accepted");
    const read = collector.read(0);
    expect(read.resetRequired).toBe(false);
    if (!read.resetRequired)
      expect(read.events.map((e) => e.sequence)).toEqual([1, 2]);
    expect(collector.health()).toMatchObject({
      accepted: 2,
      duplicates: 1,
      conflicts: 1,
      rejected: 2,
    });
  });

  it("requires a reset after ring overflow or a stream change", () => {
    const collector = new EventCollector({ ringSize: 2 });
    for (let index = 0; index < 4; index++) collector.publish(envelope());
    expect(collector.read(0)).toMatchObject({
      resetRequired: true,
      reason: "ring-overflow",
    });
    expect(collector.read(3, randomUUID())).toMatchObject({
      resetRequired: true,
      reason: "stream-changed",
    });
    expect(collector.read(2)).toMatchObject({ resetRequired: false });
  });

  it("attaches atomically and reports a gap to a slow subscriber", async () => {
    const collector = new EventCollector({ subscriberQueue: 2 });
    collector.publish(envelope());
    const batches: SubscriberBatch[] = [];
    const { snapshot } = collector.attach((batch) => batches.push(batch));
    expect(snapshot).toMatchObject({ resetRequired: false, watermark: 1 });
    for (let index = 0; index < 4; index++) collector.publish(envelope());
    await flush();
    expect(batches).toHaveLength(1);
    expect(batches[0]?.gap).toEqual({ fromSequence: 2, toSequence: 4 });
    expect(batches[0]?.events.map((e) => e.sequence)).toEqual([5]);
  });
});

describe("projection", () => {
  const streamId = randomUUID();
  let sequence = 0;
  const accepted = (overrides: Partial<EventEnvelope>): AcceptedEvent => ({
    ...envelope(overrides),
    streamId,
    sequence: ++sequence,
    receivedAt: new Date().toISOString(),
  });

  it("tolerates out-of-order, duplicate and conflicting terminal events", () => {
    const projection = createProjection();
    const operationId = randomUUID();
    const base = {
      category: "lifecycle" as const,
      operationId,
      operationKind: "run" as const,
    };
    const completed = accepted({
      ...base,
      type: "run.completed",
      payload: { durationMs: 5 },
    });
    applyEvent(projection, completed);
    expect(projection.operations.get(operationId)).toMatchObject({
      status: "completed",
      startMissing: true,
    });
    applyEvent(projection, accepted({ ...base, type: "run.started" }));
    applyEvent(projection, completed);
    applyEvent(
      projection,
      accepted({ ...base, type: "run.failed", payload: { errorCode: "x" } }),
    );
    expect(projection.operations.get(operationId)).toMatchObject({
      status: "completed",
      startMissing: false,
      anomaly: true,
      durationMs: 5,
    });
  });

  it("marks running operations unknown after a gap", () => {
    const projection = createProjection();
    const operationId = randomUUID();
    applyEvent(
      projection,
      accepted({ type: "run.started", category: "lifecycle", operationId }),
    );
    markProjectionGap(projection);
    expect(projection.incomplete).toBe(true);
    expect(projection.operations.get(operationId)?.status).toBe("unknown");
  });
});

describe("instrumentation", () => {
  function setup() {
    const collector = new EventCollector();
    const instrumentation = createInstrumentation({
      hostSessionId,
      publish: (event) => collector.publish(event),
    });
    const events = () => {
      const read = collector.read(0);
      return read.resetRequired ? [] : read.events;
    };
    return { instrumentation, events };
  }

  it("emits exactly one terminal event and rethrows failures", async () => {
    const { instrumentation, events } = setup();
    await expect(
      instrumentation.track(
        { family: "run", source: "harness.chat", name: "turn" },
        async (operation) => {
          operation.fail("provider.error");
          throw new Error("boom");
        },
      ),
    ).rejects.toThrow("boom");
    expect(events().map((event) => event.type)).toEqual([
      "run.started",
      "run.failed",
    ]);
    expect(events()[1]?.payload).toMatchObject({
      errorCode: "provider.error",
      status: "failed",
    });
  });

  it("isolates correlation between parallel operations and nests children", async () => {
    const { instrumentation, events } = setup();
    const runs = await Promise.all(
      [1, 2].map((index) =>
        instrumentation.track(
          {
            family: "run",
            source: "harness.chat",
            name: `run-${index}`,
            runId: randomUUID(),
          },
          async (run) => {
            await flush();
            await instrumentation.track(
              { family: "llm.request", source: "harness.llm", name: "stream" },
              async () => {
                await flush();
              },
            );
            return run.context;
          },
        ),
      ),
    );
    const llmStarts = events().filter(
      (event) => event.type === "llm.request.started",
    );
    expect(llmStarts).toHaveLength(2);
    for (const run of runs) {
      const child = llmStarts.find(
        (event) => event.parentOperationId === run.operationId,
      );
      expect(child?.runId).toBe(run.runId);
    }
    expect(instrumentation.currentContext()).toBeUndefined();
  });

  it("isolates publisher faults from instrumented work", async () => {
    const instrumentation = createInstrumentation({
      hostSessionId,
      publish: () => {
        throw new Error("sink down");
      },
    });
    await expect(
      instrumentation.track(
        { family: "run", source: "harness.chat", name: "turn" },
        async () => 42,
      ),
    ).resolves.toBe(42);
    expect(instrumentation.faults()).toBe(2);
  });
});
