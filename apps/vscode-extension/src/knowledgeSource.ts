import { isAbsolute, join } from "node:path";
import { MAX_KNOWLEDGE_SOURCE_PATH_CHARS } from "@nexa-harness/runtime";
import { JsonStateFile } from "./atomicFile.js";
import type { Logger } from "./logging.js";

export const KNOWLEDGE_SOURCE_FILENAME = "source.json";

/**
 * The Knowledge tab's project source folder, kept in the user zone
 * (`knowledge\source.json`) so each workspace project remembers which code base
 * its project knowledge is built from. Absent means the active project folder.
 */
interface KnowledgeSourceState {
  sourceRoot?: string;
}

/** One absolute folder path, or `undefined` when the value is not usable. */
export function validSourceRoot(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_KNOWLEDGE_SOURCE_PATH_CHARS)
    return undefined;
  if (trimmed.includes("\0")) return undefined;
  if (!isAbsolute(trimmed)) return undefined;
  return trimmed;
}

function parseState(raw: unknown): KnowledgeSourceState {
  if (typeof raw !== "object" || raw === null) return {};
  const sourceRoot = validSourceRoot(
    (raw as Record<string, unknown>)["sourceRoot"],
  );
  return sourceRoot === undefined ? {} : { sourceRoot };
}

/** The user-zone file path, or `undefined` when no project is open. */
export function knowledgeSourceStorePath(
  userRoot: string | undefined,
): string | undefined {
  return userRoot === undefined
    ? undefined
    : join(userRoot, "knowledge", KNOWLEDGE_SOURCE_FILENAME);
}

export class KnowledgeSourceStore {
  readonly #file: JsonStateFile<KnowledgeSourceState>;
  readonly #logger: Logger;

  constructor(path: string | undefined, logger: Logger) {
    this.#logger = logger;
    this.#file = new JsonStateFile({
      path,
      create: parseState,
      serialize: (state) => ({
        schemaVersion: 1,
        ...(state.sourceRoot === undefined
          ? {}
          : { sourceRoot: state.sourceRoot }),
      }),
      onUnreadable: () => logger.log("warn", "knowledge.source.unreadable"),
    });
  }

  async sourceRoot(): Promise<string | undefined> {
    return (await this.#file.current()).sourceRoot;
  }

  /** Persists the chosen source folder; an invalid path is rejected, saving nothing. */
  async set(sourceRoot: string): Promise<void> {
    const value = validSourceRoot(sourceRoot);
    if (value === undefined)
      throw new Error("The knowledge source folder must be an absolute path.");
    await this.#file.update((state) => {
      state.sourceRoot = value;
    });
    this.#logger.log("info", "knowledge.source.saved");
  }

  async clear(): Promise<void> {
    await this.#file.update((state) => {
      delete state.sourceRoot;
    });
    this.#logger.log("info", "knowledge.source.cleared");
  }
}
