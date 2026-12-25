import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  type KnowledgeDiscoveryProgressView,
  type KnowledgeListEntryView,
  type KnowledgeSearchHitView,
  type RuntimeEvent,
} from "@nexa-harness/runtime/protocol";
import { send, subscribe } from "./bridge.js";
import { KnowledgeEditor } from "./KnowledgeEditor.js";
import { KnowledgePreview } from "./KnowledgePreview.js";
import type { ConfigurationState } from "./types.js";

const STARTER_TEMPLATE = `---
type: Technical Knowledge
title: New topic
description: Describe this topic in one sentence.
tags: []
---

# New topic

## Summary

Describe the implemented behavior, with source references.

## Source references

- \`src/...\`

## Related knowledge

- [Application overview](application-overview.md)
`;

interface OpenDocument {
  readonly scope: "project" | "user";
  readonly path: string;
  readonly content: string;
  readonly revision?: string;
  readonly conceptType?: string;
  readonly title?: string;
  readonly description?: string;
  readonly tags: readonly string[];
  readonly bytes: number;
  readonly hasFrontmatter: boolean;
}

export interface KnowledgePanelProps {
  readonly config: ConfigurationState;
  /** True when rendered in the editor-area full view (wider two-pane layout). */
  readonly full?: boolean;
}

function preferenceValue(
  config: ConfigurationState,
  key: string,
): string | number | boolean | undefined {
  return config.preferences?.find((item) => item.key === key)?.value;
}

function elapsedLabel(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

const STAGE_LABELS: Readonly<Record<string, string>> = {
  inventory: "Inspecting project files",
  planning: "Planning knowledge areas",
  analysis: "Analyzing topics",
  saving: "Saving knowledge notes",
  finalizing: "Finalizing results",
};

const STATE_LABELS: Readonly<Record<string, string>> = {
  starting: "Starting",
  running: "Running",
  cancelling: "Cancelling…",
  completed: "Completed",
  partial: "Partially completed",
  cancelled: "Cancelled",
  failed: "Failed",
};

const MODE_LABELS: Readonly<Record<string, string>> = {
  full: "Full discovery",
  targeted: "Targeted discovery",
  refresh: "Refresh (sync)",
};

function saveErrorText(
  reason: string | undefined,
  message: string | undefined,
): string {
  switch (reason) {
    case "revision-conflict":
      return "This file changed on disk or was updated by another run. Reload it to compare before saving again.";
    case "revision-required":
      return "Reload this file before saving so the latest revision is used.";
    case "invalid-frontmatter":
      return "The frontmatter YAML is invalid. Fix the YAML between the --- lines.";
    case "missing-type":
      return "The frontmatter needs a non-empty type field, for example: type: Technical Knowledge";
    case "invalid-path":
      return "Use a relative filename ending in .md without folders or forbidden characters.";
    case "too-large":
      return "The document is larger than the configured knowledge file limit.";
    case "invalid-content":
      return "The document cannot be empty.";
    default:
      return message ?? `Save rejected (${reason ?? "unknown reason"}).`;
  }
}

export function KnowledgePanel({ config, full = false }: KnowledgePanelProps) {
  const defaultScopePref = preferenceValue(config, "knowledge.uiDefaultScope");
  const [scope, setScope] = useState<"project" | "user">(
    defaultScopePref === "user" ? "user" : "project",
  );
  const scopeTouchedRef = useRef(false);
  useEffect(() => {
    if (scopeTouchedRef.current) return;
    const pref = preferenceValue(config, "knowledge.uiDefaultScope");
    if (pref === "user") setScope("user");
    if (pref === "project") setScope("project");
  }, [config.preferences]);

  const showFullView =
    preferenceValue(config, "knowledge.uiShowFullViewAction") !== false;
  const showProgress =
    preferenceValue(config, "knowledge.uiShowProgress") !== false;
  const discoveryEnabled =
    preferenceValue(config, "knowledge.discoveryEnabled") !== false;
  const defaultModePref = preferenceValue(
    config,
    "knowledge.discoveryDefaultMode",
  );

  const [entries, setEntries] = useState<readonly KnowledgeListEntryView[]>(
    [],
  );
  const [listLoading, setListLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState<string | undefined>();
  const [listAvailable, setListAvailable] = useState(true);
  const [listTotal, setListTotal] = useState(0);
  const [listTruncated, setListTruncated] = useState(false);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [hits, setHits] = useState<readonly KnowledgeSearchHitView[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | undefined>();
  const [searchScanned, setSearchScanned] = useState(0);

  const [selected, setSelected] = useState<
    { readonly scope: "project" | "user"; readonly path: string } | undefined
  >();
  const [doc, setDoc] = useState<OpenDocument | undefined>();
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | undefined>();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | undefined>();
  const [saveProblem, setSaveProblem] = useState<string | undefined>();
  const [externalChanged, setExternalChanged] = useState(false);
  const [newDoc, setNewDoc] = useState(false);
  const [newPath, setNewPath] = useState("");

  const [discovery, setDiscovery] = useState<
    KnowledgeDiscoveryProgressView | undefined
  >();
  const [discoveryActive, setDiscoveryActive] = useState(false);
  const [, setTick] = useState(0);
  const progressAtRef = useRef(Date.now());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"full" | "refresh" | "targeted">(
    "full",
  );
  const [dialogTarget, setDialogTarget] = useState("");

  const listRequestRef = useRef("");
  const searchRequestRef = useRef("");
  const readRequestRef = useRef("");
  const saveRequestRef = useRef("");
  const statusRequestRef = useRef("");
  const dirtyRef = useRef(dirty);
  const editingRef = useRef(editing);
  const selectedRef = useRef(selected);
  const scopeRef = useRef(scope);
  const newDocRef = useRef(newDoc);
  const draftRef = useRef(draft);
  dirtyRef.current = dirty;
  editingRef.current = editing;
  selectedRef.current = selected;
  scopeRef.current = scope;
  newDocRef.current = newDoc;
  draftRef.current = draft;

  const types = useMemo(() => {
    const set = new Set<string>();
    for (const entry of entries)
      if (entry.type !== undefined) set.add(entry.type);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [entries]);

  const preferredMode: "full" | "refresh" =
    defaultModePref === "full"
      ? "full"
      : defaultModePref === "refresh"
        ? "refresh"
        : scope === "project" && entries.length > 0
          ? "refresh"
          : "full";

  function confirmDiscard(): boolean {
    if (!dirtyRef.current) return true;
    return window.confirm("Discard unsaved changes to this knowledge document?");
  }

  function requestList(showRefreshing: boolean): void {
    const requestId = crypto.randomUUID();
    listRequestRef.current = requestId;
    setListLoading(true);
    if (showRefreshing) setRefreshing(true);
    setListError(undefined);
    send({ type: "knowledge.list", requestId, scope: scopeRef.current });
  }

  function requestSearch(trimmed: string, type: string): void {
    const requestId = crypto.randomUUID();
    searchRequestRef.current = requestId;
    setSearchLoading(true);
    setSearchError(undefined);
    send({
      type: "knowledge.search",
      requestId,
      scope: scopeRef.current,
      query: trimmed,
      ...(type === "" ? {} : { conceptType: type }),
    });
  }

  function loadDocument(
    target: { readonly scope: "project" | "user"; readonly path: string },
    interactive: boolean,
  ): void {
    if (interactive && !confirmDiscard()) return;
    const requestId = crypto.randomUUID();
    readRequestRef.current = requestId;
    setSelected(target);
    setDocLoading(true);
    setDocError(undefined);
    if (interactive) {
      setNewDoc(false);
      setEditing(false);
      setDraft("");
      setDirty(false);
      setExternalChanged(false);
      setSaveNotice(undefined);
      setSaveProblem(undefined);
    }
    send({
      type: "knowledge.read",
      requestId,
      scope: target.scope,
      path: target.path,
    });
  }

  function changeScope(next: "project" | "user"): void {
    if (next === scope) return;
    if (!confirmDiscard()) return;
    scopeTouchedRef.current = true;
    setScope(next);
    setSelected(undefined);
    setDoc(undefined);
    setEditing(false);
    setDraft("");
    setDirty(false);
    setNewDoc(false);
    setDocError(undefined);
    setSaveNotice(undefined);
    setSaveProblem(undefined);
    setQuery("");
    setHits([]);
    setTypeFilter("");
    setExternalChanged(false);
  }

  function startNewDocument(): void {
    if (!confirmDiscard()) return;
    setNewDoc(true);
    setNewPath("");
    setSelected(undefined);
    setDoc(undefined);
    setDocError(undefined);
    setDraft(STARTER_TEMPLATE);
    setDirty(true);
    setEditing(true);
    setSaveNotice(undefined);
    setSaveProblem(undefined);
    setExternalChanged(false);
  }

  function discardChanges(): void {
    if (newDoc) {
      if (!window.confirm("Discard this new document?")) return;
      setNewDoc(false);
      setNewPath("");
      setDraft("");
      setDirty(false);
      setEditing(false);
      setSaveProblem(undefined);
      return;
    }
    if (doc === undefined) return;
    setDraft(doc.content);
    setDirty(false);
    setSaveProblem(undefined);
  }

  function saveDocument(): void {
    const docScope = newDoc ? scope : (doc?.scope ?? scope);
    const path = newDoc ? newPath.trim() : (doc?.path ?? selected?.path ?? "");
    if (path === "") {
      setSaveProblem(
        "Enter a filename ending in .md, for example: file-upload-rules.md",
      );
      return;
    }
    if (draft.trim() === "") {
      setSaveProblem("The document cannot be empty.");
      return;
    }
    const requestId = crypto.randomUUID();
    saveRequestRef.current = requestId;
    setSaving(true);
    setSaveNotice(undefined);
    setSaveProblem(undefined);
    send({
      type: "knowledge.save",
      requestId,
      scope: docScope,
      path,
      content: draftRef.current,
      ...(newDoc || doc?.revision === undefined
        ? {}
        : { expectedRevision: doc.revision }),
    });
  }

  function openDiscoveryDialog(mode?: "full" | "refresh" | "targeted"): void {
    setDialogMode(mode ?? preferredMode);
    setDialogTarget("");
    setDialogOpen(true);
  }

  function startDiscovery(): void {
    if (dialogMode === "targeted" && dialogTarget.trim() === "") return;
    const requestId = crypto.randomUUID();
    send({
      type: "knowledge.discovery.start",
      requestId,
      mode: dialogMode,
      ...(dialogMode === "targeted" ? { target: dialogTarget.trim() } : {}),
    });
    setDialogOpen(false);
  }

  function cancelDiscovery(): void {
    send({ type: "knowledge.discovery.cancel" });
  }

  // List and search follow the active scope, query and type filter.
  useEffect(() => {
    if (!config.ready) return;
    const trimmed = query.trim();
    if (trimmed === "") {
      setHits([]);
      setSearchError(undefined);
      setSearchLoading(false);
      requestList(false);
      return;
    }
    const timer = setTimeout(() => requestSearch(trimmed, typeFilter), 250);
    return () => clearTimeout(timer);
  }, [config.ready, scope, query, typeFilter]);

  // Rehydrate an active or last discovery run when this view opens.
  useEffect(() => {
    if (!config.ready) return;
    const requestId = crypto.randomUUID();
    statusRequestRef.current = requestId;
    send({ type: "knowledge.discovery.status", requestId });
  }, [config.ready]);

  // Keep elapsed time moving while a discovery run is active.
  useEffect(() => {
    if (!discoveryActive) return;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [discoveryActive]);

  useEffect(() => {
    const handle = (event: RuntimeEvent): void => {
      switch (event.type) {
        case "knowledge.list.result": {
          if (event.requestId !== listRequestRef.current) return;
          setListLoading(false);
          setRefreshing(false);
          setListAvailable(event.available);
          setListTotal(event.total);
          setListTruncated(event.truncated);
          if (event.ok) {
            setEntries(event.entries);
            setListError(undefined);
          } else {
            setEntries([]);
            setListError(
              event.message ??
                `Knowledge is unavailable (${event.reason ?? "error"}).`,
            );
          }
          return;
        }
        case "knowledge.search.result": {
          if (event.requestId !== searchRequestRef.current) return;
          setSearchLoading(false);
          if (event.ok) {
            setHits(event.hits);
            setSearchScanned(event.scanned);
            setSearchError(undefined);
          } else {
            setHits([]);
            setSearchError(event.message ?? "Knowledge search failed.");
          }
          return;
        }
        case "knowledge.read.result": {
          if (event.requestId !== readRequestRef.current) return;
          setDocLoading(false);
          if (!event.ok || event.content === undefined) {
            setDoc(undefined);
            setDocError(
              event.message ?? "That knowledge file could not be read.",
            );
            return;
          }
          const opened: OpenDocument = {
            scope: event.scope,
            path: event.path,
            content: event.content,
            tags: event.tags,
            bytes: event.bytes,
            hasFrontmatter: event.hasFrontmatter,
            ...(event.revision === undefined
              ? {}
              : { revision: event.revision }),
            ...(event.conceptType === undefined
              ? {}
              : { conceptType: event.conceptType }),
            ...(event.title === undefined ? {} : { title: event.title }),
            ...(event.description === undefined
              ? {}
              : { description: event.description }),
          };
          setDoc(opened);
          setSelected({ scope: event.scope, path: event.path });
          setDocError(undefined);
          setDraft(event.content);
          setDirty(false);
          setExternalChanged(false);
          return;
        }
        case "knowledge.save.result": {
          if (event.requestId !== saveRequestRef.current) return;
          setSaving(false);
          if (!event.ok) {
            setSaveProblem(saveErrorText(event.reason, event.message));
            return;
          }
          setSaveProblem(undefined);
          setDirty(false);
          setExternalChanged(false);
          const outcome = event.outcome ?? "no-op";
          setSaveNotice(
            outcome === "created"
              ? "Created."
              : outcome === "updated"
                ? "Saved."
                : "No changes to save.",
          );
          const savedPath = event.path ?? selectedRef.current?.path ?? "";
          const savedScope = event.scope;
          if (newDocRef.current) {
            setNewDoc(false);
            setSelected({ scope: savedScope, path: savedPath });
            setDoc({
              scope: savedScope,
              path: savedPath,
              content: draftRef.current,
              tags: [],
              bytes: draftRef.current.length,
              hasFrontmatter: true,
              ...(event.revision === undefined
                ? {}
                : { revision: event.revision }),
            });
            setEditing(true);
          } else {
            setDoc((current) =>
              current === undefined
                ? current
                : {
                    ...current,
                    ...(event.revision === undefined
                      ? {}
                      : { revision: event.revision }),
                    path: savedPath,
                  },
            );
          }
          requestList(false);
          return;
        }
        case "knowledge.discovery.state": {
          progressAtRef.current = Date.now();
          setDiscovery(event.progress);
          setDiscoveryActive(event.active);
          if (!event.active) requestList(false);
          return;
        }
        case "knowledge.discovery.status.result": {
          if (event.requestId !== statusRequestRef.current) return;
          progressAtRef.current = Date.now();
          setDiscovery(event.progress);
          setDiscoveryActive(event.active);
          return;
        }
        case "knowledge.changed": {
          if (event.scope !== "both" && event.scope !== scopeRef.current)
            return;
          if (editingRef.current || dirtyRef.current) {
            setExternalChanged(true);
            return;
          }
          requestList(false);
          const current = selectedRef.current;
          if (current !== undefined) loadDocument(current, false);
          return;
        }
        default:
          return;
      }
    };
    return subscribe(handle);
  }, [config.ready, scope]);

  const trimmedQuery = query.trim();
  const searching = trimmedQuery !== "";

  function renderList(): ReactElement {
    if (!config.ready)
      return (
        <p className="field-hint">
          Knowledge becomes available after publisher configuration is ready.
        </p>
      );
    return (
      <div className="knowledge-list-pane">
        <div className="knowledge-toolbar">
          <label className="history-search">
            <span className="sr-only">Search knowledge</span>
            <input
              type="search"
              aria-label="Search knowledge"
              placeholder="Search knowledge…"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          {types.length > 0 && (
            <select
              aria-label="Filter by type"
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.currentTarget.value)}
            >
              <option value="">All types</option>
              {types.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="secondary-button"
            disabled={refreshing}
            title="Reload the list from disk without calling a model"
            onClick={() => requestList(true)}
          >
            {refreshing ? "Refreshing…" : "Refresh list"}
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={startNewDocument}
          >
            New document
          </button>
        </div>

        {!listAvailable && listError === undefined && !searching && (
          <p className="field-hint" role="status">
            {scope === "project"
              ? "Open a trusted project folder to use project knowledge."
              : "User knowledge is unavailable."}
          </p>
        )}

        {searching ? (
          <div className="knowledge-results" aria-live="polite">
            {searchLoading && <p className="field-hint">Searching…</p>}
            {searchError !== undefined && (
              <p className="field-error" role="alert">
                {searchError}
              </p>
            )}
            {!searchLoading &&
              searchError === undefined &&
              hits.length === 0 && (
                <p className="field-hint">
                  No {scope} knowledge matched “{trimmedQuery}”.
                </p>
              )}
            {!searchLoading && hits.length > 0 && (
              <p className="field-hint">
                {hits.length} result{hits.length === 1 ? "" : "s"} from{" "}
                {searchScanned} scanned file{searchScanned === 1 ? "" : "s"}.
              </p>
            )}
            {hits.map((hit) => (
              <button
                key={hit.path}
                type="button"
                className="knowledge-item"
                onClick={() =>
                  loadDocument({ scope: hit.scope, path: hit.path }, true)
                }
              >
                <span className="knowledge-item-title">
                  {hit.title ?? hit.path}
                </span>
                <span className="knowledge-item-meta">
                  {hit.type ?? "Markdown"} · {hit.path}
                  {hit.matchedIn.length > 0
                    ? ` · matched in ${hit.matchedIn.join(", ")}`
                    : ""}
                </span>
                {hit.snippet !== "" && (
                  <span className="knowledge-item-snippet">{hit.snippet}</span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <>
            {listLoading && entries.length === 0 && (
              <p className="field-hint">Loading knowledge…</p>
            )}
            {listError !== undefined && (
              <p className="field-error" role="alert">
                {listError}
              </p>
            )}
            {!listLoading &&
              listError === undefined &&
              entries.length === 0 &&
              listAvailable && (
                <div className="knowledge-empty">
                  <p className="field-hint">
                    {scope === "project"
                      ? "No project knowledge yet. Build Project Knowledge to analyze this project, or create a note."
                      : "No user knowledge yet. Create a note for reusable guidance and preferences."}
                  </p>
                </div>
              )}
            {entries.length > 0 && (
              <div className="knowledge-entries" role="list">
                {entries.map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    role="listitem"
                    className={
                      selected?.path === entry.path &&
                      selected.scope === entry.scope
                        ? "knowledge-item active"
                        : "knowledge-item"
                    }
                    onClick={() =>
                      loadDocument(
                        { scope: entry.scope, path: entry.path },
                        true,
                      )
                    }
                  >
                    <span className="knowledge-item-title">
                      {entry.title ?? entry.path}
                    </span>
                    <span className="knowledge-item-meta">
                      {entry.plainMarkdown
                        ? "Plain Markdown"
                        : (entry.type ?? "Knowledge")}{" "}
                      · {entry.path}
                      {entry.modifiedAt === undefined
                        ? ""
                        : ` · ${new Date(entry.modifiedAt).toLocaleDateString()}`}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {(listTruncated || listTotal > entries.length) && (
              <p className="field-hint">
                Showing {entries.length} of {listTotal} files. Search to narrow
                the list.
              </p>
            )}
          </>
        )}
      </div>
    );
  }

  function renderReader(): ReactElement {
    if (newDoc) {
      return (
        <section
          className="knowledge-reader"
          aria-label="New knowledge document"
        >
          <div className="knowledge-reader-head">
            <button
              type="button"
              className="text-button"
              onClick={() => {
                if (confirmDiscard()) {
                  setNewDoc(false);
                  setDraft("");
                  setDirty(false);
                  setEditing(false);
                }
              }}
            >
              ← Back to list
            </button>
            <strong>
              New document ({scope === "project" ? "Project" : "User"})
            </strong>
          </div>
          <label className="knowledge-path-field">
            Filename
            <input
              type="text"
              value={newPath}
              maxLength={1024}
              placeholder="file-upload-rules.md"
              onChange={(event) => {
                setNewPath(event.currentTarget.value);
                setDirty(true);
              }}
            />
          </label>
          <div className="knowledge-reader-actions">
            <button
              type="button"
              className="knowledge-primary"
              disabled={saving || newPath.trim() === ""}
              onClick={saveDocument}
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={discardChanges}
            >
              Discard
            </button>
          </div>
          {saveProblem !== undefined && (
            <p className="field-error" role="alert">
              {saveProblem}
            </p>
          )}
          {saveNotice !== undefined && (
            <p className="field-hint" role="status">
              {saveNotice}
            </p>
          )}
          <KnowledgeEditor
            value={draft}
            ariaLabel="New knowledge document Markdown"
            onChange={(value) => {
              setDraft(value);
              setDirty(true);
            }}
          />
        </section>
      );
    }
    if (docLoading && doc === undefined) {
      return (
        <section className="knowledge-reader" aria-label="Knowledge document">
          <p className="field-hint">Loading document…</p>
        </section>
      );
    }
    if (docError !== undefined) {
      return (
        <section className="knowledge-reader" aria-label="Knowledge document">
          <div className="knowledge-reader-head">
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setDocError(undefined);
                setSelected(undefined);
              }}
            >
              ← Back to list
            </button>
          </div>
          <p className="field-error" role="alert">
            {docError}
          </p>
          {selected !== undefined && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => loadDocument(selected, true)}
            >
              Retry read
            </button>
          )}
        </section>
      );
    }
    if (doc === undefined) {
      return (
        <section
          className="knowledge-reader knowledge-reader-empty"
          aria-label="Knowledge document"
        >
          <p className="field-hint">
            Select a note to preview or edit it. Opening and editing Markdown
            never calls a model.
          </p>
        </section>
      );
    }
    return (
      <section className="knowledge-reader" aria-label="Knowledge document">
        <div className="knowledge-reader-head">
          {!full && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                if (!confirmDiscard()) return;
                setSelected(undefined);
                setDoc(undefined);
                setEditing(false);
                setDraft("");
                setDirty(false);
                setSaveNotice(undefined);
                setSaveProblem(undefined);
                setExternalChanged(false);
              }}
            >
              ← Back to list
            </button>
          )}
          <div className="knowledge-reader-title">
            <strong>{doc.title ?? doc.path}</strong>
          </div>
        </div>
        <p className="knowledge-item-meta">
          {doc.conceptType ?? "Markdown"} ·{" "}
          {doc.scope === "project" ? "Project" : "User"} · {doc.path}
          {doc.description === undefined ? "" : ` — ${doc.description}`}
        </p>
        {doc.tags.length > 0 && (
          <div className="knowledge-tags" aria-label="Tags">
            {doc.tags.map((tag) => (
              <span key={tag} className="knowledge-tag">
                {tag}
              </span>
            ))}
          </div>
        )}
        <div className="knowledge-reader-actions">
          <button
            type="button"
            className={editing ? "secondary-button" : "knowledge-primary"}
            onClick={() => setEditing(false)}
          >
            Preview
          </button>
          <button
            type="button"
            className={editing ? "knowledge-primary" : "secondary-button"}
            onClick={() => setEditing(true)}
          >
            Edit Markdown
          </button>
          <button
            type="button"
            className="knowledge-primary"
            disabled={saving || !dirty}
            onClick={saveDocument}
          >
            {saving ? "Saving…" : "Save"}
          </button>
          {dirty && (
            <button
              type="button"
              className="secondary-button"
              onClick={discardChanges}
            >
              Discard changes
            </button>
          )}
          <button
            type="button"
            className="secondary-button"
            title="Open the Markdown file in the VS Code editor"
            onClick={() =>
              send({
                type: "knowledge.openFile",
                scope: doc.scope,
                path: doc.path,
              })
            }
          >
            Open file
          </button>
        </div>
        {externalChanged && (
          <div className="notice-banner" role="status">
            <span>
              This file changed on disk or was updated by another run. Your
              unsaved edits are kept.
            </span>
            <button
              type="button"
              className="text-button"
              onClick={() =>
                loadDocument({ scope: doc.scope, path: doc.path }, true)
              }
            >
              Reload
            </button>
          </div>
        )}
        {saveProblem !== undefined && (
          <p className="field-error" role="alert">
            {saveProblem}
          </p>
        )}
        {saveNotice !== undefined && (
          <p className="field-hint" role="status">
            {saveNotice}
          </p>
        )}
        {editing ? (
          <KnowledgeEditor
            value={draft}
            ariaLabel={`Edit ${doc.path} Markdown`}
            onChange={(value) => {
              setDraft(value);
              setDirty(true);
            }}
          />
        ) : (
          <KnowledgePreview
            content={doc.content}
            onOpenNote={(link) =>
              loadDocument({ scope: doc.scope, path: link }, true)
            }
          />
        )}
      </section>
    );
  }

  function renderDiscovery(): ReactElement | null {
    if (!showProgress || discovery === undefined) return null;
    const active = discoveryActive;
    const elapsed =
      discovery.elapsedMs +
      (active ? Math.max(0, Date.now() - progressAtRef.current) : 0);
    const canResume =
      !active &&
      (discovery.state === "partial" ||
        discovery.state === "cancelled" ||
        discovery.state === "failed");
    return (
      <section
        className="knowledge-progress"
        aria-label="Discovery progress"
        aria-live="polite"
      >
        <div className="knowledge-progress-head">
          <strong>
            {STATE_LABELS[discovery.state] ?? discovery.state}
            {" · "}
            {MODE_LABELS[discovery.mode] ?? discovery.mode}
          </strong>
          {active && (
            <button
              type="button"
              className="text-button danger"
              onClick={cancelDiscovery}
            >
              Cancel
            </button>
          )}
          {canResume && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => openDiscoveryDialog()}
            >
              Run again
            </button>
          )}
        </div>
        {active && (
          <div
            className="knowledge-progress-bar"
            role="progressbar"
            aria-label="Project knowledge discovery in progress"
          >
            <span />
          </div>
        )}
        <p className="field-hint">
          Stage: {STAGE_LABELS[discovery.stage] ?? discovery.stage}
          {discovery.currentTopic === undefined
            ? ""
            : ` · ${discovery.currentTopic}`}
        </p>
        <p className="field-hint">
          Examined {discovery.examinedFiles} file
          {discovery.examinedFiles === 1 ? "" : "s"} · Created{" "}
          {discovery.created} · Updated {discovery.updated} · Unchanged{" "}
          {discovery.unchanged} · Failed {discovery.failed} ·{" "}
          {elapsedLabel(elapsed)}
        </p>
        {discovery.message !== undefined && (
          <p className="field-hint">{discovery.message}</p>
        )}
        {active && (
          <p className="field-hint">
            This uses your configured model and can be cancelled at any time.
            Progress resumes by running sync or targeted discovery again.
          </p>
        )}
      </section>
    );
  }

  const showReader =
    newDoc || doc !== undefined || docLoading || docError !== undefined;

  return (
    <section
      className={full ? "knowledge-panel knowledge-full" : "knowledge-panel"}
      aria-labelledby="knowledge-title"
    >
      <div className="knowledge-head">
        <div>
          <p className="eyebrow">Project knowledge</p>
          <h1 id="knowledge-title">Knowledge</h1>
        </div>
        <div className="knowledge-head-actions">
          <div
            className="knowledge-scopes"
            role="group"
            aria-label="Knowledge scope"
          >
            <button
              type="button"
              className={
                scope === "project" ? "nav-button active" : "nav-button"
              }
              aria-pressed={scope === "project"}
              onClick={() => changeScope("project")}
            >
              Project
            </button>
            <button
              type="button"
              className={scope === "user" ? "nav-button active" : "nav-button"}
              aria-pressed={scope === "user"}
              onClick={() => changeScope("user")}
            >
              User
            </button>
          </div>
          {!full && showFullView && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => send({ type: "knowledge.fullView" })}
            >
              Open full view
            </button>
          )}
        </div>
      </div>

      {renderDiscovery()}

      {scope === "project" ? (
        <div className="knowledge-discovery-row">
          <button
            type="button"
            className="knowledge-primary"
            disabled={!config.ready || !discoveryEnabled || discoveryActive}
            title={
              discoveryActive
                ? "A discovery run is already in progress"
                : "Analyze the active project with the configured model and save project notes"
            }
            onClick={() => openDiscoveryDialog()}
          >
            {preferredMode === "refresh"
              ? "Sync Project Knowledge"
              : "Build Project Knowledge"}
          </button>
          {!discoveryEnabled && (
            <span className="field-hint">
              Project knowledge discovery is turned off in Config › Knowledge.
            </span>
          )}
        </div>
      ) : (
        <p className="field-hint">
          Discovery analyzes the active project and writes only to Project
          scope.
        </p>
      )}

      {dialogOpen && (
        <div
          className="knowledge-dialog"
          role="dialog"
          aria-labelledby="knowledge-dialog-title"
        >
          <h2 id="knowledge-dialog-title">Run project knowledge discovery</h2>
          <p className="field-hint">
            This runs an agent task in a separate history session with your
            configured model
            {config.providerId === undefined || config.modelId === undefined
              ? ""
              : ` (${config.providerId} / ${config.modelId})`}
            . It uses model tokens and time; you can cancel it while it runs.
            Notes are saved only to the active project&apos;s knowledge scope,
            and application source is never modified.
          </p>
          <label>
            Mode
            <select
              value={dialogMode}
              onChange={(event) =>
                setDialogMode(
                  event.currentTarget.value as "full" | "refresh" | "targeted",
                )
              }
            >
              <option value="full">
                Full discovery — build or review the whole project
              </option>
              <option value="refresh">
                Refresh (sync) — update existing notes from current code
              </option>
              <option value="targeted">
                Targeted — focus on one topic, feature or module
              </option>
            </select>
          </label>
          {dialogMode === "targeted" && (
            <label>
              Topic, feature or module
              <input
                type="text"
                maxLength={200}
                value={dialogTarget}
                placeholder="e.g. file validation"
                onChange={(event) => setDialogTarget(event.currentTarget.value)}
              />
            </label>
          )}
          <div className="knowledge-dialog-actions">
            <button
              type="button"
              className="knowledge-primary"
              disabled={
                !config.ready ||
                (dialogMode === "targeted" && dialogTarget.trim() === "")
              }
              onClick={startDiscovery}
            >
              Start discovery
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setDialogOpen(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {full ? (
        <div className="knowledge-layout">
          <div className="knowledge-list-column">{renderList()}</div>
          <div className="knowledge-reader-column">{renderReader()}</div>
        </div>
      ) : showReader ? (
        renderReader()
      ) : (
        renderList()
      )}
    </section>
  );
}
