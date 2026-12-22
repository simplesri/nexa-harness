import { z } from "zod";

export const LOG_SEVERITY = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
  silent: Number.POSITIVE_INFINITY,
} as const;

export type LogThreshold = keyof typeof LOG_SEVERITY;
export type LogLevel = Exclude<LogThreshold, "silent">;

export const LOG_SINK_IDS = ["console", "file", "database", "output"] as const;
export type LogSinkId = (typeof LOG_SINK_IDS)[number];

export const MODULE_PATTERN =
  /^(?:extension|webview|harness|storage|observability)(?:\.[a-z0-9-]{1,32}){0,6}$/u;
export const DIAGNOSTIC_CODE_PATTERN = /^[a-z][a-z0-9._-]{0,95}$/u;

const thresholdSchema = z.enum([
  "trace",
  "debug",
  "info",
  "warn",
  "error",
  "fatal",
  "silent",
]);
const modulePrefixSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}(?:\.[a-z0-9-]{1,32}){0,6}$/u);
const moduleRulesSchema = z
  .record(modulePrefixSchema, thresholdSchema)
  .refine((rules) => Object.keys(rules).length <= 64, {
    message: "At most 64 module rules are supported.",
  });

const sinkBase = {
  enabled: z.boolean(),
  level: thresholdSchema,
  modules: moduleRulesSchema.default({}),
};

const DEFAULT_SINKS = {
  console: { enabled: false, level: "info", modules: {} },
  file: {
    enabled: true,
    level: "debug",
    modules: {},
    maxFileMiB: 20,
    maxFiles: 10,
  },
  database: { enabled: true, level: "info", modules: {}, maxMiB: 200 },
  output: {
    enabled: true,
    level: "info",
    modules: {},
    followEditorLevel: true,
  },
} as const;

export const loggingConfigSchema = z
  .object({
    level: thresholdSchema.default("info"),
    modules: moduleRulesSchema.default({}),
    retentionDays: z.number().int().min(1).max(365).default(14),
    sinks: z
      .object({
        console: z
          .object(sinkBase)
          .strict()
          .default({ ...DEFAULT_SINKS.console, modules: {} }),
        file: z
          .object({
            ...sinkBase,
            maxFileMiB: z.number().int().min(1).max(200).default(20),
            maxFiles: z.number().int().min(2).max(100).default(10),
          })
          .strict()
          .default({ ...DEFAULT_SINKS.file, modules: {} }),
        database: z
          .object({
            ...sinkBase,
            maxMiB: z.number().int().min(8).max(2_048).default(200),
          })
          .strict()
          .default({ ...DEFAULT_SINKS.database, modules: {} }),
        output: z
          .object({ ...sinkBase, followEditorLevel: z.boolean().default(true) })
          .strict()
          .default({ ...DEFAULT_SINKS.output, modules: {} }),
      })
      .strict()
      .default({
        console: { ...DEFAULT_SINKS.console, modules: {} },
        file: { ...DEFAULT_SINKS.file, modules: {} },
        database: { ...DEFAULT_SINKS.database, modules: {} },
        output: { ...DEFAULT_SINKS.output, modules: {} },
      }),
    events: z
      .object({
        persist: z.boolean().default(true),
        retentionDays: z.number().int().min(1).max(365).default(7),
        ringBufferRecords: z.number().int().min(100).max(50_000).default(5_000),
      })
      .strict()
      .default({ persist: true, retentionDays: 7, ringBufferRecords: 5_000 }),
  })
  .strict();

export type LoggingConfig = z.infer<typeof loggingConfigSchema>;
export type LoggingConfigInput = z.input<typeof loggingConfigSchema>;

export const DEFAULT_LOGGING_CONFIG: LoggingConfig = Object.freeze(
  loggingConfigSchema.parse({}),
);

export function parseLogThreshold(value: unknown): LogThreshold | undefined {
  const parsed = thresholdSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Validates user logging settings, merging each partial per-sink object over
 * that sink's defaults so `{ file: { level: "trace" } }` is accepted.
 * Unknown sinks and keys still fail strict validation.
 */
export function parseLoggingConfig(input: unknown): LoggingConfig | undefined {
  if (!isPlainObject(input)) return undefined;
  const sinks = input["sinks"];
  let merged: Record<string, unknown> = input;
  if (isPlainObject(sinks)) {
    const defaults: Record<string, object> = DEFAULT_LOGGING_CONFIG.sinks;
    const mergedSinks: Record<string, unknown> = {};
    for (const [id, value] of Object.entries(sinks)) {
      const base = Object.hasOwn(defaults, id) ? defaults[id] : undefined;
      mergedSinks[id] =
        base !== undefined && isPlainObject(value)
          ? { ...base, ...value }
          : value;
    }
    merged = { ...input, sinks: mergedSinks };
  }
  const parsed = loggingConfigSchema.safeParse(merged);
  return parsed.success ? parsed.data : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Longest dotted-segment prefix match: `harness` matches `harness.chat` but
 * not `harnessx`.
 */
export function resolveModuleRule(
  rules: Readonly<Record<string, LogThreshold>>,
  module: string,
): LogThreshold | undefined {
  let candidate = module;
  for (;;) {
    if (Object.hasOwn(rules, candidate)) return rules[candidate];
    const dot = candidate.lastIndexOf(".");
    if (dot < 0) return undefined;
    candidate = candidate.slice(0, dot);
  }
}

export function moduleThreshold(
  config: LoggingConfig,
  module: string,
): LogThreshold {
  return resolveModuleRule(config.modules, module) ?? config.level;
}

export function sinkThreshold(
  config: LoggingConfig,
  sink: LogSinkId,
  module: string,
  editorThreshold?: LogThreshold,
): LogThreshold {
  const settings = config.sinks[sink];
  if (!settings.enabled) return "silent";
  const specific = resolveModuleRule(settings.modules, module);
  if (specific !== undefined) return specific;
  if (
    sink === "output" &&
    config.sinks.output.followEditorLevel &&
    editorThreshold !== undefined
  )
    return editorThreshold;
  return settings.level;
}

export function passes(level: LogLevel, threshold: LogThreshold): boolean {
  return LOG_SEVERITY[level] >= LOG_SEVERITY[threshold];
}

/**
 * A record reaches a sink only when it passes both the module gate and that
 * sink's threshold; a silent module cannot be re-enabled by a sink rule.
 */
export function acceptsRecord(
  config: LoggingConfig,
  sink: LogSinkId,
  module: string,
  level: LogLevel,
  editorThreshold?: LogThreshold,
): boolean {
  return (
    passes(level, moduleThreshold(config, module)) &&
    passes(level, sinkThreshold(config, sink, module, editorThreshold))
  );
}

/**
 * Applies an in-memory troubleshooting level over the configured snapshot. It
 * lowers the module gate and the persistent sinks, never enables a disabled
 * sink, and never changes the editor-controlled output channel.
 */
export function withDiagnosticsOverride(
  config: LoggingConfig,
  level: LogThreshold | undefined,
): LoggingConfig {
  if (level === undefined) return config;
  return Object.freeze({
    ...config,
    level,
    modules: {},
    sinks: {
      ...config.sinks,
      file: { ...config.sinks.file, level, modules: {} },
      database: { ...config.sinks.database, level, modules: {} },
      console: { ...config.sinks.console, level, modules: {} },
    },
  });
}
