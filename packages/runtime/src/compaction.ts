import type { PromptMessage } from "./chat.js";

/** Upper bound on a stored compaction summary. */
export const MAX_COMPACTION_SUMMARY_CHARS = 16_000;
/** Bound on the transcript sent to the summarizer in one compaction. */
export const MAX_COMPACTION_INPUT_CHARS = 400_000;

/** Rough character-based estimate; always labeled "estimated" in the UI. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function shouldCompact(input: {
  readonly contextTokens: number | undefined;
  readonly windowTokens: number | undefined;
  readonly thresholdPercent: number;
}): boolean {
  const { contextTokens, windowTokens, thresholdPercent } = input;
  if (contextTokens === undefined || windowTokens === undefined) return false;
  if (windowTokens <= 0) return false;
  return (contextTokens / windowTokens) * 100 >= thresholdPercent;
}

export interface CompactableMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
}

export interface CompactionRecord {
  /** Last message (inclusive) the summary replaces in prompts. */
  readonly throughMessageId: string;
  readonly summary: string;
}

export interface CompactionPlan {
  readonly summarize: readonly CompactableMessage[];
  readonly throughMessageId: string;
}

/**
 * Chooses messages after the previous compaction point, keeping the most
 * recent `keepRecent` verbatim. Returns undefined when there is too little to
 * summarize.
 */
export function planCompaction(
  messages: readonly CompactableMessage[],
  keepRecent: number,
  previous?: CompactionRecord,
): CompactionPlan | undefined {
  const start =
    previous === undefined
      ? 0
      : messages.findIndex(({ id }) => id === previous.throughMessageId) + 1;
  const candidates = messages.slice(
    start,
    Math.max(start, messages.length - Math.max(0, keepRecent)),
  );
  if (candidates.length < 2) return undefined;
  const last = candidates[candidates.length - 1];
  if (last === undefined) return undefined;
  return { summarize: candidates, throughMessageId: last.id };
}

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
  const cut =
    record === undefined
      ? -1
      : messages.findIndex(({ id }) => id === record.throughMessageId);
  if (record === undefined || cut < 0) return messages.map(toPrompt);
  return [
    {
      role: "user",
      content: `[Summary of the earlier conversation, compacted to save context]\n\n${record.summary}`,
    },
    {
      role: "assistant",
      content: "Understood. I will continue from this summary.",
    },
    ...messages.slice(cut + 1).map(toPrompt),
  ];
}
