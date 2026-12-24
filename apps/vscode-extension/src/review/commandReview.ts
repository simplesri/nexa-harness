import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import {
  normalizeRootPath,
  sameReviewRoot,
  ShellReviewTracker,
  uniqueReviewRoots,
  type GitRunner,
  type ReviewRoot,
  type ShellFileStateSnapshot,
} from "@nexa-commons/sdk/transactions";
import {
  MAX_REVIEW_FILES,
  MAX_REVIEW_ROOTS,
  type CommandChange,
  type ReviewRootInfo,
} from "@nexa-harness/runtime";
import type { Logger } from "../logging.js";

/** The subset of VS Code's `Memento` the review persists through. */
export interface ReviewMemento {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

export interface CommandReviewOptions {
  /** VS Code workspace folders, always reviewed. */
  readonly workspaceFolders: () => readonly string[];
  readonly state: ReviewMemento;
  /** True when commands should be observed (trusted workspace, review mode). */
  readonly enabled: () => boolean;
  readonly onChange: () => void;
  readonly logger: Logger;
  readonly git?: GitRunner;
}

const EXTERNAL_ROOTS_KEY = "nexa.review.externalRoots";
const COMMAND_CHANGES_KEY = "nexa.review.commandChanges";

/**
 * Changes agent commands make, in the project and in any extra folder the user
 * adds to the review. Adding a folder grants no permission; it only decides
 * where Nexa looks after a command runs. Observation is git-based (commons
 * {@link ShellReviewTracker}): non-git folders are skipped, and undo restores
 * a path from `HEAD`.
 */
export class CommandReview {
  readonly #options: CommandReviewOptions;
  readonly #tracker: ShellReviewTracker;
  #external: string[];

  constructor(options: CommandReviewOptions) {
    this.#options = options;
    const saved = options.state.get<unknown>(EXTERNAL_ROOTS_KEY);
    this.#external = Array.isArray(saved)
      ? saved.filter((entry): entry is string => typeof entry === "string")
      : [];
    this.#tracker = new ShellReviewTracker({
      roots: () => this.roots(),
      onChange: () => options.onChange(),
      persist: {
        load: () => {
          const entries = options.state.get<unknown>(COMMAND_CHANGES_KEY);
          return Array.isArray(entries)
            ? (entries as ShellFileStateSnapshot[])
            : [];
        },
        save: (entries) => {
          void Promise.resolve(
            options.state.update(COMMAND_CHANGES_KEY, entries),
          ).catch(() =>
            options.logger.log("warn", "review.command.persist.failed"),
          );
        },
      },
      log: (level, event, meta) =>
        options.logger.log(level, event, {
          ...(typeof meta["recorded"] === "number"
            ? { count: meta["recorded"] }
            : typeof meta["count"] === "number"
              ? { count: meta["count"] }
              : {}),
          ...(typeof meta["kind"] === "string"
            ? { operation: meta["kind"] }
            : {}),
        }),
      ...(options.git === undefined ? {} : { git: options.git }),
    });
  }

  roots(): readonly ReviewRoot[] {
    return uniqueReviewRoots([
      ...this.#options
        .workspaceFolders()
        .map((path) => ({ path, kind: "workspace" as const })),
      ...this.#external.map((path) => ({ path, kind: "external" as const })),
    ]).slice(0, MAX_REVIEW_ROOTS);
  }

  /** Adds a user-chosen folder; undefined when it is already reviewed or the limit is reached. */
  async addRoot(path: string): Promise<ReviewRoot | undefined> {
    const normalized = normalizeRootPath(path);
    if (this.roots().some((root) => sameReviewRoot(root.path, normalized)))
      return undefined;
    if (this.roots().length >= MAX_REVIEW_ROOTS) return undefined;
    this.#external = [...this.#external, normalized];
    await this.#options.state.update(EXTERNAL_ROOTS_KEY, this.#external);
    this.#options.logger.log("info", "review.root.added", {
      count: this.#external.length,
    });
    this.#options.onChange();
    return this.roots().find((root) => sameReviewRoot(root.path, normalized));
  }

  /** Stops reviewing an added folder and forgets its pending command changes. */
  async removeRoot(name: string): Promise<boolean> {
    const root = this.roots().find(
      (candidate) => candidate.name === name && candidate.kind === "external",
    );
    if (root === undefined) return false;
    this.#tracker.forgetRoot(root.name);
    this.#external = this.#external.filter(
      (path) => !sameReviewRoot(path, root.path),
    );
    await this.#options.state.update(EXTERNAL_ROOTS_KEY, this.#external);
    this.#options.logger.log("info", "review.root.removed", {
      count: this.#external.length,
    });
    this.#options.onChange();
    return true;
  }

  /** Runs an agent command between two git snapshots of every review root. */
  async observe<T>(run: () => Promise<T>): Promise<T> {
    if (!this.#options.enabled()) return run();
    const before = await this.#tracker.snapshot().catch(() => undefined);
    try {
      return await run();
    } finally {
      await this.#tracker
        .after(before)
        .catch(() =>
          this.#options.logger.log("warn", "review.command.observe.failed"),
        );
    }
  }

  changes(): readonly CommandChange[] {
    return this.#tracker
      .entries()
      .slice(0, MAX_REVIEW_FILES)
      .map((entry) => ({
        root: entry.root.name,
        path: entry.path,
        kind: entry.kind,
        additions: entry.additions,
        deletions: entry.deletions,
        ...(entry.previousPath === undefined
          ? {}
          : { previousPath: entry.previousPath }),
      }));
  }

  rootInfo(): readonly ReviewRootInfo[] {
    return this.roots().map(({ name, kind }) => ({ name, kind }));
  }

  get count(): number {
    return this.#tracker.count();
  }

  has(root: string, path: string): boolean {
    return this.#tracker.has(root, path);
  }

  keep(root: string, path: string): boolean {
    return this.#tracker.keep(root, path);
  }

  keepAll(): number {
    return this.#tracker.keepAll();
  }

  /** Restores the path from `HEAD`; callers must confirm, as uncommitted edits are lost too. */
  undo(root: string, path: string): Promise<boolean> {
    return this.#tracker.undo(root, path);
  }

  /** The file's absolute path, only when it resolves inside its review root. */
  absolutePath(rootName: string, path: string): string | undefined {
    const root = this.roots().find(({ name }) => name === rootName);
    if (root === undefined || isAbsolute(path)) return undefined;
    const base = resolve(root.path);
    const target = resolve(base, ...path.split("/"));
    if (!inside(base, target)) return undefined;
    try {
      const real = realpathSync.native(target);
      if (!inside(realpathSync.native(base), real) || !statSync(real).isFile())
        return undefined;
      return real;
    } catch {
      return undefined;
    }
  }
}

function inside(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}
