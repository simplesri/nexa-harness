import * as vscode from "vscode";
import type { Analysis } from "@nexa-commons/sdk/supervisor";
import type { ChatHost } from "./chatHost.js";
import type { Logger } from "./logging.js";

type Register = (
  command: string,
  action: (...args: unknown[]) => unknown,
) => void;

/**
 * Supervisor palette commands. Turns are scored from this project's
 * content-free history into `.nexa\data\supervisor.db`; the analyst sends only
 * that metadata and runs only after the user confirms it.
 */
export function registerSupervisorCommands(
  register: Register,
  host: ChatHost,
  logger: Logger,
  openText: (content: string, language: string) => Promise<void>,
): void {
  register("nexa.supervisor.clear", async () => {
    const confirm = await vscode.window.showWarningMessage(
      "Delete this project's Supervisor scores and analyses?",
      {
        modal: true,
        detail:
          "Conversation history is kept, so turns are scored again the next time the Supervisor runs.",
      },
      "Delete Supervisor data",
    );
    if (confirm !== "Delete Supervisor data") return;
    (await host.supervisor()).clear();
    void vscode.window.showInformationMessage("Nexa: Supervisor data deleted.");
  });

  register("nexa.supervisor.analyze", async () => {
    const sessionId = host.currentSessionId;
    const consent = await vscode.window.showWarningMessage(
      "Ask the selected model to analyze this conversation's turn metrics?",
      {
        modal: true,
        detail:
          "Up to about 12,000 input tokens of turn metadata (timings, token counts, tool names and outcomes, eval results) are sent to the selected provider and billed to your API key. Prompts, replies, code and tool output are never sent. Findings are suggestions only; nothing is changed.",
      },
      "Analyze",
    );
    if (consent !== "Analyze") return;
    const supervisor = await host.supervisor();
    const started = Date.now();
    const analysis = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "Nexa: analyzing conversation",
      },
      () => supervisor.analyze(sessionId),
    );
    logger.log("info", "supervisor.analysis.completed", {
      sessionId,
      durationMs: Date.now() - started,
      reason: analysis?.status ?? "empty",
      ...(analysis === undefined
        ? {}
        : {
            count: analysis.findings.length,
            inputTokens: analysis.inputTokens,
            outputTokens: analysis.outputTokens,
          }),
    });
    if (analysis === undefined) {
      void vscode.window.showInformationMessage(
        "Nexa: this conversation has no finished turns to analyze yet.",
      );
      return;
    }
    if (analysis.status === "failed") {
      void vscode.window.showErrorMessage(
        `Nexa: Supervisor analysis failed — ${analysis.error ?? "unknown error"}`,
      );
      return;
    }
    await openText(renderAnalysis(analysis), "markdown");
  });

  register("nexa.supervisor.rescore", async () => {
    const supervisor = await host.supervisor();
    const { added, rescored } = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "Nexa: scoring conversation history",
      },
      () => supervisor.rescore(),
    );
    void vscode.window.showInformationMessage(
      `Nexa: scored ${added} new turn${added === 1 ? "" : "s"} and re-scored ${rescored} older turn${rescored === 1 ? "" : "s"}.`,
    );
  });

  register("nexa.supervisor.export", async () => {
    const supervisor = await host.supervisor();
    const report = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "Nexa: building Supervisor report",
      },
      () => supervisor.report(),
    );
    if (report === undefined) {
      void vscode.window.showInformationMessage(
        "Nexa: there are no finished turns to report on yet.",
      );
      return;
    }
    const target = await vscode.window.showSaveDialog({
      title: "Nexa: Export Supervisor Report",
      saveLabel: "Export",
      filters: { Markdown: ["md"] },
      defaultUri: vscode.Uri.file("nexa-supervisor-report.md"),
    });
    if (target === undefined) return;
    await vscode.workspace.fs.writeFile(
      target,
      new TextEncoder().encode(report),
    );
    void vscode.window.showInformationMessage(
      "Nexa: Supervisor report exported.",
    );
  });
}

/** The analyst's findings as a Markdown document. */
export function renderAnalysis(analysis: Analysis): string {
  const lines = [
    "# Supervisor analysis",
    "",
    `Analyst: ${analysis.provider} (${analysis.model}); ${analysis.inputTokens} input and ${analysis.outputTokens} output tokens.`,
    "",
    analysis.summary ?? "No summary.",
  ];
  if (analysis.findings.length === 0)
    lines.push("", "No findings: nothing needs attention.");
  for (const finding of analysis.findings)
    lines.push(
      "",
      `## ${finding.finding}`,
      "",
      `- Category: ${finding.category}`,
      `- Confidence: ${finding.confidence}`,
      `- Evidence: ${finding.evidence}`,
      `- Impact: ${finding.impact}`,
      `- Suggestion: ${finding.suggestion}`,
    );
  lines.push(
    "",
    "_Suggestions are advisory; the Supervisor never changes code, settings or permissions._",
    "",
  );
  return lines.join("\n");
}
