import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { parseLoggingConfig, type LoggingConfig } from "@nexa-harness/runtime";
import type { WorkerLike } from "./databaseSink.js";
import { createObservability, type Observability } from "./observability.js";

const WORKER = fileURLToPath(
  new URL("./observabilityWorker.ts", import.meta.url),
);
const CANARY = "nexa-canary-db-91c2";
const temporary: string[] = [];
const open: Observability[] = [];

function track(observability: Observability) {
  open.push(observability);
  return observability;
}

afterEach(async () => {
  for (const root of temporary.splice(0))
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 50,
    });
});

async function temp() {
  const root = await mkdtemp(join(tmpdir(), "nexa-observability-"));
  temporary.push(root);
  return root;
}

function settings(input: unknown): LoggingConfig {
  const parsed = parseLoggingConfig(input);
  if (parsed === undefined) throw new Error("invalid test logging config");
  return parsed;
}

const output = () => ({
  trace: vi.fn(),
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
});

it("persists correlated logs and events in SQLite and pages queries by keyset", async () => {
  const root = await temp();
  const observability = track(
    createObservability({
      outputs: { extension: output(), runtime: output() },
      editorThreshold: () => "silent",
      location: { root, project: true },
      config: settings({
        level: "debug",
        sinks: { database: { level: "debug" } },
      }),
      workerPath: WORKER,
    }),
  );
  const sessionId = randomUUID();
  const runId = randomUUID();
  const operation = observability.instrumentation.start({
    family: "run",
    source: "harness.chat",
    name: "chat.turn",
    sessionId,
    runId,
  });
  const chat = observability.logging.scoped("harness.chat");
  operation.run(() => {
    for (let index = 0; index < 5; index++)
      chat.log("info", "chat.turn.progress", {
        count: index,
        prompt: CANARY,
      } as never);
  });
  operation.complete({ durationMs: 3 });
  observability.logging
    .scoped("storage.history")
    .log("debug", "history.loaded");

  const query = {
    type: "diagnostics.logs.query" as const,
    requestId: randomUUID(),
    minLevel: "info" as const,
    modulePrefix: "harness",
    runId,
    limit: 3,
  };
  const first = await observability.queryLogs(query);
  expect(first.available).toBe(true);
  expect(first.records).toHaveLength(3);
  expect(first.records[0]?.attrs).toMatchObject({
    runId,
    sessionId,
    operationId: operation.operationId,
  });
  expect(first.next).toBeDefined();
  const second = await observability.queryLogs({
    ...query,
    requestId: randomUUID(),
    ...(first.next === undefined ? {} : { before: first.next }),
  });
  expect(second.records).toHaveLength(2);
  const ids = [...first.records, ...second.records].map((r) => r.logId);
  expect(new Set(ids).size).toBe(5);
  // Same-millisecond records order by logId, not emission order.
  expect(
    [...first.records, ...second.records].map((r) => r.attrs.count).sort(),
  ).toEqual([0, 1, 2, 3, 4]);

  const debug = await observability.queryLogs({
    type: "diagnostics.logs.query",
    requestId: randomUUID(),
    minLevel: "debug",
    modulePrefix: "storage",
    limit: 10,
  });
  expect(debug.records.map((r) => r.code)).toEqual(["history.loaded"]);
  await observability.dispose();

  const directory = join(root, ".nexa", "log");
  const files = await readdir(directory);
  const database = files.find((name) => name.endsWith(".sqlite"));
  if (database === undefined) throw new Error("database file missing");
  const db = new DatabaseSync(join(directory, database), { readOnly: true });
  try {
    const events = db
      .prepare(
        "SELECT type, run_id FROM execution_events WHERE run_id = ? ORDER BY sequence",
      )
      .all(runId);
    expect(events.map((row) => row["type"])).toEqual([
      "run.started",
      "run.completed",
    ]);
  } finally {
    db.close();
  }
  for (const name of files) {
    const contents = await readFile(join(directory, name));
    expect(contents.includes(CANARY)).toBe(false);
  }
});

it("reports a lost database worker as degraded without breaking logging", async () => {
  const root = await temp();
  const extension = output();
  const fake = new EventEmitter() as EventEmitter & WorkerLike;
  Object.assign(fake, {
    postMessage: () => queueMicrotask(() => fake.emit("exit", 1)),
    terminate: () => Promise.resolve(1),
  });
  const observability = track(
    createObservability({
      outputs: { extension, runtime: output() },
      editorThreshold: () => "info",
      location: { root, project: true },
      config: settings({}),
      workerPath: WORKER,
      createWorker: () => fake,
    }),
  );
  const degraded = vi.fn();
  observability.collector.subscribe((batch) => {
    for (const event of batch.events)
      if (event.type === "observability.sink.degraded") degraded(event.payload);
  });
  observability.logging.logger.log("info", "extension.activation.finished");
  const result = await observability.queryLogs({
    type: "diagnostics.logs.query",
    requestId: randomUUID(),
    minLevel: "info",
    limit: 10,
  });
  expect(result.available).toBe(false);
  const sink = observability.health().sinks.find((s) => s.id === "database");
  expect(sink).toMatchObject({ state: "degraded" });
  expect(degraded).toHaveBeenCalledWith(
    expect.objectContaining({ sinkId: "database" }),
  );
  expect(extension.info).toHaveBeenCalledWith(
    expect.stringContaining("extension.activation.finished"),
  );
  await observability.dispose();
});
