import {
  renderPrompt,
  type MergedPromptSource,
} from "@nexa-commons/sdk/resources";
import {
  buildProfilePrompt,
  type EffectivePrompt,
  type AgentMode,
} from "@nexa-harness/runtime";
import type { PromptVariableName } from "./configFolderLoader.js";

/**
 * Drops the always-on knowledge routing prompt. A discovery run has no
 * `skill` tool and injects its own skill, so it composes without this source.
 */
export function withoutKnowledgeRoutingPrompt(
  sources: readonly MergedPromptSource[],
): MergedPromptSource[] {
  return sources.filter(
    (source) => source.id !== "knowledge" && source.enabled !== "knowledge",
  );
}

export interface PromptContext {
  readonly mode: AgentMode;
  readonly platform: NodeJS.Platform;
  readonly workspaceRoot: string | undefined;
  /** A connected MCP server exposes `browser_*` tools (Agent mode only). */
  readonly browserTools: boolean;
  /** OKF knowledge tools are offered this turn (Agent mode only). */
  readonly knowledgeTools?: boolean;
  readonly date?: Date;
  /** The active "System Prompt Versions" text; appended verbatim after the sources. */
  readonly customPrompt?: string;
}

/**
 * Composes the system prompt for one turn: the merged publisher/user prompt
 * sources whose condition holds and the user has not turned off, rendered in
 * order, then the user's active authored version, joined by blank lines, then
 * the code-owned mode profile. Pure, so
 * the same inputs always give the same prompt and the provider cache keeps
 * hitting.
 */
export function composeSystemPrompt(
  sources: readonly MergedPromptSource[],
  toggles: readonly EffectivePrompt[],
  context: PromptContext,
): string {
  const agent = context.mode === "agent";
  const windows = context.platform === "win32";
  const variables: Record<PromptVariableName, string> = {
    workspaceRoot: context.workspaceRoot ?? "",
    platform: context.platform,
    shellName: windows ? "cmd.exe" : "/bin/sh",
    shellNote: windows
      ? ' For PowerShell syntax, run `powershell -NoProfile -Command "..."`.'
      : "",
    date: (context.date ?? new Date()).toISOString().slice(0, 10),
    windows: windows ? "true" : "",
    agent: agent ? "true" : "",
    modelSeesImages: "",
  };
  const conditionHolds = (condition: string): boolean =>
    condition === "always" ||
    (condition === "agent" && agent) ||
    (condition === "browser-tools" && agent && context.browserTools) ||
    (condition === "knowledge" && agent && context.knowledgeTools === true);
  const disabled = new Set(
    toggles.filter(({ enabled }) => !enabled).map(({ id }) => id),
  );
  const body = [
    ...sources
      .filter(
        (source) =>
          source.kind === "persona" ||
          (!disabled.has(source.id) && conditionHolds(source.enabled)),
      )
      .map((source) =>
        renderPrompt(source.lines, source.join, variables).trim(),
      ),
    context.customPrompt?.trim() ?? "",
  ]
    .filter((text) => text.length > 0)
    .join("\n\n");
  return buildProfilePrompt(body, context.mode);
}
