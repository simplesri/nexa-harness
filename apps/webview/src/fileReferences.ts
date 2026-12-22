const FILE_REFERENCE =
  /(?<![\w/\\.:-])((?:[A-Za-z]:[\\/])?(?:[\w.-]+[\\/])*[\w.-]*\w\.[A-Za-z][A-Za-z0-9]{0,7})(?::(\d{1,7}))?(?::\d{1,5})?(?![\w/\\])/gu;

export interface FileReference {
  readonly start: number;
  readonly end: number;
  readonly path: string;
  readonly line?: number;
}

/**
 * Finds likely workspace file references: paths containing a separator, or
 * names wrapped in backticks. The host still validates every request.
 */
export function findFileReferences(text: string): FileReference[] {
  const references: FileReference[] = [];
  for (const match of text.matchAll(FILE_REFERENCE)) {
    const path = match[1];
    if (path === undefined || match.index === undefined) continue;
    const quoted = text[match.index - 1] === "`";
    if (!quoted && !/[\\/]/u.test(path)) continue;
    const line = match[2] === undefined ? undefined : Number(match[2]);
    references.push({
      start: match.index,
      end: match.index + match[0].length,
      path,
      ...(line === undefined || line < 1 ? {} : { line }),
    });
  }
  return references;
}
