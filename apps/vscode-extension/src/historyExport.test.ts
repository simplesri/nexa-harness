import { describe, expect, it } from "vitest";
import { exportFileName, formatSessionExport } from "./historyExport.js";

const data = {
  session: {
    id: "s1",
    workspaceId: "workspace",
    title: "Fix: the <bug>\nin app?",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:01:00.000Z",
  },
  messages: [
    {
      id: "m1",
      role: "user" as const,
      content: "Why does it fail?",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "m2",
      role: "assistant" as const,
      content: "Because of a typo.",
      createdAt: "2026-01-01T00:01:00.000Z",
      modelId: "deepseek-chat",
    },
  ],
};

describe("history export", () => {
  it("writes a versioned JSON document without workspace identifiers", () => {
    const parsed = JSON.parse(
      formatSessionExport(data, "json", "2026-01-02T00:00:00.000Z"),
    ) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      format: "nexa-harness.conversation",
      version: 1,
      exportedAt: "2026-01-02T00:00:00.000Z",
      session: { id: "s1", title: data.session.title },
    });
    expect(parsed["messages"]).toEqual([
      {
        id: "m1",
        role: "user",
        createdAt: "2026-01-01T00:00:00.000Z",
        content: "Why does it fail?",
      },
      {
        id: "m2",
        role: "assistant",
        createdAt: "2026-01-01T00:01:00.000Z",
        modelId: "deepseek-chat",
        content: "Because of a typo.",
      },
    ]);
    expect(JSON.stringify(parsed)).not.toContain("workspace");
  });

  it("writes readable Markdown and Windows-safe file names", () => {
    const markdown = formatSessionExport(data, "markdown", "now");
    expect(markdown).toContain("# Fix: the <bug> in app?");
    expect(markdown).toContain("## You — 2026-01-01T00:00:00.000Z");
    expect(markdown).toContain("## Nexa (deepseek-chat) — ");
    expect(markdown).toContain("Because of a typo.");
    expect(exportFileName(data.session.title, "markdown")).toBe(
      "Fix-the-bug-in-app.md",
    );
    expect(exportFileName("???", "json")).toBe("nexa-conversation.json");
  });
});
