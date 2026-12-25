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
  // A folder the user explicitly selected wins, even when it is not one of the
  // open workspace folders (Flex Chat parity: the project root can be any
  // folder). The agent's file tools stay contained to whatever is chosen.
  if (configuredRoot !== undefined && configuredRoot.trim().length > 0)
    return canonicalPath(configuredRoot);
  if (workspaceRoots.length === 0) return undefined;
  const first = workspaceRoots[0];
  return first === undefined ? undefined : canonicalPath(first);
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
