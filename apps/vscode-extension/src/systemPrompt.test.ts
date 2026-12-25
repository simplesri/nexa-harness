import type { MergedPromptSource } from "@nexa-commons/sdk/resources";
import { describe, expect, it } from "vitest";
import {
  composeSystemPrompt,
  withoutKnowledgeRoutingPrompt,
} from "./systemPrompt.js";

function source(
  id: string,
  order: number,
  enabled: string,
  lines: string[],
): MergedPromptSource {
  return {
    id,
    order,
    kind: order === 0 ? "persona" : "section",
    join: "newline",
    enabled,
    renderer: "static",
    lines,
    source: "publisher",
    overridden: false,
  } as MergedPromptSource;
}

const sources = [
  source("persona", 0, "always", ["You are Nexa in {{workspaceRoot}}."]),
  source("env", 1, "always", ["Shell: {{shellName}}.{{shellNote}}"]),
  source("policy", 3, "agent", ["Agent policy."]),
  source("browser", 20, "browser-tools", ["Use the browser."]),
  source("knowledge", 30, "knowledge", ["Load knowledge skills on demand."]),
];

describe("composeSystemPrompt", () => {
  it("includes sections by mode, browser tools and the user's toggles", () => {
    const base = {
      platform: "win32" as const,
      workspaceRoot: "C:\\repo",
      date: new Date("2026-05-01T12:00:00Z"),
    };
    const ask = composeSystemPrompt(sources, [], {
      ...base,
      mode: "ask",
      browserTools: true,
    });
    expect(ask).toContain("You are Nexa in C:\\repo.");
    expect(ask).toContain("Shell: cmd.exe. For PowerShell syntax");
    expect(ask).not.toContain("Agent policy.");
    expect(ask).not.toContain("Use the browser.");

    const agent = composeSystemPrompt(sources, [], {
      ...base,
      mode: "agent",
      browserTools: true,
    });
    expect(agent).toContain("Agent policy.");
    expect(agent).toContain("Use the browser.");

    const toggledOff = composeSystemPrompt(
      sources,
      [
        { id: "persona", enabled: false } as never,
        { id: "policy", enabled: false } as never,
      ],
      { ...base, mode: "agent", browserTools: false },
    );
    expect(toggledOff).toContain("You are Nexa");
    expect(toggledOff).not.toContain("Agent policy.");
    expect(toggledOff).not.toContain("Use the browser.");
  });

  it("renders the knowledge routing prompt only with knowledge tools in agent mode", () => {
    const base = {
      platform: "win32" as const,
      workspaceRoot: "C:\\repo",
    };
    expect(
      composeSystemPrompt(sources, [], {
        ...base,
        mode: "agent",
        browserTools: false,
      }),
    ).not.toContain("Load knowledge skills on demand.");
    expect(
      composeSystemPrompt(sources, [], {
        ...base,
        mode: "agent",
        browserTools: false,
        knowledgeTools: false,
      }),
    ).not.toContain("Load knowledge skills on demand.");
    expect(
      composeSystemPrompt(sources, [], {
        ...base,
        mode: "ask",
        browserTools: false,
        knowledgeTools: true,
      }),
    ).not.toContain("Load knowledge skills on demand.");
    const agent = composeSystemPrompt(sources, [], {
      ...base,
      mode: "agent",
      browserTools: false,
      knowledgeTools: true,
    });
    expect(agent).toContain("Load knowledge skills on demand.");
  });

  it("drops the knowledge routing prompt from sources used by discovery", () => {
    const stripped = withoutKnowledgeRoutingPrompt(sources);
    expect(stripped.map(({ id }) => id)).toEqual([
      "persona",
      "env",
      "policy",
      "browser",
    ]);
  });

  it("appends the active authored version after the sources, unrendered", () => {
    const prompt = composeSystemPrompt(sources, [], {
      mode: "ask",
      platform: "linux",
      workspaceRoot: undefined,
      browserTools: false,
      customPrompt: "  Prefer {{tabs}} over spaces.  ",
    });
    const persona = prompt.indexOf("You are Nexa");
    const custom = prompt.indexOf("Prefer {{tabs}} over spaces.");
    expect(custom).toBeGreaterThan(persona);
    expect(prompt).toContain("Shell: /bin/sh.\n\nPrefer {{tabs}}");
  });
});
