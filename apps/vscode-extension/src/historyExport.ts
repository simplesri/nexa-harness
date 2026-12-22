import type { SessionExport } from "./sessionStore.js";

export type HistoryExportFormat = "markdown" | "json";

export const HISTORY_EXPORT_VERSION = 1;

/**
 * Serializes a stored conversation. Only persisted prompts and final
 * responses exist in history, so provider reasoning can never be exported.
 */
export function formatSessionExport(
  data: SessionExport,
  format: HistoryExportFormat,
  exportedAt = new Date().toISOString(),
): string {
  if (format === "json") {
    return `${JSON.stringify(
      {
        format: "nexa-harness.conversation",
        version: HISTORY_EXPORT_VERSION,
        exportedAt,
        session: {
          id: data.session.id,
          title: data.session.title,
          createdAt: data.session.createdAt,
          updatedAt: data.session.updatedAt,
        },
        messages: data.messages.map((message) => ({
          id: message.id,
          role: message.role,
          createdAt: message.createdAt,
          ...(message.modelId === undefined
            ? {}
            : { modelId: message.modelId }),
          content: message.content,
        })),
      },
      null,
      2,
    )}\n`;
  }
  const lines = [
    `# ${singleLine(data.session.title)}`,
    "",
    `- Session: ${data.session.id}`,
    `- Created: ${data.session.createdAt}`,
    `- Updated: ${data.session.updatedAt}`,
    `- Exported: ${exportedAt}`,
    "",
  ];
  for (const message of data.messages) {
    const speaker = message.role === "user" ? "You" : "Nexa";
    const model = message.modelId === undefined ? "" : ` (${message.modelId})`;
    lines.push(
      `## ${speaker}${model} — ${message.createdAt}`,
      "",
      message.content,
      "",
    );
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** Produces a Windows-safe default file name for the save dialog. */
export function exportFileName(
  title: string,
  format: HistoryExportFormat,
): string {
  const stem =
    singleLine(title)
      .replace(/[<>:"/\\|?*]/gu, "")
      .replace(/[^\p{L}\p{N} ._-]/gu, "")
      .trim()
      .replace(/\s+/gu, "-")
      .replace(/^[.-]+|[.-]+$/gu, "")
      .slice(0, 60) || "nexa-conversation";
  return `${stem}.${format === "json" ? "json" : "md"}`;
}

function singleLine(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}
