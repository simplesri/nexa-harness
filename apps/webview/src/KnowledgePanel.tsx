import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  type KnowledgeDiscoveryProgressView,
  type KnowledgeGraphEdgeView,
  type KnowledgeGraphNodeView,
  type KnowledgeListEntryView,
  type KnowledgeSearchHitView,
  type KnowledgeSourceRootState,
  type RuntimeEvent,
} from "@nexa-harness/runtime/protocol";
import { send, subscribe } from "./bridge.js";
import { KnowledgeEditor } from "./KnowledgeEditor.js";
import { KnowledgeGraph } from "./KnowledgeGraph.js";
import { KnowledgePreview } from "./KnowledgePreview.js";
import { ReasoningBlock } from "./TurnParts.js";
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

function numberPreference(
  config: ConfigurationState,
  key: string,
  fallback: number,
): number {
  const value = preferenceValue(config, key);
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US");
}

function formatDurationSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3_600) return `${Math.round(seconds / 60)}m`;
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.round((seconds % 3_600) / 60);
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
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

  const [entries, setEntries] = useState<readonly KnowledgeListEntryView[]>([]);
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
  const [dialogBudget, setDialogBudget] = useState<"knowledge" | "standard">(
    "knowledge",
  );
  const [continueSteps, setContinueSteps] = useState("50");
  const [reasoning, setReasoning] = useState("");
  const reasoningRunRef = useRef("");
  const [sourceState, setSourceState] = useState<
    KnowledgeSourceRootState | undefined
  >(undefined);
  const [viewMode, setViewMode] = useState<"list" | "graph">("list");
  const [graph, setGraph] = useState<
    | {
        readonly nodes: readonly KnowledgeGraphNodeView[];
        readonly edges: readonly KnowledgeGraphEdgeView[];
        readonly total: number;
        readonly truncated: boolean;
        readonly available: boolean;
      }
    | undefined
  >(undefined);
  const [graphLoading, setGraphLoading] = useState(false);
  const [graphError, setGraphError] = useState<string | undefined>(undefined);

  const listRequestRef = useRef("");
  const graphRequestRef = useRef("");
  const searchRequestRef = useRef("");
  const readRequestRef = useRef("");
  const saveRequestRef = useRef("");
  const statusRequestRef = useRef("");
  const sourceRootRequestRef = useRef("");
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

  const dialogBudgetLabel =
    dialogBudget === "knowledge"
      ? {
          steps: numberPreference(
            config,
            "knowledge.discoveryMaxAgentSteps",
            150,
          ),
          toolCalls: numberPreference(
            config,
            "knowledge.discoveryMaxToolCalls",
            400,
          ),
          tokens: numberPreference(
            config,
            "knowledge.discoveryMaxTurnTokens",
            12_000_000,
          ),
          seconds: numberPreference(
            config,
            "knowledge.discoveryMaxTurnSeconds",
            14_400,
          ),
        }
      : {
          steps: numberPreference(config, "budget.maxAgentSteps", 24),
          toolCalls: numberPreference(config, "budget.maxToolCalls", 60),
          tokens: numberPreference(config, "budget.maxTurnTokens", 2_000_000),
          seconds: numberPreference(config, "budget.maxTurnSeconds", 1_800),
        };

  function confirmDiscard(): boolean {
    if (!dirtyRef.current) return true;
    return window.confirm(
      "Discard unsaved changes to this knowledge document?",
    );
  }

  function requestGraph(): void {
    const requestId = crypto.randomUUID();
    graphRequestRef.current = requestId;
    setGraphLoading(true);
    setGraphError(undefined);
    send({ type: "knowledge.graph", requestId, scope: scopeRef.current });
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
      budgetMode: dialogBudget,
    });
    setDialogOpen(false);
  }

  function continueDiscovery(
    continuation:
      | { readonly extraSteps: number }
      | { readonly untilComplete: true },
  ): void {
    if (discovery === undefined) return;
    const requestId = crypto.randomUUID();
    send({
      type: "knowledge.discovery.start",
      requestId,
      mode: discovery.mode,
      continuation,
    });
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

  // Ask where the project scope currently reads from and writes to.
  useEffect(() => {
    if (!config.ready) return;
    const requestId = crypto.randomUUID();
    sourceRootRequestRef.current = requestId;
    send({ type: "knowledge.sourceRoot.status", requestId });
  }, [config.ready]);

  function selectSourceRoot(): void {
    send({
      type: "knowledge.sourceRoot.select",
      requestId: crypto.randomUUID(),
    });
  }

  function clearSourceRoot(): void {
    send({ type: "knowledge.sourceRoot.clear" });
  }

  // The graph is derived on demand from disk whenever it is shown or the scope changes.
  useEffect(() => {
    if (!config.ready || viewMode !== "graph") return;
    requestGraph();
  }, [config.ready, scope, viewMode]);

  // Keep elapsed time moving while a discovery run is active.
  useEffect(() => {
    if (!discoveryActive) return;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [discoveryActive]);

  useEffect(() => {
    const handle = (event: RuntimeEvent): void => {
      switch (event.type) {
        case "knowledge.graph.result": {
          if (event.requestId !== graphRequestRef.current) return;
          setGraphLoading(false);
          if (event.ok) {
            setGraph({
              nodes: event.nodes,
              edges: event.edges,
              total: event.total,
              truncated: event.truncated,
              available: event.available,
            });
            setGraphError(undefined);
          } else {
            setGraph(undefined);
            setGraphError(
              event.message ??
                `Knowledge graph is unavailable (${event.reason ?? "error"}).`,
            );
          }
          return;
        }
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
          if (reasoningRunRef.current !== event.progress.runId) {
            reasoningRunRef.current = event.progress.runId;
            setReasoning("");
          }
          setDiscovery(event.progress);
          setDiscoveryActive(event.active);
          if (!event.active) requestList(false);
          return;
        }
        case "knowledge.discovery.reasoning": {
          if (
            reasoningRunRef.current !== "" &&
            reasoningRunRef.current !== event.runId
          )
            return;
          reasoningRunRef.current = event.runId;
          setReasoning((previous) => (previous + event.text).slice(-8_000));
          return;
        }
        case "knowledge.discovery.status.result": {
          if (event.requestId !== statusRequestRef.current) return;
          progressAtRef.current = Date.now();
          if (
            event.progress !== undefined &&
            reasoningRunRef.current !== event.progress.runId
          ) {
            reasoningRunRef.current = event.progress.runId;
            setReasoning("");
          }
          setDiscovery(event.progress);
          setDiscoveryActive(event.active);
          return;
        }
        case "knowledge.sourceRoot.state": {
          if (
            event.requestId !== undefined &&
            event.requestId !== sourceRootRequestRef.current
          )
            return;
          setSourceState({
            available: event.available,
            isDefault: event.isDefault,
            ...(event.sourceRoot === undefined
              ? {}
              : { sourceRoot: event.sourceRoot }),
            ...(event.defaultRoot === undefined
              ? {}
              : { defaultRoot: event.defaultRoot }),
            ...(event.destinationRoot === undefined
              ? {}
              : { destinationRoot: event.destinationRoot }),
            ...(event.projectId === undefined
              ? {}
              : { projectId: event.projectId }),
            ...(event.message === undefined ? {} : { message: event.message }),
          });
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

  function renderGraphPane(): ReactElement {
    return (
      <div className="knowledge-list-pane">
        <div className="knowledge-toolbar">
          <button
            type="button"
            className="secondary-button"
            disabled={graphLoading}
            title="Re-derive the link graph from the notes on disk"
            onClick={requestGraph}
          >
            {graphLoading ? "Building�?�" : "Refresh graph"}
          </button>
        </div>
        {graphLoading && graph === undefined && (
          <p className="field-hint">Reading notes for the graph�?�</p>
        )}
        {graphError !== undefined && (
          <p className="field-error" role="alert">
            {graphError}
          </p>
        )}
        {graph !== undefined && (
          <KnowledgeGraph
            nodes={graph.nodes}
            edges={graph.edges}
            truncated={graph.truncated}
            selectedPath={doc?.path}
            onOpen={(path) =>
              loadDocument({ scope: scopeRef.current, path }, true)
            }
          />
        )}
      </div>
    );
  }

  function renderList(): ReactElement {
    if (!config.ready)
      return (
        <p className="field-hint">
          Knowledge becomes available after publisher configuration is ready.
        </p>
      );
    if (viewMode === "graph") return renderGraphPane();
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

  function renderSourceRoot(): ReactElement | null {
    if (scope !== "project") return null;
    const state = sourceState;
    const canChange =
      config.ready && state?.available === true && !discoveryActive;
    const message =
      state?.message ??
      (state !== undefined && !state.available
        ? "Open a trusted project folder to choose a knowledge source folder."
        : undefined);
    return (
      <section
        className="knowledge-source"
        aria-label="Knowledge source and destination"
      >
        <p className="knowledge-source-line">
          <span className="knowledge-source-label">Source (code base)</span>
          <code className="knowledge-source-path">
            {state?.sourceRoot ?? "No project folder open"}
          </code>
        </p>
        <p className="knowledge-source-line">
          <span className="knowledge-source-label">
            Destination (project knowledge)
          </span>
          <code className="knowledge-source-path">
            {state?.destinationRoot ?? "Not available"}
          </code>
        </p>
        <div className="knowledge-source-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={!canChange}
            title="Choose the folder whose code and documents this project's knowledge is built from"
            onClick={selectSourceRoot}
          >
            Choose source folder...
          </button>
          {state !== undefined && !state.isDefault && (
            <button
              type="button"
              className="text-button"
              disabled={discoveryActive}
              title="Reset the knowledge source to the active project folder"
              onClick={clearSourceRoot}
            >
              Use active project folder
            </button>
          )}
        </div>
        {message !== undefined && (
          <p className="field-hint" role="status">
            {message}
          </p>
        )}
        {state !== undefined && !state.isDefault && (
          <p className="field-hint">
            Project knowledge lists, searches and builds from this source
            folder and saves to its knowledge destination.
          </p>
        )}
      </section>
    );
  }

  function renderDiscovery(): ReactElement | null {
    if (!showProgress || discovery === undefined) return null;
    const active = discoveryActive;
    const cancelling = discovery.state === "cancelling";
    const elapsed =
      discovery.elapsedMs +
      (active ? Math.max(0, Date.now() - progressAtRef.current) : 0);
    const canResume =
      !active &&
      (discovery.state === "partial" ||
        discovery.state === "cancelled" ||
        discovery.state === "failed");
    const canContinue = !active && discovery.continuable === true;
    const parsedContinueSteps = Math.max(
      1,
      Math.min(1_000, Math.floor(Number(continueSteps) || 0)),
    );
    const usageParts: string[] = [];
    if (discovery.inputTokens !== undefined)
      usageParts.push(`${formatNumber(discovery.inputTokens)} in`);
    if (discovery.outputTokens !== undefined)
      usageParts.push(`${formatNumber(discovery.outputTokens)} out`);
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
          {active && !cancelling && (
            <button
              type="button"
              className="text-button danger"
              onClick={cancelDiscovery}
            >
              Stop &amp; save findings
            </button>
          )}
          {active && cancelling && (
            <button
              type="button"
              className="text-button danger"
              onClick={cancelDiscovery}
            >
              Stop saving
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
        {usageParts.length > 0 && (
          <p className="field-hint">
            Tokens used: {usageParts.join(" / ")}
            {discovery.maxTokens === undefined
              ? ""
              : ` (segment limit ${formatNumber(discovery.maxTokens)})`}
          </p>
        )}
        {(discovery.steps !== undefined ||
          discovery.maxSteps !== undefined ||
          discovery.segment !== undefined) && (
          <p className="field-hint">
            {discovery.segment === undefined
              ? ""
              : `Segment ${discovery.segment} · `}
            Steps {discovery.steps ?? 0}
            {discovery.maxSteps === undefined
              ? ""
              : ` / ${formatNumber(discovery.maxSteps)}`}{" "}
            · Tool calls {discovery.toolCalls ?? 0}
            {discovery.maxToolCalls === undefined
              ? ""
              : ` / ${formatNumber(discovery.maxToolCalls)}`}
            {discovery.budgetMode === "standard"
              ? " · Regular Agent budget"
              : " · Knowledge build budget"}
          </p>
        )}
        {discovery.message !== undefined && (
          <p className="field-hint">{discovery.message}</p>
        )}
        {reasoning !== "" && (
          <ReasoningBlock text={reasoning} streaming={active} />
        )}
        {canContinue && (
          <div className="knowledge-continue">
            <p className="field-hint">
              A local continuation checkpoint is saved with what was already
              scanned. Continue without rescanning:
            </p>
            <label className="knowledge-continue-steps">
              Extra agent steps
              <input
                type="number"
                min={1}
                max={1_000}
                value={continueSteps}
                onChange={(event) =>
                  setContinueSteps(event.currentTarget.value)
                }
              />
            </label>
            <button
              type="button"
              className="knowledge-primary"
              disabled={!Number.isFinite(parsedContinueSteps)}
              onClick={() =>
                continueDiscovery({ extraSteps: parsedContinueSteps })
              }
            >
              Continue +{formatNumber(parsedContinueSteps)} steps
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => continueDiscovery({ untilComplete: true })}
            >
              Continue until complete
            </button>
          </div>
        )}
        {active && (
          <p className="field-hint">
            This uses your configured model and the{" "}
            {discovery.budgetMode === "standard"
              ? "regular Agent budget"
              : "dedicated Knowledge build budget"}{" "}
            for this run only; regular Agent budgets are unchanged. Progress
            uses real tool results and measured tokens. Cancelling makes a short
            bounded model call to save findings already examined.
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
          <div
            className="knowledge-scopes"
            role="group"
            aria-label="Knowledge view"
          >
            <button
              type="button"
              className={viewMode === "list" ? "nav-button active" : "nav-button"}
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
            >
              List
            </button>
            <button
              type="button"
              className={viewMode === "graph" ? "nav-button active" : "nav-button"}
              aria-pressed={viewMode === "graph"}
              onClick={() => setViewMode("graph")}
            >
              Graph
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

      {renderSourceRoot()}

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
            . It uses model tokens and time; you can stop it while it runs.
            Notes are saved only to the active project&apos;s knowledge scope,
            and application source is never modified. Notes are saved as each
            topic completes; when a run stops at a limit or you stop it, a
            bounded model call saves findings from already-scanned material and
            a local continuation checkpoint.
          </p>
          <label>
            Budget for this run only
            <select
              value={dialogBudget}
              onChange={(event) =>
                setDialogBudget(
                  event.currentTarget.value as "knowledge" | "standard",
                )
              }
            >
              <option value="knowledge">
                Knowledge build (dedicated large limits)
              </option>
              <option value="standard">Regular Agent turn limits</option>
            </select>
          </label>
          <p className="field-hint">
            {dialogBudget === "knowledge"
              ? "Knowledge build limits"
              : "Regular Agent limits"}{" "}
            for this run segment: {formatNumber(dialogBudgetLabel.steps)} agent
            steps, {formatNumber(dialogBudgetLabel.toolCalls)} tool calls,{" "}
            {formatNumber(dialogBudgetLabel.tokens)} tokens,{" "}
            {formatDurationSeconds(dialogBudgetLabel.seconds)}. Dedicated
            discovery limits live in Config › Knowledge; regular Agent budgets
            are not changed.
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
