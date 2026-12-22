import { describe, expect, it } from "vitest";
import { evaluateRunLifecycle } from "./evaluation.js";
import { projectTelemetryMetadata } from "./telemetry.js";

describe("metadata and deterministic evaluation seams", () => {
  it("projects only allowlisted metadata and drops content-bearing canaries", () => {
    const projected = projectTelemetryMetadata({
      type: "run.finished",
      schemaVersion: 1,
      durationMs: 125,
      inputTokens: 40,
      outputTokens: 22,
      metadata: {
        inputTokens: 999,
        prompt: "nested-prompt-canary",
      },
      runId: "private-run-id",
      prompt: "prompt-canary",
      response: "response-canary",
      source: "source-canary",
      secret: "secret-canary",
      reasoning: "reasoning-canary",
    });

    expect(projected).toEqual({
      eventType: "run.finished",
      schemaVersion: 1,
      durationMs: 125,
      inputTokens: 40,
      outputTokens: 22,
    });
    expect(JSON.stringify(projected)).not.toMatch(/canary|private-run-id/u);
  });

  it("projects usage from the persisted metadata shape", () => {
    expect(
      projectTelemetryMetadata({
        type: "run.finished",
        schemaVersion: 1,
        metadata: {
          durationMs: 80,
          inputTokens: 10,
          outputTokens: 4,
          modelId: "private-model-id",
        },
      }),
    ).toEqual({
      eventType: "run.finished",
      schemaVersion: 1,
      durationMs: 80,
      inputTokens: 10,
      outputTokens: 4,
    });
  });

  it("scores a sanitized lifecycle fixture without network or model calls", () => {
    const outcome = evaluateRunLifecycle([
      { schemaVersion: 1, runId: "run-1", sequence: 1, type: "run.started" },
      { schemaVersion: 1, runId: "run-1", sequence: 2, type: "run.finished" },
    ]);

    expect(outcome).toEqual({
      evaluatorId: "run-lifecycle.v1",
      runId: "run-1",
      passed: true,
      evaluatedEventCount: 2,
      findings: [],
    });
    expect(
      evaluateRunLifecycle([
        { schemaVersion: 1, runId: "run-1", sequence: 1, type: "run.started" },
        { schemaVersion: 1, runId: "run-1", sequence: 2, type: "run.failed" },
      ]).passed,
    ).toBe(true);
    expect(
      evaluateRunLifecycle([
        { schemaVersion: 1, runId: "run-1", sequence: 1, type: "run.started" },
        { schemaVersion: 1, runId: "run-1", sequence: 2, type: "run.failed" },
        {
          schemaVersion: 1,
          runId: "run-1",
          sequence: 3,
          type: "run.cancelled",
        },
      ]).findings,
    ).toContainEqual({ code: "duplicate-terminal", sequence: 3 });
  });
});
