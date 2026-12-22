import { randomUUID } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  DEFAULT_LOGGING_CONFIG,
  parseLoggingConfig,
  type LoggingConfig,
} from "@nexa-harness/runtime";
import {
  createLoggingService,
  logFileName,
  pruneLogFiles,
  type LogThreshold,
} from "./logging.js";

const temporary: string[] = [];
const CANARY = "nexa-canary-7f3a";
const FILE_NAME =
  /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-nexa-[0-9a-f-]{36}-\d{4}\.jsonl$/u;

async function temp() {
  const root = await mkdtemp(join(tmpdir(), "nexa-logging-"));
  temporary.push(root);
  return root;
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

function settings(input: unknown): LoggingConfig {
  const parsed = parseLoggingConfig(input);
  if (parsed === undefined) throw new Error("invalid test logging config");
  return parsed;
}

function nativeOutput() {
  return {
    trace: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

async function readRecords(root: string) {
  const directory = join(root, ".nexa", "log");
  const names = (await readdir(directory)).filter((name) =>
    name.endsWith(".jsonl"),
  );
  const lines: Record<string, unknown>[] = [];
  for (const name of names.sort()) {
    const contents = await readFile(join(directory, name), "utf8");
    for (const line of contents.trim().split("\n"))
      if (line) lines.push(JSON.parse(line) as Record<string, unknown>);
  }
  return { names, lines };
}

it("closes the current file on request so later records start a new file", async () => {
  const root = await temp();
  let tick = Date.parse("2026-12-22T18:00:00.000Z");
  const service = createLoggingService({
    outputs: { extension: nativeOutput(), runtime: nativeOutput() },
    editorThreshold: () => "info",
    location: { root, project: true },
    config: DEFAULT_LOGGING_CONFIG,
    now: () => new Date((tick += 1_000)),
  });
  const logger = service.scoped("storage.history");
  logger.log("info", "history.session.closed");
  const closed = await service.closeLogFile();
  // A second close with nothing new written must not create an empty file.
  await service.closeLogFile();
  logger.log("info", "history.session.created");
  await service.dispose();

  const directory = join(root, ".nexa", "log");
  const names = (await readdir(directory))
    .filter((name) => name.endsWith(".jsonl"))
    .sort();
  expect(names).toHaveLength(2);
  expect(names.every((name) => FILE_NAME.test(name))).toBe(true);
  expect(closed).toBe(names[0]);
  const first = await readFile(join(directory, names[0] ?? ""), "utf8");
  const second = await readFile(join(directory, names[1] ?? ""), "utf8");
  expect(first).toContain("history.session.closed");
  expect(first).not.toContain("history.session.created");
  expect(second).toContain("history.session.created");
  expect(await service.closeLogFile()).toBeUndefined();
});

it("routes per sink, adds correlation and keeps only allowlisted metadata", async () => {
  const root = await temp();
  const extension = nativeOutput();
  const runtime = nativeOutput();
  const consoleLines: string[] = [];
  const runId = randomUUID();
  let editor: LogThreshold = "info";
  const service = createLoggingService({
    outputs: { extension, runtime },
    editorThreshold: () => editor,
    location: { root, project: true },
    config: settings({
      level: "debug",
      sinks: {
        console: { enabled: true, level: "warn" },
        file: { level: "debug" },
      },
    }),
    consoleWrite: (line) => consoleLines.push(line),
    context: () => ({ hostSessionId: randomUUID(), runId }),
  });
  const chat = service.scoped("harness.chat");
  chat.log("debug", "chat.turn.started", {
    durationMs: 5,
    prompt: CANARY,
    nested: { token: CANARY },
    errorCode: `bad ${CANARY} \n value`,
  } as never);
  editor = "debug";
  chat.log("debug", "chat.turn.finished");
  service.scoped("extension.webview").log("warn", "webview.post.failed");
  service.scoped("Not A Module").log("info", "Bad Code!");
  await service.dispose();

  const { names, lines } = await readRecords(root);
  expect(names).toHaveLength(1);
  expect(names[0]).toMatch(FILE_NAME);
  const serialized = JSON.stringify(lines);
  expect(serialized).not.toContain(CANARY);
  expect(lines[0]).toMatchObject({
    schemaVersion: 1,
    level: 20,
    module: "harness.chat",
    code: "chat.turn.started",
    runId,
    durationMs: 5,
    service: "nexa-harness",
  });
  expect(lines.at(-1)).toMatchObject({
    module: "extension.invalid-module",
    code: "diagnostic.invalid-code",
  });
  // harness.* goes to the runtime channel and follows its editor level.
  expect(runtime.debug).toHaveBeenCalledTimes(1);
  expect(runtime.debug).toHaveBeenCalledWith(
    expect.stringContaining("chat.turn.finished"),
  );
  expect(extension.warn).toHaveBeenCalledWith(
    expect.stringContaining("webview.post.failed"),
  );
  expect(consoleLines).toHaveLength(1);
  expect(consoleLines.join("")).not.toContain(CANARY);
  for (const output of [extension, runtime])
    for (const call of Object.values(output).flatMap((fn) => fn.mock.calls))
      expect(JSON.stringify(call)).not.toContain(CANARY);
});

it("applies a temporary diagnostics override to persistent sinks only", async () => {
  const root = await temp();
  const extension = nativeOutput();
  const config = settings({
    sinks: { file: { level: "info" } },
  });
  const service = createLoggingService({
    outputs: { extension, runtime: nativeOutput() },
    editorThreshold: () => "info",
    location: { root, project: true },
    config,
  });
  const logger = service.scoped("storage.history");
  logger.log("trace", "history.trace.before");
  service.setOverride("trace");
  expect(logger.isLevelEnabled("trace")).toBe(true);
  logger.log("trace", "history.trace.during");
  service.setOverride(undefined);
  logger.log("trace", "history.trace.after");
  await service.dispose();

  const { lines } = await readRecords(root);
  expect(lines.map((line) => line["code"])).toEqual(["history.trace.during"]);
  expect(extension.trace).not.toHaveBeenCalled();
});

it("keeps queued records with the project that was selected when emitted", async () => {
  const first = await temp();
  const second = await temp();
  const service = createLoggingService({
    outputs: { extension: nativeOutput(), runtime: nativeOutput() },
    editorThreshold: () => "silent",
    location: { root: first, project: true },
    config: DEFAULT_LOGGING_CONFIG,
  });
  for (let index = 0; index < 5; index++)
    service.logger.log("info", "first.project", { count: index });
  service.setLocation({ root: second, project: true });
  service.logger.log("info", "second.project");
  await service.dispose();

  const one = await readRecords(first);
  const two = await readRecords(second);
  expect(one.lines.map((line) => line["code"])).toEqual(
    Array(5).fill("first.project"),
  );
  expect(two.lines.map((line) => line["code"])).toEqual(["second.project"]);
});

it("prunes only expired or excess Nexa segments and never the active file", async () => {
  const directory = await temp();
  const now = Date.now();
  const names = [0, 1, 2, 3].map((offset) =>
    logFileName(new Date(now - offset * 60_000), randomUUID(), 1),
  );
  for (const name of names) await writeFile(join(directory, name), "{}\n");
  const expired = logFileName(new Date(now - 40 * 86_400_000), randomUUID(), 1);
  await writeFile(join(directory, expired), "{}\n");
  const old = new Date(now - 40 * 86_400_000);
  await utimes(join(directory, expired), old, old);
  await writeFile(join(directory, "notes.jsonl"), "keep\n");
  await writeFile(join(directory, "observability.sqlite"), "keep");

  const active = names[3];
  if (active === undefined) throw new Error("missing active name");
  const removed = await pruneLogFiles(directory, {
    retentionDays: 14,
    maxFiles: 2,
    active,
    now,
  });

  const remaining = await readdir(directory);
  expect(removed).toBe(3);
  expect(remaining.sort()).toEqual(
    [names[0], active, "notes.jsonl", "observability.sqlite"].sort(),
  );
});

it("degrades without writing outside the project when the log folder is redirected", async () => {
  const root = await temp();
  const outside = await temp();
  await mkdir(join(root, ".nexa"));
  await symlink(outside, join(root, ".nexa", "log"), "junction");
  const extension = nativeOutput();
  const health = vi.fn();
  const service = createLoggingService({
    outputs: { extension, runtime: nativeOutput() },
    editorThreshold: () => "info",
    location: { root, project: true },
    config: DEFAULT_LOGGING_CONFIG,
    onSinkHealthChange: health,
  });
  service.logger.log("info", "extension.activation.started");
  await vi.waitFor(() =>
    expect(health).toHaveBeenCalledWith(
      expect.objectContaining({ id: "file", state: "degraded" }),
    ),
  );
  service.logger.log("info", "extension.activation.finished");
  await service.dispose();
  expect(await readdir(outside)).toEqual([]);
  expect(extension.info).toHaveBeenCalledTimes(2);
  expect(extension.warn).toHaveBeenCalledWith(
    "Nexa diagnostic file sink unavailable.",
  );
  expect(service.health().find((sink) => sink.id === "file")).toMatchObject({
    state: "degraded",
    lastErrorCode: "file.write.failed",
  });
});
