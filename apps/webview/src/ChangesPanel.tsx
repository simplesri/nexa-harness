import { createContext, useContext, useState } from "react";
import type {
  CommandChange,
  ReviewFile,
  ReviewHunk,
  ReviewRootInfo,
  ReviewState,
} from "@nexa-harness/runtime/protocol";
import { send } from "./bridge.js";

type ReviewView = ReviewState["view"];

/** Normalized paths of files awaiting review, so tool rows can offer "Review". */
export const ReviewPathsContext = createContext<ReadonlySet<string>>(new Set());

export function reviewPathKey(path: string): string {
  return path
    .trim()
    .replace(/\\/gu, "/")
    .replace(/^(?:\.\/)+/u, "")
    .toLowerCase();
}

export function reviewPaths(state: ReviewState | undefined): Set<string> {
  return new Set((state?.files ?? []).map((file) => reviewPathKey(file.path)));
}

export function pendingCount(state: ReviewState | undefined): number {
  return (state?.files ?? []).reduce(
    (total, file) =>
      total + file.hunks.filter((hunk) => hunk.decision === "pending").length,
    0,
  );
}

export function useReviewPaths(): ReadonlySet<string> {
  return useContext(ReviewPathsContext);
}

const KIND_MARKS: Readonly<Record<ReviewFile["kind"], string>> = {
  create: "A",
  modify: "M",
  delete: "D",
};
const KIND_LABELS: Readonly<Record<ReviewFile["kind"], string>> = {
  create: "Created",
  modify: "Modified",
  delete: "Deleted",
};

/**
 * Agent file changes awaiting a decision. The host owns the review; this view
 * only renders its state and sends decisions, which the host validates.
 */
export function ChangesPanel({
  state,
}: {
  readonly state: ReviewState | undefined;
}) {
  const files = state?.files ?? [];
  const pending = pendingCount(state);
  const view: ReviewView = state?.view ?? "inline";

  if (state !== undefined && !state.available)
    return (
      <section className="changes-panel" aria-label="Agent changes">
        <p className="field-hint">
          Change review needs a trusted project folder.
        </p>
      </section>
    );

  return (
    <section className="changes-panel" aria-label="Agent changes">
      <div className="changes-toolbar">
        <span className="changes-summary" role="status">
          {pending === 0
            ? (state?.commandChanges?.length ?? 0) > 0
              ? "No agent edits are awaiting review."
              : "No agent changes are awaiting review."
            : `${pending} change${pending === 1 ? "" : "s"} in ${files.length} file${files.length === 1 ? "" : "s"}`}
        </span>
        <div className="changes-actions">
          <button
            type="button"
            className="icon-text-button"
            disabled={pending === 0}
            title="Previous change (Shift+Alt+F5)"
            onClick={() =>
              send({ type: "review.navigate", direction: "previous" })
            }
          >
            ↑ Prev
          </button>
          <button
            type="button"
            className="icon-text-button"
            disabled={pending === 0}
            title="Next change (Alt+F5)"
            onClick={() => send({ type: "review.navigate", direction: "next" })}
          >
            ↓ Next
          </button>
          <button
            type="button"
            className="approve-button"
            disabled={pending === 0}
            onClick={() => send({ type: "review.decideAll", decision: "keep" })}
          >
            Keep all
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={pending === 0}
            onClick={() => send({ type: "review.decideAll", decision: "undo" })}
          >
            Undo all
          </button>
        </div>
      </div>
      <div
        className="changes-view-toggle"
        role="radiogroup"
        aria-label="Editor view"
      >
        <span className="field-hint">Open in editor as</span>
        {(["inline", "side-by-side"] as const).map((option) => (
          <label key={option} className="changes-view-option">
            <input
              type="radio"
              name="review-view"
              checked={view === option}
              onChange={() =>
                send({ type: "review.view.select", view: option })
              }
            />
            {option === "inline" ? "Inline" : "Side by side"}
          </label>
        ))}
      </div>
      {state?.mode === "auto-keep" && (
        <p className="field-hint" role="note">
          Review is off: agent changes are kept as soon as they are written. Set{" "}
          <code>agent.review.mode</code> to <code>review</code> in your
          configuration to review them.
        </p>
      )}
      {state?.outcome?.message && (
        <p
          className={
            state.outcome.status === "conflict"
              ? "changes-outcome conflict"
              : "changes-outcome"
          }
          role="alert"
        >
          {state.outcome.message}
        </p>
      )}
      <ul className="changes-files">
        {files.map((file) => (
          <ChangedFile
            key={file.path}
            file={file}
            view={view}
            cursor={
              state?.cursor &&
              reviewPathKey(state.cursor.path) === reviewPathKey(file.path)
                ? state.cursor.hunkId
                : undefined
            }
          />
        ))}
      </ul>
      <CommandChanges changes={state?.commandChanges ?? []} />
      <ReviewRoots roots={state?.roots ?? []} />
    </section>
  );
}

const COMMAND_KIND_MARKS: Readonly<Record<CommandChange["kind"], string>> = {
  ...KIND_MARKS,
  rename: "R",
};
const COMMAND_KIND_LABELS: Readonly<Record<CommandChange["kind"], string>> = {
  ...KIND_LABELS,
  rename: "Renamed",
};

/** Files agent commands changed, observed through git in each reviewed folder. */
function CommandChanges({
  changes,
}: {
  readonly changes: readonly CommandChange[];
}) {
  if (changes.length === 0) return null;
  const multiRoot = new Set(changes.map(({ root }) => root)).size > 1;
  return (
    <section className="changes-commands" aria-label="Changes made by commands">
      <h3 className="changes-section-title">
        Changed by commands ({changes.length})
      </h3>
      <p className="field-hint">
        Undo restores the file from its last commit, so it also discards any
        edit that was not committed before the command ran.
      </p>
      <ul className="changes-files">
        {changes.map((change) => (
          <li
            key={`${change.root}\u0000${change.path}`}
            className={`changes-file kind-${change.kind === "rename" ? "modify" : change.kind}`}
          >
            <div className="changes-file-header">
              <span
                className={`changes-kind kind-${change.kind}`}
                title={COMMAND_KIND_LABELS[change.kind]}
                aria-label={COMMAND_KIND_LABELS[change.kind]}
              >
                {COMMAND_KIND_MARKS[change.kind]}
              </span>
              <button
                type="button"
                className="changes-path"
                title={`Open ${change.path}`}
                disabled={change.kind === "delete"}
                onClick={() =>
                  send({
                    type: "review.command.open",
                    root: change.root,
                    path: change.path,
                  })
                }
              >
                {multiRoot ? `${change.root}: ` : ""}
                {change.path}
              </button>
              <span className="changes-stats">
                <span className="stat-added">+{change.additions}</span>{" "}
                <span className="stat-removed">−{change.deletions}</span>
              </span>
            </div>
            <div className="changes-file-actions">
              <button
                type="button"
                className="text-button keep-text"
                onClick={() =>
                  send({
                    type: "review.command.decide",
                    root: change.root,
                    path: change.path,
                    decision: "keep",
                  })
                }
              >
                Keep
              </button>
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  send({
                    type: "review.command.decide",
                    root: change.root,
                    path: change.path,
                    decision: "undo",
                  })
                }
              >
                Undo…
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Folders whose command changes are reviewed; adding one grants no permission. */
function ReviewRoots({ roots }: { readonly roots: readonly ReviewRootInfo[] }) {
  return (
    <section className="changes-roots" aria-label="Folders under review">
      <div className="changes-toolbar">
        <h3 className="changes-section-title">Folders under review</h3>
        <button
          type="button"
          className="icon-text-button"
          title="Also show changes agent commands make in another folder"
          onClick={() => send({ type: "review.root.add" })}
        >
          + Folder to review
        </button>
      </div>
      <ul className="changes-root-list">
        {roots.map((root) => (
          <li key={root.name} className="changes-root">
            <span>{root.name}</span>
            {root.kind === "external" ? (
              <button
                type="button"
                className="text-button"
                aria-label={`Stop reviewing ${root.name}`}
                onClick={() =>
                  send({ type: "review.root.remove", root: root.name })
                }
              >
                Remove
              </button>
            ) : (
              <span className="field-hint">workspace</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ChangedFile({
  file,
  view,
  cursor,
}: {
  readonly file: ReviewFile;
  readonly view: ReviewView;
  readonly cursor: string | undefined;
}) {
  const [expanded, setExpanded] = useState(true);
  const pending = file.hunks.filter((hunk) => hunk.decision === "pending");
  const open = (hunkId?: string, override?: ReviewView) =>
    send({
      type: "review.open",
      path: file.path,
      ...(hunkId === undefined ? {} : { hunkId }),
      ...(override === undefined ? {} : { view: override }),
    });
  return (
    <li className={`changes-file kind-${file.kind}`}>
      <div className="changes-file-header">
        <button
          type="button"
          className="changes-expand"
          aria-expanded={expanded}
          aria-label={`${expanded ? "Collapse" : "Expand"} ${file.path}`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "▾" : "▸"}
        </button>
        <span
          className={`changes-kind kind-${file.kind}`}
          title={KIND_LABELS[file.kind]}
          aria-label={KIND_LABELS[file.kind]}
        >
          {KIND_MARKS[file.kind]}
        </span>
        <button
          type="button"
          className="changes-path"
          title={`Open ${file.path}`}
          onClick={() => open(pending[0]?.id)}
        >
          {file.path}
        </button>
        <span className="changes-stats">
          <span className="stat-added">+{file.additions}</span>{" "}
          <span className="stat-removed">−{file.deletions}</span>
        </span>
      </div>
      <div className="changes-file-actions">
        <button
          type="button"
          className="text-button"
          onClick={() =>
            open(pending[0]?.id, view === "inline" ? "side-by-side" : "inline")
          }
        >
          {view === "inline" ? "Side by side" : "Inline"}
        </button>
        <button
          type="button"
          className="text-button keep-text"
          disabled={pending.length === 0}
          onClick={() =>
            send({ type: "review.decide", path: file.path, decision: "keep" })
          }
        >
          Keep file
        </button>
        <button
          type="button"
          className="text-button"
          disabled={pending.length === 0 || file.conflict !== undefined}
          onClick={() =>
            send({ type: "review.decide", path: file.path, decision: "undo" })
          }
        >
          Undo file
        </button>
      </div>
      {file.conflict !== undefined && (
        <div className="changes-conflict" role="alert">
          <span>{file.conflict}</span>
          <button
            type="button"
            className="text-button"
            onClick={() => send({ type: "review.restore", path: file.path })}
          >
            Restore original
          </button>
        </div>
      )}
      {expanded && file.binary && (
        <p className="field-hint">Binary file; open it to inspect.</p>
      )}
      {expanded && !file.binary && (
        <ol className="changes-hunks">
          {file.hunks.map((hunk, index) => (
            <Hunk
              key={hunk.id}
              path={file.path}
              hunk={hunk}
              index={index}
              total={file.hunks.length}
              current={cursor === hunk.id}
              canUndo={file.conflict === undefined}
              onOpen={() => open(hunk.id)}
            />
          ))}
        </ol>
      )}
    </li>
  );
}

function Hunk({
  path,
  hunk,
  index,
  total,
  current,
  canUndo,
  onOpen,
}: {
  readonly path: string;
  readonly hunk: ReviewHunk;
  readonly index: number;
  readonly total: number;
  readonly current: boolean;
  readonly canUndo: boolean;
  readonly onOpen: () => void;
}) {
  const decided = hunk.decision !== "pending";
  return (
    <li
      className={`changes-hunk${current ? " current" : ""}${decided ? " decided" : ""}`}
      aria-current={current ? "true" : undefined}
    >
      <div className="changes-hunk-header">
        <button type="button" className="text-button" onClick={onOpen}>
          Line {hunk.line}
        </button>
        <span className="field-hint">
          Change {index + 1} of {total} ·{" "}
          <span className="stat-added">+{hunk.additions}</span>{" "}
          <span className="stat-removed">−{hunk.deletions}</span>
        </span>
        {decided ? (
          <span className="changes-decision">
            {hunk.decision === "kept" ? "Kept" : "Undone"}
          </span>
        ) : (
          <span className="changes-hunk-actions">
            <button
              type="button"
              className="text-button keep-text"
              onClick={() =>
                send({
                  type: "review.decide",
                  path,
                  hunkId: hunk.id,
                  decision: "keep",
                })
              }
            >
              Keep
            </button>
            <button
              type="button"
              className="text-button"
              disabled={!canUndo}
              onClick={() =>
                send({
                  type: "review.decide",
                  path,
                  hunkId: hunk.id,
                  decision: "undo",
                })
              }
            >
              Undo
            </button>
          </span>
        )}
      </div>
      {hunk.lines.length > 0 && (
        <pre className="changes-diff" aria-label={`Change ${index + 1} diff`}>
          {hunk.lines.map((line, row) => (
            <div key={row} className={`diff-line diff-${line.kind}`}>
              <span className="diff-gutter" aria-hidden="true">
                {line.before ?? ""}
              </span>
              <span className="diff-gutter" aria-hidden="true">
                {line.after ?? ""}
              </span>
              <span className="diff-sign" aria-hidden="true">
                {line.kind === "added"
                  ? "+"
                  : line.kind === "removed"
                    ? "−"
                    : " "}
              </span>
              <span className="diff-text">
                <span className="visually-hidden">
                  {line.kind === "added"
                    ? "Added: "
                    : line.kind === "removed"
                      ? "Removed: "
                      : ""}
                </span>
                {line.text}
              </span>
            </div>
          ))}
        </pre>
      )}
      {hunk.truncated && (
        <p className="field-hint">
          Diff shortened here; open the file to see the full change.
        </p>
      )}
    </li>
  );
}
