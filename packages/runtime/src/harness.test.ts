import { describe, expect, it } from "vitest";
import { ResourceGovernor } from "./budget.js";
import {
  compactedPromptHistory,
  planCompaction,
  shouldCompact,
} from "./compaction.js";
import {
  applyHarnessPreference,
  describeHarnessPreferences,
  harnessPublisherFields,
  harnessUserFields,
  HARNESS_PREFERENCE_KEYS,
  resolveHarnessSettings,
} from "./harnessSettings.js";

describe("harness preferences", () => {
  it("layers user over publisher over defaults and reports the source", () => {
    const publisher = { context: { keepRecentMessages: 10 } };
    const user = { context: { compactThresholdPercent: 70 } };
    const views = new Map(
      describeHarnessPreferences(publisher, user).map((view) => [
        view.key,
        view,
      ]),
    );
    expect(views.get("context.compactThresholdPercent")).toMatchObject({
      value: 70,
      source: "user",
    });
    expect(views.get("context.keepRecentMessages")).toMatchObject({
      value: 10,
      source: "publisher",
    });
    expect(views.get("budget.maxToolCalls")?.source).toBe("default");
  });

  it("keeps memory off without user consent and when the publisher withdraws it", () => {
    expect(
      harnessPublisherFields.memory.safeParse({ enabled: true }).success,
    ).toBe(false);
    expect(resolveHarnessSettings({}, {}).memory.enabled).toBe(false);
    expect(
      resolveHarnessSettings({}, { memory: { enabled: true } }).memory.enabled,
    ).toBe(true);
    expect(
      resolveHarnessSettings(
        { memory: { available: false } },
        { memory: { enabled: true } },
      ).memory.enabled,
    ).toBe(false);
  });

  it("enables OKF knowledge by default and layers user overrides", () => {
    expect(resolveHarnessSettings({}, {}).knowledge).toEqual({
      enabled: true,
      userEnabled: true,
      projectEnabled: true,
      captureEnabled: true,
      retrievalEnabled: true,
      searchLimit: 10,
      discoveryEnabled: true,
      discoveryDefaultMode: "auto",
      discoveryAnalyzeTechnical: true,
      discoveryAnalyzeDomain: true,
      discoveryIncludeSourceReferences: true,
      discoveryUpdateExistingKnowledge: true,
      discoveryAllowConcurrentRuns: false,
      discoveryMaxAgentSteps: 150,
      discoveryMaxToolCalls: 400,
      discoveryMaxTurnTokens: 12_000_000,
      discoveryMaxTurnSeconds: 14_400,
      uiEnabled: true,
      uiDefaultScope: "project",
      uiShowFullViewAction: true,
      uiShowProgress: true,
    });
    expect(
      resolveHarnessSettings(
        { knowledge: { searchLimit: 20 } },
        { knowledge: { enabled: false, captureEnabled: false } },
      ).knowledge,
    ).toMatchObject({ enabled: false, captureEnabled: false, searchLimit: 20 });
    expect(
      harnessPublisherFields.knowledge.safeParse({ userEnabled: true }).success,
    ).toBe(true);
    expect(
      harnessUserFields.knowledge.safeParse({ searchLimit: 0 }).success,
    ).toBe(false);
  });

  it("layers the Supervisor scan depth and rejects out-of-range values", () => {
    expect(resolveHarnessSettings({}, {}).supervisor.syncSessions).toBe(200);
    expect(
      resolveHarnessSettings({ supervisor: { syncSessions: 500 } }, {})
        .supervisor.syncSessions,
    ).toBe(500);
    expect(
      resolveHarnessSettings(
        { supervisor: { syncSessions: 500 } },
        { supervisor: { syncSessions: 50 } },
      ).supervisor.syncSessions,
    ).toBe(50);
    expect(
      harnessUserFields.supervisor.safeParse({ syncSessions: 5 }).success,
    ).toBe(false);
  });

  it("validates writes and clears an override with null", () => {
    const set = applyHarnessPreference({}, "budget.maxToolCalls", 12);
    expect(set).toEqual({ budget: { maxToolCalls: 12 } });
    expect(applyHarnessPreference(set, "budget.maxToolCalls", null)).toEqual(
      {},
    );
    expect(() =>
      applyHarnessPreference({}, "budget.maxToolCalls", 100_000),
    ).toThrow();
    expect(() =>
      applyHarnessPreference({}, "context.autoCompact", 1 as never),
    ).toThrow();
  });

  it("gives every preference key a descriptor and a finite resolved value", () => {
    // A key listed in HARNESS_PREFERENCE_KEYS without a descriptor resolves to
    // undefined. For a number that becomes NaN downstream (e.g. a command
    // timeout of NaN fires setTimeout immediately), so every key must be described.
    const views = new Map(
      describeHarnessPreferences({}, {}).map((view) => [view.key, view]),
    );
    for (const key of HARNESS_PREFERENCE_KEYS) {
      expect(views.get(key), `missing descriptor for ${key}`).toBeDefined();
      expect(views.get(key)?.value).toBeDefined();
    }
    const settings = resolveHarnessSettings({}, {});
    expect(settings.context.commandTimeoutSeconds).toBe(120);
    expect(settings.context.commandHeadChars).toBe(48_000);
    expect(settings.context.commandTailChars).toBe(16_000);
    for (const section of [
      settings.context,
      settings.budget,
      settings.memory,
      settings.mcp,
      settings.knowledge,
      settings.supervisor,
    ]) {
      for (const [field, value] of Object.entries(section)) {
        if (typeof value === "number")
          expect(Number.isFinite(value), `${field} is not finite`).toBe(true);
      }
    }
  });
});

describe("ResourceGovernor", () => {
  it("rejects atomically when any ancestor is exhausted and releases concurrency", () => {
    const session = new ResourceGovernor({ maxToolCalls: 1 });
    const first = session.child({ maxConcurrent: 1 });
    const lease = first.reserveToolCall();
    expect(lease.ok).toBe(true);
    expect(first.reserveToolCall()).toEqual({
      ok: false,
      resource: "concurrency",
    });
    if (lease.ok) lease.lease.release();
    const second = session.child({});
    expect(second.reserveToolCall()).toEqual({
      ok: false,
      resource: "toolCalls",
    });
    expect(second.snapshot().toolCalls).toBe(0);
    expect(session.snapshot()).toMatchObject({ toolCalls: 1, active: 0 });
  });

  it("charges tokens to parents, counts unreported usage and enforces time", () => {
    let now = 0;
    const session = new ResourceGovernor(
      { maxTokens: 100 },
      { now: () => now },
    );
    const turn = session.child({ maxDurationMs: 50 });
    turn.recordTokens(40);
    turn.recordTokens(undefined);
    expect(session.snapshot()).toMatchObject({
      tokens: 40,
      unreportedRequests: 1,
    });
    now = 60;
    expect(turn.exhausted()).toBe("time");
    expect(session.exhausted()).toBeUndefined();
    const sibling = session.child({});
    sibling.recordTokens(60);
    expect(sibling.exhausted()).toBe("tokens");
  });
});

describe("compaction", () => {
  const messages = ["a", "b", "c", "d", "e"].map((id, index) => ({
    id,
    role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
    content: id.toUpperCase(),
  }));
  const toPrompt = ({
    role,
    content,
  }: {
    role: "user" | "assistant";
    content: string;
  }) => ({ role, content });

  it("triggers at the threshold only when the window is known", () => {
    expect(
      shouldCompact({
        contextTokens: 80,
        windowTokens: 100,
        thresholdPercent: 80,
      }),
    ).toBe(true);
    expect(
      shouldCompact({
        contextTokens: 80,
        windowTokens: undefined,
        thresholdPercent: 80,
      }),
    ).toBe(false);
  });

  it("keeps recent messages and continues from the previous compaction", () => {
    const plan = planCompaction(messages, 2);
    expect(plan?.summarize.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(plan?.throughMessageId).toBe("c");
    expect(
      planCompaction(messages, 2, { throughMessageId: "c", summary: "s" }),
    ).toBeUndefined();
  });

  it("replaces compacted messages in the prompt but falls back when the cut is missing", () => {
    const prompt = compactedPromptHistory(
      messages,
      { throughMessageId: "c", summary: "SUMMARY" },
      toPrompt,
    );
    expect(prompt).toHaveLength(4);
    expect(prompt[0]?.content).toContain("SUMMARY");
    expect(prompt.slice(2).map(({ content }) => content)).toEqual(["D", "E"]);
    expect(
      compactedPromptHistory(
        messages,
        { throughMessageId: "gone", summary: "SUMMARY" },
        toPrompt,
      ),
    ).toHaveLength(5);
  });
});
