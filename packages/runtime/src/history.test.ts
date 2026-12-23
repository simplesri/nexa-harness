import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  eventPayloadSchema,
  isRegisteredEventType,
} from "./observability/events.js";
import {
  MAX_HISTORY_PAGE,
  runtimeEventSchema,
  webviewMessageSchema,
} from "./protocol.js";
import {
  NUMERIC_SETTING_DESCRIPTORS,
  matchesSettingSearch,
  validateNumericSetting,
} from "./settings.js";

const [temperature, maxOutputTokens] = NUMERIC_SETTING_DESCRIPTORS;

describe("setting descriptors", () => {
  it("validates numeric bounds and integer settings", () => {
    if (temperature === undefined || maxOutputTokens === undefined)
      throw new Error("descriptors missing");
    expect(validateNumericSetting(temperature, 0.7)).toBeUndefined();
    expect(validateNumericSetting(temperature, 2.1)).toMatch(/0 to 2/u);
    expect(validateNumericSetting(maxOutputTokens, 100.5)).toMatch(/integer/u);
    expect(validateNumericSetting(maxOutputTokens, Number.NaN)).toBeDefined();
  });

  it("matches every search word against labels and keywords", () => {
    expect(matchesSettingSearch("", ["Temperature"])).toBe(true);
    expect(matchesSettingSearch("TOKENS max", ["Maximum output tokens"])).toBe(
      true,
    );
    expect(
      matchesSettingSearch("tokens endpoint", ["Maximum output tokens"]),
    ).toBe(false);
  });

  it("keeps the settings protocol on the shared bounds", () => {
    const base = { type: "config.settings", endpointOverride: "" };
    expect(
      webviewMessageSchema.safeParse({
        ...base,
        temperature: 2,
        maxOutputTokens: 32_768,
      }).success,
    ).toBe(true);
    expect(
      webviewMessageSchema.safeParse({
        ...base,
        temperature: 2.5,
        maxOutputTokens: 64,
      }).success,
    ).toBe(false);
  });
});

describe("history protocol", () => {
  it("bounds history queries and rejects unknown fields", () => {
    const query = {
      type: "history.sessions.query",
      requestId: randomUUID(),
      query: "bug",
      limit: MAX_HISTORY_PAGE,
    };
    expect(webviewMessageSchema.safeParse(query).success).toBe(true);
    expect(
      webviewMessageSchema.safeParse({ ...query, limit: MAX_HISTORY_PAGE + 1 })
        .success,
    ).toBe(false);
    expect(
      webviewMessageSchema.safeParse({ ...query, query: "x".repeat(201) })
        .success,
    ).toBe(false);
    expect(
      webviewMessageSchema.safeParse({ ...query, workspaceId: "other" })
        .success,
    ).toBe(false);
    expect(
      webviewMessageSchema.safeParse({
        type: "session.export",
        sessionId: "s1",
        format: "html",
      }).success,
    ).toBe(false);
    expect(
      webviewMessageSchema.safeParse({
        type: "workspace.open",
        path: "src/app.ts",
        line: 0,
      }).success,
    ).toBe(false);
  });

  it("accepts paged history results", () => {
    expect(
      runtimeEventSchema.safeParse({
        type: "history.prompts.result",
        requestId: randomUUID(),
        available: true,
        persistent: true,
        prompts: [
          {
            messageId: "m1",
            sessionId: "s1",
            sessionTitle: "Bug",
            preview: "Why?",
            truncated: false,
            createdAt: new Date().toISOString(),
          },
        ],
        next: { createdAt: new Date().toISOString(), id: "m1" },
      }).success,
    ).toBe(true);
  });

  it("registers history and navigation operations with metadata-only payloads", () => {
    expect(isRegisteredEventType("history.operation.completed")).toBe(true);
    expect(isRegisteredEventType("workspace.navigation.failed")).toBe(true);
    expect(isRegisteredEventType("workspace.file.completed")).toBe(true);
    expect(
      eventPayloadSchema.safeParse({
        format: "markdown",
        hasMore: true,
        count: 3,
      }).success,
    ).toBe(true);
    expect(eventPayloadSchema.safeParse({ query: "secret" }).success).toBe(
      false,
    );
  });
});

describe("Ask, Plan and Agent protocol", () => {
  it("accepts only registered modes and bounded file actions", () => {
    expect(
      webviewMessageSchema.safeParse({
        type: "chat.send",
        text: "Question",
        mode: "plan",
      }).success,
    ).toBe(true);
    expect(
      webviewMessageSchema.safeParse({
        type: "chat.send",
        text: "Question",
        mode: "auto",
      }).success,
    ).toBe(false);
    expect(
      webviewMessageSchema.safeParse({
        type: "approval.respond",
        approvalId: "not-a-uuid",
        decision: "approve",
      }).success,
    ).toBe(false);
    expect(
      webviewMessageSchema.safeParse({
        type: "workspace.file.create",
        messageId: "assistant-message",
        codeBlockIndex: 19,
      }).success,
    ).toBe(true);
    expect(
      webviewMessageSchema.safeParse({
        type: "workspace.file.create",
        messageId: "assistant-message",
        codeBlockIndex: 20,
      }).success,
    ).toBe(false);
    expect(
      runtimeEventSchema.safeParse({
        type: "agent.mode.state",
        mode: "ask",
      }).success,
    ).toBe(true);
  });
});
