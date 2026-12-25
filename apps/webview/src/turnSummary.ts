import type { ConversationMessage } from "@nexa-harness/runtime/protocol";
import { findFileReferences } from "./fileReferences.js";
import { formatTokens } from "./UsageStrip.js";

const CODE_BLOCK = /```[^\n]*\n[\s\S]*?```/gu;

export interface ReplyStats {
  readonly lines: number;
  readonly codeBlocks: number;
  readonly codeLines: number;
  readonly files: number;
}

/** Counts what a reply contains; derived from its text, never persisted. */
export function replyStats(content: string): ReplyStats {
  const trimmed = content.trimEnd();
  let codeBlocks = 0;
  let codeLines = 0;
  for (const match of trimmed.matchAll(CODE_BLOCK)) {
    codeBlocks += 1;
    codeLines += Math.max(0, match[0].split(/\r?\n/u).length - 2);
  }
  const files = new Set(
    findFileReferences(trimmed).map((reference) =>
      reference.path.replace(/\\/gu, "/").toLowerCase(),
    ),
  ).size;
  return {
    lines: trimmed.length === 0 ? 0 : trimmed.split(/\r?\n/u).length,
    codeBlocks,
    codeLines,
    files,
  };
}

export function formatDuration(ms: number): string {
  if (ms < 1_000) return `${ms}ms`;
  const seconds = ms / 1_000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${Math.round(seconds % 60)}s`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** One short line describing a finished reply, e.g. "4.2s · 1.2K in / 350 out · 42 lines". */
export function turnSummary(message: ConversationMessage): string {
  const stats = replyStats(message.content);
  const parts: string[] = [];
  if (message.modelId) parts.push(message.modelId);
  if (message.durationMs !== undefined)
    parts.push(formatDuration(message.durationMs));
  if (message.inputTokens !== undefined || message.outputTokens !== undefined) {
    const cached =
      message.cachedInputTokens !== undefined && message.cachedInputTokens > 0
        ? ` (${formatTokens(message.cachedInputTokens)} cached)`
        : "";
    parts.push(
      `${message.inputTokens === undefined ? "?" : formatTokens(message.inputTokens)}${cached} in / ${message.outputTokens === undefined ? "?" : formatTokens(message.outputTokens)} out`,
    );
  }
  parts.push(plural(stats.lines, "line"));
  if (stats.codeBlocks > 0)
    parts.push(
      `${plural(stats.codeBlocks, "code block")} (${plural(stats.codeLines, "line")})`,
    );
  if (stats.files > 0) parts.push(`${plural(stats.files, "file")} referenced`);
  const changes = message.changes;
  if (changes !== undefined && changes.files > 0)
    parts.push(
      `${plural(changes.files, "file")} changed (+${changes.linesAdded} −${changes.linesRemoved})`,
    );
  if (changes !== undefined && changes.commands > 0)
    parts.push(plural(changes.commands, "command"));
  return parts.join(" · ");
}
