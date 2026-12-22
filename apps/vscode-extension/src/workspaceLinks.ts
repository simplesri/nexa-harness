import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

export type WorkspaceReferenceResult =
  | { readonly status: "ok"; readonly path: string }
  | {
      readonly status: "no-project" | "outside-project" | "not-found";
    };

/**
 * Resolves a file reference from chat text to a real file inside the project
 * root. Symlinks and junctions are resolved first so a link cannot escape.
 */
export async function resolveWorkspaceReference(
  projectRoot: string | undefined,
  reference: string,
): Promise<WorkspaceReferenceResult> {
  if (projectRoot === undefined) return { status: "no-project" };
  const cleaned = reference.trim().replace(/^["'`]+|["'`]+$/gu, "");
  if (cleaned.length === 0 || cleaned.includes("\0"))
    return { status: "not-found" };
  let root: string;
  try {
    root = await realpath(projectRoot);
  } catch {
    return { status: "no-project" };
  }
  const candidate = isAbsolute(cleaned) ? cleaned : resolve(root, cleaned);
  if (!contains(root, resolve(candidate))) return { status: "outside-project" };
  let target: string;
  try {
    target = await realpath(candidate);
  } catch {
    return { status: "not-found" };
  }
  if (!contains(root, target)) return { status: "outside-project" };
  try {
    if (!(await stat(target)).isFile()) return { status: "not-found" };
  } catch {
    return { status: "not-found" };
  }
  return { status: "ok", path: target };
}

function contains(root: string, target: string): boolean {
  const path = relative(root, target);
  return (
    path === "" ||
    (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path))
  );
}
