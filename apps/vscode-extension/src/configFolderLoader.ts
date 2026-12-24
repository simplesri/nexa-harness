import { readdir } from "node:fs/promises";
import {
  voiceCatalogSchema,
  type VoiceCatalog,
} from "@nexa-commons/sdk/protocol";
import {
  mergePromptSources,
  parsePromptSource,
  parseSkillMetadata,
  readContainedFile,
  renderPrompt,
  type MergedPromptSource,
  type PromptSource,
} from "@nexa-commons/sdk/resources";
import {
  mcpCatalogSchema,
  PROMPT_CONDITIONS,
  type ConfigIssue,
  type McpCatalog,
  type SkillCatalogEntry,
  type VoiceProviderView,
} from "@nexa-harness/runtime";

/**
 * Reads the folder-based configuration of one zone (publisher or user). Every
 * read is bounded and contained to the zone root, so a symlink or junction
 * cannot redirect it. A broken publisher prompt set is fatal (chat needs a
 * prompt); everything else is skipped and reported as a {@link ConfigIssue}
 * so one bad user file never blocks chat.
 */

export type Zone = "publisher" | "user";

export const MAX_PROMPT_BYTES = 64 * 1024;
export const MAX_SKILL_BYTES = 24_000;
export const MAX_CATALOG_BYTES = 256 * 1024;
const MAX_FOLDER_ENTRIES = 64;
const CATALOG_ID = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** Every variable a prompt may use; values here are only for the load-time trial render. */
export const PROMPT_VARIABLES = [
  "workspaceRoot",
  "platform",
  "shellName",
  "shellNote",
  "date",
  "windows",
  "agent",
  "modelSeesImages",
] as const;
export type PromptVariableName = (typeof PROMPT_VARIABLES)[number];

/** A front-matter-less `assistant.md`, the single prompt file before prompt folders. */
const LEGACY_PROMPT_FILE = "assistant.md";

export interface ZonePrompts {
  readonly sources: readonly PromptSource[];
  /** Prompt id → file name inside `prompts/`. */
  readonly files: Readonly<Record<string, string>>;
}

export interface LoadedPrompts {
  readonly sources: readonly MergedPromptSource[];
  readonly files: {
    readonly publisher: Readonly<Record<string, string>>;
    readonly user: Readonly<Record<string, string>>;
  };
}

export class ConfigIssues {
  readonly #issues: ConfigIssue[] = [];
  add(zone: Zone, file: string, error: unknown): void {
    if (this.#issues.length >= 50) return;
    const message = error instanceof Error ? error.message : String(error);
    this.#issues.push({
      zone,
      file: file.slice(0, 256),
      message: message.slice(0, 500) || "Invalid file.",
    });
  }
  list(): readonly ConfigIssue[] {
    return [...this.#issues];
  }
}

export function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "missing")
  );
}

async function listEntries(
  root: string,
  folder: string,
  kind: "file" | "directory",
): Promise<string[]> {
  try {
    const entries = await readdir(`${root}/${folder}`, { withFileTypes: true });
    // Dirent reports links (including junctions) as neither file nor directory.
    return entries
      .filter((entry) =>
        kind === "file" ? entry.isFile() : entry.isDirectory(),
      )
      .map(({ name }) => name)
      .sort((left, right) => left.localeCompare(right))
      .slice(0, MAX_FOLDER_ENTRIES);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

function legacyPersona(file: string, text: string): PromptSource {
  const lines = text.replaceAll("\r\n", "\n").trim().split("\n");
  if (lines.join("").trim().length === 0)
    throw new Error(`prompt-files: ${file}: the body is empty`);
  return {
    id: "persona",
    order: 0,
    kind: "persona",
    join: "newline",
    enabled: "always",
    renderer: "static",
    lines,
  };
}

function trialRender(source: PromptSource): void {
  const variables = Object.fromEntries(
    PROMPT_VARIABLES.map((name) => [name, "x"]),
  );
  renderPrompt(source.lines, source.join, variables);
}

/** Reads `prompts/*.md` of one zone; `strict` throws on the first bad file. */
export async function readZonePrompts(
  root: string,
  zone: Zone,
  issues: ConfigIssues,
  strict: boolean,
): Promise<ZonePrompts> {
  const sources: PromptSource[] = [];
  const files: Record<string, string> = {};
  const names = (await listEntries(root, "prompts", "file")).filter((name) =>
    name.toLowerCase().endsWith(".md"),
  );
  for (const name of names) {
    try {
      const text = await readContainedFile(root, ["prompts", name], {
        maxBytes: MAX_PROMPT_BYTES,
      });
      const source =
        name === LEGACY_PROMPT_FILE && !text.startsWith("---")
          ? legacyPersona(name, text)
          : parsePromptSource(name, text, { conditions: PROMPT_CONDITIONS });
      trialRender(source);
      if (Object.hasOwn(files, source.id))
        throw new Error(`prompt-files: duplicate prompt id "${source.id}"`);
      sources.push(source);
      files[source.id] = name;
    } catch (error) {
      if (strict) throw error;
      issues.add(zone, `prompts/${name}`, error);
    }
  }
  return { sources, files };
}

/**
 * Merges the zones. A legacy `assistant.md` only stands in while the
 * publisher has no prompt folder; a user set that breaks validation (two
 * personas, a shared order) is reported and ignored as a whole.
 */
export function mergeZonePrompts(
  publisher: ZonePrompts,
  user: ZonePrompts,
  issues: ConfigIssues,
): LoadedPrompts {
  try {
    return {
      sources: mergePromptSources(publisher.sources, user.sources),
      files: { publisher: publisher.files, user: user.files },
    };
  } catch (error) {
    if (user.sources.length === 0) throw error;
    issues.add("user", "prompts", error);
    return {
      sources: mergePromptSources(publisher.sources, []),
      files: { publisher: publisher.files, user: {} },
    };
  }
}

/** Discovers `skills/<id>/SKILL.md` in one zone. */
export async function readZoneSkills(
  root: string,
  zone: Zone,
  issues: ConfigIssues,
): Promise<SkillCatalogEntry[]> {
  const skills: SkillCatalogEntry[] = [];
  for (const id of await listEntries(root, "skills", "directory")) {
    if (!CATALOG_ID.test(id)) {
      issues.add(
        zone,
        `skills/${id}`,
        "Skill folder names must be lowercase letters, digits and dashes.",
      );
      continue;
    }
    try {
      const text = await readContainedFile(root, ["skills", id, "SKILL.md"], {
        maxBytes: MAX_SKILL_BYTES,
      });
      const meta = parseSkillMetadata(text, `${id}/SKILL.md`);
      skills.push({
        id,
        name: meta.name.slice(0, 128) || id,
        description: meta.description,
        enabledByDefault: meta.enabledByDefault,
      });
    } catch (error) {
      issues.add(zone, `skills/${id}/SKILL.md`, error);
    }
  }
  return skills;
}

async function readJson(
  root: string,
  segments: readonly string[],
): Promise<unknown> {
  return JSON.parse(
    await readContainedFile(root, segments, { maxBytes: MAX_CATALOG_BYTES }),
  ) as unknown;
}

export async function readZoneMcp(
  root: string,
  zone: Zone,
  issues: ConfigIssues,
): Promise<McpCatalog | undefined> {
  try {
    return mcpCatalogSchema.parse(await readJson(root, ["mcp", "mcp.json"]));
  } catch (error) {
    if (!isMissing(error)) issues.add(zone, "mcp/mcp.json", error);
    return undefined;
  }
}

export async function readZoneVoice(
  root: string,
  zone: Zone,
  issues: ConfigIssues,
): Promise<VoiceCatalog | undefined> {
  try {
    return voiceCatalogSchema.parse(
      await readJson(root, ["voice", "providers.json"]),
    );
  } catch (error) {
    if (!isMissing(error)) issues.add(zone, "voice/providers.json", error);
    return undefined;
  }
}

/** Voice providers by id; a user entry replaces the publisher one. */
export function mergeVoiceProviders(
  publisher: VoiceCatalog | undefined,
  user: VoiceCatalog | undefined,
): VoiceProviderView[] {
  const merged = new Map<string, VoiceProviderView>();
  const view = (
    provider: VoiceCatalog["providers"][number],
    source: Zone,
  ): VoiceProviderView => ({
    id: provider.id.slice(0, 64),
    label: provider.label.slice(0, 128),
    mode: provider.mode,
    capabilities: [...new Set(provider.capabilities)],
    enabled: provider.enabled,
    source,
    overridden: source === "user" && merged.has(provider.id),
  });
  for (const provider of publisher?.providers ?? [])
    merged.set(provider.id, view(provider, "publisher"));
  for (const provider of user?.providers ?? [])
    merged.set(provider.id, view(provider, "user"));
  return [...merged.values()].slice(0, 32);
}
