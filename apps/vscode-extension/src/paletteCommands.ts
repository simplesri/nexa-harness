import { homedir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import {
  PERMISSION_PRESET_DESCRIPTIONS,
  PERMISSION_PRESET_LABELS,
  REVIEW_HIGHLIGHTS,
  SESSION_ONLY_PRESETS,
  type MemoryScope,
} from "@nexa-harness/runtime";
import type { ChatHost } from "./chatHost.js";
import { REVIEW_HIGHLIGHT_PALETTES } from "./review/highlightStyle.js";
import {
  applyConfigBundle,
  collectUserZone,
  parseConfigBundle,
  summarizeConfigBundle,
} from "./configBundle.js";
import type { ConfigurationService } from "./configurationService.js";
import type { Logger } from "./logging.js";
import { registerMemoryBootstrapCommands } from "./memoryBootstrapCommands.js";
import { registerSupervisorCommands } from "./supervisorCommands.js";
import { registerPromptVersionCommands } from "./promptVersionCommands.js";
import { registerToolCatalogCommand } from "./toolCatalogCommand.js";

type Register = (
  command: string,
  action: (...args: unknown[]) => unknown,
) => void;

export interface PaletteCommandDeps {
  readonly host: ChatHost;
  readonly configuration: ConfigurationService;
  readonly logger: Logger;
  readonly openSettings: () => unknown;
  readonly showExtensionLogs: () => unknown;
}

/**
 * Command Palette actions shared in spirit with Flex Chat. Each one drives an
 * existing host or configuration service; none keeps its own state.
 */
export function registerPaletteCommands(
  register: Register,
  deps: PaletteCommandDeps,
): void {
  const { host, configuration, logger } = deps;
  const isReady = (): boolean => {
    try {
      void configuration.snapshot;
      return true;
    } catch {
      return false;
    }
  };
  const ready = async (): Promise<boolean> => {
    if (isReady()) return true;
    await vscode.window.showWarningMessage(
      "Nexa configuration is not ready yet. Run “Nexa: Sync Config Files” and try again.",
    );
    return false;
  };
  const openFile = async (path: string): Promise<void> => {
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument(vscode.Uri.file(path)),
    );
  };
  const openText = async (content: string, language: string): Promise<void> => {
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument({ content, language }),
      { preview: true },
    );
  };

  register("nexa.syncConfig", async () => {
    await host.syncConfiguration();
  });

  register("nexa.openModelExplorer", async () => {
    if (!(await ready())) return;
    const snapshot = configuration.snapshot;
    const current = snapshot.settings;
    const items = snapshot.publisher.providers.flatMap((provider) =>
      (snapshot.recommendedModels[provider.id] ?? []).map((model) => ({
        label: `${
          provider.id === current.provider.id && model.id === current.modelId
            ? "$(check) "
            : ""
        }${model.displayName}`,
        description: `${provider.name} · ${model.id}`,
        detail: [
          model.contextWindowTokens === undefined
            ? "context window unknown"
            : `${model.contextWindowTokens.toLocaleString()}-token context`,
          model.source === "user" ? "from your models.json" : "publisher",
        ].join(" · "),
        providerId: provider.id,
        modelId: model.id,
      })),
    );
    const settingsItem = {
      label: "$(settings-gear) Open the Config tab",
      description: "Discover provider models and edit recommendations",
      providerId: "",
      modelId: "",
    };
    const picked = await vscode.window.showQuickPick([...items, settingsItem], {
      title: "Nexa: Model Explorer",
      placeHolder: "Choose the model for the next turn",
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (picked === undefined) return;
    if (picked === settingsItem) {
      await deps.openSettings();
      return;
    }
    await configuration.saveSelection(picked.providerId, picked.modelId);
    await host.refreshConfigState();
    void vscode.window.showInformationMessage(
      `Nexa: ${picked.label.replace("$(check) ", "")} is used from the next turn.`,
    );
  });

  register("nexa.cleanUpHistory", async () => {
    const choice = await vscode.window.showWarningMessage(
      "Clean up the Nexa history database?",
      {
        modal: true,
        detail:
          "Chats that never received a message are removed (the open chat is kept) and the database is compacted. Other history is not changed.",
      },
      "Clean up",
    );
    if (choice !== "Clean up") return;
    const result = await host.cleanUpHistory();
    if (!result.persistent) {
      void vscode.window.showInformationMessage(
        "Nexa: history is in memory for this window (no trusted project folder), so there is nothing to compact.",
      );
      return;
    }
    const saved = Math.max(0, result.beforeBytes - result.afterBytes);
    void vscode.window.showInformationMessage(
      `Nexa: removed ${result.removedSessions} empty chat${
        result.removedSessions === 1 ? "" : "s"
      } and reclaimed ${formatBytes(saved)}.`,
    );
  });

  register("nexa.resetToolApprovals", async () => {
    const count = host.sessionGrantCount;
    if (count === 0) {
      void vscode.window.showInformationMessage(
        "Nexa has no remembered tool approvals. “Allow for this chat” approvals last only for the current chat.",
      );
      return;
    }
    const choice = await vscode.window.showWarningMessage(
      `Forget ${count} “Allow for this chat” approval${count === 1 ? "" : "s"}?`,
      {
        modal: true,
        detail: "The agent will ask again before those tools run.",
      },
      "Reset",
    );
    if (choice !== "Reset") return;
    await host.resetToolApprovals();
  });

  register("nexa.inspectResources", async () => {
    const text = await host.inspectConfigurationText();
    if (text === undefined) {
      await ready();
      return;
    }
    await openText(text, "json");
  });

  const manageResources = async (filter: "all" | "prompts"): Promise<void> => {
    if (!(await ready())) return;
    const settings = configuration.snapshot.settings;
    const prompts = settings.prompts.map((prompt) => ({
      label: `${prompt.enabled ? "" : "$(circle-slash) "}${prompt.id}`,
      description: `prompt · ${prompt.kind} · ${prompt.source}${prompt.overridden ? " (overrides publisher)" : ""}`,
      detail:
        prompt.condition === "always"
          ? ""
          : `Applies when: ${prompt.condition}`,
      group: "prompts" as const,
      id: prompt.id,
      enabled: prompt.enabled,
      source: prompt.source,
      togglable: prompt.kind !== "persona",
    }));
    const skills = settings.skills.map((skill) => ({
      label: `${skill.enabled ? "" : "$(circle-slash) "}${skill.name}`,
      description: `skill · ${skill.source}${skill.overridden ? " (overrides publisher)" : ""}`,
      detail: skill.description ?? "",
      group: "skills" as const,
      id: skill.id,
      enabled: skill.enabled,
      source: skill.source,
      togglable: true,
    }));
    const entries = filter === "prompts" ? prompts : [...prompts, ...skills];
    if (entries.length === 0) {
      void vscode.window.showInformationMessage(
        "Nexa: the configuration has no prompts or skills.",
      );
      return;
    }
    const picked = await vscode.window.showQuickPick(entries, {
      title:
        filter === "prompts"
          ? "Nexa: System Prompts"
          : "Nexa: Skills And Instructions",
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (picked === undefined) return;
    const actions = [
      {
        label: "$(edit) Edit my copy",
        description:
          picked.source === "user"
            ? "Opens your file in the user zone"
            : "Copies the publisher file to your user zone, then opens it",
        id: "edit" as const,
      },
      ...(picked.togglable
        ? [
            {
              label: picked.enabled
                ? "$(circle-slash) Turn off"
                : "$(check) Turn on",
              description: "Applies from the next turn",
              id: "toggle" as const,
            },
          ]
        : []),
      ...(picked.source === "user"
        ? [
            {
              label: "$(discard) Reset to publisher",
              description: "Deletes your copy and its on/off override",
              id: "reset" as const,
            },
          ]
        : []),
    ];
    const action = await vscode.window.showQuickPick(actions, {
      title: picked.id,
    });
    if (action === undefined) return;
    if (action.id === "edit") {
      await openFile(
        await configuration.ensureUserFile(picked.group, picked.id),
      );
      return;
    }
    if (action.id === "toggle") {
      await configuration.saveResourcePreference(
        picked.group,
        picked.id,
        !picked.enabled,
      );
      await host.refreshConfigState();
      return;
    }
    const confirm = await vscode.window.showWarningMessage(
      `Reset ${picked.id} to the publisher version?`,
      { modal: true, detail: "Your copy of this entry is deleted." },
      "Reset",
    );
    if (confirm !== "Reset") return;
    await configuration.resetUserFile(picked.group, picked.id);
    await host.refreshConfigState();
  };
  register("nexa.manageResources", () => manageResources("all"));
  registerPromptVersionCommands(register, host, () =>
    manageResources("prompts"),
  );
  registerToolCatalogCommand(register, host);

  register("nexa.manageMcpServers", async () => {
    if (!(await ready())) return;
    await openFile(await configuration.ensureUserFile("mcpServers"));
  });

  register("nexa.showMcpLog", async () => {
    const statuses = host.mcpStatuses();
    const lines = [
      "# Nexa MCP servers",
      "",
      statuses.length === 0
        ? "No MCP servers are configured."
        : "| Server | Origin | State | Consent | Tools | Message |\n| --- | --- | --- | --- | --- | --- |",
      ...statuses.map(
        (status) =>
          `| ${status.name} | ${status.origin} | ${status.state} | ${status.consented ? "granted" : "not granted"} | ${status.toolCount} | ${status.message ?? ""} |`,
      ),
      "",
      "Connection events are logged by the `harness.mcp` module in the Nexa Extension log.",
    ];
    await openText(lines.join("\n"), "markdown");
    const choice = await vscode.window.showInformationMessage(
      "Nexa: MCP status opened.",
      "Show Extension Log",
    );
    if (choice === "Show Extension Log") await deps.showExtensionLogs();
  });

  register("nexa.selectPermissionPreset", async () => {
    const { current, available } = host.permissionChoices();
    const picked = await vscode.window.showQuickPick(
      available.map((preset) => ({
        label: `${preset === current ? "$(check) " : ""}${PERMISSION_PRESET_LABELS[preset]}`,
        description: SESSION_ONLY_PRESETS.has(preset)
          ? "this chat only"
          : "saved as your default",
        detail: PERMISSION_PRESET_DESCRIPTIONS[preset],
        preset,
      })),
      {
        title: "Nexa: Agent Tool Permissions",
        placeHolder: "Choose what the agent may do without asking",
        matchOnDetail: true,
      },
    );
    if (picked === undefined || picked.preset === current) return;
    await host.selectPermissionPreset(picked.preset);
  });

  register("nexa.addReviewRoot", () => host.addReviewRoot());
  register("nexa.styleReviewWidget", async () => {
    if (!(await ready())) return;
    const current = configuration.snapshot.settings.agent.review.highlight;
    const picked = await vscode.window.showQuickPick(
      REVIEW_HIGHLIGHTS.map((highlight) => ({
        label: `${highlight === current ? "$(check) " : ""}${REVIEW_HIGHLIGHT_PALETTES[highlight].label}`,
        detail: REVIEW_HIGHLIGHT_PALETTES[highlight].detail,
        highlight,
      })),
      {
        title: "Nexa: Review Highlight Style",
        placeHolder: "Choose how pending agent changes are highlighted",
      },
    );
    if (picked === undefined || picked.highlight === current) return;
    await host.setReviewHighlight(picked.highlight);
  });

  register("nexa.exportConfiguration", async () => {
    const { bundle, skippedSecrets } = await collectUserZone(
      configuration.requireUserRoot(),
    );
    const target = await vscode.window.showSaveDialog({
      saveLabel: "Export Nexa Configuration",
      defaultUri: vscode.Uri.file(
        join(defaultFolder(), "nexa-harness-config.json"),
      ),
      filters: { JSON: ["json"] },
    });
    if (target === undefined) return;
    await vscode.workspace.fs.writeFile(
      target,
      Buffer.from(`${JSON.stringify(bundle, null, 2)}\n`, "utf8"),
    );
    logger.log("info", "configuration.exported", {
      count: bundle.files.length,
    });
    void vscode.window.showInformationMessage(
      `Nexa: exported ${bundle.files.length} user configuration file${
        bundle.files.length === 1 ? "" : "s"
      }. API keys stay in VS Code SecretStorage and are never exported${
        skippedSecrets > 0
          ? `; ${skippedSecrets} file${skippedSecrets === 1 ? "" : "s"} that looked like ${skippedSecrets === 1 ? "it" : "they"} held a credential ${skippedSecrets === 1 ? "was" : "were"} left out`
          : ""
      }.`,
    );
  });

  register("nexa.importConfiguration", async () => {
    const userRoot = configuration.requireUserRoot();
    const selection = await vscode.window.showOpenDialog({
      openLabel: "Import Nexa Configuration",
      canSelectMany: false,
      filters: { JSON: ["json"] },
    });
    const source = selection?.[0];
    if (source === undefined) return;
    let bundle;
    try {
      bundle = parseConfigBundle(
        JSON.parse(
          Buffer.from(await vscode.workspace.fs.readFile(source)).toString(
            "utf8",
          ),
        ),
      );
    } catch (error) {
      logger.log("warn", "configuration.import.refused");
      void vscode.window.showErrorMessage(
        `Nexa: import refused — ${error instanceof SyntaxError ? "the file is not valid JSON." : error instanceof Error ? error.message : "the file is invalid."}`,
      );
      return;
    }
    const confirmed = await vscode.window.showWarningMessage(
      "Import this Nexa configuration into your user zone?",
      {
        modal: true,
        detail: `${summarizeConfigBundle(bundle)}. Files with the same path are replaced; other files are kept. Imported MCP servers still need your consent before they connect.`,
      },
      "Import",
    );
    if (confirmed !== "Import") return;
    if (configuration.requireUserRoot() !== userRoot)
      throw new Error(
        "The project changed. Retry the import in the active project.",
      );
    const written = await applyConfigBundle(userRoot, bundle);
    logger.log("info", "configuration.imported", { count: written });
    if (isReady()) {
      await configuration.refreshUserSettings().catch(() => undefined);
      await host.refreshConfigState();
    }
    void vscode.window.showInformationMessage(
      `Nexa: imported ${written} file${written === 1 ? "" : "s"}. Changes apply from the next turn.`,
    );
  });

  registerMemoryCommands(register, deps, openText);
  registerMemoryBootstrapCommands(register, host, logger);
  registerSupervisorCommands(register, host, logger, openText);
}

function registerMemoryCommands(
  register: Register,
  { host }: PaletteCommandDeps,
  openText: (content: string, language: string) => Promise<void>,
): void {
  register("nexa.memory.view", async () => {
    const { records, truncated } = await host.memory.list();
    const lines = [
      "# Nexa memory",
      "",
      records.length === 0 ? "No memories are saved." : "",
      ...records.map(
        (record) =>
          `- **${record.scope} · ${record.category}${record.pinned ? " · pinned" : ""}** (${record.updatedAt.slice(0, 10)}): ${record.content.replace(/\s+/gu, " ")}`,
      ),
      truncated ? "\n_Only the most recent memories are shown._" : "",
    ];
    await openText(lines.join("\n"), "markdown");
  });

  register("nexa.memory.forget", async () => {
    const { records } = await host.memory.list();
    if (records.length === 0) {
      void vscode.window.showInformationMessage("Nexa: no memories are saved.");
      return;
    }
    const picked = await vscode.window.showQuickPick(
      records.map((record) => ({
        label: record.content.replace(/\s+/gu, " ").slice(0, 120),
        description: `${record.scope} · ${record.category}${record.pinned ? " · pinned" : ""}`,
        id: record.id,
      })),
      { title: "Nexa: Forget a memory", matchOnDescription: true },
    );
    if (picked === undefined) return;
    if (await host.memory.delete(picked.id)) {
      await host.memoryChanged();
      void vscode.window.showInformationMessage("Nexa: memory forgotten.");
    }
  });

  register("nexa.memory.clear", async () => {
    const scopes: { label: string; scope: MemoryScope }[] = [
      ...(host.memory.hasProjectScope
        ? [{ label: "This project's memories", scope: "project" as const }]
        : []),
      { label: "Your user memories (every project)", scope: "user" as const },
    ];
    const picked = await vscode.window.showQuickPick(scopes, {
      title: "Nexa: Clear memories",
    });
    if (picked === undefined) return;
    const confirm = await vscode.window.showWarningMessage(
      `Delete every memory in “${picked.label}”?`,
      { modal: true, detail: "This cannot be undone." },
      "Delete",
    );
    if (confirm !== "Delete") return;
    const removed = await host.memory.clear(picked.scope);
    await host.memoryChanged();
    void vscode.window.showInformationMessage(
      `Nexa: cleared ${removed} memor${removed === 1 ? "y" : "ies"}.`,
    );
  });

  register("nexa.memory.export", async () => {
    const snapshot = await host.memory.exportSnapshot();
    const target = await vscode.window.showSaveDialog({
      saveLabel: "Export Nexa Memory",
      defaultUri: vscode.Uri.file(join(defaultFolder(), "nexa-memory.json")),
      filters: { JSON: ["json"] },
    });
    if (target === undefined) return;
    await vscode.workspace.fs.writeFile(
      target,
      Buffer.from(`${JSON.stringify(snapshot, null, 2)}\n`, "utf8"),
    );
    const count = snapshot.partitions.reduce(
      (total, partition) => total + partition.records.length,
      0,
    );
    void vscode.window.showInformationMessage(
      `Nexa: exported ${count} memor${count === 1 ? "y" : "ies"}. The file holds your memory text in plain JSON.`,
    );
  });

  register("nexa.memory.import", async () => {
    const selection = await vscode.window.showOpenDialog({
      openLabel: "Import Nexa Memory",
      canSelectMany: false,
      filters: { JSON: ["json"] },
    });
    const source = selection?.[0];
    if (source === undefined) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(
        Buffer.from(await vscode.workspace.fs.readFile(source)).toString(
          "utf8",
        ),
      );
    } catch {
      void vscode.window.showErrorMessage(
        "Nexa: import refused — the file is not valid JSON.",
      );
      return;
    }
    try {
      const result = await host.memory.importSnapshot(parsed);
      await host.memoryChanged();
      void vscode.window.showInformationMessage(
        `Nexa: imported ${result.added} new and ${result.updated} updated memories; ${result.skipped} skipped (duplicates, pinned, secret-looking, or project memory without a trusted project).`,
      );
    } catch (error) {
      void vscode.window.showErrorMessage(
        `Nexa: import refused — ${error instanceof Error ? error.message : "the file is invalid."}`,
      );
    }
  });
}

function defaultFolder(): string {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? homedir();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}
