import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  HISTORY_SCHEMA_VERSION,
  MEMORY_DATABASE,
  SessionStore,
  openSessionStore,
} from "./sessionStore.js";

let directory: string | undefined;
let store: SessionStore | undefined;

afterEach(async () => {
  store?.close();
  store = undefined;
  if (directory !== undefined)
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    });
  directory = undefined;
});

describe("SessionStore", () => {
  it("returns attachment names with prompts but keeps sent file content host-side", () => {
    store = new SessionStore(MEMORY_DATABASE);
    const session = store.createSession("workspace");
    const prompt = {
      id: "message-1",
      role: "user" as const,
      content: "explain",
      createdAt: new Date().toISOString(),
      attachments: [{ path: "src/a.ts", bytes: 9, current: true }],
    };
    store.startTurn(
      session.id,
      prompt,
      {
        type: "run.started",
        runId: "run-1",
        providerId: "deepseek",
        modelId: "deepseek-chat",
        configDigest: "digest",
      },
      '[{"path":"src/a.ts","content":"canary-file-content"}]',
    );

    expect(store.listMessages(session.id)).toEqual([prompt]);
    expect(JSON.stringify(store.listMessages(session.id))).not.toContain(
      "canary-file-content",
    );
    expect(store.listAttachmentContexts(session.id).get("message-1")).toContain(
      "canary-file-content",
    );
  });

  it("rolls back a failed completion without partially saving an assistant message", async () => {
    directory = await mkdtemp(join(tmpdir(), "nexa-history-"));
    store = new SessionStore(join(directory, "history.sqlite"));
    const session = store.createSession("workspace");
    const userMessage = {
      id: "message-1",
      role: "user" as const,
      content: "private prompt text",
      createdAt: new Date().toISOString(),
    };
    store.startTurn(session.id, userMessage, {
      type: "run.started",
      runId: "run-1",
      providerId: "deepseek",
      modelId: "deepseek-chat",
      configDigest: "digest",
    });

    expect(() =>
      store?.finishTurn(
        session.id,
        {
          ...userMessage,
          role: "assistant",
          content: "generated text",
        },
        {},
        {
          type: "run.finished",
          runId: "run-1",
        },
      ),
    ).toThrow();

    expect(store.listMessages(session.id)).toEqual([userMessage]);
    expect(store.getMessage(session.id, userMessage.id)).toEqual(userMessage);
    expect(store.getMessage(session.id, "missing")).toBeUndefined();
    expect(store.listRunEvents(session.id).map((event) => event.type)).toEqual([
      "run.started",
    ]);
    expect(JSON.stringify(store.listRunEvents(session.id))).not.toContain(
      "private prompt text",
    );
  });

  it("totals provider-reported usage, counts unreported turns and tracks last context", () => {
    const history = new SessionStore(MEMORY_DATABASE);
    store = history;
    const session = history.createSession("workspace");
    const now = new Date().toISOString();
    const start = (runId: string, modelId: string) =>
      history.startTurn(
        session.id,
        { id: `${runId}-u`, role: "user", content: "hi", createdAt: now },
        {
          type: "run.started",
          runId,
          providerId: "deepseek",
          modelId,
          configDigest: "d",
        },
      );
    expect(history.sessionUsage(session.id)).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      reportedTurns: 0,
      unreportedTurns: 0,
    });
    start("r1", "flash");
    history.finishTurn(
      session.id,
      {
        id: "r1-a",
        role: "assistant",
        content: "a",
        createdAt: now,
        durationMs: 4200,
        changes: { files: 2, linesAdded: 10, linesRemoved: 3, commands: 1 },
      },
      { inputTokens: 100, outputTokens: 20 },
      { type: "run.finished", runId: "r1", inputTokens: 100, outputTokens: 20 },
    );
    expect(history.getMessage(session.id, "r1-a")).toMatchObject({
      durationMs: 4200,
      inputTokens: 100,
      outputTokens: 20,
      changes: { files: 2, linesAdded: 10, linesRemoved: 3, commands: 1 },
    });
    // Tool audit records never count as usage.
    history.appendRunEvent(session.id, {
      type: "tool.decision",
      runId: "r1",
      callId: "c1",
      toolName: "edit_file",
      operation: "modify",
      decision: "approve",
      status: "succeeded",
    });
    expect(history.getMessage(session.id, "r1-u")).not.toHaveProperty(
      "durationMs",
    );
    start("r2", "pro");
    history.appendRunEvent(session.id, {
      type: "run.cancelled",
      runId: "r2",
      inputTokens: 130,
      outputTokens: 5,
    });
    start("r3", "pro");
    history.appendRunEvent(session.id, {
      type: "run.failed",
      runId: "r3",
      errorCode: "x",
    });

    expect(history.sessionUsage(session.id)).toEqual({
      inputTokens: 230,
      outputTokens: 25,
      cachedInputTokens: 0,
      reportedTurns: 2,
      unreportedTurns: 1,
      // Cancelled turns count as spend but not as completed context.
      context: { tokens: 120, providerId: "deepseek", modelId: "flash" },
    });
  });

  it("searches non-empty sessions and prompts with keyset paging and literal wildcards", () => {
    const history = new SessionStore(MEMORY_DATABASE);
    store = history;
    history.createSession("workspace");
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const session = history.createSession("workspace");
      ids.push(session.id);
      history.appendMessage(
        session.id,
        message(`u${index}`, "user", `fix 100% of bug_${index}`, index),
      );
    }
    const other = history.createSession("other-workspace");
    history.appendMessage(other.id, message("x", "user", "fix 100% bug_9", 9));

    const first = history.searchSessions("workspace", { query: "", limit: 2 });
    expect(first.items.map((item) => item.id)).toEqual([ids[2], ids[1]]);
    expect(first.items[0]?.messageCount).toBe(1);
    expect(first.next).toBeDefined();
    const second = history.searchSessions("workspace", {
      query: "",
      limit: 2,
      ...(first.next === undefined ? {} : { before: first.next }),
    });
    expect(second.items.map((item) => item.id)).toEqual([ids[0]]);
    expect(second.next).toBeUndefined();

    expect(
      history.searchSessions("workspace", { query: "100%", limit: 10 }).items,
    ).toHaveLength(3);
    expect(
      history.searchSessions("workspace", { query: "0%", limit: 10 }).items,
    ).toHaveLength(3);
    expect(
      history.searchSessions("workspace", { query: "x%", limit: 10 }).items,
    ).toHaveLength(0);
    expect(
      history
        .searchPrompts("workspace", { query: "bug_1", limit: 10 })
        .items.map((item) => item.messageId),
    ).toEqual(["u1"]);
    expect(
      history.searchPrompts("workspace", { query: "bug_", limit: 10 }).items,
    ).toHaveLength(3);
    expect(history.getPrompt("workspace", "x")).toBeUndefined();
    expect(history.getPrompt("other-workspace", "x")).toBe("fix 100% bug_9");
  });

  it("pages messages oldest-first and truncates long prompt previews", () => {
    const history = new SessionStore(MEMORY_DATABASE);
    store = history;
    const session = history.createSession("workspace");
    for (let index = 0; index < 5; index += 1) {
      history.appendMessage(
        session.id,
        message(
          `m${index}`,
          index % 2 === 0 ? "user" : "assistant",
          "x".repeat(600),
          index,
        ),
      );
    }
    const latest = history.pageMessages(session.id, { limit: 2 });
    expect(latest.messages.map((item) => item.id)).toEqual(["m3", "m4"]);
    expect(latest.hasEarlier).toBe(true);
    const earlier = history.pageMessages(session.id, {
      beforeMessageId: "m3",
      limit: 10,
    });
    expect(earlier.messages.map((item) => item.id)).toEqual(["m0", "m1", "m2"]);
    expect(earlier.hasEarlier).toBe(false);
    const prompt = history.searchPrompts("workspace", { query: "", limit: 1 })
      .items[0];
    expect(prompt?.preview).toHaveLength(500);
    expect(prompt?.truncated).toBe(true);
  });

  it("deletes a session with its messages and run records only in its workspace", () => {
    const history = new SessionStore(MEMORY_DATABASE);
    store = history;
    const session = history.createSession("workspace");
    history.startTurn(session.id, message("m1", "user", "hello", 1), {
      type: "run.started",
      runId: "run-1",
      providerId: "deepseek",
      modelId: "deepseek-chat",
      configDigest: "digest",
    });
    expect(history.deleteSession("other-workspace", session.id)).toBe(false);
    history.saveCompaction(session.id, {
      throughMessageId: "m0",
      summary: "old",
    });
    history.saveCompaction(
      session.id,
      { throughMessageId: "m1", summary: "Greeting." },
      "2026-01-01T00:00:00.000Z",
    );
    expect(history.getCompaction(session.id)).toEqual({
      throughMessageId: "m1",
      summary: "Greeting.",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(
      history.exportSession("workspace", session.id)?.messages,
    ).toHaveLength(1);
    expect(history.deleteSession("workspace", session.id)).toBe(true);
    expect(history.getSession("workspace", session.id)).toBeUndefined();
    expect(history.listMessages(session.id)).toEqual([]);
    expect(history.listRunEvents(session.id)).toEqual([]);
    expect(history.getCompaction(session.id)).toBeUndefined();
    expect(history.deleteSession("workspace", session.id)).toBe(false);
  });

  it("cleans up only empty chats in its workspace and keeps the open one", async () => {
    directory = await mkdtemp(join(tmpdir(), "nexa-history-"));
    const history = new SessionStore(join(directory, "history.sqlite"));
    store = history;
    const used = history.createSession("workspace");
    history.appendMessage(used.id, message("m1", "user", "hello", 1));
    const open = history.createSession("workspace");
    const empty = history.createSession("workspace");
    const elsewhere = history.createSession("other-workspace");

    const result = history.cleanUp("workspace", open.id);

    expect(result.removedSessions).toBe(1);
    expect(result.afterBytes).toBeGreaterThan(0);
    expect(history.getSession("workspace", empty.id)).toBeUndefined();
    expect(history.getSession("workspace", used.id)).toBeDefined();
    expect(history.getSession("workspace", open.id)).toBeDefined();
    expect(history.getSession("other-workspace", elsewhere.id)).toBeDefined();
  });

  it("migrates a version 1 database and recovers from a corrupt file", async () => {
    directory = await mkdtemp(join(tmpdir(), "nexa-history-"));
    const path = join(directory, "history.sqlite");
    const legacy = new DatabaseSync(path);
    legacy.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
        title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO sessions VALUES ('s1', 'workspace', 'Old', 't', 't');
      PRAGMA user_version = 1;
    `);
    legacy.close();
    store = new SessionStore(path);
    expect(store.getSession("workspace", "s1")?.title).toBe("Old");
    store.close();
    store = undefined;
    const check = new DatabaseSync(path);
    expect(check.prepare("PRAGMA user_version").get()?.["user_version"]).toBe(
      HISTORY_SCHEMA_VERSION,
    );
    check.close();

    const corrupt = join(directory, "corrupt.sqlite");
    await writeFile(corrupt, "this is not a database file".repeat(200));
    const opened = openSessionStore(corrupt);
    store = opened.store;
    expect(opened.recoveredFrom).toBeDefined();
    expect(existsSync(opened.recoveredFrom ?? "")).toBe(true);
    expect(store.persistent).toBe(true);
  });

  it("adds per-turn duration when upgrading a version 2 database", async () => {
    directory = await mkdtemp(join(tmpdir(), "nexa-history-"));
    const path = join(directory, "history.sqlite");
    const legacy = new DatabaseSync(path);
    legacy.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
        title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL,
        ordinal INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
        created_at TEXT NOT NULL, model_id TEXT, input_tokens INTEGER,
        output_tokens INTEGER, UNIQUE (session_id, ordinal));
      INSERT INTO sessions VALUES ('s1', 'workspace', 'Old', 't', 't');
      INSERT INTO messages VALUES
        ('m1', 's1', 1, 'assistant', 'old', '2026-01-01T00:00:00.000Z', 'm', 7, 3);
      PRAGMA user_version = 2;
    `);
    legacy.close();
    store = new SessionStore(path);
    expect(store.listMessages("s1")).toEqual([
      {
        id: "m1",
        role: "assistant",
        content: "old",
        createdAt: "2026-01-01T00:00:00.000Z",
        modelId: "m",
        inputTokens: 7,
        outputTokens: 3,
      },
    ]);
  });
});

function message(
  id: string,
  role: "user" | "assistant",
  content: string,
  minute: number,
) {
  return {
    id,
    role,
    content,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
  };
}
