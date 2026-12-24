import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { looksLikeSecret } from "@nexa-commons/sdk/memory";

export const CONFIG_BUNDLE_FORMAT = "nexa-harness.user-config";
/** The user-zone folders a bundle may carry, plus the root `settings.json`. */
const BUNDLE_FOLDERS = [
  "app-config",
  "models",
  "prompts",
  "skills",
  "mcp",
  "voice",
] as const;
const ROOT_FILES = ["settings.json"] as const;
const MAX_BUNDLE_FILES = 500;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_BUNDLE_BYTES = 8 * 1024 * 1024;
const TEXT_EXTENSIONS = /\.(json|md|txt|yaml|yml)$/i;

export interface ConfigBundleFile {
  /** Forward-slash path relative to the user zone. */
  readonly path: string;
  readonly content: string;
}

export interface ConfigBundle {
  readonly format: typeof CONFIG_BUNDLE_FORMAT;
  readonly schemaVersion: 1;
  readonly exportedAt: string;
  readonly files: readonly ConfigBundleFile[];
}

export interface CollectResult {
  readonly bundle: ConfigBundle;
  /** Files left out because they looked like they held a credential. */
  readonly skippedSecrets: number;
}

/**
 * Collects the user zone's text configuration. Links are never followed and
 * anything that looks like a credential is left out: keys live in VS Code
 * SecretStorage, never in these files.
 */
export async function collectUserZone(
  root: string,
  now = new Date(),
): Promise<CollectResult> {
  const files: ConfigBundleFile[] = [];
  let skippedSecrets = 0;
  let total = 0;
  const add = async (absolute: string): Promise<void> => {
    const path = relative(root, absolute).split(sep).join("/");
    if (!isAllowedPath(path)) return;
    const info = await lstat(absolute);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return;
    if (
      files.length >= MAX_BUNDLE_FILES ||
      total + info.size > MAX_BUNDLE_BYTES
    )
      throw new Error("Your configuration is too large to export in one file.");
    const content = await readFile(absolute, "utf8");
    if (looksLikeSecret(content)) {
      skippedSecrets += 1;
      return;
    }
    total += info.size;
    files.push({ path, content });
  };
  const walk = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile()) await add(absolute);
    }
  };
  for (const name of ROOT_FILES) {
    const absolute = join(root, name);
    const info = await lstat(absolute).catch(() => undefined);
    if (info?.isFile() === true) await add(absolute);
  }
  for (const folder of BUNDLE_FOLDERS) {
    const absolute = join(root, folder);
    const info = await lstat(absolute).catch(() => undefined);
    if (info?.isDirectory() === true) await walk(absolute);
  }
  return {
    bundle: {
      format: CONFIG_BUNDLE_FORMAT,
      schemaVersion: 1,
      exportedAt: now.toISOString(),
      files,
    },
    skippedSecrets,
  };
}

/** Validates an imported bundle; throws a user-facing reason when it is unusable. */
export function parseConfigBundle(value: unknown): ConfigBundle {
  if (typeof value !== "object" || value === null)
    throw new Error("This file is not a Nexa configuration export.");
  const input = value as Record<string, unknown>;
  if (input.format !== CONFIG_BUNDLE_FORMAT)
    throw new Error("This file is not a Nexa configuration export.");
  if (input.schemaVersion !== 1)
    throw new Error("This configuration export uses an unsupported version.");
  if (!Array.isArray(input.files) || input.files.length > MAX_BUNDLE_FILES)
    throw new Error("This configuration export has an invalid file list.");
  const files: ConfigBundleFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const raw of input.files) {
    if (typeof raw !== "object" || raw === null)
      throw new Error("This configuration export has an invalid file entry.");
    const { path, content } = raw as Record<string, unknown>;
    if (typeof path !== "string" || !isAllowedPath(path))
      throw new Error(
        "This configuration export names a file outside the user zone.",
      );
    if (typeof content !== "string")
      throw new Error("This configuration export has an invalid file entry.");
    const key = path.toLowerCase();
    if (seen.has(key))
      throw new Error("This configuration export lists a file twice.");
    seen.add(key);
    const bytes = Buffer.byteLength(content, "utf8");
    total += bytes;
    if (bytes > MAX_FILE_BYTES || total > MAX_BUNDLE_BYTES)
      throw new Error("This configuration export is too large.");
    if (looksLikeSecret(content))
      throw new Error(
        "This configuration export appears to contain a credential, so it was refused.",
      );
    files.push({ path, content });
  }
  return {
    format: CONFIG_BUNDLE_FORMAT,
    schemaVersion: 1,
    exportedAt:
      typeof input.exportedAt === "string" ? input.exportedAt.slice(0, 64) : "",
    files,
  };
}

/** A short, human summary of what an import will write. */
export function summarizeConfigBundle(bundle: ConfigBundle): string {
  const counts = new Map<string, number>();
  for (const file of bundle.files) {
    const group = file.path.includes("/")
      ? file.path.split("/")[0]!
      : file.path;
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const parts = [...counts].map(
    ([group, count]) => `${group}: ${count} file${count === 1 ? "" : "s"}`,
  );
  return parts.length === 0 ? "no files" : parts.join(", ");
}

/**
 * Writes every bundle file into the user zone, replacing same-path files and
 * leaving the rest. Each target must resolve inside the zone with no link on
 * the way, so a planted junction cannot redirect a write.
 */
export async function applyConfigBundle(
  root: string,
  bundle: ConfigBundle,
): Promise<number> {
  await mkdir(root, { recursive: true });
  const realRoot = await realpath(root);
  for (const file of bundle.files) {
    if (!isAllowedPath(file.path))
      throw new Error("Refused a file outside the user zone.");
    const target = join(realRoot, ...file.path.split("/"));
    await assertNoLinks(realRoot, dirname(target));
    const existing = await lstat(target).catch(() => undefined);
    if (existing !== undefined && !existing.isFile())
      throw new Error(`Refused to replace ${file.path}: it is not a file.`);
    await mkdir(dirname(target), { recursive: true });
    await assertNoLinks(realRoot, dirname(target));
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, file.content, {
        encoding: "utf8",
        flag: "wx",
      });
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
  return bundle.files.length;
}

function isAllowedPath(path: string): boolean {
  if (path.length === 0 || path.length > 260 || isAbsolute(path)) return false;
  if (path.includes("\\") || path.includes(":") || path.includes("\0"))
    return false;
  const segments = path.split("/");
  if (
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  )
    return false;
  if (segments.length === 1)
    return (ROOT_FILES as readonly string[]).includes(segments[0]!);
  return (
    (BUNDLE_FOLDERS as readonly string[]).includes(segments[0]!) &&
    TEXT_EXTENSIONS.test(path)
  );
}

async function assertNoLinks(root: string, directory: string): Promise<void> {
  const parts = relative(root, directory).split(sep).filter(Boolean);
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    const info = await lstat(current).catch(() => undefined);
    if (info === undefined) return;
    if (info.isSymbolicLink() || !info.isDirectory())
      throw new Error("Refused to write through a link in the user zone.");
  }
}
