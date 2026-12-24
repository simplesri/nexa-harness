import type { ReviewHighlight } from "@nexa-harness/runtime";

/** Colours for the three review decorations; absent means "use the theme colour". */
export interface ReviewHighlightPalette {
  readonly label: string;
  readonly detail: string;
  readonly added?: { readonly background: string; readonly ruler: string };
  readonly removed?: { readonly border: string; readonly ruler: string };
  readonly current?: { readonly border: string };
}

/**
 * The palettes Flex Chat offers for its review popup, applied here to Nexa's
 * in-editor review decorations. Unlike Flex's, they are decoration colours, so
 * choosing one never touches the user's `workbench.colorCustomizations`.
 */
export const REVIEW_HIGHLIGHT_PALETTES: Readonly<
  Record<ReviewHighlight, ReviewHighlightPalette>
> = {
  theme: {
    label: "Theme colours",
    detail: "Diff colours from your colour theme (default)",
  },
  amber: {
    label: "Warm amber",
    detail: "Amber tint and border, easy to spot on dark themes",
    added: { background: "#ffa94033", ruler: "#ffa940" },
    removed: { border: "#ff7a45", ruler: "#ff7a45" },
    current: { border: "#ffa940" },
  },
  azure: {
    label: "Cool azure",
    detail: "Blue tint with a bright blue border",
    added: { background: "#40a9ff33", ruler: "#40a9ff" },
    removed: { border: "#f759ab", ruler: "#f759ab" },
    current: { border: "#40a9ff" },
  },
  paper: {
    label: "High contrast",
    detail: "Strong tint and thick borders — highest contrast on any theme",
    added: { background: "#d0870055", ruler: "#d08700" },
    removed: { border: "#ff4d4f", ruler: "#ff4d4f" },
    current: { border: "#1677ff" },
  },
};
