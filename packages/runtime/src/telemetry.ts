import { z } from "zod";

const eventTypeSchema = z.enum([
  "run.started",
  "run.finished",
  "run.failed",
  "run.cancelled",
]);

const telemetryMetadataSchema = z
  .object({
    eventType: eventTypeSchema,
    schemaVersion: z.literal(1),
    durationMs: z.number().int().nonnegative().optional(),
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
  })
  .strict();

export type TelemetryMetadata = z.infer<typeof telemetryMetadataSchema>;

export function projectTelemetryMetadata(
  event: Readonly<Record<string, unknown>>,
): TelemetryMetadata {
  const metadata = isReadonlyRecord(event["metadata"]) ? event["metadata"] : {};
  const value = (key: string): unknown => event[key] ?? metadata[key];
  return telemetryMetadataSchema.parse({
    eventType: event["type"],
    schemaVersion: event["schemaVersion"],
    ...(value("durationMs") === undefined
      ? {}
      : { durationMs: value("durationMs") }),
    ...(value("inputTokens") === undefined
      ? {}
      : { inputTokens: value("inputTokens") }),
    ...(value("outputTokens") === undefined
      ? {}
      : { outputTokens: value("outputTokens") }),
  });
}

function isReadonlyRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
