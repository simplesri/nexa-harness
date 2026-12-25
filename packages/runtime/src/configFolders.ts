import { z } from "zod";
import {
  mergeZoneItems,
  safeEndpointSchema,
} from "@nexa-commons/sdk/config/policy";

/**
 * Folder-based publisher catalogs (`mcp/mcp.json`, `skills/<id>/SKILL.md`,
 * `prompts/*.md`, `voice/providers.json`) and how they merge with the user
 * zone. Pure and browser-safe: the extension host reads the files and passes
 * the parsed entries in. A user entry replaces the publisher entry with the
 * same id, a new id adds one, and `resourceOverrides` in `settings.json` turns
 * entries on or off without copying them.
 */

export type ZoneSource = "publisher" | "user";

const catalogIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);

// Characters cmd.exe would interpret when a server is launched through a
// Windows batch shim; rejected rather than escaped.
const UNSAFE_LAUNCH_CHARS = /[&|<>^%!"`\r\n\0]/u;
const launchTextSchema = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !UNSAFE_LAUNCH_CHARS.test(value), {
      message: "Shell metacharacters are not allowed in an MCP launch command.",
    });

export const MCP_TRANSPORTS = ["stdio", "http", "sse"] as const;
export type McpTransport = (typeof MCP_TRANSPORTS)[number];

export const mcpCatalogServerSchema = z
  .object({
    id: catalogIdSchema,
    name: z.string().trim().min(1).max(128),
    version: z.number().int().nonnegative().optional(),
    description: z.string().trim().max(500).optional(),
    transport: z.enum(MCP_TRANSPORTS),
    command: launchTextSchema(512).optional(),
    args: z.array(launchTextSchema(2_048)).max(64).optional(),
    url: safeEndpointSchema().optional(),
    enabledByDefault: z.boolean().optional(),
  })
  .strict()
  .superRefine((server, context) => {
    if (server.transport === "stdio") {
      if (server.command === undefined)
        context.addIssue({
          code: "custom",
          path: ["command"],
          message: "A stdio MCP server needs a command.",
        });
      if (server.url !== undefined)
        context.addIssue({
          code: "custom",
          path: ["url"],
          message: "A stdio MCP server does not take a url.",
        });
      return;
    }
    if (server.url === undefined)
      context.addIssue({
        code: "custom",
        path: ["url"],
        message: "An HTTP MCP server needs a url.",
      });
    if (server.command !== undefined || server.args !== undefined)
      context.addIssue({
        code: "custom",
        path: ["command"],
        message: "An HTTP MCP server does not take a command or args.",
      });
  });

export const mcpCatalogSchema = z
  .object({
    schemaVersion: z.literal(1).optional(),
    servers: z
      .array(mcpCatalogServerSchema)
      .max(64)
      .refine(
        (servers) =>
          new Set(servers.map(({ id }) => id)).size === servers.length,
        "MCP server IDs must be unique within a catalog.",
      ),
  })
  .strict();

export type McpCatalog = z.infer<typeof mcpCatalogSchema>;
export type McpCatalogServer = z.infer<typeof mcpCatalogServerSchema>;

/** A server written inline in `app-config.json`/`settings.json` before folder catalogs. */
export interface LegacyMcpServer {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly endpoint: string;
}

export interface EffectiveMcpServer {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly transport: McpTransport;
  /** URL for `http`/`sse`. */
  readonly endpoint?: string;
  /** Program for `stdio`. */
  readonly command?: string;
  readonly args: readonly string[];
  /**
   * Identity consent is bound to: the URL, or the stdio command line. A
   * publisher change to either asks the user again.
   */
  readonly fingerprint: string;
  readonly enabled: boolean;
  readonly source: ZoneSource;
  /** A user entry replaced a publisher entry with the same id. */
  readonly overridden: boolean;
}

/** Consent identity of a catalog entry; a legacy inline server keeps its endpoint. */
export function mcpFingerprint(
  server: Pick<McpCatalogServer, "transport" | "url" | "command" | "args">,
): string {
  return server.transport === "stdio"
    ? `stdio:${JSON.stringify([server.command ?? "", ...(server.args ?? [])])}`
    : (server.url ?? "");
}

/** The user-facing launch summary: the URL origin, or the stdio command line. */
export function mcpLaunchSummary(server: EffectiveMcpServer): string {
  if (server.transport !== "stdio") {
    try {
      return new URL(server.endpoint ?? "").origin;
    } catch {
      return "remote server";
    }
  }
  return [server.command ?? "", ...server.args].join(" ").slice(0, 256);
}

type McpEntry = Omit<EffectiveMcpServer, "source" | "overridden">;

function fromCatalog(server: McpCatalogServer): McpEntry {
  return {
    id: server.id,
    name: server.name,
    ...(server.description === undefined
      ? {}
      : { description: server.description }),
    transport: server.transport,
    ...(server.url === undefined ? {} : { endpoint: server.url }),
    ...(server.command === undefined ? {} : { command: server.command }),
    args: server.args ?? [],
    fingerprint: mcpFingerprint(server),
    enabled: server.enabledByDefault ?? false,
  };
}

function fromLegacy(server: LegacyMcpServer): McpEntry {
  return {
    id: server.id,
    name: server.name,
    transport: "http",
    endpoint: server.endpoint,
    args: [],
    fingerprint: server.endpoint,
    enabled: server.enabled,
  };
}

function byId<T extends { readonly id: string }>(
  ...lists: readonly (readonly T[])[]
): T[] {
  const entries = new Map<string, T>();
  for (const list of lists)
    for (const entry of list) entries.set(entry.id, entry);
  return [...entries.values()];
}

function withOverridden<
  T extends { readonly id: string; readonly source: ZoneSource },
>(
  merged: readonly T[],
  publisherIds: ReadonlySet<string>,
): (T & { readonly overridden: boolean })[] {
  return merged.map((entry) => ({
    ...entry,
    overridden: entry.source === "user" && publisherIds.has(entry.id),
  }));
}

export function resolveMcpServers(input: {
  readonly publisherInline?: readonly LegacyMcpServer[] | undefined;
  readonly userInline?: readonly LegacyMcpServer[] | undefined;
  readonly publisherCatalog?: McpCatalog | undefined;
  readonly userCatalog?: McpCatalog | undefined;
  readonly overrides?: Readonly<Record<string, boolean>> | undefined;
}): EffectiveMcpServer[] {
  const publisher = byId(
    (input.publisherInline ?? []).map(fromLegacy),
    (input.publisherCatalog?.servers ?? []).map(fromCatalog),
  );
  const user = byId(
    (input.userInline ?? []).map(fromLegacy),
    (input.userCatalog?.servers ?? []).map(fromCatalog),
  );
  return withOverridden(
    mergeZoneItems(publisher, user, input.overrides),
    new Set(publisher.map(({ id }) => id)),
  );
}

/** One `skills/<id>/SKILL.md`, as discovered by the host. */
export interface SkillCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly enabledByDefault: boolean;
}

/** A skill written inline in `app-config.json`/`settings.json` before folder catalogs. */
export interface LegacySkill {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
}

export interface EffectiveSkill {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly enabled: boolean;
  readonly source: ZoneSource;
  readonly overridden: boolean;
}

type SkillEntry = Omit<EffectiveSkill, "source" | "overridden">;

function fromSkillFolder(entry: SkillCatalogEntry): SkillEntry {
  return {
    id: entry.id,
    name: entry.name,
    ...(entry.description === undefined || entry.description.length === 0
      ? {}
      : { description: entry.description }),
    enabled: entry.enabledByDefault,
  };
}

export function resolveSkills(input: {
  readonly publisherInline?: readonly LegacySkill[] | undefined;
  readonly userInline?: readonly LegacySkill[] | undefined;
  readonly publisherFolder?: readonly SkillCatalogEntry[] | undefined;
  readonly userFolder?: readonly SkillCatalogEntry[] | undefined;
  readonly overrides?: Readonly<Record<string, boolean>> | undefined;
}): EffectiveSkill[] {
  const publisher = byId<SkillEntry>(
    input.publisherInline ?? [],
    (input.publisherFolder ?? []).map(fromSkillFolder),
  );
  const user = byId<SkillEntry>(
    input.userInline ?? [],
    (input.userFolder ?? []).map(fromSkillFolder),
  );
  return withOverridden(
    mergeZoneItems(publisher, user, input.overrides),
    new Set(publisher.map(({ id }) => id)),
  );
}

/** Availability conditions a harness prompt source may declare. */
export const PROMPT_CONDITIONS = [
  "always",
  "agent",
  "browser-tools",
  "knowledge",
] as const;
export type PromptCondition = (typeof PROMPT_CONDITIONS)[number];

/** One merged prompt source, without its body. */
export interface PromptCatalogEntry {
  readonly id: string;
  readonly order: number;
  readonly kind: "persona" | "section";
  readonly condition: string;
  readonly source: ZoneSource;
  readonly overridden: boolean;
}

export interface EffectivePrompt extends PromptCatalogEntry {
  /** The user's toggle; the persona is always on. */
  readonly enabled: boolean;
}

export function resolvePrompts(
  entries: readonly PromptCatalogEntry[] | undefined,
  overrides: Readonly<Record<string, boolean>> | undefined,
): EffectivePrompt[] {
  return (entries ?? []).map((entry) => ({
    ...entry,
    enabled:
      entry.kind === "persona" ||
      !Object.hasOwn(overrides ?? {}, entry.id) ||
      overrides?.[entry.id] === true,
  }));
}

/** Turns a kebab-case id into a readable title (`working-policy` → `Working policy`). */
export function catalogTitle(id: string): string {
  const words = id.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
