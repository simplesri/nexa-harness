import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Logger } from "./logging.js";
import type { StoredEvent } from "./sessionStore.js";
import {
  Supervisor,
  supervisorDatabasePath,
  turnAuditsFromRunEvents,
} from "./supervisorAudit.js";

const logger = { log: () => undefined } as unknown as Logger;

let sequence = 0;
function event(
  sessionId: string,
  runId: string,
  type: string,
  metadata: Record<string, string | number> = {},
  createdAt = "2026-12-23T12:00:00.000Z",
): StoredEvent {
  sequence += 1;
  return {
    sessionId,
    runId,
    sequence,
    type,
    schemaVersion: 1,
    createdAt,
    metadata,
  } as StoredEvent;
}

function run(
  sessionId: string,
  runId: string,
  end: string,
  endMetadata: Record<string, string | number>,
  tools: readonly Record<string, string | number>[] = [],
): StoredEvent[] {
  return [
    event(sessionId, runId, "run.started", {
      providerId: "deepseek",
      modelId: "deepseek-chat",
      configDigest: "cfg1",
    }),
    ...tools.map((tool) =>
      event(sessionId, runId, "tool.decision", { operation: "read", ...tool }),
    ),
    event(sessionId, runId, end, endMetadata, "2026-12-23T12:00:05.000Z"),
  ];
}

describe("Supervisor audits from history", () => {
  it("maps outcomes, tool failures and approvals, and skips running turns", () => {
    const events = [
      ...run(
        "s1",
        "r1",
        "run.finished",
        { durationMs: 2000, inputTokens: 100, outputTokens: 20 },
        [
          {
            callId: "c1",
            toolName: "read_file",
            decision: "allow",
            status: "succeeded",
          },
          {
            callId: "c2",
            toolName: "edit_file",
            decision: "rejected",
            status: "rejected",
          },
        ],
      ),
      ...run("s1", "r2", "run.failed", { errorCode: "provider.http" }),
      ...run("s1", "r3", "run.cancelled", {}),
      event("s1", "r4", "run.started", {
        providerId: "p",
        modelId: "m",
        configDigest: "d",
      }),
    ];
    const audits = turnAuditsFromRunEvents(events);
    expect(audits.map((audit) => audit.runId)).toEqual(["r1", "r2", "r3"]);

    const [finished, failed, cancelled] = audits.map((audit) => audit.audit);
    const turnOf = (audit: typeof finished) =>
      audit?.events.find((item) => item.kind === "turn");
    expect(turnOf(finished)?.name).toBe("completed");
    expect(finished?.endedAt).toBe(Date.parse("2026-12-23T12:00:02.000Z"));
    expect(finished?.config).toMatchObject({
      provider: "deepseek",
      model: "deepseek-chat",
      systemHash: "cfg1",
    });
    const tools = finished?.events.filter((item) => item.kind === "tool") ?? [];
    expect(tools.map((tool) => tool.ok)).toEqual([true, false]);
    expect(tools[1]?.facts).toMatchObject({ failure: "rejected" });
    expect(
      finished?.events.filter((item) => item.kind === "approval"),
    ).toHaveLength(1);
    expect(
      finished?.events.find((item) => item.kind === "llm")?.facts,
    ).toMatchObject({
      usage: { inputTokens: 100, outputTokens: 20 },
    });

    expect(turnOf(failed)?.name).toBe("error");
    expect(turnOf(failed)?.facts).toMatchObject({ errorCode: "provider.http" });
    expect(turnOf(cancelled)?.name).toBe("cancelled");
  });

  it("feeds steps, cache, reasoning and per-tool hashes/sizes into the audit", () => {
    const events = [
      ...run(
        "s1",
        "r1",
        "run.finished",
        {
          durationMs: 2000,
          inputTokens: 100,
          outputTokens: 20,
          cachedInputTokens: 40,
          reasoningTokens: 7,
          peakInputTokens: 60,
          steps: 3,
          toolCalls: 2,
          repeatedReads: 1,
          elidedResults: 4,
        },
        [
          {
            callId: "c1",
            toolName: "read_file",
            decision: "allow",
            status: "succeeded",
            argsHash: "a1",
            resultHash: "r1",
            resultChars: 1234,
          },
          {
            callId: "c2",
            toolName: "read_file",
            decision: "allow",
            status: "succeeded",
            argsHash: "a1",
            resultHash: "r1",
            resultChars: 1234,
          },
        ],
      ),
    ];
    const audit = turnAuditsFromRunEvents(events)[0]!.audit;
    expect(
      audit.events.find((item) => item.kind === "llm")?.facts,
    ).toMatchObject({
      usage: {
        inputTokens: 100,
        outputTokens: 20,
        cacheReadTokens: 40,
        reasoningTokens: 7,
      },
    });
    expect(
      audit.events.find((item) => item.kind === "turn")?.facts,
    ).toMatchObject({ steps: 3 });
    const tools = audit.events.filter((item) => item.kind === "tool");
    expect(tools[0]?.facts).toMatchObject({
      argsHash: "a1",
      resultHash: "r1",
      resultBytes: 1234,
    });
    // Two identical reads share args/result hashes, so duplicate detection works.
    expect(tools[1]?.facts).toMatchObject({
      argsHash: "a1",
      resultHash: "r1",
    });
  });

  it("emits one llm event per agent step and classifies command shells", () => {
    const events = [
      event("s1", "r1", "run.started", {
        providerId: "p",
        modelId: "m",
        configDigest: "d",
      }),
      event("s1", "r1", "agent.step", {
        step: 1,
        inputTokens: 100,
        outputTokens: 10,
        cachedInputTokens: 0,
        reasoningTokens: 4,
        toolCalls: 1,
      }),
      event("s1", "r1", "tool.decision", {
        callId: "c1",
        toolName: "run_command",
        decision: "allow",
        status: "succeeded",
        shellClass: "test",
        shellExitCode: 0,
        shellTimedOut: 0,
      }),
      event("s1", "r1", "agent.step", {
        step: 2,
        inputTokens: 500,
        outputTokens: 20,
        cachedInputTokens: 300,
        reasoningTokens: 0,
        toolCalls: 0,
      }),
      event("s1", "r1", "run.finished", {
        durationMs: 1000,
        inputTokens: 600,
        outputTokens: 30,
        cachedInputTokens: 300,
        reasoningTokens: 4,
        steps: 2,
        toolCalls: 1,
      }),
    ];
    const audit = turnAuditsFromRunEvents(events)[0]!.audit;
    const llm = audit.events.filter((item) => item.kind === "llm");
    // One llm event per step, not a single turn-level sum.
    expect(llm).toHaveLength(2);
    expect(llm[0]?.facts).toMatchObject({
      usage: { inputTokens: 100, cacheReadTokens: 0, reasoningTokens: 4 },
      requestedTools: true,
    });
    expect(llm[1]?.facts).toMatchObject({
      usage: { inputTokens: 500, cacheReadTokens: 300, reasoningTokens: 0 },
      requestedTools: false,
    });
    // The command is classified without keeping its text.
    const shell = audit.events
      .filter((item) => item.kind === "tool")
      .find((item) => item.facts.type === "tool")?.facts as
      | { shell?: { class: string; exitCode: number | null; timedOut: boolean } }
      | undefined;
    expect(shell?.shell).toEqual({
      class: "test",
      exitCode: 0,
      timedOut: false,
    });
  });

  it("keeps the database beside history only for a trusted project", () => {
    expect(
      supervisorDatabasePath(join("p", ".nexa", "data", "history.db"), true),
    ).toBe(join("p", ".nexa", "data", "supervisor.db"));
    expect(supervisorDatabasePath("history.db", false)).toBe(":memory:");
  });

  describe("service round trip", () => {
    let dir: string | undefined;
    let supervisor: Supervisor | undefined;

    afterEach(async () => {
      await supervisor?.dispose();
      // The store terminates its writer worker without awaiting it, so on
      // Windows the file can stay open briefly; retry without blocking.
      if (dir !== undefined)
        await rm(dir, {
          recursive: true,
          force: true,
          maxRetries: 40,
          retryDelay: 100,
        });
    });

    it("scores each turn once, reports, and analyzes with the chosen route", async () => {
      dir = mkdtempSync(join(tmpdir(), "nexa-supervisor-"));
      const history: Record<string, StoredEvent[]> = {
        s1: [
          ...run("s1", "r1", "run.finished", {
            durationMs: 1000,
            inputTokens: 50,
            outputTokens: 10,
          }),
          ...run("s1", "r2", "run.failed", { errorCode: "provider.http" }),
        ],
      };
      let request: { url: string; auth: string; body: string } | undefined;
      supervisor = new Supervisor({
        databasePath: join(dir, "supervisor.db"),
        workspaceId: "w1",
        extensionVersion: "0.0.0-test",
        logger,
        sessionIds: () => Object.keys(history),
        runEvents: (sessionId) => history[sessionId] ?? [],
        resolveRoute: () =>
          Promise.resolve({
            provider: "deepseek",
            model: "deepseek-chat",
            endpoint: "https://api.example.test/v1",
            apiKey: "sk-test",
          }),
        isBusy: () => false,
        fetchImpl: (async (url: string, init: RequestInit) => {
          request = {
            url,
            auth: new Headers(init.headers).get("authorization") ?? "",
            body: String(init.body),
          };
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      summary: "One failed turn.",
                      findings: [],
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 300, completion_tokens: 12 },
            }),
            { status: 200 },
          );
        }) as typeof fetch,
      });

      expect(await supervisor.sync(["s1"])).toBe(2);
      expect(await supervisor.sync(["s1"])).toBe(0);
      expect((await supervisor.rescore()).added).toBe(0);
      expect(await supervisor.report()).toContain("deepseek-chat");

      const analysis = await supervisor.analyze("s1");
      expect(analysis).toMatchObject({
        status: "ok",
        summary: "One failed turn.",
      });
      expect(request?.url).toBe("https://api.example.test/v1/chat/completions");
      expect(request?.auth).toBe("Bearer sk-test");
    });

    it("reads the configured number of conversations for a project-wide sync", async () => {
      dir = mkdtempSync(join(tmpdir(), "nexa-supervisor-"));
      const limits: number[] = [];
      const configured: { value: number | undefined } = { value: undefined };
      supervisor = new Supervisor({
        databasePath: join(dir, "supervisor.db"),
        workspaceId: "w1",
        extensionVersion: "0.0.0-test",
        logger,
        sessionIds: (limit) => {
          limits.push(limit);
          return [];
        },
        syncSessions: () => configured.value,
        runEvents: () => [],
        resolveRoute: () => Promise.resolve("not used"),
        isBusy: () => false,
      });
      await supervisor.report();
      configured.value = 37;
      await supervisor.report();
      expect(limits).toEqual([200, 37]);
    });
  });
});
