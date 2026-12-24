import * as vscode from "vscode";
import type { ScanProfile } from "@nexa-commons/sdk/memory/bootstrap";
import type { ChatHost } from "./chatHost.js";
import type { Logger } from "./logging.js";
import {
  lastMemoryBootstrap,
  planMemoryBootstrap,
  resetMemoryBootstrap,
  runMemoryBootstrap,
  SCAN_PROFILES,
} from "./memoryBootstrap.js";

type Register = (
  command: string,
  action: (...args: unknown[]) => unknown,
) => void;

const PROFILE_DETAILS: Readonly<Record<ScanProfile, string>> = {
  light: "Up to 40 files and about 20,000 input tokens. One model call.",
  standard: "Up to 150 files and about 120,000 input tokens.",
  deep: "Up to 400 files and about 400,000 input tokens.",
  exhaustive: "Up to 1,200 files and about 1,500,000 input tokens.",
};

/**
 * "Update Project Memory" reads this project's files and Git history, asks the
 * selected model for durable facts and saves the validated ones to project
 * memory. Nothing is sent before the user confirms the estimated input.
 */
export function registerMemoryBootstrapCommands(
  register: Register,
  host: ChatHost,
  logger: Logger,
): void {
  register("nexa.memory.bootstrap.update", async () => {
    const target = await host.memoryBootstrapTarget();
    if ("error" in target) {
      void vscode.window.showWarningMessage(`Nexa: ${target.error}`);
      return;
    }
    const last = lastMemoryBootstrap(target.runsDir);
    const picked = await vscode.window.showQuickPick(
      SCAN_PROFILES.map((profile) => ({
        label: profile[0]?.toUpperCase() + profile.slice(1),
        description: profile === "light" ? "recommended" : "",
        detail: PROFILE_DETAILS[profile],
        profile,
      })),
      {
        title: "Nexa: Update Project Memory — how much of the project to read",
        placeHolder:
          last === undefined
            ? "This project has not been scanned before."
            : `Last scanned ${last.lastRunAt.slice(0, 10)}: ${last.accepted} facts saved.`,
      },
    );
    if (picked === undefined) return;

    const plan = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "Nexa: reading project files",
      },
      () => planMemoryBootstrap(target.root, picked.profile),
    );
    if (plan.sources.length === 0) {
      void vscode.window.showWarningMessage(
        "Nexa: no readable project files were found to learn from.",
      );
      return;
    }
    const consent = await vscode.window.showWarningMessage(
      `Send about ${plan.inputTokens.toLocaleString("en-US")} input tokens to ${target.route.provider} (${target.route.model})?`,
      {
        modal: true,
        detail: `${plan.sources.length} sources${plan.partial ? " (the scan stopped at its limit)" : ""} in ${plan.batches} model call${plan.batches === 1 ? "" : "s"}, billed to your API key. File contents and recent Git commit messages are sent to this provider; files that look like secrets or build output are skipped. Facts are saved only to this project's local memory.`,
      },
      "Send and learn",
    );
    if (consent !== "Send and learn") return;

    const started = Date.now();
    const outcome = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "Nexa: updating project memory",
        cancellable: true,
      },
      (progress, token) =>
        runMemoryBootstrap(target, plan, host.memory, {
          onProgress: (message) => progress.report({ message }),
          isCancelled: () => token.isCancellationRequested,
        }),
    );
    logger.log("info", "memory.bootstrap.completed", {
      reason: outcome.status,
      durationMs: Date.now() - started,
      ...(outcome.status === "ok"
        ? {
            count: outcome.saved,
            inputTokens: outcome.inputTokens,
            outputTokens: outcome.outputTokens,
          }
        : {}),
    });
    if (outcome.status === "cancelled") {
      void vscode.window.showInformationMessage(
        "Nexa: project memory update cancelled; nothing was saved.",
      );
      return;
    }
    if (outcome.status === "failed") {
      void vscode.window.showErrorMessage(
        `Nexa: project memory update failed — ${outcome.error}`,
      );
      return;
    }
    await host.memoryChanged();
    const failed =
      outcome.failedBatches === 0
        ? ""
        : ` ${outcome.failedBatches} model call${outcome.failedBatches === 1 ? "" : "s"} failed.`;
    void vscode.window.showInformationMessage(
      `Nexa: saved ${outcome.saved} project fact${outcome.saved === 1 ? "" : "s"} (${outcome.duplicates} already known, ${outcome.rejected} rejected; ${outcome.inputTokens.toLocaleString("en-US")} input and ${outcome.outputTokens.toLocaleString("en-US")} output tokens).${failed}`,
    );
  });

  register("nexa.memory.bootstrap.reset", async () => {
    const runsDir = await host.memoryBootstrapRunsDir();
    if (runsDir === undefined) {
      void vscode.window.showWarningMessage(
        "Nexa: project memory needs a trusted project folder.",
      );
      return;
    }
    const confirm = await vscode.window.showWarningMessage(
      "Delete the project facts learned by “Update Project Memory”?",
      {
        modal: true,
        detail:
          "Pinned facts and memories you or the agent saved are kept. This cannot be undone.",
      },
      "Delete learned facts",
    );
    if (confirm !== "Delete learned facts") return;
    const removed = await resetMemoryBootstrap(runsDir, host.memory);
    await host.memoryChanged();
    void vscode.window.showInformationMessage(
      `Nexa: deleted ${removed} learned project fact${removed === 1 ? "" : "s"}.`,
    );
  });
}
