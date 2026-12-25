import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import {
  openWithCorruptRecovery,
  runSqliteTransaction,
} from "@nexa-commons/sdk/storage";
import {
  conversationMessageSchema,
  MAX_COMPACTION_SUMMARY_CHARS,
  MAX_PROMPT_PREVIEW_CHARS,
  MAX_SESSION_TITLE_CHARS,
  type CompactionRecord,
  type ConversationMessage,
  type HistoryPrompt,
  type HistorySession,
  type PromptCursor,
  type SessionCursor,
  type SessionUsage,
} from "@nexa-harness/runtime";

/** v7 added `messages.cached_input_tokens` (per-turn prompt-cache reads). */
export const HISTORY_SCHEMA_VERSION = 7;

export type StoredRunEvent =
  | {
      readonly type: "run.started";
      readonly runId: string;
      readonly providerId: string;
      readonly modelId: string;
      readonly configDigest: string;
    }
  | {
      readonly type: "run.finished";
      readonly runId: string;
      readonly durationMs?: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly cachedInputTokens?: number;
      readonly reasoningTokens?: number;
      readonly peakInputTokens?: number;
      readonly steps?: number;
      readonly toolCalls?: number;
      readonly repeatedReads?: number;
      readonly elidedResults?: number;
    }
  | {
      readonly type: "run.failed";
      readonly runId: string;
      readonly errorCode: string;
      readonly durationMs?: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly cachedInputTokens?: number;
      readonly reasoningTokens?: number;
      readonly peakInputTokens?: number;
      readonly steps?: number;
      readonly toolCalls?: number;
      readonly repeatedReads?: number;
      readonly elidedResults?: number;
    }
  | {
      readonly type: "run.cancelled";
      readonly runId: string;
      readonly durationMs?: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly cachedInputTokens?: number;
      readonly reasoningTokens?: number;
      readonly peakInputTokens?: number;
      readonly steps?: number;
      readonly toolCalls?: number;
      readonly repeatedReads?: number;
      readonly elidedResults?: number;
    }
  | {
      /** Usage of a compaction request; counted in totals, not as a turn. */
      readonly type: "context.compacted";
      readonly runId: string;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
    }
  | {
      /** Agent tool audit record: metadata only, never paths, commands or content. */
      readonly type: "tool.decision";
      readonly runId: string;
      readonly callId: string;
      readonly toolName: string;
      readonly operation: string;
      readonly decision: string;
      readonly status: string;
      /** Stable hash of the call arguments; identical calls share it. */
      readonly argsHash?: string;
      /** Stable hash of the result content; identical results share it. */
      readonly resultHash?: string;
      /** Characters of the result content returned to the model. */
      readonly resultChars?: number;
      /** Content-free command classification (`test`/`build`/`lint`/`typecheck`/`other`). */
      readonly shellClass?: string;
      /** The command's exit code; absent when the process was killed. */
      readonly shellExitCode?: number;
      readonly shellTimedOut?: boolean;
    }
  | {
      /**
       * One model request (agent step) with its own usage, so the Supervisor
       * can score cache-hit and reasoning ratios per request rather than as a
       * single turn-level sum. Content-free: sizes only, never the prompt.
       */
      readonly type: "agent.step";
      readonly runId: string;
      readonly step: number;
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly cachedInputTokens?: number;
      readonly reasoningTokens?: number;
      readonly toolCalls?: number;
    };

export interface StoredEvent {
  readonly sessionId: string;
  readonly runId: string;
  readonly sequence: number;
  readonly type: StoredRunEvent["type"];
  readonly schemaVersion: 1;
  readonly createdAt: string;
  readonly metadata: Readonly<Record<string, string | number>>;
}

export interface SessionSummary {
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface HistoryPage<T, C> {
  readonly items: readonly T[];
  readonly next?: C;
}

export interface MessagePage {
  readonly messages: readonly ConversationMessage[];
  readonly hasEarlier: boolean;
}

export interface SessionExport {
  readonly session: SessionSummary;
  readonly messages: readonly ConversationMessage[];
}

export const MEMORY_DATABASE = ":memory:";

export class SessionStore {
  readonly #database: DatabaseSync;
  readonly persistent: boolean;

  constructor(databasePath: string) {
    this.persistent = databasePath !== MEMORY_DATABASE;
    if (this.persistent) mkdirSync(dirname(databasePath), { recursive: true });
    const database = new DatabaseSync(databasePath, { timeout: 5_000 });
    this.#database = database;
    try {
      database.exec("PRAGMA busy_timeout = 5000");
      database.exec("PRAGMA journal_mode = WAL");
      database.exec("PRAGMA foreign_keys = ON");
      // Deleted history is overwritten rather than left in free pages.
      database.exec("PRAGMA secure_delete = ON");
      this.#checkDatabase();
      this.#migrate();
    } catch (error) {
      database.close();
      throw error;
    }
  }

  createSession(
    workspaceId: string,
    now = new Date().toISOString(),
  ): SessionSummary {
    const session: SessionSummary = {
      id: randomUUID(),
      workspaceId,
      title: "New chat",
      createdAt: now,
      updatedAt: now,
    };
    this.#database
      .prepare(
        `
      INSERT INTO sessions (id, workspace_id, title, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `,
      )
      .run(
        session.id,
        session.workspaceId,
        session.title,
        session.createdAt,
        session.updatedAt,
      );
    return session;
  }

  latestSession(workspaceId: string): SessionSummary | undefined {
    const row = this.#database
      .prepare(
        `
      SELECT id, workspace_id, title, created_at, updated_at
      FROM sessions
      WHERE workspace_id = ?
      ORDER BY updated_at DESC, created_at DESC
      LIMIT 1
    `,
      )
      .get(workspaceId);
    return row === undefined ? undefined : sessionFromRow(row);
  }

  getSession(
    workspaceId: string,
    sessionId: string,
  ): SessionSummary | undefined {
    const row = this.#database
      .prepare(
        `
      SELECT id, workspace_id, title, created_at, updated_at
      FROM sessions
      WHERE id = ? AND workspace_id = ?
    `,
      )
      .get(sessionId, workspaceId);
    return row === undefined ? undefined : sessionFromRow(row);
  }

  /** Lists non-empty sessions, newest first, matching titles or message text. */
  searchSessions(
    workspaceId: string,
    options: {
      readonly query: string;
      readonly before?: SessionCursor;
      readonly limit: number;
    },
  ): HistoryPage<HistorySession, SessionCursor> {
    const pattern = likePattern(options.query);
    const rows = this.#database
      .prepare(
        `
      SELECT s.id, s.title, s.created_at, s.updated_at,
        (SELECT COUNT(*) FROM messages c WHERE c.session_id = s.id) AS message_count
      FROM sessions s
      WHERE s.workspace_id = ?
        AND EXISTS (SELECT 1 FROM messages e WHERE e.session_id = s.id)
        AND (? IS NULL OR s.updated_at < ? OR (s.updated_at = ? AND s.id < ?))
        AND (? IS NULL
          OR s.title LIKE ? ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM messages m
            WHERE m.session_id = s.id AND m.content LIKE ? ESCAPE '\\'
          ))
      ORDER BY s.updated_at DESC, s.id DESC
      LIMIT ?
    `,
      )
      .all(
        workspaceId,
        options.before?.updatedAt ?? null,
        options.before?.updatedAt ?? null,
        options.before?.updatedAt ?? null,
        options.before?.id ?? null,
        pattern,
        pattern,
        pattern,
        options.limit + 1,
      );
    const items = rows.slice(0, options.limit).map((row) => ({
      id: stringColumn(row, "id"),
      title: stringColumn(row, "title").slice(0, MAX_SESSION_TITLE_CHARS),
      createdAt: stringColumn(row, "created_at"),
      updatedAt: stringColumn(row, "updated_at"),
      messageCount: numberColumn(row, "message_count"),
    }));
    const last = items.at(-1);
    return rows.length > options.limit && last !== undefined
      ? { items, next: { updatedAt: last.updatedAt, id: last.id } }
      : { items };
  }

  /** Lists accepted user prompts across this workspace's sessions. */
  searchPrompts(
    workspaceId: string,
    options: {
      readonly query: string;
      readonly before?: PromptCursor;
      readonly limit: number;
    },
  ): HistoryPage<HistoryPrompt, PromptCursor> {
    const pattern = likePattern(options.query);
    const rows = this.#database
      .prepare(
        `
      SELECT m.id, m.session_id, m.created_at, s.title,
        substr(m.content, 1, ?) AS preview,
        length(m.content) AS content_length
      FROM messages m
      JOIN sessions s ON s.id = m.session_id
      WHERE s.workspace_id = ?
        AND m.role = 'user'
        AND (? IS NULL OR m.created_at < ? OR (m.created_at = ? AND m.id < ?))
        AND (? IS NULL OR m.content LIKE ? ESCAPE '\\')
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT ?
    `,
      )
      .all(
        MAX_PROMPT_PREVIEW_CHARS,
        workspaceId,
        options.before?.createdAt ?? null,
        options.before?.createdAt ?? null,
        options.before?.createdAt ?? null,
        options.before?.id ?? null,
        pattern,
        pattern,
        options.limit + 1,
      );
    const items = rows.slice(0, options.limit).map((row) => ({
      messageId: stringColumn(row, "id"),
      sessionId: stringColumn(row, "session_id"),
      sessionTitle: stringColumn(row, "title").slice(
        0,
        MAX_SESSION_TITLE_CHARS,
      ),
      preview: stringColumn(row, "preview"),
      truncated: numberColumn(row, "content_length") > MAX_PROMPT_PREVIEW_CHARS,
      createdAt: stringColumn(row, "created_at"),
    }));
    const last = items.at(-1);
    return rows.length > options.limit && last !== undefined
      ? { items, next: { createdAt: last.createdAt, id: last.messageId } }
      : { items };
  }

  /** Returns the latest messages before an optional message, oldest first. */
  pageMessages(
    sessionId: string,
    options: { readonly beforeMessageId?: string; readonly limit: number },
  ): MessagePage {
    let beforeOrdinal = Number.MAX_SAFE_INTEGER;
    if (options.beforeMessageId !== undefined) {
      const anchor = this.#database
        .prepare("SELECT ordinal FROM messages WHERE id = ? AND session_id = ?")
        .get(options.beforeMessageId, sessionId);
      if (anchor === undefined) return { messages: [], hasEarlier: false };
      beforeOrdinal = numberColumn(anchor, "ordinal");
    }
    const rows = this.#database
      .prepare(
        `
      SELECT id, role, content, created_at, model_id,
        input_tokens, output_tokens, duration_ms, change_stats, attachments
      FROM messages
      WHERE session_id = ? AND ordinal < ?
      ORDER BY ordinal DESC
      LIMIT ?
    `,
      )
      .all(sessionId, beforeOrdinal, options.limit + 1);
    return {
      messages: rows.slice(0, options.limit).reverse().map(messageFromRow),
      hasEarlier: rows.length > options.limit,
    };
  }

  /** Returns the full text of an accepted user prompt in this workspace. */
  getPrompt(workspaceId: string, messageId: string): string | undefined {
    const row = this.#database
      .prepare(
        `
      SELECT m.content
      FROM messages m
      JOIN sessions s ON s.id = m.session_id
      WHERE m.id = ? AND m.role = 'user' AND s.workspace_id = ?
    `,
      )
      .get(messageId, workspaceId);
    return row === undefined ? undefined : stringColumn(row, "content");
  }

  getMessage(
    sessionId: string,
    messageId: string,
  ): ConversationMessage | undefined {
    const row = this.#database
      .prepare(
        `
      SELECT id, role, content, created_at, model_id,
        input_tokens, output_tokens, duration_ms, change_stats, attachments
      FROM messages
      WHERE id = ? AND session_id = ?
    `,
      )
      .get(messageId, sessionId);
    return row === undefined ? undefined : messageFromRow(row);
  }

  exportSession(
    workspaceId: string,
    sessionId: string,
  ): SessionExport | undefined {
    const session = this.getSession(workspaceId, sessionId);
    if (session === undefined) return undefined;
    return { session, messages: this.listMessages(sessionId) };
  }

  /** Deletes a session with its messages and run records; false if absent. */
  deleteSession(workspaceId: string, sessionId: string): boolean {
    return this.#transaction(() => {
      const result = this.#database
        .prepare("DELETE FROM sessions WHERE id = ? AND workspace_id = ?")
        .run(sessionId, workspaceId);
      return Number(result.changes) > 0;
    });
  }

  listMessages(sessionId: string): readonly ConversationMessage[] {
    const rows = this.#database
      .prepare(
        `
      SELECT id, role, content, created_at, model_id,
        input_tokens, output_tokens, duration_ms, change_stats, attachments
      FROM messages
      WHERE session_id = ?
      ORDER BY ordinal ASC
    `,
      )
      .all(sessionId);
    return rows.map(messageFromRow);
  }

  /** Attachment content captured when each user prompt was sent, by message id. */
  listAttachmentContexts(sessionId: string): ReadonlyMap<string, string> {
    const rows = this.#database
      .prepare(
        "SELECT id, attachment_context FROM messages WHERE session_id = ? AND attachment_context IS NOT NULL",
      )
      .all(sessionId);
    const contexts = new Map<string, string>();
    for (const row of rows) {
      const value = row["attachment_context"];
      if (typeof value === "string")
        contexts.set(stringColumn(row, "id"), value);
    }
    return contexts;
  }

  /** The latest compaction summary; prompts use it in place of older messages. */
  getCompaction(
    sessionId: string,
  ): (CompactionRecord & { readonly createdAt: string }) | undefined {
    const row = this.#database
      .prepare(
        "SELECT through_message_id, summary, created_at FROM session_compactions WHERE session_id = ?",
      )
      .get(sessionId);
    if (row === undefined) return undefined;
    return {
      throughMessageId: stringColumn(row, "through_message_id"),
      summary: stringColumn(row, "summary"),
      createdAt: stringColumn(row, "created_at"),
    };
  }

  saveCompaction(
    sessionId: string,
    record: CompactionRecord,
    createdAt = new Date().toISOString(),
  ): void {
    this.#transaction(() => {
      this.#database
        .prepare(
          `INSERT INTO session_compactions (session_id, through_message_id, summary, created_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (session_id) DO UPDATE SET
             through_message_id = excluded.through_message_id,
             summary = excluded.summary,
             created_at = excluded.created_at`,
        )
        .run(
          sessionId,
          record.throughMessageId,
          record.summary.slice(0, MAX_COMPACTION_SUMMARY_CHARS),
          createdAt,
        );
    });
  }

  appendMessage(
    sessionId: string,
    message: ConversationMessage,
    usage?: { readonly inputTokens?: number; readonly outputTokens?: number },
  ): void {
    this.#transaction(() => this.#insertMessage(sessionId, message, usage));
  }

  startTurn(
    sessionId: string,
    message: ConversationMessage,
    event: Extract<StoredRunEvent, { readonly type: "run.started" }>,
    attachmentContext?: string,
  ): void {
    this.#transaction(() => {
      this.#insertMessage(sessionId, message, undefined, attachmentContext);
      this.#insertRunEvent(sessionId, event, new Date().toISOString());
    });
  }

  finishTurn(
    sessionId: string,
    message: ConversationMessage,
    usage: { readonly inputTokens?: number; readonly outputTokens?: number },
    event: Extract<StoredRunEvent, { readonly type: "run.finished" }>,
  ): void {
    this.#transaction(() => {
      this.#insertMessage(sessionId, message, usage);
      this.#insertRunEvent(sessionId, event, new Date().toISOString());
    });
  }

  appendRunEvent(
    sessionId: string,
    event: StoredRunEvent,
    createdAt = new Date().toISOString(),
  ): StoredEvent {
    return this.#transaction(() =>
      this.#insertRunEvent(sessionId, event, createdAt),
    );
  }

  listRunEvents(sessionId: string): readonly StoredEvent[] {
    const rows = this.#database
      .prepare(
        `
      SELECT session_id, run_id, sequence, schema_version, type, created_at, metadata_json
      FROM run_events
      WHERE session_id = ?
      ORDER BY sequence ASC
    `,
      )
      .all(sessionId);
    return rows.map((row) => {
      const metadata = parseMetadata(stringColumn(row, "metadata_json"));
      return {
        sessionId: stringColumn(row, "session_id"),
        runId: stringColumn(row, "run_id"),
        sequence: numberColumn(row, "sequence"),
        schemaVersion: 1,
        type: eventTypeColumn(row),
        createdAt: stringColumn(row, "created_at"),
        metadata,
      };
    });
  }

  /**
   * Totals provider-reported usage for a conversation from its durable run
   * records. Turns that reported nothing are counted, never estimated.
   */
  sessionUsage(sessionId: string): SessionUsage {
    const started = new Map<string, { providerId: string; modelId: string }>();
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedInputTokens = 0;
    let reportedTurns = 0;
    let unreportedTurns = 0;
    let context: SessionUsage["context"];
    for (const event of this.listRunEvents(sessionId)) {
      const {
        providerId,
        modelId,
        inputTokens: input,
        outputTokens: output,
        cachedInputTokens: cached,
      } = event.metadata;
      if (event.type === "run.started") {
        if (typeof providerId === "string" && typeof modelId === "string") {
          started.set(event.runId, { providerId, modelId });
        }
        continue;
      }
      if (event.type === "tool.decision") continue;
      const reportedInput = typeof input === "number" ? input : undefined;
      const reportedOutput = typeof output === "number" ? output : undefined;
      const reportedCached = typeof cached === "number" ? cached : undefined;
      if (event.type === "context.compacted") {
        inputTokens += reportedInput ?? 0;
        outputTokens += reportedOutput ?? 0;
        continue;
      }
      if (reportedInput === undefined && reportedOutput === undefined) {
        unreportedTurns += 1;
        continue;
      }
      reportedTurns += 1;
      inputTokens += reportedInput ?? 0;
      outputTokens += reportedOutput ?? 0;
      cachedInputTokens += reportedCached ?? 0;
      const run = started.get(event.runId);
      if (
        event.type === "run.finished" &&
        reportedInput !== undefined &&
        run !== undefined
      ) {
        context = { tokens: reportedInput + (reportedOutput ?? 0), ...run };
      }
    }
    return {
      inputTokens,
      outputTokens,
      cachedInputTokens,
      reportedTurns,
      unreportedTurns,
      ...(context === undefined ? {} : { context }),
    };
  }

  /**
   * Removes chats that never received a message (except `keepSessionId`),
   * then reclaims free pages. Returns the removed chat count and file sizes.
   */
  cleanUp(
    workspaceId: string,
    keepSessionId: string | undefined,
  ): { removedSessions: number; beforeBytes: number; afterBytes: number } {
    const size = (): number => {
      const pages = this.#database.prepare("PRAGMA page_count").get()?.[
        "page_count"
      ];
      const pageSize = this.#database.prepare("PRAGMA page_size").get()?.[
        "page_size"
      ];
      return typeof pages === "number" && typeof pageSize === "number"
        ? pages * pageSize
        : 0;
    };
    const beforeBytes = size();
    const removedSessions = this.#transaction(() => {
      const result = this.#database
        .prepare(
          `DELETE FROM sessions
           WHERE workspace_id = ? AND id IS NOT ?
             AND NOT EXISTS (SELECT 1 FROM messages WHERE messages.session_id = sessions.id)`,
        )
        .run(workspaceId, keepSessionId ?? null);
      return Number(result.changes);
    });
    if (this.persistent) this.#database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    this.#database.exec("VACUUM");
    return { removedSessions, beforeBytes, afterBytes: size() };
  }

  close(): void {
    this.#database.close();
  }

  #checkDatabase(): void {
    const result = this.#database.prepare("PRAGMA quick_check").get();
    if (result?.["quick_check"] !== "ok") {
      throw new Error("SQLite history database failed its integrity check.");
    }
  }

  #migrate(): void {
    const version = this.#database.prepare("PRAGMA user_version").get()?.[
      "user_version"
    ];
    if (typeof version !== "number" || version > HISTORY_SCHEMA_VERSION) {
      throw new Error(
        `Unsupported history schema version: ${String(version)}.`,
      );
    }
    if (version === HISTORY_SCHEMA_VERSION) return;
    this.#transaction(() => {
      this.#database.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_workspace_updated
        ON sessions (workspace_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        model_id TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        duration_ms INTEGER,
        change_stats TEXT,
        attachments TEXT,
        attachment_context TEXT,
        UNIQUE (session_id, ordinal)
      );
      CREATE TABLE IF NOT EXISTS run_events (
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        schema_version INTEGER NOT NULL,
        type TEXT NOT NULL,
        created_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        PRIMARY KEY (session_id, sequence)
      );
      CREATE INDEX IF NOT EXISTS messages_role_created
        ON messages (role, created_at DESC, id DESC);
      CREATE TABLE IF NOT EXISTS session_compactions (
        session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
        through_message_id TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
      // Version 3 added per-turn duration to databases created before it.
      if (!this.#hasColumn("messages", "duration_ms")) {
        this.#database.exec(
          "ALTER TABLE messages ADD COLUMN duration_ms INTEGER",
        );
      }
      // Version 4 added count-only Agent change statistics.
      if (!this.#hasColumn("messages", "change_stats")) {
        this.#database.exec(
          "ALTER TABLE messages ADD COLUMN change_stats TEXT",
        );
      }
      // Version 5 added attachment references and the content sent with them.
      for (const column of ["attachments", "attachment_context"]) {
        if (!this.#hasColumn("messages", column)) {
          this.#database.exec(`ALTER TABLE messages ADD COLUMN ${column} TEXT`);
        }
      }
      // Version 7 added per-turn prompt-cache read tokens for token clarity.
      if (!this.#hasColumn("messages", "cached_input_tokens")) {
        this.#database.exec(
          "ALTER TABLE messages ADD COLUMN cached_input_tokens INTEGER",
        );
      }
      this.#database.exec(`PRAGMA user_version = ${HISTORY_SCHEMA_VERSION}`);
    });
  }

  #hasColumn(table: string, column: string): boolean {
    return this.#database
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .some((row) => row["name"] === column);
  }

  #nextOrdinal(sessionId: string): number {
    const row = this.#database
      .prepare(
        "SELECT COALESCE(MAX(ordinal), 0) + 1 AS next FROM messages WHERE session_id = ?",
      )
      .get(sessionId);
    return numberColumn(row ?? {}, "next");
  }

  #nextEventSequence(sessionId: string): number {
    const row = this.#database
      .prepare(
        "SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM run_events WHERE session_id = ?",
      )
      .get(sessionId);
    return numberColumn(row ?? {}, "next");
  }

  #insertMessage(
    sessionId: string,
    message: ConversationMessage,
    usage?: {
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly cachedInputTokens?: number;
    },
    attachmentContext?: string,
  ): void {
    const nextOrdinal = this.#nextOrdinal(sessionId);
    this.#database
      .prepare(
        `
      INSERT INTO messages
        (id, session_id, ordinal, role, content, created_at, model_id, input_tokens, output_tokens, cached_input_tokens, duration_ms, change_stats, attachments, attachment_context)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        message.id,
        sessionId,
        nextOrdinal,
        message.role,
        message.content,
        message.createdAt,
        message.modelId ?? null,
        usage?.inputTokens ?? message.inputTokens ?? null,
        usage?.outputTokens ?? message.outputTokens ?? null,
        usage?.cachedInputTokens ?? message.cachedInputTokens ?? null,
        message.durationMs ?? null,
        message.changes === undefined ? null : JSON.stringify(message.changes),
        message.attachments === undefined || message.attachments.length === 0
          ? null
          : JSON.stringify(message.attachments),
        attachmentContext === undefined || attachmentContext.length === 0
          ? null
          : attachmentContext,
      );
    this.#database
      .prepare("UPDATE sessions SET updated_at = ? WHERE id = ?")
      .run(message.createdAt, sessionId);
    if (message.role === "user") {
      this.#database
        .prepare(
          "UPDATE sessions SET title = ? WHERE id = ? AND title = 'New chat'",
        )
        .run(message.content.slice(0, 80), sessionId);
    }
  }

  #insertRunEvent(
    sessionId: string,
    event: StoredRunEvent,
    createdAt: string,
  ): StoredEvent {
    const record: StoredEvent = {
      sessionId,
      runId: event.runId,
      sequence: this.#nextEventSequence(sessionId),
      type: event.type,
      schemaVersion: 1,
      createdAt,
      metadata: eventMetadata(event),
    };
    this.#database
      .prepare(
        `
      INSERT INTO run_events
        (session_id, run_id, sequence, schema_version, type, created_at, metadata_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        record.sessionId,
        record.runId,
        record.sequence,
        record.schemaVersion,
        record.type,
        record.createdAt,
        JSON.stringify(record.metadata),
      );
    return record;
  }

  #transaction<T>(operation: () => T): T {
    return runSqliteTransaction(this.#database, operation);
  }
}

export function openSessionStore(databasePath: string): {
  readonly store: SessionStore;
  readonly recoveredFrom?: string;
} {
  const { value, recoveredFrom } = openWithCorruptRecovery(
    databasePath,
    (path) => new SessionStore(path),
  );
  return recoveredFrom === undefined
    ? { store: value }
    : { store: value, recoveredFrom };
}

function tokenMetadata(event: {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cachedInputTokens?: number;
  readonly reasoningTokens?: number;
  readonly peakInputTokens?: number;
}): Readonly<Record<string, number>> {
  return {
    ...(event.inputTokens === undefined
      ? {}
      : { inputTokens: event.inputTokens }),
    ...(event.outputTokens === undefined
      ? {}
      : { outputTokens: event.outputTokens }),
    ...(event.cachedInputTokens === undefined
      ? {}
      : { cachedInputTokens: event.cachedInputTokens }),
    ...(event.reasoningTokens === undefined
      ? {}
      : { reasoningTokens: event.reasoningTokens }),
    ...(event.peakInputTokens === undefined
      ? {}
      : { peakInputTokens: event.peakInputTokens }),
  };
}

function runExtras(event: {
  readonly steps?: number;
  readonly toolCalls?: number;
  readonly repeatedReads?: number;
  readonly elidedResults?: number;
}): Readonly<Record<string, number>> {
  return {
    ...(event.steps === undefined ? {} : { steps: event.steps }),
    ...(event.toolCalls === undefined ? {} : { toolCalls: event.toolCalls }),
    ...(event.repeatedReads === undefined
      ? {}
      : { repeatedReads: event.repeatedReads }),
    ...(event.elidedResults === undefined
      ? {}
      : { elidedResults: event.elidedResults }),
  };
}

function eventMetadata(
  event: StoredRunEvent,
): Readonly<Record<string, string | number>> {
  const duration =
    event.type === "run.started" ||
    event.type === "tool.decision" ||
    event.type === "context.compacted" ||
    event.type === "agent.step" ||
    event.durationMs === undefined
      ? {}
      : { durationMs: event.durationMs };
  switch (event.type) {
    case "tool.decision":
      return {
        callId: event.callId,
        toolName: event.toolName,
        operation: event.operation,
        decision: event.decision,
        status: event.status,
        ...(event.argsHash === undefined ? {} : { argsHash: event.argsHash }),
        ...(event.resultHash === undefined
          ? {}
          : { resultHash: event.resultHash }),
        ...(event.resultChars === undefined
          ? {}
          : { resultChars: event.resultChars }),
        ...(event.shellClass === undefined
          ? {}
          : { shellClass: event.shellClass }),
        ...(event.shellExitCode === undefined
          ? {}
          : { shellExitCode: event.shellExitCode }),
        ...(event.shellTimedOut === undefined
          ? {}
          : { shellTimedOut: event.shellTimedOut ? 1 : 0 }),
      };
    case "agent.step":
      return {
        step: event.step,
        ...(event.inputTokens === undefined
          ? {}
          : { inputTokens: event.inputTokens }),
        ...(event.outputTokens === undefined
          ? {}
          : { outputTokens: event.outputTokens }),
        ...(event.cachedInputTokens === undefined
          ? {}
          : { cachedInputTokens: event.cachedInputTokens }),
        ...(event.reasoningTokens === undefined
          ? {}
          : { reasoningTokens: event.reasoningTokens }),
        ...(event.toolCalls === undefined
          ? {}
          : { toolCalls: event.toolCalls }),
      };
    case "run.started":
      return {
        providerId: event.providerId,
        modelId: event.modelId,
        configDigest: event.configDigest,
      };
    case "run.finished":
    case "run.cancelled":
      return {
        ...duration,
        ...tokenMetadata(event),
        ...runExtras(event),
      };
    case "context.compacted":
      return tokenMetadata(event);
    case "run.failed":
      return {
        errorCode: event.errorCode,
        ...duration,
        ...tokenMetadata(event),
        ...runExtras(event),
      };
  }
}

/** Builds an escaped LIKE pattern, or null when the query is blank. */
function likePattern(query: string): string | null {
  const trimmed = query.trim();
  if (trimmed.length === 0) return null;
  return `%${trimmed.replace(/[\\%_]/gu, (match) => `\\${match}`)}%`;
}

function messageFromRow(
  row: Record<string, SQLOutputValue>,
): ConversationMessage {
  const modelId = optionalStringColumn(row, "model_id");
  const role = roleColumn(row);
  const turn: Partial<
    Pick<
      ConversationMessage,
      "durationMs" | "inputTokens" | "outputTokens" | "cachedInputTokens"
    >
  > = {};
  if (role === "assistant") {
    for (const [column, key] of [
      ["duration_ms", "durationMs"],
      ["input_tokens", "inputTokens"],
      ["output_tokens", "outputTokens"],
      ["cached_input_tokens", "cachedInputTokens"],
    ] as const) {
      const value = row[column];
      if (typeof value === "number" && Number.isInteger(value) && value >= 0)
        turn[key] = value;
    }
  }
  const changes = role === "assistant" ? changeStatsColumn(row) : undefined;
  const attachments = role === "user" ? attachmentsColumn(row) : undefined;
  return {
    id: stringColumn(row, "id"),
    role,
    content: stringColumn(row, "content"),
    createdAt: stringColumn(row, "created_at"),
    ...(modelId === undefined ? {} : { modelId }),
    ...turn,
    ...(changes === undefined ? {} : { changes }),
    ...(attachments === undefined ? {} : { attachments }),
  };
}

function attachmentsColumn(
  row: Record<string, SQLOutputValue>,
): ConversationMessage["attachments"] {
  const value = row["attachments"];
  if (typeof value !== "string") return undefined;
  try {
    const parsed = conversationMessageSchema.shape.attachments.safeParse(
      JSON.parse(value),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function changeStatsColumn(
  row: Record<string, SQLOutputValue>,
): ConversationMessage["changes"] {
  const value = row["change_stats"];
  if (typeof value !== "string") return undefined;
  try {
    const parsed = conversationMessageSchema.shape.changes.safeParse(
      JSON.parse(value),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function sessionFromRow(row: Record<string, SQLOutputValue>): SessionSummary {
  return {
    id: stringColumn(row, "id"),
    workspaceId: stringColumn(row, "workspace_id"),
    title: stringColumn(row, "title"),
    createdAt: stringColumn(row, "created_at"),
    updatedAt: stringColumn(row, "updated_at"),
  };
}

function roleColumn(
  row: Record<string, SQLOutputValue>,
): ConversationMessage["role"] {
  const role = stringColumn(row, "role");
  if (role !== "user" && role !== "assistant") {
    throw new Error(`Unexpected message role in history database: ${role}.`);
  }
  return role;
}

function eventTypeColumn(
  row: Record<string, SQLOutputValue>,
): StoredRunEvent["type"] {
  const type = stringColumn(row, "type");
  switch (type) {
    case "run.started":
    case "run.finished":
    case "run.failed":
    case "run.cancelled":
    case "tool.decision":
    case "context.compacted":
      return type;
    default:
      throw new Error(
        `Unexpected run event type in history database: ${type}.`,
      );
  }
}

function stringColumn(
  row: Record<string, SQLOutputValue>,
  column: string,
): string {
  const value = row[column];
  if (typeof value !== "string")
    throw new Error(`Invalid ${column} value in history database.`);
  return value;
}

function parseMetadata(
  value: string,
): Readonly<Record<string, string | number>> {
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Invalid event metadata in history database.");
  }
  const entries = Object.entries(parsed);
  const metadata: Record<string, string | number> = {};
  for (const [key, entry] of entries) {
    if (
      typeof entry === "string" ||
      (typeof entry === "number" && Number.isFinite(entry))
    ) {
      metadata[key] = entry;
    } else {
      throw new Error("Invalid event metadata in history database.");
    }
  }
  return metadata;
}

function optionalStringColumn(
  row: Record<string, SQLOutputValue>,
  column: string,
): string | undefined {
  const value = row[column];
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "string")
    throw new Error(`Invalid ${column} value in history database.`);
  return value;
}

function numberColumn(
  row: Record<string, SQLOutputValue>,
  column: string,
): number {
  const value = row[column];
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`Invalid ${column} value in history database.`);
  }
  return value;
}
