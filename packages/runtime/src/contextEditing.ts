/**
 * Within one agent turn every tool result is resent on each model step, so
 * input cost grows with (steps x accumulated output). Stale results are
 * replaced by a short head plus a marker. Elision runs in batches, only once
 * enough stale output has accumulated, so the provider's prefix cache is
 * invalidated rarely rather than on every step.
 */
export interface ToolResultPolicy {
  /** Results from this many most recent steps are always kept whole. */
  readonly keepRecentSteps: number;
  /** Stale characters that must accumulate before a batch is elided. */
  readonly triggerChars: number;
  /** Characters of each elided result that are kept as a hint. */
  readonly headChars: number;
}

export const DEFAULT_TOOL_RESULT_POLICY: ToolResultPolicy = {
  keepRecentSteps: 2,
  triggerChars: 24_000,
  headChars: 600,
};

export interface ToolResultEntry {
  readonly step: number;
  content: string;
  elided: boolean;
}

export function elisionMarker(removed: number): string {
  return `\n[Earlier tool output elided to save context (${removed} characters). Call the tool again, narrowly, if you still need it.]`;
}

/** Elides stale entries in place; returns the indices that changed. */
export function elideStaleToolResults(
  entries: readonly ToolResultEntry[],
  currentStep: number,
  policy: ToolResultPolicy = DEFAULT_TOOL_RESULT_POLICY,
): number[] {
  const minimum = policy.headChars * 2;
  const stale: number[] = [];
  let staleChars = 0;
  entries.forEach((entry, index) => {
    if (
      !entry.elided &&
      entry.step <= currentStep - policy.keepRecentSteps &&
      entry.content.length > minimum
    ) {
      stale.push(index);
      staleChars += entry.content.length;
    }
  });
  if (staleChars < policy.triggerChars) return [];
  for (const index of stale) {
    const entry = entries[index]!;
    const removed = entry.content.length - policy.headChars;
    entry.content =
      entry.content.slice(0, policy.headChars) + elisionMarker(removed);
    entry.elided = true;
  }
  return stale;
}
