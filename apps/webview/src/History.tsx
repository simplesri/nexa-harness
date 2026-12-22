import { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_HISTORY_PAGE,
  MAX_HISTORY_QUERY_CHARS,
  type HistoryPrompt,
  type HistorySession,
  type PromptCursor,
  type SessionCursor,
} from "@nexa-harness/runtime/protocol";
import { send, subscribe } from "./bridge.js";

type HistoryTab = "conversations" | "prompts";

interface HistoryProps {
  readonly onOpenChat: () => void;
}

interface ListState<T, C> {
  readonly items: readonly T[];
  readonly next?: C | undefined;
  readonly loading: boolean;
  readonly available: boolean;
  readonly persistent: boolean;
}

const SEARCH_DEBOUNCE_MS = 250;

function emptyList<T, C>(): ListState<T, C> {
  return { items: [], loading: true, available: true, persistent: true };
}

export function History({ onOpenChat }: HistoryProps) {
  const [tab, setTab] = useState<HistoryTab>("conversations");
  const [query, setQuery] = useState("");
  const [sessions, setSessions] =
    useState<ListState<HistorySession, SessionCursor>>(emptyList);
  const [prompts, setPrompts] =
    useState<ListState<HistoryPrompt, PromptCursor>>(emptyList);
  const [currentSessionId, setCurrentSessionId] = useState("");
  const pending = useRef<{ id: string; append: boolean }>(undefined);
  const queryRef = useRef(query);
  const tabRef = useRef(tab);

  const request = useCallback(
    (append: boolean, cursor?: SessionCursor | PromptCursor) => {
      const requestId = crypto.randomUUID();
      pending.current = { id: requestId, append };
      const common = {
        requestId,
        query: queryRef.current.trim(),
        limit: MAX_HISTORY_PAGE,
      };
      if (tabRef.current === "conversations") {
        setSessions((current) => ({ ...current, loading: true }));
        send({
          type: "history.sessions.query",
          ...common,
          ...(cursor === undefined ? {} : { before: cursor as SessionCursor }),
        });
      } else {
        setPrompts((current) => ({ ...current, loading: true }));
        send({
          type: "history.prompts.query",
          ...common,
          ...(cursor === undefined ? {} : { before: cursor as PromptCursor }),
        });
      }
    },
    [],
  );

  useEffect(
    () =>
      subscribe((event) => {
        if (event.type === "history.changed") {
          request(false);
          return;
        }
        if (
          event.type !== "history.sessions.result" &&
          event.type !== "history.prompts.result"
        )
          return;
        const waiting = pending.current;
        if (waiting === undefined || waiting.id !== event.requestId) return;
        pending.current = undefined;
        if (event.type === "history.sessions.result") {
          setCurrentSessionId(event.currentSessionId);
          setSessions((current) => ({
            items: waiting.append
              ? [...current.items, ...event.sessions]
              : event.sessions,
            next: event.next,
            loading: false,
            available: event.available,
            persistent: event.persistent,
          }));
        } else {
          setPrompts((current) => ({
            items: waiting.append
              ? [...current.items, ...event.prompts]
              : event.prompts,
            next: event.next,
            loading: false,
            available: event.available,
            persistent: event.persistent,
          }));
        }
      }),
    [request],
  );

  useEffect(() => {
    queryRef.current = query;
    tabRef.current = tab;
    const timer = window.setTimeout(() => request(false), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, tab, request]);

  const list = tab === "conversations" ? sessions : prompts;

  function openSession(sessionId: string) {
    send({ type: "session.open", sessionId });
    onOpenChat();
  }

  return (
    <section className="history-panel" aria-labelledby="history-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">History</p>
          <h1 id="history-title">Conversations and prompts</h1>
          <p>
            Saved in this project&apos;s <code>.nexa\data</code> folder. Open a
            conversation to continue it, or reuse an earlier prompt.
          </p>
        </div>
      </div>
      <div className="history-controls">
        <div className="segmented" role="tablist" aria-label="History type">
          <button
            role="tab"
            aria-selected={tab === "conversations"}
            className={tab === "conversations" ? "active" : ""}
            onClick={() => setTab("conversations")}
          >
            Conversations
          </button>
          <button
            role="tab"
            aria-selected={tab === "prompts"}
            className={tab === "prompts" ? "active" : ""}
            onClick={() => setTab("prompts")}
          >
            Prompts
          </button>
        </div>
        <label className="history-search">
          <span className="sr-only">Search history</span>
          <input
            type="search"
            aria-label="Search history"
            placeholder={
              tab === "conversations"
                ? "Search titles and messages…"
                : "Search your prompts…"
            }
            maxLength={MAX_HISTORY_QUERY_CHARS}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
      </div>

      {!list.available ? (
        <p className="field-hint" role="note">
          History is unavailable. Check the Nexa log for details.
        </p>
      ) : (
        !list.persistent && (
          <p className="field-hint" role="note">
            Project history storage is unavailable, so this list only contains
            conversations from the current window and will not be saved.
          </p>
        )
      )}

      <ul className="history-list" aria-busy={list.loading}>
        {tab === "conversations"
          ? sessions.items.map((session) => (
              <li key={session.id} className="history-item">
                <div className="history-item-main">
                  <strong>{session.title}</strong>
                  <span className="field-hint">
                    {session.messageCount} message
                    {session.messageCount === 1 ? "" : "s"} · updated{" "}
                    {formatTime(session.updatedAt)}
                    {session.id === currentSessionId ? " · current" : ""}
                  </span>
                </div>
                <div className="history-actions">
                  <button
                    className="secondary-button"
                    aria-label={`Open conversation ${session.title}`}
                    onClick={() => openSession(session.id)}
                  >
                    Open
                  </button>
                  <button
                    className="text-button"
                    aria-label={`Export ${session.title} as Markdown`}
                    onClick={() =>
                      send({
                        type: "session.export",
                        sessionId: session.id,
                        format: "markdown",
                      })
                    }
                  >
                    Markdown
                  </button>
                  <button
                    className="text-button"
                    aria-label={`Export ${session.title} as JSON`}
                    onClick={() =>
                      send({
                        type: "session.export",
                        sessionId: session.id,
                        format: "json",
                      })
                    }
                  >
                    JSON
                  </button>
                  <button
                    className="text-button danger"
                    aria-label={`Delete conversation ${session.title}`}
                    onClick={() =>
                      send({ type: "session.delete", sessionId: session.id })
                    }
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))
          : prompts.items.map((prompt) => (
              <li key={prompt.messageId} className="history-item">
                <div className="history-item-main">
                  <span className="history-prompt">
                    {prompt.preview}
                    {prompt.truncated ? "…" : ""}
                  </span>
                  <span className="field-hint">
                    {prompt.sessionTitle} · {formatTime(prompt.createdAt)}
                  </span>
                </div>
                <div className="history-actions">
                  <button
                    className="secondary-button"
                    onClick={() => {
                      send({
                        type: "prompt.reuse",
                        messageId: prompt.messageId,
                      });
                      onOpenChat();
                    }}
                  >
                    Use prompt
                  </button>
                  <button
                    className="text-button"
                    onClick={() => openSession(prompt.sessionId)}
                  >
                    Open conversation
                  </button>
                </div>
              </li>
            ))}
      </ul>
      {!list.loading && list.items.length === 0 && list.available && (
        <p className="empty-history">
          {query.trim()
            ? "No matches."
            : tab === "conversations"
              ? "No saved conversations yet."
              : "No prompts yet."}
        </p>
      )}
      {list.next !== undefined && (
        <button
          className="secondary-button"
          disabled={list.loading}
          onClick={() => request(true, list.next)}
        >
          Load more
        </button>
      )}
    </section>
  );
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}
