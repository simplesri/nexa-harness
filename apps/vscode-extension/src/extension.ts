import * as vscode from "vscode";
import {
  DEFAULT_LOGGING_CONFIG,
  parseLoggingConfig,
  type LogThreshold,
  type LoggingConfig,
} from "@nexa-harness/runtime";
import { ChatHost, createChatPanel } from "./chatHost.js";
import { ConfigurationService } from "./configurationService.js";
import type { Logger } from "./logging.js";
import { createObservability, type Observability } from "./observability.js";
import { registerPaletteCommands } from "./paletteCommands.js";
import { createProjectScope, resolveProjectRoot } from "./project.js";

let activeHost: ChatHost | undefined;
let activeObservability: Observability | undefined;

const LOGGING_SETTINGS = ["nexa.logging", "nexa.events"] as const;

function channelThreshold(channel: vscode.LogOutputChannel): LogThreshold {
  switch (channel.logLevel) {
    case vscode.LogLevel.Trace:
      return "trace";
    case vscode.LogLevel.Debug:
      return "debug";
    case vscode.LogLevel.Info:
      return "info";
    case vscode.LogLevel.Warning:
      return "warn";
    case vscode.LogLevel.Error:
      return "error";
    default:
      return "silent";
  }
}

/** Reads user/application logging settings; invalid values return undefined. */
function readLoggingConfig(): LoggingConfig | undefined {
  const settings = vscode.workspace.getConfiguration("nexa");
  const input: Record<string, unknown> = {};
  const assign = (
    target: Record<string, unknown>,
    key: string,
    value: unknown,
  ) => {
    if (value !== undefined) target[key] = value;
  };
  assign(input, "level", settings.get("logging.level"));
  assign(input, "modules", settings.get("logging.modules"));
  assign(input, "retentionDays", settings.get("logging.retentionDays"));
  assign(input, "sinks", settings.get("logging.sinks"));
  const events: Record<string, unknown> = {};
  assign(events, "persist", settings.get("events.persist"));
  assign(events, "retentionDays", settings.get("events.retentionDays"));
  input.events = events;
  return parseLoggingConfig(input);
}

export async function activate(
  context: vscode.ExtensionContext,
): Promise<void> {
  const extensionOutput = vscode.window.createOutputChannel("Nexa Extension", {
    log: true,
  });
  const runtimeOutput = vscode.window.createOutputChannel("Nexa Runtime", {
    log: true,
  });
  context.subscriptions.push(extensionOutput, runtimeOutput);
  const fallback =
    context.logUri.scheme === "file"
      ? { root: context.logUri.fsPath, project: false }
      : undefined;
  const initialConfig = readLoggingConfig();
  const observability = createObservability({
    outputs: { extension: extensionOutput, runtime: runtimeOutput },
    editorThreshold: (channel) =>
      channelThreshold(channel === "runtime" ? runtimeOutput : extensionOutput),
    location: fallback,
    config: initialConfig ?? DEFAULT_LOGGING_CONFIG,
    workerPath: context.asAbsolutePath("dist/observability-worker.cjs"),
  });
  activeObservability = observability;
  const { logging, instrumentation } = observability;
  const logger = logging.logger;
  if (initialConfig === undefined)
    logger.log("warn", "logging.configuration.invalid");

  let lastKnownGood = initialConfig ?? DEFAULT_LOGGING_CONFIG;
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!LOGGING_SETTINGS.some((key) => event.affectsConfiguration(key)))
        return;
      const next = readLoggingConfig();
      if (next === undefined) {
        logger.log("warn", "logging.configuration.invalid");
        void vscode.window.showWarningMessage(
          "Nexa logging settings are invalid; the previous settings remain active.",
        );
        return;
      }
      lastKnownGood = next;
      observability.setConfig(lastKnownGood);
      logger.log("info", "logging.configuration.applied");
    }),
  );

  const setProjectLogLocation = (root: string | undefined) => {
    logging.setLocation(
      root !== undefined && vscode.workspace.isTrusted
        ? { root, project: true }
        : fallback,
    );
  };
  const activation = instrumentation.start({
    family: "extension.activation",
    source: "extension.activation",
    name: "activate",
  });
  const start = performance.now();
  try {
    activation.run(() =>
      startHost(context, observability, setProjectLogLocation, {
        extension: extensionOutput,
        runtime: runtimeOutput,
      }),
    );
    activation.complete();
    logger.log("info", "extension.activation.finished", {
      durationMs: Math.round(performance.now() - start),
    });
  } catch {
    activation.fail("extension.activation.failed");
    logger.log("fatal", "extension.activation.failed");
    await observability.dispose();
    activeObservability = undefined;
    throw new Error(
      "Nexa Harness activation failed. See the Nexa Extension log.",
    );
  }
}

function startHost(
  context: vscode.ExtensionContext,
  observability: Observability,
  setProjectLogLocation: (root: string | undefined) => void,
  outputs: Readonly<Record<"extension" | "runtime", vscode.LogOutputChannel>>,
): void {
  const logger = observability.logging.logger;
  const roots = workspaceRoots();
  const configuredRoot = vscode.workspace
    .getConfiguration("nexa")
    .get<string>("projectRoot", "");
  const projectRoot = resolveProjectRoot(roots, configuredRoot);
  setProjectLogLocation(projectRoot);
  logger.log("info", "extension.activation.started", {
    buildTime: __NEXA_BUILD_TIME__,
    version: context.extension.packageJSON?.version ?? "0.0.0",
  });
  const projectScope = createProjectScope(
    projectRoot,
    context.globalStorageUri.fsPath,
  );
  const configuration = new ConfigurationService(
    context,
    logger.child("extension.configuration"),
    projectScope.root,
  );
  const host = new ChatHost(
    context,
    configuration,
    observability,
    projectScope,
    setProjectLogLocation,
  );
  activeHost = host;

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider("nexa.chatView", host, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );

  const register = (command: string, action: (...args: unknown[]) => unknown) =>
    registerCommand(context, command, action, observability);
  register("nexa.openChat", () => createChatPanel(host, context, "chat"));
  register("nexa.openHistory", () => createChatPanel(host, context, "history"));
  register("nexa.openSettings", () =>
    createChatPanel(host, context, "settings"),
  );
  register("nexa.openKnowledge", () =>
    createChatPanel(host, context, "knowledge"),
  );
  register("nexa.showDiagnostics", () =>
    createChatPanel(host, context, "diagnostics"),
  );
  register("nexa.showExtensionLogs", () => outputs.extension.show(true));
  register("nexa.showRuntimeLogs", () => outputs.runtime.show(true));
  register("nexa.openLogsFolder", async () => {
    const directory = await observability.logging.logDirectory();
    if (directory === undefined) {
      await vscode.window.showInformationMessage(
        "Nexa has no diagnostic log folder for this window.",
      );
      return;
    }
    await vscode.commands.executeCommand(
      "revealFileInOS",
      vscode.Uri.file(directory),
    );
  });
  register("nexa.setDiagnosticsLevel", async () => {
    const levels: LogThreshold[] = ["trace", "debug", "info", "warn", "error"];
    const selected = await vscode.window.showQuickPick(levels, {
      placeHolder:
        "Temporary diagnostics level for this window (resets on reload)",
    });
    if (selected === undefined) return;
    observability.logging.setOverride(selected as LogThreshold);
    logger.log("info", "logging.override.applied");
  });
  register("nexa.resetDiagnosticsLevel", () => {
    observability.logging.setOverride(undefined);
    logger.log("info", "logging.override.cleared");
  });
  register("nexa.newChat", () => host.newSession());
  register("nexa.attachToChat", async (...args: unknown[]) => {
    const uris = commandUris(args);
    if (uris.length === 0) {
      await vscode.window.showInformationMessage(
        "Select a file in the Explorer or open one in an editor to attach it to Nexa.",
      );
      return;
    }
    await vscode.commands.executeCommand("nexa.chatView.focus");
    await host.attachUris(uris);
  });
  register("nexa.cancelRun", () => host.cancelCurrentTurn());
  register("nexa.review.show", () => host.showReview());
  register("nexa.review.keepAll", () => host.reviewDecideAll("keep"));
  register("nexa.review.undoAll", () => host.reviewDecideAll("undo"));
  register("nexa.review.keepHunk", (path, hunkId) =>
    host.reviewDecideHunk("keep", path, hunkId),
  );
  register("nexa.review.undoHunk", (path, hunkId) =>
    host.reviewDecideHunk("undo", path, hunkId),
  );
  register("nexa.review.next", () => host.reviewNavigate("next"));
  register("nexa.review.previous", () => host.reviewNavigate("previous"));
  register("nexa.review.keepFile", (path) =>
    host.reviewDecideFile("keep", path),
  );
  register("nexa.review.undoFile", (path) =>
    host.reviewDecideFile("undo", path),
  );
  registerPaletteCommands(register, {
    host,
    configuration,
    logger: logger.child("extension.commands"),
    openSettings: () => createChatPanel(host, context, "settings"),
    showExtensionLogs: () => outputs.extension.show(true),
  });
  register("nexa.retryConfiguration", () => host.initialize());
  register("nexa.setProviderKey", async () => {
    const providers = configuration.snapshot.publisher.providers;
    const selected = await vscode.window.showQuickPick(
      providers.map((provider) => ({
        label: provider.name,
        providerId: provider.id,
      })),
      { placeHolder: "Choose the provider whose API key you want to store" },
    );
    if (selected !== undefined)
      await configuration.setApiKey(selected.providerId);
  });
  register("nexa.selectProjectRoot", async () => {
    const configured = vscode.workspace
      .getConfiguration("nexa")
      .get<string>("projectRoot", "");
    const current = resolveProjectRoot(workspaceRoots(), configured || undefined);
    const defaultUri =
      current !== undefined
        ? vscode.Uri.file(current)
        : vscode.workspace.workspaceFolders?.[0]?.uri;
    const selected = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: "Select as Nexa project folder",
      title: "Select Project Folder",
      ...(defaultUri === undefined ? {} : { defaultUri }),
    });
    const folder = selected?.[0];
    if (folder === undefined) return;
    await vscode.workspace
      .getConfiguration("nexa")
      .update(
        "projectRoot",
        folder.fsPath,
        vscode.ConfigurationTarget.Workspace,
      );
  });

  const applyProjectRoot = async (): Promise<void> => {
    try {
      const nextRoot = resolveProjectRoot(
        workspaceRoots(),
        vscode.workspace
          .getConfiguration("nexa")
          .get<string>("projectRoot", ""),
      );
      await host.changeProjectRoot(nextRoot);
    } catch {
      logger.log("error", "project.root.change.failed");
      await vscode.window.showErrorMessage(
        "Nexa could not change the project root. Check the Nexa Extension log for details.",
      );
    }
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("nexa.projectRoot"))
        void applyProjectRoot();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void applyProjectRoot();
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      void applyProjectRoot();
    }),
  );

  void host.initialize().then(() => {
    try {
      logger.log("info", "publisher.configuration.ready", {
        version: configuration.snapshot.version,
      });
    } catch {
      logger.log("warn", "publisher.configuration.unavailable");
    }
  });
}

export async function deactivate(): Promise<void> {
  const host = activeHost;
  const observability = activeObservability;
  activeHost = undefined;
  activeObservability = undefined;
  const logger = observability?.logging.logger;
  try {
    await host?.dispose();
    logger?.log("info", "extension.deactivation.finished");
  } catch {
    logger?.log("error", "extension.deactivation.failed");
    throw new Error("Nexa Harness could not dispose its session cleanly.");
  } finally {
    await observability?.dispose();
  }
}

function workspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map(
    (folder) => folder.uri.fsPath,
  );
}

/**
 * Resolves files from a context-menu invocation: Explorer passes the clicked
 * item and the full selection, editor menus pass the document. Falls back to
 * the active editor when run from the Command Palette.
 */
export function commandUris(args: readonly unknown[]): vscode.Uri[] {
  const [first, second] = args;
  if (
    Array.isArray(second) &&
    second.length > 0 &&
    second.every((item) => item instanceof vscode.Uri)
  )
    return second as vscode.Uri[];
  if (first instanceof vscode.Uri) return [first];
  const active = vscode.window.activeTextEditor?.document.uri;
  return active === undefined ? [] : [active];
}

function registerCommand(
  context: vscode.ExtensionContext,
  command: string,
  action: (...args: unknown[]) => unknown,
  observability: Observability,
): void {
  const commands: Logger =
    observability.logging.logger.child("extension.commands");
  context.subscriptions.push(
    vscode.commands.registerCommand(command, async (...args: unknown[]) => {
      const start = performance.now();
      try {
        return await observability.instrumentation.track(
          {
            family: "extension.command",
            source: "extension.commands",
            name: command,
            payload: { commandId: command },
          },
          async () => {
            commands.log("debug", "command.started", {
              messageType: command.toLowerCase(),
            });
            const result = await action(...args);
            commands.log("debug", "command.finished", {
              messageType: command.toLowerCase(),
              durationMs: Math.round(performance.now() - start),
            });
            return result;
          },
        );
      } catch {
        commands.log("error", "command.failed", {
          messageType: command.toLowerCase(),
          durationMs: Math.round(performance.now() - start),
        });
        await vscode.window.showErrorMessage(
          `Nexa command failed: ${command}. Check the Nexa Extension log for details.`,
        );
        return undefined;
      }
    }),
  );
}
