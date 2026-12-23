import { z } from "zod";

/**
 * Publisher-tunable harness preferences (context, budgets, memory, MCP).
 * Code owns the bounds; the publisher zone supplies defaults and the user zone
 * overrides them. Memory consent (`memory.enabled`) is user-zone only.
 */
export const HARNESS_SECTIONS = ["context", "budget", "memory", "mcp"] as const;
export type HarnessSection = (typeof HARNESS_SECTIONS)[number];

interface NumberDescriptor {
  readonly kind: "number";
  readonly min: number;
  readonly max: number;
  readonly default: number;
}
interface BooleanDescriptor {
  readonly kind: "boolean";
  readonly default: boolean;
  /** True when only the user zone may set it (consent). */
  readonly userOnly?: boolean;
}

export interface HarnessPreferenceDescriptor {
  readonly key: HarnessPreferenceKey;
  readonly section: HarnessSection;
  readonly field: string;
  readonly label: string;
  readonly description: string;
  readonly spec: NumberDescriptor | BooleanDescriptor;
}

const num = (min: number, max: number, def: number): NumberDescriptor => ({
  kind: "number",
  min,
  max,
  default: def,
});

export const HARNESS_PREFERENCE_KEYS = [
  "context.autoCompact",
  "context.compactThresholdPercent",
  "context.keepRecentMessages",
  "budget.maxTurnSeconds",
  "budget.maxToolCalls",
  "budget.maxTurnTokens",
  "budget.maxSessionTokens",
  "memory.enabled",
  "memory.retentionDays",
  "memory.recallResults",
  "mcp.callTimeoutSeconds",
] as const;
export type HarnessPreferenceKey = (typeof HARNESS_PREFERENCE_KEYS)[number];

export const HARNESS_PREFERENCE_DESCRIPTORS: readonly HarnessPreferenceDescriptor[] =
  [
    {
      key: "context.autoCompact",
      section: "context",
      field: "autoCompact",
      label: "Compact automatically",
      description:
        "Summarize older messages before a turn when the context nears the model window. The original history is kept.",
      spec: { kind: "boolean", default: true },
    },
    {
      key: "context.compactThresholdPercent",
      section: "context",
      field: "compactThresholdPercent",
      label: "Compaction threshold (%)",
      description: "Context occupancy that triggers automatic compaction.",
      spec: num(50, 95, 80),
    },
    {
      key: "context.keepRecentMessages",
      section: "context",
      field: "keepRecentMessages",
      label: "Recent messages kept verbatim",
      description: "Messages that are never summarized by compaction.",
      spec: num(2, 40, 6),
    },
    {
      key: "budget.maxTurnSeconds",
      section: "budget",
      field: "maxTurnSeconds",
      label: "Turn time limit (seconds)",
      description: "An Agent turn stops cleanly when this time is used.",
      spec: num(30, 7_200, 1_800),
    },
    {
      key: "budget.maxToolCalls",
      section: "budget",
      field: "maxToolCalls",
      label: "Tool calls per turn",
      description: "Maximum tool calls, including MCP calls, in one turn.",
      spec: num(1, 200, 60),
    },
    {
      key: "budget.maxTurnTokens",
      section: "budget",
      field: "maxTurnTokens",
      label: "Tokens per turn",
      description:
        "Provider-reported input and output tokens one turn may use. Unreported usage is disclosed, not guessed.",
      spec: num(1_000, 50_000_000, 2_000_000),
    },
    {
      key: "budget.maxSessionTokens",
      section: "budget",
      field: "maxSessionTokens",
      label: "Tokens per chat",
      description:
        "Parent budget shared by every turn in the chat, including compaction.",
      spec: num(10_000, 500_000_000, 20_000_000),
    },
    {
      key: "memory.enabled",
      section: "memory",
      field: "enabled",
      label: "Use local memory",
      description:
        "Your consent for the agent to recall and (with approval) save memories on this computer. Nothing is uploaded.",
      spec: { kind: "boolean", default: false, userOnly: true },
    },
    {
      key: "memory.retentionDays",
      section: "memory",
      field: "retentionDays",
      label: "Retention (days)",
      description: "Unpinned memories older than this are deleted.",
      spec: num(1, 3_650, 180),
    },
    {
      key: "memory.recallResults",
      section: "memory",
      field: "recallResults",
      label: "Memories per recall",
      description: "Maximum memories returned to the agent per recall.",
      spec: num(1, 20, 5),
    },
    {
      key: "mcp.callTimeoutSeconds",
      section: "mcp",
      field: "callTimeoutSeconds",
      label: "MCP call timeout (seconds)",
      description: "How long one MCP tool call may run.",
      spec: num(5, 600, 120),
    },
  ];

function descriptor(key: HarnessPreferenceKey): HarnessPreferenceDescriptor {
  const found = HARNESS_PREFERENCE_DESCRIPTORS.find((item) => item.key === key);
  if (found === undefined) throw new Error(`Unknown preference ${key}`);
  return found;
}

function sectionSchema(section: HarnessSection, zone: "publisher" | "user") {
  const shape: Record<string, z.ZodType> = {};
  for (const item of HARNESS_PREFERENCE_DESCRIPTORS) {
    if (item.section !== section) continue;
    if (item.spec.kind === "boolean") {
      if (item.spec.userOnly === true && zone === "publisher") continue;
      shape[item.field] = z.boolean().optional();
    } else {
      shape[item.field] = z
        .number()
        .int()
        .min(item.spec.min)
        .max(item.spec.max)
        .optional();
    }
  }
  if (section === "memory" && zone === "publisher")
    shape["available"] = z.boolean().optional();
  return z.object(shape).strict().optional();
}

export const harnessPublisherFields = Object.fromEntries(
  HARNESS_SECTIONS.map((section) => [
    section,
    sectionSchema(section, "publisher"),
  ]),
) as Record<HarnessSection, ReturnType<typeof sectionSchema>>;
export const harnessUserFields = Object.fromEntries(
  HARNESS_SECTIONS.map((section) => [section, sectionSchema(section, "user")]),
) as Record<HarnessSection, ReturnType<typeof sectionSchema>>;

type ZoneValues = Partial<
  Record<HarnessSection, Record<string, unknown> | undefined>
>;

export interface EffectiveHarnessSettings {
  readonly context: {
    readonly autoCompact: boolean;
    readonly compactThresholdPercent: number;
    readonly keepRecentMessages: number;
  };
  readonly budget: {
    readonly maxTurnSeconds: number;
    readonly maxToolCalls: number;
    readonly maxTurnTokens: number;
    readonly maxSessionTokens: number;
  };
  readonly memory: {
    /** Publisher offers memory; memory stays off unless the user also consents. */
    readonly available: boolean;
    readonly enabled: boolean;
    readonly retentionDays: number;
    readonly recallResults: number;
  };
  readonly mcp: { readonly callTimeoutSeconds: number };
}

export type HarnessPreferenceSource = "user" | "publisher" | "default";

export interface HarnessPreferenceView {
  readonly key: HarnessPreferenceKey;
  readonly value: number | boolean;
  readonly source: HarnessPreferenceSource;
}

function lookup(
  zone: ZoneValues | undefined,
  item: HarnessPreferenceDescriptor,
): unknown {
  return zone?.[item.section]?.[item.field];
}

export function describeHarnessPreferences(
  publisher: ZoneValues | undefined,
  user: ZoneValues | undefined,
): readonly HarnessPreferenceView[] {
  return HARNESS_PREFERENCE_DESCRIPTORS.map((item) => {
    const userValue = lookup(user, item);
    if (userValue !== undefined)
      return { key: item.key, value: userValue as number, source: "user" };
    const publisherValue =
      item.spec.kind === "boolean" && item.spec.userOnly === true
        ? undefined
        : lookup(publisher, item);
    if (publisherValue !== undefined)
      return {
        key: item.key,
        value: publisherValue as number,
        source: "publisher",
      };
    return { key: item.key, value: item.spec.default, source: "default" };
  });
}

export function resolveHarnessSettings(
  publisher: ZoneValues | undefined,
  user: ZoneValues | undefined,
): EffectiveHarnessSettings {
  const values = new Map(
    describeHarnessPreferences(publisher, user).map(({ key, value }) => [
      key,
      value,
    ]),
  );
  const n = (key: HarnessPreferenceKey) => values.get(key) as number;
  const b = (key: HarnessPreferenceKey) => values.get(key) as boolean;
  const available = publisher?.memory?.["available"] !== false;
  return {
    context: {
      autoCompact: b("context.autoCompact"),
      compactThresholdPercent: n("context.compactThresholdPercent"),
      keepRecentMessages: n("context.keepRecentMessages"),
    },
    budget: {
      maxTurnSeconds: n("budget.maxTurnSeconds"),
      maxToolCalls: n("budget.maxToolCalls"),
      maxTurnTokens: n("budget.maxTurnTokens"),
      maxSessionTokens: n("budget.maxSessionTokens"),
    },
    memory: {
      available,
      enabled: available && b("memory.enabled"),
      retentionDays: n("memory.retentionDays"),
      recallResults: n("memory.recallResults"),
    },
    mcp: { callTimeoutSeconds: n("mcp.callTimeoutSeconds") },
  };
}

/** Validates one preference value; `null` clears the user override. */
export function validateHarnessPreference(
  key: HarnessPreferenceKey,
  value: number | boolean | null,
): number | boolean | null {
  if (value === null) return null;
  const { spec } = descriptor(key);
  if (spec.kind === "boolean") {
    if (typeof value !== "boolean") throw new Error("Expected true or false.");
    return value;
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < spec.min ||
    value > spec.max
  )
    throw new Error(`Expected a whole number from ${spec.min} to ${spec.max}.`);
  return value;
}

/** Returns a copy of the user zone with one preference set or cleared. */
export function applyHarnessPreference<T extends ZoneValues>(
  user: T,
  key: HarnessPreferenceKey,
  value: number | boolean | null,
): T {
  const item = descriptor(key);
  const checked = validateHarnessPreference(key, value);
  const section: Record<string, unknown> = { ...user[item.section] };
  if (checked === null) delete section[item.field];
  else section[item.field] = checked;
  const next: ZoneValues = { ...user };
  if (Object.keys(section).length === 0) delete next[item.section];
  else next[item.section] = section;
  return next as T;
}
