export interface ReplySegment {
  readonly kind: "text" | "code";
  /** Exact source slice, rendered as-is so the reply looks unchanged. */
  readonly text: string;
  readonly language?: string;
  /** Code between the fences (what the code copy icon copies). */
  readonly code?: string;
}

export interface ReplySection {
  /** Heading text, or undefined for content before the first heading. */
  readonly title?: string;
  readonly text: string;
  readonly segments: readonly ReplySegment[];
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/u;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/u;
const MAX_SECTIONS = 50;

/**
 * Splits a Markdown reply into heading-delimited sections, each made of text
 * and fenced-code segments. Concatenating every segment yields the input, so
 * rendering by section never changes the text the user sees.
 */
export function splitReplySections(content: string): ReplySection[] {
  const sections: { title?: string; segments: ReplySegment[] }[] = [];
  let section: { title?: string; segments: ReplySegment[] } | undefined;
  let text = "";
  let fence:
    | { marker: string; language: string; open: string; body: string }
    | undefined;

  const ensureSection = () => {
    if (section === undefined) {
      section = { segments: [] };
      sections.push(section);
    }
    return section;
  };
  const flushText = () => {
    if (text.length > 0) ensureSection().segments.push({ kind: "text", text });
    text = "";
  };
  const flushFence = (close: string) => {
    if (fence === undefined) return;
    ensureSection().segments.push({
      kind: "code",
      text: fence.open + fence.body + close,
      code: fence.body.replace(/\r?\n$/u, ""),
      ...(fence.language.length > 0 ? { language: fence.language } : {}),
    });
    fence = undefined;
  };

  for (const line of content.split(/(?<=\n)/u)) {
    const bare = line.replace(/\r?\n$/u, "");
    if (fence !== undefined) {
      const trimmed = bare.trim();
      const marker = fence.marker;
      if (
        trimmed.length >= marker.length &&
        trimmed === (marker[0] ?? "").repeat(trimmed.length)
      )
        flushFence(line);
      else fence.body += line;
      continue;
    }
    const open = FENCE_OPEN.exec(bare);
    if (open !== null) {
      flushText();
      fence = {
        marker: open[1] ?? "```",
        language: (open[2] ?? "").toLowerCase(),
        open: line,
        body: "",
      };
      continue;
    }
    const heading = HEADING.exec(bare);
    if (heading !== null && sections.length < MAX_SECTIONS) {
      flushText();
      section = { title: (heading[2] ?? "").trim(), segments: [] };
      sections.push(section);
    }
    text += line;
  }
  // An unclosed fence (e.g. mid-stream) still renders as a code segment.
  flushFence("");
  flushText();

  // Fold whitespace-only sections (e.g. a blank line before the first heading)
  // into their neighbour so no empty, copyable section appears.
  const merged: { title?: string; segments: ReplySegment[] }[] = [];
  let carry: ReplySegment[] = [];
  for (const entry of sections) {
    const blank = entry.segments.every(
      (segment) => segment.kind === "text" && segment.text.trim().length === 0,
    );
    if (blank && entry.title === undefined) {
      carry = [...carry, ...entry.segments];
      continue;
    }
    merged.push({ ...entry, segments: [...carry, ...entry.segments] });
    carry = [];
  }
  const last = merged.at(-1);
  if (carry.length > 0) {
    if (last === undefined) merged.push({ segments: carry });
    else last.segments.push(...carry);
  }

  return merged
    .filter((entry) => entry.segments.length > 0)
    .map((entry) => ({
      ...(entry.title === undefined ? {} : { title: entry.title }),
      text: entry.segments.map((segment) => segment.text).join(""),
      segments: entry.segments,
    }));
}

/** Copy text for a section: exact Markdown without surrounding blank lines. */
export function sectionCopyText(section: ReplySection): string {
  return section.text.replace(/^(?:[ \t]*\r?\n)+/u, "").trimEnd();
}
