import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  stat,
  unlink,
} from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export const MAX_AGENT_READ_BYTES = 256 * 1024;
export const MAX_AGENT_WRITE_BYTES = 1024 * 1024;
const MAX_LIST_ENTRIES = 500;
const MAX_SEARCH_FILES = 5_000;
const MAX_SEARCH_MATCHES = 100;
const MAX_SEARCH_FILE_BYTES = 512 * 1024;
const PROTECTED_SEGMENTS = new Set([".git", ".nexa"]);
const SKIPPED_SEARCH_DIRECTORIES = new Set([
  ".git",
  ".nexa",
  "node_modules",
  "dist",
  "out",
  "build",
  "coverage",
]);

export class AgentToolError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export interface ResolvedTarget {
  readonly absolute: string;
  readonly relative: string;
}

export type StagedChangeKind = "create" | "modify" | "delete";

export interface StagedChange {
  readonly kind: StagedChangeKind;
  readonly target: ResolvedTarget;
  readonly before: string;
  readonly after: string;
  /** SHA-256 of the file when staged; undefined for create. */
  readonly beforeHash: string | undefined;
  readonly addedLines: number;
  readonly removedLines: number;
  /** Exact bytes before the change (modify and delete), so a rollback is byte-for-byte. */
  readonly beforeBytes?: Buffer;
}

export function contentHash(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function lineCount(text: string): number {
  if (text.length === 0) return 0;
  return text.replace(/\r?\n$/u, "").split(/\r?\n/u).length;
}

function isContained(root: string, target: string): boolean {
  const path = relative(root, target);
  return (
    path === "" ||
    (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path))
  );
}

function isEnvironmentFile(path: string): boolean {
  const name = path.split(/[\\/]/u).pop()?.toLowerCase() ?? "";
  return name === ".env" || name.startsWith(".env.");
}

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? error.code
    : undefined;
}

function toolFailure(error: unknown, fallback: string): AgentToolError {
  if (error instanceof AgentToolError) return error;
  const code = errorCode(error);
  if (code === "ENOENT")
    return new AgentToolError("The path does not exist.", "not-found");
  if (code === "EEXIST")
    return new AgentToolError("The file already exists.", "exists");
  if (code === "EACCES" || code === "EPERM")
    return new AgentToolError(
      "The workspace does not allow this operation.",
      "access-denied",
    );
  if (code === "EISDIR")
    return new AgentToolError("The path is a directory.", "is-directory");
  return new AgentToolError(fallback, "io-failed");
}

function decodeText(bytes: Buffer): string {
  if (bytes.includes(0))
    throw new AgentToolError("Binary files are not supported.", "binary");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new AgentToolError("The file is not valid UTF-8 text.", "encoding");
  }
}

/** Node-only project file operations for Agent mode; every path is contained by realpath. */
export class AgentWorkspace {
  readonly #projectRoot: string;

  constructor(projectRoot: string) {
    this.#projectRoot = projectRoot;
  }

  async #root(): Promise<string> {
    try {
      return await realpath(this.#projectRoot);
    } catch (error) {
      throw toolFailure(error, "The project root is unavailable.");
    }
  }

  /** Resolves a model-supplied relative path, rejecting escapes, links outside and protected folders. */
  async resolve(
    reference: string,
    options: { readonly forWrite: boolean },
  ): Promise<ResolvedTarget> {
    const root = await this.#root();
    const cleaned = reference.trim().replace(/^\.\/+/u, "");
    if (
      cleaned.includes("\0") ||
      isAbsolute(cleaned) ||
      /^[a-z]:/iu.test(cleaned)
    )
      throw new AgentToolError(
        "Use a path relative to the project root.",
        "path-invalid",
      );
    const lexical = resolve(root, cleaned.length === 0 ? "." : cleaned);
    if (!isContained(root, lexical))
      throw new AgentToolError(
        "The path is outside the project.",
        "path-outside",
      );
    const segments = relative(root, lexical)
      .split(sep)
      .map((segment) => segment.toLowerCase());
    if (segments.some((segment) => PROTECTED_SEGMENTS.has(segment)))
      throw new AgentToolError(
        "The path is in a protected folder (.git or .nexa).",
        "path-protected",
      );
    if (isEnvironmentFile(lexical))
      throw new AgentToolError(
        "Environment files are protected because they may contain secrets.",
        "path-protected",
      );
    // Resolve the nearest existing ancestor so junctions and symlinks cannot redirect outside.
    let existing = lexical;
    for (;;) {
      try {
        const real = await realpath(existing);
        if (!isContained(root, real))
          throw new AgentToolError(
            "The path resolves outside the project.",
            "path-outside",
          );
        if (
          relative(root, real)
            .split(sep)
            .some((segment) => PROTECTED_SEGMENTS.has(segment.toLowerCase()))
        )
          throw new AgentToolError(
            "The path resolves into a protected folder.",
            "path-protected",
          );
        if (existing === lexical) {
          return { absolute: real, relative: displayPath(root, real) };
        }
        break;
      } catch (error) {
        if (error instanceof AgentToolError) throw error;
        if (errorCode(error) !== "ENOENT")
          throw toolFailure(error, "The path could not be resolved.");
        const parent = dirname(existing);
        if (parent === existing) break;
        existing = parent;
      }
    }
    if (!options.forWrite)
      throw new AgentToolError("The path does not exist.", "not-found");
    return { absolute: lexical, relative: displayPath(root, lexical) };
  }

  async readFile(
    reference: string,
    startLine?: number,
    endLine?: number,
  ): Promise<{ readonly target: ResolvedTarget; readonly content: string }> {
    const target = await this.resolve(reference, { forWrite: false });
    const bytes = await this.#readBytes(target);
    const text = decodeText(bytes);
    if (startLine === undefined && endLine === undefined)
      return { target, content: text };
    const lines = text.split(/\r?\n/u);
    const start = Math.max(1, startLine ?? 1);
    const end = Math.min(lines.length, endLine ?? lines.length);
    return {
      target,
      content: lines
        .slice(start - 1, end)
        .map((line, index) => `${start + index}: ${line}`)
        .join("\n"),
    };
  }

  async listDirectory(reference: string): Promise<{
    readonly target: ResolvedTarget;
    readonly content: string;
  }> {
    const target = await this.resolve(reference, { forWrite: false });
    let entries: Dirent[];
    try {
      entries = await readdir(target.absolute, { withFileTypes: true });
    } catch (error) {
      throw toolFailure(error, "The directory could not be listed.");
    }
    const names = entries
      .filter((entry) => !PROTECTED_SEGMENTS.has(entry.name.toLowerCase()))
      .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
      .sort((a, b) => a.localeCompare(b));
    const shown = names.slice(0, MAX_LIST_ENTRIES);
    if (names.length > shown.length)
      shown.push(`[${names.length - shown.length} more entries]`);
    return {
      target,
      content: shown.length === 0 ? "(empty directory)" : shown.join("\n"),
    };
  }

  async searchText(
    query: string,
    reference: string | undefined,
    signal: AbortSignal,
  ): Promise<{ readonly target: ResolvedTarget; readonly content: string }> {
    const target = await this.resolve(reference ?? ".", { forWrite: false });
    const root = await this.#root();
    const matches: string[] = [];
    let files = 0;
    const visit = async (directory: string): Promise<void> => {
      if (signal.aborted || matches.length >= MAX_SEARCH_MATCHES) return;
      let entries: Dirent[];
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (
          signal.aborted ||
          matches.length >= MAX_SEARCH_MATCHES ||
          files >= MAX_SEARCH_FILES
        )
          return;
        const path = resolve(directory, entry.name);
        if (entry.isDirectory()) {
          if (!SKIPPED_SEARCH_DIRECTORIES.has(entry.name.toLowerCase()))
            await visit(path);
          continue;
        }
        if (!entry.isFile() || isEnvironmentFile(path)) continue;
        files += 1;
        let bytes: Buffer;
        try {
          const info = await stat(path);
          if (info.size > MAX_SEARCH_FILE_BYTES) continue;
          bytes = await readFile(path);
        } catch {
          continue;
        }
        if (bytes.includes(0)) continue;
        const lines = bytes.toString("utf8").split(/\r?\n/u);
        for (let index = 0; index < lines.length; index += 1) {
          if (lines[index]!.includes(query)) {
            matches.push(
              `${displayPath(root, path)}:${index + 1}: ${lines[index]!.trim().slice(0, 240)}`,
            );
            if (matches.length >= MAX_SEARCH_MATCHES) break;
          }
        }
      }
    };
    const info = await stat(target.absolute);
    if (info.isDirectory()) await visit(target.absolute);
    else {
      const content = decodeText(await this.#readBytes(target));
      content.split(/\r?\n/u).forEach((line, index) => {
        if (line.includes(query) && matches.length < MAX_SEARCH_MATCHES)
          matches.push(
            `${target.relative}:${index + 1}: ${line.trim().slice(0, 240)}`,
          );
      });
    }
    return {
      target,
      content:
        matches.length === 0
          ? "No matches."
          : matches.join("\n") +
            (matches.length >= MAX_SEARCH_MATCHES
              ? "\n[match limit reached; narrow the query or path]"
              : ""),
    };
  }

  async stageCreate(reference: string, content: string): Promise<StagedChange> {
    const target = await this.resolve(reference, { forWrite: true });
    this.#checkWriteSize(content);
    if (await exists(target.absolute))
      throw new AgentToolError(
        "The file already exists; use edit_file to change it.",
        "exists",
      );
    return {
      kind: "create",
      target,
      before: "",
      after: content,
      beforeHash: undefined,
      addedLines: lineCount(content),
      removedLines: 0,
    };
  }

  async stageEdit(
    reference: string,
    oldText: string,
    newText: string,
  ): Promise<StagedChange> {
    const target = await this.resolve(reference, { forWrite: false });
    const bytes = await this.#readBytes(target);
    const before = decodeText(bytes);
    let search = oldText;
    let replacement = newText;
    if (!before.includes(search) && before.includes("\r\n")) {
      search = oldText.replace(/\r?\n/gu, "\r\n");
      replacement = newText.replace(/\r?\n/gu, "\r\n");
    }
    const first = before.indexOf(search);
    if (first < 0)
      throw new AgentToolError(
        "oldText was not found in the file; read the file and retry with exact text.",
        "edit-not-found",
      );
    if (before.indexOf(search, first + 1) >= 0)
      throw new AgentToolError(
        "oldText occurs more than once; include more surrounding text.",
        "edit-ambiguous",
      );
    const after =
      before.slice(0, first) +
      replacement +
      before.slice(first + search.length);
    this.#checkWriteSize(after);
    return {
      kind: "modify",
      target,
      before,
      after,
      beforeHash: contentHash(bytes),
      addedLines: lineCount(newText),
      removedLines: lineCount(oldText),
      beforeBytes: bytes,
    };
  }

  async stageDelete(reference: string): Promise<StagedChange> {
    const target = await this.resolve(reference, { forWrite: false });
    const bytes = await this.#readBytes(target);
    const before = bytes.includes(0) ? "" : bytes.toString("utf8");
    return {
      kind: "delete",
      target,
      before,
      after: "",
      beforeHash: contentHash(bytes),
      addedLines: 0,
      removedLines: lineCount(before),
      beforeBytes: bytes,
    };
  }

  /** Applies a staged change only if containment and the original content still hold. */
  async apply(change: StagedChange): Promise<void> {
    const target = await this.resolve(change.target.relative, {
      forWrite: change.kind === "create",
    });
    if (target.absolute !== change.target.absolute)
      throw new AgentToolError(
        "The path changed since the change was proposed.",
        "conflict",
      );
    if (change.kind === "create") {
      await mkdir(dirname(target.absolute), { recursive: true });
      // Re-check after creating parents: a parent could have been swapped for a link.
      await this.resolve(change.target.relative, { forWrite: true });
      let file;
      try {
        file = await open(target.absolute, "wx", 0o644);
      } catch (error) {
        throw toolFailure(error, "The file could not be created.");
      }
      try {
        await file.writeFile(change.after, { encoding: "utf8" });
        await file.sync();
      } finally {
        await file.close();
      }
      return;
    }
    const current = await this.#readBytes(target);
    if (contentHash(current) !== change.beforeHash)
      throw new AgentToolError(
        "The file changed since the change was proposed; read it again.",
        "conflict",
      );
    try {
      if (change.kind === "delete") {
        await unlink(target.absolute);
        return;
      }
      // "r+" never creates a file, so a deleted target fails instead of reappearing.
      const file = await open(target.absolute, "r+");
      try {
        await file.truncate(0);
        await file.writeFile(change.after, { encoding: "utf8" });
        await file.sync();
      } finally {
        await file.close();
      }
    } catch (error) {
      throw toolFailure(error, "The change could not be applied.");
    }
  }

  /** Raw bytes of a project file as it is now, or undefined when it does not exist. */
  async snapshot(reference: string): Promise<Buffer | undefined> {
    const target = await this.resolve(reference, { forWrite: true });
    try {
      return await readFile(target.absolute);
    } catch (error) {
      if (errorCode(error) === "ENOENT") return undefined;
      throw toolFailure(error, "The file could not be read.");
    }
  }

  /**
   * Puts a project file back to `bytes`, or removes it when `bytes` is
   * undefined, for a review rollback. Containment is re-checked here because
   * the review can outlive the turn that staged the change.
   */
  async restore(reference: string, bytes: Buffer | undefined): Promise<void> {
    const target = await this.resolve(reference, { forWrite: true });
    try {
      if (bytes === undefined) {
        await unlink(target.absolute).catch((error: unknown) => {
          if (errorCode(error) !== "ENOENT") throw error;
        });
        return;
      }
      await mkdir(dirname(target.absolute), { recursive: true });
      await this.resolve(reference, { forWrite: true });
      const file = await open(target.absolute, "w", 0o644);
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
    } catch (error) {
      throw toolFailure(error, "The file could not be restored.");
    }
  }

  async #readBytes(target: ResolvedTarget): Promise<Buffer> {
    try {
      const info = await stat(target.absolute);
      if (info.isDirectory())
        throw new AgentToolError("The path is a directory.", "is-directory");
      if (info.size > MAX_AGENT_READ_BYTES)
        throw new AgentToolError(
          "The file is larger than 256 KiB; use read_file with a line range or search_text.",
          "too-large",
        );
      return await readFile(target.absolute);
    } catch (error) {
      throw toolFailure(error, "The file could not be read.");
    }
  }

  #checkWriteSize(content: string): void {
    if (Buffer.byteLength(content, "utf8") > MAX_AGENT_WRITE_BYTES)
      throw new AgentToolError(
        "Files written by the agent must be 1 MiB or smaller.",
        "too-large",
      );
    if (content.includes("\0"))
      throw new AgentToolError("Binary content is not supported.", "binary");
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw toolFailure(error, "The path could not be checked.");
  }
}

function displayPath(root: string, path: string): string {
  const value = relative(root, path).split(sep).join("/");
  return value.length === 0 ? "." : value;
}
