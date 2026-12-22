import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";

export interface ProjectScope {
  readonly root: string | undefined;
  readonly workspaceId: string;
  readonly databasePath: string;
}

export function resolveProjectRoot(
  workspaceRoots: readonly string[],
  configuredRoot: string | undefined,
): string | undefined {
  if (workspaceRoots.length === 0) return undefined;
  const roots = workspaceRoots.map(canonicalPath);
  if (configuredRoot === undefined || configuredRoot.trim().length === 0)
    return roots[0];
  const selected = canonicalPath(configuredRoot);
  const match = roots.find((root) => samePath(root, selected));
  if (match === undefined) {
    throw new Error(
      "The configured Nexa project root must be one of this workspace's folders.",
    );
  }
  return match;
}

export function createProjectScope(
  projectRoot: string | undefined,
  globalStoragePath: string,
): ProjectScope {
  const root =
    projectRoot === undefined ? undefined : canonicalPath(projectRoot);
  const workspaceId = createHash("sha256")
    .update(
      root === undefined
        ? `user:${canonicalPath(globalStoragePath)}`
        : root.toLowerCase(),
    )
    .digest("hex");
  const storageRoot =
    root === undefined
      ? join(globalStoragePath, "user-data")
      : join(root, ".nexa");
  return {
    root,
    workspaceId,
    databasePath: join(storageRoot, "data", "history.sqlite"),
  };
}

function canonicalPath(path: string): string {
  return realpathSync.native(resolve(path));
}

function samePath(left: string, right: string): boolean {
  return process.platform === "win32"
    ? left.toLocaleLowerCase("en-US") === right.toLocaleLowerCase("en-US")
    : left === right;
}
