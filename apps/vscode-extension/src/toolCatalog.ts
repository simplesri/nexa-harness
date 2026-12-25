import {
  ToolCatalog,
  type ToolAction,
  type ToolDescriptor,
  type ToolPolicySetting,
} from "@nexa-commons/sdk/resources";
import {
  agentToolDefinitions,
  decidePermission,
  type PermissionDecision,
  type PermissionPreset,
  type ToolOperation,
} from "@nexa-harness/runtime";
import {
  stricterDecision as stricter,
  type ToolRule,
} from "./agentExecutor.js";
import { JsonStateFile } from "./atomicFile.js";
import type { Logger } from "./logging.js";

export const TOOL_POLICIES_FILENAME = "tool-policies.json";

/** The per-tool settings Nexa offers; a setting can only narrow the preset. */
export const TOOL_POLICY_CHOICES = ["inherit", "ask", "deny"] as const;
export type ToolPolicyChoice = (typeof TOOL_POLICY_CHOICES)[number];

const ACTION_BY_OPERATION: Readonly<Record<ToolOperation, ToolAction>> = {
  read: "read",
  create: "write",
  modify: "write",
  delete: "write",
  terminal: "shell",
  script: "shell",
  network: "shell",
  mcp: "mcp",
  memory: "mcp",
};

export interface CatalogTool {
  /** Built-in tool name, or `serverId/toolName` for an MCP server tool. */
  readonly name: string;
  readonly description: string;
  readonly operation: ToolOperation;
  readonly source: "builtin" | "mcp";
  readonly serverName?: string;
}

export interface CatalogRow extends CatalogTool {
  readonly enabled: boolean;
  readonly policy: ToolPolicySetting;
  /** What the active preset alone decides for this tool. */
  readonly presetDecision: PermissionDecision;
  readonly effective: PermissionDecision;
}

/** Every built-in agent tool, including the optional groups. */
export function builtinCatalogTools(): readonly CatalogTool[] {
  return agentToolDefinitions({
    scripts: true,
    skills: true,
    mcp: true,
    memory: true,
    knowledge: true,
  }).map((tool) => ({
    name: tool.name,
    description: firstSentence(tool.description),
    operation: tool.operation,
    source: "builtin" as const,
  }));
}

export function mcpCatalogTools(
  tools: readonly {
    readonly serverId: string;
    readonly serverName: string;
    readonly name: string;
    readonly description: string;
  }[],
): readonly CatalogTool[] {
  return tools.map((tool) => ({
    name: `${tool.serverId}/${tool.name}`,
    description: firstSentence(tool.description),
    operation: "mcp" as const,
    source: "mcp" as const,
    serverName: tool.serverName,
  }));
}

/**
 * The user's tool catalog in the user zone (`app-config\tool-policies.json`),
 * backed by the commons {@link ToolCatalog}. Settings for MCP tools are kept
 * while their server is disconnected, so reconnecting never re-permits a tool
 * the user turned off.
 */
export class ToolCatalogStore {
  readonly #file: JsonStateFile<ToolCatalog>;
  readonly #logger: Logger;
  readonly #builtin = builtinCatalogTools();

  constructor(path: string | undefined, logger: Logger) {
    this.#logger = logger;
    const descriptors = this.#builtin.map(descriptor);
    this.#file = new JsonStateFile({
      path,
      create: (raw) => new ToolCatalog(descriptors, raw),
      serialize: (catalog) => catalog.snapshot(),
      onUnreadable: () => logger.log("warn", "tools.catalog.unreadable"),
    });
  }

  async rows(
    preset: PermissionPreset,
    mcpTools: readonly CatalogTool[],
  ): Promise<readonly CatalogRow[]> {
    const settings = await this.#settings();
    return [...this.#builtin, ...mcpTools].map((tool) => {
      const setting = settings.get(tool.name);
      const enabled = setting?.enabled ?? true;
      const policy = setting?.policy ?? "inherit";
      const presetDecision = decidePermission(
        preset,
        tool.operation,
        new Set(),
      );
      return {
        ...tool,
        enabled,
        policy,
        presetDecision,
        effective: enabled
          ? stricter(presetDecision, asDecision(policy))
          : "deny",
      };
    });
  }

  /** Built-in tools the user turned off; they are not offered to the model. */
  async disabledBuiltins(): Promise<ReadonlySet<string>> {
    const settings = await this.#settings();
    return new Set(
      this.#builtin
        .filter(({ name }) => settings.get(name)?.enabled === false)
        .map(({ name }) => name),
    );
  }

  /** The strictest catalog rule over a call's names (tool, and `server/tool` for MCP). */
  async rule(names: readonly string[]): Promise<ToolRule> {
    const settings = await this.#settings();
    let disabled = false;
    let decision: PermissionDecision | undefined;
    for (const name of names) {
      const setting = settings.get(name);
      if (setting === undefined) continue;
      if (!setting.enabled) disabled = true;
      const next = asDecision(setting.policy);
      if (next !== undefined)
        decision = decision === undefined ? next : stricter(decision, next);
    }
    return decision === undefined ? { disabled } : { disabled, decision };
  }

  async set(
    tool: CatalogTool,
    change: { readonly enabled?: boolean; readonly policy?: ToolPolicyChoice },
  ): Promise<void> {
    await this.#file.update((catalog) => {
      if (tool.source === "mcp") {
        const known = catalog
          .descriptors()
          .filter((entry) => entry.source === "mcp");
        catalog.setMcpTools([...known, descriptor(tool)]);
      }
      if (change.enabled !== undefined)
        catalog.setEnabled(tool.name, change.enabled);
      if (change.policy !== undefined)
        catalog.setPolicy(tool.name, change.policy);
    });
    this.#logger.log("info", "tools.catalog.saved");
  }

  async #settings(): Promise<
    ReadonlyMap<
      string,
      { readonly enabled: boolean; readonly policy: ToolPolicySetting }
    >
  > {
    const catalog = await this.#file.current();
    return new Map(
      catalog.snapshot().entries.map((entry) => [entry.name, entry]),
    );
  }
}

function descriptor(tool: CatalogTool): ToolDescriptor {
  return {
    name: tool.name,
    action: ACTION_BY_OPERATION[tool.operation],
    source: tool.source,
    description: tool.description,
  };
}

function asDecision(policy: ToolPolicySetting): PermissionDecision | undefined {
  if (policy === "inherit" || policy === "allow") return undefined;
  return policy === "propose" ? "ask" : policy;
}

function firstSentence(text: string): string {
  const match = /^.*?[.!?](?=\s|$)/su.exec(text.trim());
  return (match?.[0] ?? text).trim().slice(0, 200);
}
