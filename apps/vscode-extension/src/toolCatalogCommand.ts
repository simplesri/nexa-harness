import * as vscode from "vscode";
import {
  PERMISSION_PRESET_LABELS,
  type PermissionDecision,
} from "@nexa-harness/runtime";
import type { ChatHost } from "./chatHost.js";
import type { CatalogRow, ToolPolicyChoice } from "./toolCatalog.js";

type Register = (
  command: string,
  action: (...args: unknown[]) => unknown,
) => void;

const DECISION_LABELS: Readonly<Record<PermissionDecision, string>> = {
  allow: "runs without asking",
  ask: "asks first",
  deny: "blocked",
};

/**
 * "Manage Tool Catalog", mirroring Flex Chat: every built-in and connected MCP
 * tool with its effective decision. A tool can be turned off, set to always
 * ask, or denied — never allowed beyond the permission preset.
 */
export function registerToolCatalogCommand(
  register: Register,
  host: ChatHost,
): void {
  register("nexa.manageToolPolicies", async () => {
    for (;;) {
      const { current } = host.permissionChoices();
      const mcpTools = host.catalogMcpTools();
      const rows = await host.toolCatalog.rows(current, mcpTools);
      type Item = vscode.QuickPickItem & { readonly row?: CatalogRow };
      const presetItem: Item = {
        label: `$(shield) Permission preset: ${PERMISSION_PRESET_LABELS[current]}`,
        description: "Change what every tool may do by default",
      };
      const toolItem = (row: CatalogRow): Item => ({
        label: `${row.enabled ? "" : "$(circle-slash) "}${row.name}`,
        description: [
          row.enabled ? DECISION_LABELS[row.effective] : "turned off",
          row.policy === "inherit" ? "" : `set to “${policyLabel(row.policy)}”`,
          row.serverName === undefined ? row.operation : row.serverName,
        ]
          .filter((part) => part.length > 0)
          .join(" · "),
        detail: row.description,
        row,
      });
      const builtin = rows.filter(({ source }) => source === "builtin");
      const mcp = rows.filter(({ source }) => source === "mcp");
      const picked = await vscode.window.showQuickPick<Item>(
        [
          presetItem,
          { label: "Built-in tools", kind: vscode.QuickPickItemKind.Separator },
          ...builtin.map(toolItem),
          {
            label:
              mcp.length === 0
                ? "MCP tools (no server connected)"
                : "MCP tools",
            kind: vscode.QuickPickItemKind.Separator,
          },
          ...mcp.map(toolItem),
        ],
        {
          title: "Nexa: Tool Catalog",
          placeHolder:
            "Choose a tool to turn off or make stricter than the preset",
          matchOnDescription: true,
          matchOnDetail: true,
        },
      );
      if (picked === undefined) return;
      const row = picked.row;
      if (row === undefined) {
        await vscode.commands.executeCommand("nexa.selectPermissionPreset");
        return;
      }
      const choice = await vscode.window.showQuickPick(
        [
          ...(
            [
              [
                "inherit",
                `Follow the preset (${DECISION_LABELS[row.presetDecision]})`,
              ],
              ["ask", "Always ask before it runs"],
              ["deny", "Deny"],
            ] as const
          ).map(([policy, label]) => ({
            label: `${row.enabled && row.policy === policy ? "$(check) " : ""}${label}`,
            policy: policy as ToolPolicyChoice | undefined,
            enabled: true,
          })),
          {
            label: row.enabled
              ? "$(circle-slash) Turn off"
              : "$(check) Turn on",
            description: row.enabled ? "Hidden from the agent and blocked" : "",
            policy: undefined,
            enabled: !row.enabled,
          },
        ],
        { title: row.name, placeHolder: row.description },
      );
      if (choice === undefined) continue;
      await host.toolCatalog.set(row, {
        enabled: choice.enabled,
        ...(choice.policy === undefined ? {} : { policy: choice.policy }),
      });
    }
  });
}

function policyLabel(policy: string): string {
  return policy === "ask" ? "always ask" : policy;
}
