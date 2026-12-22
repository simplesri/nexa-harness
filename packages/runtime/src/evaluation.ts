import { z } from "zod";

const lifecycleEventSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().min(1).max(128),
    sequence: z.number().int().nonnegative(),
    type: z.enum([
      "run.started",
      "run.finished",
      "run.failed",
      "run.cancelled",
    ]),
  })
  .strict();

export type LifecycleEvent = z.infer<typeof lifecycleEventSchema>;

export interface EvaluationFinding {
  readonly code:
    | "missing-start"
    | "duplicate-start"
    | "missing-terminal"
    | "duplicate-terminal"
    | "sequence-order"
    | "mixed-run"
    | "terminal-before-start";
  readonly sequence?: number;
}

export interface EvaluationOutcome {
  readonly evaluatorId: "run-lifecycle.v1";
  readonly runId: string | undefined;
  readonly passed: boolean;
  readonly evaluatedEventCount: number;
  readonly findings: readonly EvaluationFinding[];
}

export function evaluateRunLifecycle(
  events: readonly unknown[],
): EvaluationOutcome {
  const parsed = events.map((event) => lifecycleEventSchema.parse(event));
  const runId = parsed[0]?.runId;
  const findings: EvaluationFinding[] = [];
  let startCount = 0;
  let terminalCount = 0;
  let previousSequence = -1;
  let started = false;

  for (const event of parsed) {
    if (event.runId !== runId)
      findings.push({ code: "mixed-run", sequence: event.sequence });
    if (event.sequence <= previousSequence)
      findings.push({ code: "sequence-order", sequence: event.sequence });
    previousSequence = event.sequence;
    if (event.type === "run.started") {
      startCount += 1;
      if (started)
        findings.push({ code: "duplicate-start", sequence: event.sequence });
      started = true;
    } else {
      terminalCount += 1;
      if (!started)
        findings.push({
          code: "terminal-before-start",
          sequence: event.sequence,
        });
      if (terminalCount > 1)
        findings.push({ code: "duplicate-terminal", sequence: event.sequence });
    }
  }

  if (startCount === 0) findings.push({ code: "missing-start" });
  if (terminalCount === 0) findings.push({ code: "missing-terminal" });

  return {
    evaluatorId: "run-lifecycle.v1",
    runId,
    passed: findings.length === 0,
    evaluatedEventCount: parsed.length,
    findings,
  };
}
