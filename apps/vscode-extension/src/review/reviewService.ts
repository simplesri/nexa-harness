import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  applySelectedHunks,
  contentHash as textHash,
  toRevertHunks,
  type CheckpointManifest,
  type CheckpointStore,
} from "@nexa-commons/sdk/transactions";
import type { ReviewDecision } from "@nexa-harness/runtime";
import type { StagedChange } from "../agentTools.js";
import type { Logger } from "../logging.js";
import {
  buildHunks,
  isDecided,
  netKind,
  pendingHunks,
  rebaseAfterUndo,
  reviewKey,
  type StagedFile,
} from "./reviewModel.js";

/** File operations the review needs; implemented by the contained AgentWorkspace. */
export interface ReviewWorkspace {
  snapshot(path: string): Promise<Buffer | undefined>;
  restore(path: string, bytes: Buffer | undefined): Promise<void>;
}

export interface DecisionOutcome {
  readonly path: string;
  readonly status: "kept" | "undone" | "conflict" | "restored";
  /** User-facing explanation; shown in the UI, never logged. */
  readonly reason?: string;
}

export interface ReviewServiceOptions {
  readonly workspace: ReviewWorkspace;
  readonly checkpoints: CheckpointStore;
  /** Where each live window records its process id, so recovery skips reviews still open elsewhere. */
  readonly ownersDirectory: string;
  readonly projectRoot: string;
  readonly logger: Logger;
  readonly onChanged: () => void;
}

class ReviewConflict extends Error {}

const BASE64_PREFIX = "b64:";

function bytesHash(bytes: Buffer | undefined): string | undefined {
  return bytes === undefined
    ? undefined
    : createHash("sha256").update(bytes).digest("hex");
}

/** Decodes UTF-8 exactly (keeping any BOM) so text and bytes round-trip; undefined for binary. */
function decode(bytes: Buffer | undefined): string | undefined {
  if (bytes === undefined) return "";
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return undefined;
  }
}

/**
 * Holds agent file changes for review after they are written, so the agent
 * can keep building and testing while the user decides. The original is
 * checkpointed durably before the first write; "keep" commits by forgetting
 * it, "undo" rolls back and verifies the bytes on disk match what was
 * expected afterwards.
 */
export class ReviewService {
  readonly #options: ReviewServiceOptions;
  readonly #files = new Map<string, StagedFile>();
  /** Distinguishes this window's checkpoints from ones a crashed window left behind. */
  readonly #ownerId = randomUUID();
  #checkpointId: string | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: ReviewServiceOptions) {
    this.#options = options;
  }

  get files(): readonly StagedFile[] {
    return [...this.#files.values()];
  }

  get ownerId(): string {
    return this.#ownerId;
  }

  file(path: string): StagedFile | undefined {
    return this.#files.get(reviewKey(path));
  }

  get pendingCount(): number {
    let count = 0;
    for (const file of this.#files.values()) count += pendingHunks(file).length;
    return count;
  }

  /**
   * Checkpoints the file's original, runs `apply`, then records what is
   * actually on disk. The checkpoint must succeed before anything is
   * written: an undo the review cannot perform is worse than no review.
   */
  track(change: StagedChange, apply: () => Promise<void>): Promise<void> {
    return this.#enqueue(async () => {
      const path = change.target.relative;
      const key = reviewKey(path);
      const prior = this.#files.get(key);
      const originalBytes = prior
        ? prior.originalBytes
        : change.kind === "create"
          ? undefined
          : (change.beforeBytes ?? Buffer.from(change.before, "utf8"));
      if (!prior) await this.#ensureCheckpoint(path, originalBytes);
      await apply();
      const stagedBytes = await this.#options.workspace.snapshot(path);
      const kind = netKind(originalBytes, stagedBytes);
      if (kind === undefined) {
        this.#files.delete(key);
        await this.#forget(path);
        this.#options.logger.log("info", "review.file.noop");
        await this.#settleCheckpoint();
        this.#options.onChanged();
        return;
      }
      const original = decode(originalBytes);
      const staged = decode(stagedBytes);
      const binary = original === undefined || staged === undefined;
      this.#files.set(key, {
        path: prior?.path ?? path,
        kind,
        originalBytes,
        original: original ?? "",
        staged: staged ?? "",
        stagedHash: bytesHash(stagedBytes),
        binary,
        hunks: buildHunks(
          binary ? (kind === "modify" ? "create" : kind) : kind,
          original ?? "",
          staged ?? "",
        ).map((hunk) => ({ hunk, decision: "pending" as const })),
      });
      this.#options.logger.log("info", "review.file.staged", {
        operation: kind,
        count: this.#files.get(key)?.hunks.length ?? 0,
      });
      this.#options.onChanged();
    });
  }

  /** Keeps or undoes specific hunks (or every pending hunk when `hunkIds` is undefined). */
  decide(
    path: string,
    hunkIds: readonly string[] | undefined,
    decision: ReviewDecision,
  ): Promise<DecisionOutcome> {
    return this.#enqueue(() => this.#decideNow(path, hunkIds, decision));
  }

  /** Decides every file independently, so one conflict never blocks the rest. */
  async decideAll(decision: ReviewDecision): Promise<DecisionOutcome[]> {
    const outcomes: DecisionOutcome[] = [];
    for (const file of this.files)
      outcomes.push(await this.decide(file.path, undefined, decision));
    return outcomes;
  }

  /**
   * Restores the original even though the file changed after the agent
   * wrote it: the explicit "discard my edits too" after a conflict.
   */
  restore(path: string): Promise<DecisionOutcome> {
    return this.#enqueue(async () => {
      const file = this.file(path);
      if (!file)
        return {
          path,
          status: "conflict",
          reason: "That file is no longer awaiting review.",
        };
      try {
        await this.#restoreOriginal(file);
      } catch (error) {
        const reason = userReason(error);
        this.#setConflict(file, reason);
        this.#options.logger.log("warn", "review.restore.failed");
        this.#options.onChanged();
        return { path: file.path, status: "conflict", reason };
      }
      this.#files.delete(reviewKey(file.path));
      await this.#forget(file.path);
      await this.#settleCheckpoint();
      this.#options.logger.log("info", "review.file.restored");
      this.#options.onChanged();
      return { path: file.path, status: "restored" };
    });
  }

  /** Re-checks staged files against disk, flagging any the user changed since. */
  refresh(path?: string): Promise<void> {
    return this.#enqueue(async () => {
      const targets =
        path === undefined
          ? this.files
          : [this.file(path)].filter(
              (file): file is StagedFile => file !== undefined,
            );
      let changed = false;
      for (const file of targets) {
        const reason = await this.#detectConflict(file);
        if (reason !== file.conflict) {
          this.#setConflict(file, reason);
          changed = true;
        }
      }
      if (changed) this.#options.onChanged();
    });
  }

  /** Checkpoints from earlier windows for this project that still hold undecided originals. */
  async orphanedCheckpoints(): Promise<CheckpointManifest[]> {
    const manifests = await this.#options.checkpoints.list();
    const orphans: CheckpointManifest[] = [];
    for (const manifest of manifests)
      if (
        manifest.sessionId !== this.#ownerId &&
        manifest.workspaceRoot === this.#options.projectRoot &&
        manifest.paths.length > 0 &&
        !(await this.#ownerAlive(manifest.sessionId))
      )
        orphans.push(manifest);
    return orphans;
  }

  /** Releases this window's ownership; the checkpoint stays for recovery in a later window. */
  async release(): Promise<void> {
    await rm(this.#ownerFile(this.#ownerId), { force: true }).catch(
      () => undefined,
    );
  }

  /** Another window on the same project keeps its review: its process is still running. */
  async #ownerAlive(ownerId: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/u.test(ownerId)) return false;
    try {
      const raw = JSON.parse(
        await readFile(this.#ownerFile(ownerId), "utf8"),
      ) as { pid?: unknown };
      if (typeof raw.pid !== "number") return false;
      process.kill(raw.pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException | undefined)?.code === "EPERM";
    }
  }

  #ownerFile(ownerId: string): string {
    return join(this.#options.ownersDirectory, `${ownerId}.json`);
  }

  /** Crash recovery: restores every original in an orphaned checkpoint, or discards it. */
  recover(id: string, action: "restore" | "discard"): Promise<number> {
    return this.#enqueue(async () => {
      const { checkpoints, workspace, logger } = this.#options;
      const manifest = await checkpoints.manifest(id);
      if (!manifest || manifest.sessionId === this.#ownerId) return 0;
      let restored = 0;
      if (action === "restore") {
        for (const path of manifest.paths) {
          const entry = await checkpoints.entry(id, path);
          if (!entry) continue;
          try {
            await workspace.restore(path, decodeCheckpoint(entry.content));
            restored += 1;
          } catch {
            logger.log("warn", "review.recovery.restore.failed");
          }
        }
      }
      await checkpoints.delete(id);
      await rm(this.#ownerFile(manifest.sessionId), { force: true }).catch(
        () => undefined,
      );
      logger.log("info", "review.recovery.completed", {
        decision: action,
        count: restored,
      });
      return restored;
    });
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #decideNow(
    path: string,
    hunkIds: readonly string[] | undefined,
    decision: ReviewDecision,
  ): Promise<DecisionOutcome> {
    const file = this.file(path);
    if (!file)
      return {
        path,
        status: "conflict",
        reason: "That file is no longer awaiting review.",
      };
    const ids = new Set(
      (hunkIds ?? pendingHunks(file).map((entry) => entry.hunk.id)).filter(
        (id) =>
          file.hunks.some(
            (entry) => entry.hunk.id === id && entry.decision === "pending",
          ),
      ),
    );
    if (ids.size === 0)
      return {
        path: file.path,
        status: decision === "keep" ? "kept" : "undone",
      };

    if (decision === "keep") {
      this.#replace({
        ...file,
        hunks: file.hunks.map((entry) =>
          ids.has(entry.hunk.id) ? { ...entry, decision: "kept" } : entry,
        ),
      });
      this.#options.logger.log("info", "review.hunks.kept", {
        count: ids.size,
      });
      await this.#settle(file.path);
      return { path: file.path, status: "kept" };
    }

    try {
      await this.#undo(file, ids);
    } catch (error) {
      const reason = userReason(error);
      this.#setConflict(file, reason);
      this.#options.logger.log("warn", "review.undo.conflict", {
        reason:
          error instanceof ReviewConflict ? "changed-on-disk" : "io-failed",
      });
      this.#options.onChanged();
      return { path: file.path, status: "conflict", reason };
    }
    this.#options.logger.log("info", "review.hunks.undone", {
      count: ids.size,
    });
    await this.#settle(file.path);
    return { path: file.path, status: "undone" };
  }

  /**
   * Reverts the hunks in `ids`. Refuses, before touching anything, when the
   * file no longer matches what the agent wrote: the user's own edit is not
   * ours to overwrite.
   */
  async #undo(file: StagedFile, ids: ReadonlySet<string>): Promise<void> {
    const reason = await this.#detectConflict(file);
    if (reason !== undefined) throw new ReviewConflict(reason);
    const everything = file.hunks.every(
      (entry) => entry.decision === "undone" || ids.has(entry.hunk.id),
    );
    if (everything || file.kind !== "modify" || file.binary) {
      await this.#restoreOriginal(file);
      this.#replace({
        ...file,
        hunks: file.hunks.map((entry) =>
          entry.decision === "pending"
            ? { ...entry, decision: "undone" }
            : entry,
        ),
        conflict: undefined,
      });
      return;
    }
    const restored = applySelectedHunks(
      file.staged,
      textHash(file.staged),
      toRevertHunks(
        file.hunks
          .filter(
            (entry) => ids.has(entry.hunk.id) && entry.decision === "pending",
          )
          .map((entry) => entry.hunk),
      ),
    );
    const bytes = Buffer.from(restored, "utf8");
    await this.#options.workspace.restore(file.path, bytes);
    await this.#verify(file.path, bytes);
    this.#replace({
      ...file,
      staged: restored,
      stagedHash: bytesHash(bytes),
      hunks: rebaseAfterUndo(file.hunks, ids),
      conflict: undefined,
    });
  }

  /** Puts the file back exactly as the user had it, then proves it. */
  async #restoreOriginal(file: StagedFile): Promise<void> {
    await this.#options.workspace.restore(file.path, file.originalBytes);
    await this.#verify(file.path, file.originalBytes);
  }

  async #verify(path: string, expected: Buffer | undefined): Promise<void> {
    const actual = await this.#options.workspace.snapshot(path);
    const matches =
      expected === undefined
        ? actual === undefined
        : actual !== undefined && actual.equals(expected);
    if (!matches) {
      this.#options.logger.log("error", "review.verify.failed");
      throw new Error(
        "The file on disk does not match the expected content after rollback.",
      );
    }
  }

  async #detectConflict(file: StagedFile): Promise<string | undefined> {
    const current = await this.#options.workspace.snapshot(file.path);
    if (file.kind === "delete")
      return current === undefined
        ? undefined
        : "The file was recreated after the agent deleted it.";
    if (current === undefined)
      return "The file was removed after the agent changed it.";
    return bytesHash(current) === file.stagedHash
      ? undefined
      : "The file changed after the agent wrote it.";
  }

  #replace(file: StagedFile): void {
    this.#files.set(reviewKey(file.path), file);
  }

  #setConflict(file: StagedFile, conflict: string | undefined): void {
    const current = this.file(file.path);
    if (current) this.#replace({ ...current, conflict });
  }

  /** Drops a fully decided file, and the checkpoint once nothing is left. */
  async #settle(path: string): Promise<void> {
    const file = this.file(path);
    if (file && isDecided(file)) {
      this.#files.delete(reviewKey(path));
      await this.#forget(file.path);
    }
    await this.#settleCheckpoint();
    this.#options.onChanged();
  }

  async #settleCheckpoint(): Promise<void> {
    if (this.#files.size > 0 || this.#checkpointId === undefined) return;
    const id = this.#checkpointId;
    this.#checkpointId = undefined;
    try {
      await this.#options.checkpoints.delete(id);
    } catch {
      this.#options.logger.log("warn", "review.checkpoint.delete.failed");
    }
    await this.release();
  }

  async #ensureCheckpoint(
    path: string,
    original: Buffer | undefined,
  ): Promise<void> {
    const { checkpoints, projectRoot } = this.#options;
    const entry = {
      path,
      content: encodeCheckpoint(original),
      hash: bytesHash(original),
    };
    if (
      this.#checkpointId !== undefined &&
      (await checkpoints.manifest(this.#checkpointId))
    ) {
      await checkpoints.add(this.#checkpointId, entry);
      return;
    }
    const id = `cp-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
    await mkdir(this.#options.ownersDirectory, { recursive: true });
    await writeFile(
      this.#ownerFile(this.#ownerId),
      JSON.stringify({ pid: process.pid }),
    );
    await checkpoints.create(id, this.#ownerId, projectRoot, [entry]);
    this.#checkpointId = id;
  }

  /** Removes a decided file from the checkpoint so recovery offers only what is undecided. */
  async #forget(path: string): Promise<void> {
    if (this.#checkpointId === undefined) return;
    try {
      await this.#options.checkpoints.remove(this.#checkpointId, path);
    } catch {
      this.#options.logger.log("warn", "review.checkpoint.forget.failed");
    }
  }
}

function encodeCheckpoint(bytes: Buffer | undefined): string | undefined {
  return bytes === undefined
    ? undefined
    : `${BASE64_PREFIX}${bytes.toString("base64")}`;
}

export function decodeCheckpoint(
  content: string | undefined,
): Buffer | undefined {
  if (content === undefined) return undefined;
  return content.startsWith(BASE64_PREFIX)
    ? Buffer.from(content.slice(BASE64_PREFIX.length), "base64")
    : Buffer.from(content, "utf8");
}

function userReason(error: unknown): string {
  if (error instanceof ReviewConflict) return error.message;
  if (error instanceof Error && error.name === "HunkConflictError")
    return "That change is no longer where the agent wrote it.";
  if (error instanceof Error && error.name === "BaseHashMismatchError")
    return "The file changed after the agent wrote it.";
  return error instanceof Error && error.message.length > 0
    ? error.message.slice(0, 300)
    : "The change could not be undone.";
}
