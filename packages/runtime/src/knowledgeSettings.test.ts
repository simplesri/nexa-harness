import { describe, expect, it } from "vitest";
import {
  EVENT_PAYLOAD_KEYS,
  EVENT_REGISTRY,
  LOG_FIELD_KEYS,
} from "./observability/events.js";
import {
  harnessPublisherFields,
  harnessUserFields,
  resolveHarnessSettings,
  validateHarnessPreference,
} from "./harnessSettings.js";

describe("knowledge discovery settings", () => {
  it("defaults discovery and Knowledge UI preferences", () => {
    const settings = resolveHarnessSettings({}, {});
    expect(settings.knowledge.discoveryEnabled).toBe(true);
    expect(settings.knowledge.discoveryDefaultMode).toBe("auto");
    expect(settings.knowledge.discoveryAnalyzeTechnical).toBe(true);
    expect(settings.knowledge.discoveryAnalyzeDomain).toBe(true);
    expect(settings.knowledge.discoveryAllowConcurrentRuns).toBe(false);
    expect(settings.knowledge.discoveryMaxAgentSteps).toBe(150);
    expect(settings.knowledge.discoveryMaxToolCalls).toBe(400);
    expect(settings.knowledge.discoveryMaxTurnTokens).toBe(12_000_000);
    expect(settings.knowledge.discoveryMaxTurnSeconds).toBe(14_400);
    expect(settings.knowledge.uiEnabled).toBe(true);
    expect(settings.knowledge.uiDefaultScope).toBe("project");
    expect(settings.knowledge.uiShowProgress).toBe(true);
  });

  it("layers a user choice over a publisher choice and validates options", () => {
    const settings = resolveHarnessSettings(
      { knowledge: { discoveryDefaultMode: "full" } },
      { knowledge: { discoveryDefaultMode: "refresh" } },
    );
    expect(settings.knowledge.discoveryDefaultMode).toBe("refresh");
    expect(
      validateHarnessPreference("knowledge.discoveryDefaultMode", "targeted"),
    ).toBe("targeted");
    expect(() =>
      validateHarnessPreference("knowledge.discoveryDefaultMode", "everything"),
    ).toThrow();
    expect(
      harnessUserFields.knowledge.safeParse({ discoveryDefaultMode: "refresh" })
        .success,
    ).toBe(true);
    expect(
      harnessPublisherFields.knowledge.safeParse({
        discoveryDefaultMode: "other",
      }).success,
    ).toBe(false);
    expect(
      harnessUserFields.knowledge.safeParse({ uiDefaultScope: "user" }).success,
    ).toBe(true);
  });

  it("registers knowledge discovery and UI events with allowlisted payload keys", () => {
    for (const type of [
      "knowledge.discovery.requested",
      "knowledge.discovery.started",
      "knowledge.discovery.progress",
      "knowledge.discovery.completed",
      "knowledge.discovery.cancelled",
      "knowledge.discovery.failed",
      "knowledge.ui.open",
      "knowledge.ui.document.edit",
      "knowledge.ui.document.save",
      "knowledge.ui.refresh",
    ]) {
      expect(EVENT_REGISTRY[type]).toBeDefined();
    }
    for (const key of [
      "mode",
      "stage",
      "examinedFiles",
      "created",
      "updated",
      "unchanged",
      "failed",
      "elapsedMs",
      "projectId",
      "target",
      "source",
      "steps",
      "toolCalls",
      "segment",
    ]) {
      expect(EVENT_PAYLOAD_KEYS).toContain(key);
    }
    expect(LOG_FIELD_KEYS).toContain("examinedFiles");
    expect(LOG_FIELD_KEYS).toContain("projectId");
  });
});
