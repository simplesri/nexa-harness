import { z } from "zod";

const MAX_SEARCH_BYTES = 4096;
const MAX_MATCHES = 5;
export const MAX_LOCAL_SCRIPT_STRING_CHARS = 4096;
/** Flat JavaScript entrypoints relative to the scripts folder; Windows device names are rejected. */
export const LOCAL_SCRIPT_FILE_PATTERN =
  /^javascript\/(?!(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\.)(?:[a-z0-9][a-z0-9_-]*)\.js$/;
const catalogId = z
  .string()
  .max(80)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
const category = z
  .string()
  .max(40)
  .regex(/^[a-z][a-z0-9_-]*$/);
const label = z.string().trim().min(1).max(256);
const parameterName = z
  .string()
  .max(64)
  .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
  .refine((name) => name !== "constructor" && name !== "prototype");
const parameter = z
  .strictObject({
    type: z.enum(["string", "boolean", "integer", "number"]),
    description: label.optional(),
  })
  .readonly();
const parameters = z
  .strictObject({
    type: z.literal("object"),
    properties: z
      .record(parameterName, parameter)
      .refine(
        (properties) => Object.keys(properties).length <= 16,
        "Too many script parameters.",
      )
      .readonly(),
    required: z.array(parameterName).max(16).readonly().optional(),
    additionalProperties: z.literal(false),
  })
  .refine(
    ({ properties, required = [] }) =>
      new Set(required).size === required.length &&
      required.every((name) => Object.hasOwn(properties, name)),
    "Invalid required script parameters.",
  )
  .readonly();

const catalogEntry = z
  .strictObject({
    id: catalogId,
    description: label,
    category,
    tags: z.array(label).max(12).readonly().optional(),
    aliases: z.array(label).max(12).readonly().optional(),
    file: z.string().max(120).regex(LOCAL_SCRIPT_FILE_PATTERN),
    enabled: z.boolean().optional(),
    default: z.boolean().optional(),
    parameters,
    readPathParams: z.array(parameterName).max(16).readonly().optional(),
    timeoutMs: z.number().int().positive().optional(),
    requires: z.array(category).max(8).readonly().optional(),
  })
  .refine(
    ({ parameters, readPathParams = [] }) =>
      new Set(readPathParams).size === readPathParams.length &&
      readPathParams.every(
        (name) =>
          Object.hasOwn(parameters.properties, name) &&
          parameters.properties[name]?.type === "string",
      ),
    "Script file inputs must reference declared string parameters.",
  )
  .readonly();

const catalogSchema = z.array(catalogEntry).max(500).readonly();
const snapshotVersionSchema = z.string().trim().min(1).max(128);
const searchInputSchema = z.strictObject({
  query: z.string().trim().min(1).max(256),
  category: category.optional(),
  limit: z.number().int().min(1).max(MAX_MATCHES).optional(),
});

export type LocalScriptEntry = z.infer<typeof catalogEntry>;

export interface LocalScriptCatalog {
  readonly snapshotVersion: string;
  readonly entries: readonly LocalScriptEntry[];
}

export type LocalScriptDescriptor = Pick<
  LocalScriptEntry,
  "id" | "description" | "category" | "parameters"
>;

export interface LocalScriptSearchResult {
  readonly snapshotVersion: string;
  readonly matches: readonly LocalScriptDescriptor[];
}

function descriptor({
  id,
  description,
  category,
  parameters,
}: LocalScriptEntry): LocalScriptDescriptor {
  return { id, description, category, parameters };
}

function resultBytes(result: LocalScriptSearchResult): number {
  return new TextEncoder().encode(JSON.stringify(result)).byteLength;
}

export function parseLocalScriptCatalog(
  snapshotVersion: string,
  value: unknown,
): LocalScriptCatalog {
  const version = snapshotVersionSchema.parse(snapshotVersion);
  const entries = catalogSchema.parse(value);
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) throw new Error("Duplicate local script ID.");
    seen.add(entry.id);
    if (
      resultBytes({ snapshotVersion: version, matches: [descriptor(entry)] }) >
      MAX_SEARCH_BYTES
    ) {
      throw new Error(
        "Local script descriptor exceeds the search response limit.",
      );
    }
  }
  return Object.freeze({ snapshotVersion: version, entries });
}

export type LocalScriptArguments = Readonly<
  Record<string, string | number | boolean>
>;

/** Validates model-supplied arguments against the entry's closed parameter schema. */
export function parseLocalScriptArguments(
  entry: LocalScriptEntry,
  value: unknown,
): LocalScriptArguments {
  const required = new Set(entry.parameters.required ?? []);
  const shape: Record<string, z.ZodType> = {};
  for (const [name, { type }] of Object.entries(entry.parameters.properties)) {
    const field =
      type === "string"
        ? z.string().max(MAX_LOCAL_SCRIPT_STRING_CHARS)
        : type === "boolean"
          ? z.boolean()
          : type === "integer"
            ? z.number().int()
            : z.number();
    shape[name] = required.has(name) ? field : field.optional();
  }
  return z.strictObject(shape).parse(value) as LocalScriptArguments;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function searchLocalScripts(
  catalog: LocalScriptCatalog,
  input: unknown,
  canDiscover: (entry: LocalScriptEntry) => boolean,
): LocalScriptSearchResult {
  const {
    query,
    category,
    limit = MAX_MATCHES,
  } = searchInputSchema.parse(input);
  if (
    category !== undefined &&
    !catalog.entries.some((entry) => entry.category === category)
  ) {
    throw new Error("Unknown local script category.");
  }
  const phrase = normalize(query);
  const matches: LocalScriptDescriptor[] = [];
  const result = { snapshotVersion: catalog.snapshotVersion, matches };
  if (!phrase) return result;

  const words = new Set(phrase.split(" "));
  const exactId = query.toLowerCase();
  const candidates = catalog.entries.flatMap((entry) => {
    if (
      entry.enabled === false ||
      (category !== undefined && entry.category !== category) ||
      !canDiscover(entry)
    )
      return [];
    const id = normalize(entry.id);
    const aliases = (entry.aliases ?? []).map(normalize);
    const names = new Set(
      [id, ...aliases, ...(entry.tags ?? []).map(normalize)]
        .join(" ")
        .split(" "),
    );
    const description = new Set(normalize(entry.description).split(" "));
    let score = (id === phrase ? 100 : 0) + (aliases.includes(phrase) ? 80 : 0);
    for (const word of words)
      score += names.has(word) ? 5 : description.has(word) ? 2 : 0;
    return score > 0
      ? [{ entry, score, exact: Number(entry.id === exactId) }]
      : [];
  });
  candidates.sort(
    (a, b) =>
      b.exact - a.exact ||
      b.score - a.score ||
      (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0),
  );
  for (const { entry } of candidates.slice(0, limit)) {
    const match = descriptor(entry);
    if (
      resultBytes({ ...result, matches: [...matches, match] }) >
      MAX_SEARCH_BYTES
    )
      break;
    matches.push(match);
  }
  return result;
}
