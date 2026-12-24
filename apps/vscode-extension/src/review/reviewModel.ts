import {
  countTextLines,
  diffLines,
  toHunks,
  wholeFileHunk,
  type FileHunk,
  type StagedHunk,
} from "@nexa-commons/sdk/transactions";
import {
  MAX_REVIEW_HUNK_LINES,
  MAX_REVIEW_HUNKS,
  MAX_REVIEW_LINE_CHARS,
  type ReviewDiffLine,
  type ReviewFile,
} from "@nexa-harness/runtime";

export type ReviewFileKind = "create" | "modify" | "delete";
export {
  isDecided,
  pendingHunks,
  rebaseAfterUndo,
  type HunkDecision,
  type StagedHunk,
} from "@nexa-commons/sdk/transactions";
/** Reviewer line count; shared with NexaCommons as `countTextLines`. */
export const countLines = countTextLines;

/**
 * One file the agent has written, awaiting the user's decision. The original
 * is what an undo restores and is fixed for the life of the review: a second
 * agent edit to the same file still undoes to what the user had.
 */
export interface StagedFile {
  /** Project-relative path with "/" separators, as the agent reported it. */
  readonly path: string;
  readonly kind: ReviewFileKind;
  /** Exact bytes before the agent first touched the file; undefined when it did not exist. */
  readonly originalBytes: Buffer | undefined;
  /** Decoded original text; "" when absent or binary. */
  readonly original: string;
  /** Text on disk as of the last write the review made; "" for a delete. */
  readonly staged: string;
  /** SHA-256 of the bytes on disk after that write; undefined when the file is gone. */
  readonly stagedHash: string | undefined;
  readonly binary: boolean;
  readonly hunks: readonly StagedHunk[];
  readonly conflict?: string | undefined;
}

/**
 * The operation the review presents, derived from where the file started and
 * where it is now. Create-then-edit is still a create; undefined means the
 * net effect is nothing (created then deleted, or edited back).
 */
export function netKind(
  originalBytes: Buffer | undefined,
  stagedBytes: Buffer | undefined,
): ReviewFileKind | undefined {
  if (stagedBytes === undefined)
    return originalBytes === undefined ? undefined : "delete";
  if (originalBytes === undefined) return "create";
  return originalBytes.equals(stagedBytes) ? undefined : "modify";
}

/** Created and deleted files are one decision; modified files get one per hunk. */
export function buildHunks(
  kind: ReviewFileKind,
  original: string,
  staged: string,
): FileHunk[] {
  if (kind === "modify") {
    const hunks = toHunks(original, staged);
    if (hunks.length > 0 && hunks.length <= MAX_REVIEW_HUNKS) return hunks;
  }
  return [wholeFileHunk(original, staged)];
}

/**
 * Normalizes a model- or UI-supplied relative path for lookup (Windows paths
 * are case-insensitive). Distinct from the commons `reviewKey(root, path)`,
 * which this file does not import.
 */
export function reviewKey(path: string): string {
  return path
    .trim()
    .replace(/\\/gu, "/")
    .replace(/^(?:\.\/)+/u, "")
    .toLowerCase();
}

/** Bounded, UI-only projection of a staged file. */
export function toReviewFile(file: StagedFile): ReviewFile {
  let additions = 0;
  let deletions = 0;
  const hunks = file.hunks.map((entry) => {
    additions += entry.hunk.additions;
    deletions += entry.hunk.deletions;
    const rows = file.binary
      ? { lines: [], truncated: false }
      : hunkRows(file.kind, entry.hunk);
    return {
      id: entry.hunk.id,
      decision: entry.decision,
      line: Math.max(1, entry.hunk.afterStartLine),
      additions: entry.hunk.additions,
      deletions: entry.hunk.deletions,
      lines: rows.lines,
      truncated: rows.truncated,
    };
  });
  return {
    path: file.path,
    kind: file.kind,
    additions,
    deletions,
    hunks,
    ...(file.conflict === undefined ? {} : { conflict: file.conflict }),
    ...(file.binary ? { binary: true } : {}),
  };
}

function hunkRows(
  kind: ReviewFileKind,
  hunk: FileHunk,
): { readonly lines: ReviewDiffLine[]; readonly truncated: boolean } {
  const diff = diffLines(hunk.beforeText, hunk.afterText, {
    context: Number.MAX_SAFE_INTEGER,
    maxLines: MAX_REVIEW_HUNK_LINES,
  });
  const beforeOffset = kind === "create" ? 0 : hunk.beforeStartLine - 1;
  const afterOffset = kind === "delete" ? 0 : hunk.afterStartLine - 1;
  const lines = diff.lines.map((line): ReviewDiffLine => {
    const text = line.text.replace(/\r$/u, "");
    return {
      kind: line.kind,
      text:
        text.length > MAX_REVIEW_LINE_CHARS
          ? `${text.slice(0, MAX_REVIEW_LINE_CHARS - 1)}…`
          : text,
      ...(line.beforeLine === undefined
        ? {}
        : { before: line.beforeLine + beforeOffset }),
      ...(line.afterLine === undefined
        ? {}
        : { after: line.afterLine + afterOffset }),
    };
  });
  return { lines, truncated: diff.truncated };
}
