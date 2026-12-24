import {
  compactedHistory,
  type CompactableMessage,
  type CompactionPlan,
  type CompactionRecord,
} from "@nexa-commons/sdk/context";
import type { PromptMessage } from "./chat.js";

export {
  estimateTokens,
  planCompaction,
  shouldCompact,
  type CompactableMessage,
  type CompactionPlan,
  type CompactionRecord,
} from "@nexa-commons/sdk/context";

/** Upper bound on a stored compaction summary. */
export const MAX_COMPACTION_SUMMARY_CHARS = 16_000;
/** Bound on the transcript sent to the summarizer in one compaction. */
export const MAX_COMPACTION_INPUT_CHARS = 400_000;

export function compactionPrompt(
  plan: CompactionPlan,
  previous?: CompactionRecord,
): PromptMessage[] {
  let transcript = plan.summarize
    .map(({ role, content }) => `${role.toUpperCase()}:\n${content}`)
    .join("\n\n");
  if (transcript.length > MAX_COMPACTION_INPUT_CHARS)
    transcript = transcript.slice(-MAX_COMPACTION_INPUT_CHARS);
  return [
    {
      role: "system",
      content:
        "You compact a coding conversation so it can continue with less context. Write a concise factual summary in Markdown: the user's goals, decisions made, files and symbols discussed or changed, commands run and their outcomes, constraints, and unfinished work. Do not invent details. Do not include API keys, tokens or other secrets.",
    },
    {
      role: "user",
      content: `${previous === undefined ? "" : `Earlier summary:\n${previous.summary}\n\n`}Conversation to summarize:\n\n${transcript}`,
    },
  ];
}

/**
 * Builds prompt history with the summary in place of the compacted messages.
 * Stored history is never modified.
 */
export function compactedPromptHistory<T extends CompactableMessage>(
  messages: readonly T[],
  record: CompactionRecord | undefined,
  toPrompt: (message: T) => PromptMessage,
): PromptMessage[] {
  return compactedHistory(messages, record, toPrompt);
}
