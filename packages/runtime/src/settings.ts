/**
 * Browser-safe descriptors for user-tunable chat settings. The configuration
 * schemas, the bridge protocol and the settings screen share these bounds so
 * the UI cannot drift from what the host accepts.
 */
export const SETTING_LIMITS = {
  temperature: { min: 0, max: 2, step: 0.1, integer: false },
  maxOutputTokens: { min: 64, max: 32_768, step: 1, integer: true },
} as const;

export type NumericSettingKey = keyof typeof SETTING_LIMITS;

export interface NumericSettingDescriptor {
  readonly key: NumericSettingKey;
  readonly label: string;
  readonly description: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly integer: boolean;
  readonly keywords: readonly string[];
}

export const NUMERIC_SETTING_DESCRIPTORS: readonly NumericSettingDescriptor[] =
  [
    {
      key: "temperature",
      label: "Temperature",
      description:
        "Sampling randomness. Lower values give more focused responses.",
      ...SETTING_LIMITS.temperature,
      keywords: ["randomness", "creativity", "sampling"],
    },
    {
      key: "maxOutputTokens",
      label: "Maximum output tokens",
      description: "Upper bound on tokens the model may generate per turn.",
      ...SETTING_LIMITS.maxOutputTokens,
      keywords: ["length", "limit", "tokens", "response size"],
    },
  ];

/** Returns a user-facing error, or undefined when the value is valid. */
export function validateNumericSetting(
  descriptor: NumericSettingDescriptor,
  value: number,
): string | undefined {
  if (
    !Number.isFinite(value) ||
    value < descriptor.min ||
    value > descriptor.max ||
    (descriptor.integer && !Number.isInteger(value))
  ) {
    return `${descriptor.label} must be ${descriptor.integer ? "an integer " : ""}from ${descriptor.min.toLocaleString("en-US")} to ${descriptor.max.toLocaleString("en-US")}.`;
  }
  return undefined;
}

/** Case-insensitive match of every search word against a setting's text. */
export function matchesSettingSearch(
  query: string,
  texts: readonly string[],
): boolean {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = texts.join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}
