import { constants } from "node:fs";
import { open, realpath, stat, unlink } from "node:fs/promises";
import {
  basename,
  extname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from "node:path";

export const MAX_WORKSPACE_READ_BYTES = 128 * 1024;
export const MAX_WORKSPACE_CREATE_BYTES = 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set([
  ".c",
  ".cc",
  ".cpp",
  ".css",
  ".go",
  ".h",
  ".html",
  ".java",
  ".js",
  ".json",
  ".jsx",
  ".md",
  ".mmd",
  ".py",
  ".rs",
  ".sh",
  ".sql",
  ".svg",
  ".ts",
  ".tsx",
  ".txt",
  ".xml",
  ".yaml",
  ".yml",
]);
const WINDOWS_RESERVED_NAME =
  /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;

export interface WorkspaceCodeBlock {
  readonly language: string;
  readonly content: string;
}

export function extractWorkspaceCodeBlocks(
  content: string,
): readonly WorkspaceCodeBlock[] {
  const blocks: WorkspaceCodeBlock[] = [];
  const pattern = /```([a-zA-Z0-9_-]{0,32})[ \t]*\r?\n([\s\S]*?)```/gu;
  for (const match of content.matchAll(pattern)) {
    if (blocks.length === 20) break;
    blocks.push({
      language: (match[1] ?? "").toLowerCase(),
      content: (match[2] ?? "").replace(/\r?\n$/u, ""),
    });
  }
  return blocks;
}

export function extensionForLanguage(language: string): string {
  const extensions: Readonly<Record<string, string>> = {
    c: "c",
    cpp: "cpp",
    css: "css",
    go: "go",
    html: "html",
    java: "java",
    javascript: "js",
    js: "js",
    json: "json",
    jsx: "jsx",
    mermaid: "mmd",
    python: "py",
    py: "py",
    rs: "rs",
    rust: "rs",
    sh: "sh",
    sql: "sql",
    svg: "svg",
    ts: "ts",
    tsx: "tsx",
    typescript: "ts",
    xml: "xml",
    yaml: "yml",
    yml: "yml",
  };
  return extensions[language] ?? "txt";
}

/**
 * Validates a file for attachment without reading its content. Returns its
 * project-relative path (forward slashes) and size.
 */
export async function statWorkspaceFile(
  projectRoot: string | undefined,
  absolutePath: string,
): Promise<{ readonly path: string; readonly bytes: number }> {
  if (projectRoot === undefined) throw new Error("Open a workspace first.");
  const root = await realpath(projectRoot);
  let target: string;
  try {
    target = await realpath(absolutePath);
  } catch (error) {
    throw filesystemError(error, "read");
  }
  if (!isContained(root, target) || target === root)
    throw new Error("Only files inside the current project can be attached.");
  const info = await stat(target);
  if (!info.isFile())
    throw new Error("Only files can be attached, not folders.");
  return {
    path: relative(root, target).split(sep).join("/"),
    bytes: info.size,
  };
}

export async function readWorkspaceFile(
  projectRoot: string | undefined,
  reference: string,
  maxBytes = MAX_WORKSPACE_READ_BYTES,
): Promise<{ readonly path: string; readonly content: string }> {
  if (projectRoot === undefined) throw new Error("Open a workspace first.");
  const root = await realpath(projectRoot);
  const cleaned = reference.trim();
  if (
    cleaned.length === 0 ||
    cleaned.includes("\0") ||
    isAbsolute(cleaned) ||
    !isContained(root, resolve(root, cleaned))
  ) {
    throw new Error("Choose a file inside the current project.");
  }
  const target = await realpath(resolve(root, cleaned));
  if (!isContained(root, target))
    throw new Error("Choose a file inside the current project.");
  let file;
  try {
    file = await open(target, constants.O_RDONLY);
  } catch (error) {
    throw filesystemError(error, "read");
  }
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error("Only regular files can be attached.");
    const limitMessage = `${basename(target)} is larger than the ${formatBytes(maxBytes)} attachment limit.`;
    if (info.size > maxBytes) throw new Error(limitMessage);
    const bytes = await file.readFile();
    if (bytes.byteLength > maxBytes) throw new Error(limitMessage);
    if (bytes.includes(0))
      throw new Error(
        `${basename(target)} is a binary file; only text files can be attached.`,
      );
    const [verifiedRoot, verifiedTarget] = await Promise.all([
      realpath(projectRoot),
      realpath(target),
    ]);
    if (
      verifiedRoot !== root ||
      verifiedTarget !== target ||
      !isContained(verifiedRoot, verifiedTarget)
    )
      throw new Error(
        "Workspace changed while reading; select the file again.",
      );
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (error) {
      throw new Error(`${basename(target)} is not valid UTF-8 text.`, {
        cause: error,
      });
    }
    return { path: relative(root, target), content };
  } finally {
    await file.close();
  }
}

export async function createWorkspaceFile(
  projectRoot: string | undefined,
  fileName: string,
  content: string,
): Promise<string> {
  if (projectRoot === undefined) throw new Error("Open a workspace first.");
  const root = await realpath(projectRoot);
  validateWorkspaceFileName(fileName);
  if (Buffer.byteLength(content, "utf8") > MAX_WORKSPACE_CREATE_BYTES)
    throw new Error("Generated files must be 1 MiB or smaller.");
  if (content.includes("\0"))
    throw new Error("Generated files cannot contain binary data.");

  const target = resolve(root, fileName);
  if (!isContained(root, target) || relative(root, target).includes(sep))
    throw new Error("Generated files can only be created in the project root.");

  let file;
  try {
    file = await open(target, "wx", 0o600);
  } catch (error) {
    throw filesystemError(error, "create");
  }
  try {
    await file.writeFile(content, { encoding: "utf8" });
    await file.sync();
  } catch (error) {
    await file.close();
    try {
      await unlink(target);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "File creation and cleanup both failed.",
        { cause: cleanupError },
      );
    }
    throw error;
  }
  await file.close();

  const [verifiedRoot, verifiedTarget, info] = await Promise.all([
    realpath(projectRoot),
    realpath(target),
    stat(target),
  ]);
  if (
    verifiedRoot !== root ||
    verifiedTarget !== target ||
    !info.isFile() ||
    !isContained(verifiedRoot, verifiedTarget)
  ) {
    throw new Error(
      "Workspace changed while creating the file; verify it manually.",
    );
  }
  return target;
}

export function validateWorkspaceFileName(fileName: string): void {
  if (
    fileName.length === 0 ||
    fileName.length > 120 ||
    fileName === "." ||
    fileName === ".." ||
    basename(fileName) !== fileName ||
    fileName.includes("/") ||
    fileName.includes("\\") ||
    /[<>:"|?*]/u.test(fileName) ||
    [...fileName].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    }) ||
    /[. ]$/u.test(fileName) ||
    WINDOWS_RESERVED_NAME.test(fileName) ||
    [".env", ".git", ".nexa", ".vscode"].includes(fileName.toLowerCase())
  ) {
    throw new Error("Enter a safe file name without a folder path.");
  }
  if (!ALLOWED_EXTENSIONS.has(extname(fileName).toLowerCase()))
    throw new Error(
      "Use a supported text-file extension (for example .md, .ts or .mmd).",
    );
}

function isContained(root: string, target: string): boolean {
  const path = relative(root, target);
  return (
    path === "" ||
    (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path))
  );
}

function filesystemError(error: unknown, operation: "read" | "create"): Error {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? error.code
      : undefined;
  if (operation === "create" && code === "EEXIST")
    return new Error(
      "A file with that name already exists; choose a new name.",
    );
  if (code === "EACCES" || code === "EPERM")
    return new Error("The workspace does not allow this file operation.");
  if (code === "ENOENT")
    return new Error(
      operation === "read"
        ? "The selected workspace file is no longer available."
        : "The workspace root is no longer available.",
    );
  return new Error(
    operation === "read"
      ? "The selected workspace file could not be read."
      : "The new workspace file could not be created.",
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / 104857.6) / 10} MB`;
}
