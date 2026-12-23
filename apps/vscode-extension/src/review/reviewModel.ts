import {
  diffLines,
  toHunks,
  type FileHunk,
} from "@nexa-commons/sdk/transactions";
import {
  MAX_REVIEW_HUNK_LINES,
  MAX_REVIEW_HUNKS,
  MAX_REVIEW_LINE_CHARS,
  type ReviewDiffLine,
  type ReviewFile,
} from "@nexa-harness/runtime";

export type ReviewFileKind = "create" | "modify" | "delete";
export type HunkDecision = "pending" | "kept" | "undone";

export interface StagedHunk {
  readonly hunk: FileHunk;
  readonly decision: HunkDecision;
}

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
  return [
    {
      id: "h1",
      beforeStart: 0,
      beforeEnd: original.length,
      afterStart: 0,
      afterEnd: staged.length,
      beforeText: original,
      afterText: staged,
      beforeStartLine: 1,
      beforeLineCount: countLines(original),
      afterStartLine: 1,
      afterLineCount: countLines(staged),
      additions: countLines(staged),
      deletions: countLines(original),
    },
  ];
}

export function countLines(text: string): number {
  if (text === "") return 0;
  return text.endsWith("\n")
    ? text.split("\n").length - 1
    : text.split("\n").length;
}

/**
 * Marks `undone` hunks and shifts later ones by what was reverted, so the next
 * undo in the same file uses offsets that match the file as it now is.
 */
export function rebaseAfterUndo(
  hunks: readonly StagedHunk[],
  undone: ReadonlySet<string>,
): StagedHunk[] {
  const reverted = hunks
    .filter(
      (entry) => undone.has(entry.hunk.id) && entry.decision === "pending",
    )
    .map((entry) => entry.hunk);
  return hunks.map((entry) => {
    if (undone.has(entry.hunk.id) && entry.decision === "pending")
      return { ...entry, decision: "undone" };
    let charShift = 0;
    let lineShift = 0;
    for (const hunk of reverted) {
      if (hunk.afterEnd > entry.hunk.afterStart) continue;
      charShift += hunk.beforeText.length - hunk.afterText.length;
      lineShift += hunk.beforeLineCount - hunk.afterLineCount;
    }
    if (charShift === 0 && lineShift === 0) return entry;
    return {
      ...entry,
      hunk: {
        ...entry.hunk,
        afterStart: entry.hunk.afterStart + charShift,
        afterEnd: entry.hunk.afterEnd + charShift,
        afterStartLine: entry.hunk.afterStartLine + lineShift,
      },
    };
  });
}

export function pendingHunks(file: StagedFile): readonly StagedHunk[] {
  return file.hunks.filter((entry) => entry.decision === "pending");
}

export function isDecided(file: StagedFile): boolean {
  return pendingHunks(file).length === 0;
}

/** Normalizes a model- or UI-supplied relative path for lookup (Windows paths are case-insensitive). */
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
