import { Fragment, type ReactNode } from "react";

/**
 * Small, safe Markdown renderer for the Knowledge reader: headings, lists,
 * fenced code, simple tables, blockquotes and inline emphasis, code and
 * internal note links. React escapes everything; no HTML or remote assets are
 * rendered, and links only resolve through the caller's handler.
 */
export interface KnowledgePreviewProps {
  readonly content: string;
  readonly onOpenNote: (path: string) => void;
}

type Block =
  | { readonly kind: "heading"; readonly level: number; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: "code"; readonly language: string; readonly lines: readonly string[] }
  | { readonly kind: "quote"; readonly lines: readonly string[] }
  | { readonly kind: "table"; readonly rows: readonly (readonly string[])[] }
  | { readonly kind: "rule" };

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/u, "").replace(/\|$/u, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function parseMarkdown(content: string): { blocks: Block[]; frontmatter?: string } {
  const lines = content.replace(/\r\n/gu, "\n").split("\n");
  let index = 0;
  let frontmatter: string | undefined;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, at) => at > 0 && line.trim() === "---");
    if (end > 0) {
      frontmatter = lines.slice(1, end).join("\n");
      index = end + 1;
    }
  }
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
      paragraph = [];
    }
  };
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (trimmed === "") {
      flush();
      index += 1;
      continue;
    }
    if (trimmed.startsWith("```")) {
      flush();
      const language = trimmed.slice(3).trim();
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? "").trim().startsWith("```")) {
        body.push(lines[index] ?? "");
        index += 1;
      }
      index += 1;
      blocks.push({ kind: "code", language, lines: body });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/u.exec(trimmed);
    if (heading !== null) {
      flush();
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: (heading[2] ?? "").trim() });
      index += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/u.test(trimmed)) {
      flush();
      blocks.push({ kind: "rule" });
      index += 1;
      continue;
    }
    if (trimmed.startsWith("|") && (lines[index + 1] ?? "").trim().startsWith("|")) {
      flush();
      const rows: string[][] = [splitRow(line)];
      index += 1;
      while (index < lines.length && (lines[index] ?? "").trim().startsWith("|")) {
        const row = (lines[index] ?? "").trim();
        if (!/^\|?\s*:?-{2,}/u.test(row)) rows.push(splitRow(row));
        index += 1;
      }
      blocks.push({ kind: "table", rows });
      continue;
    }
    if (trimmed.startsWith(">")) {
      flush();
      const quoted: string[] = [];
      while (index < lines.length && (lines[index] ?? "").trim().startsWith(">")) {
        quoted.push((lines[index] ?? "").trim().replace(/^>\s?/u, ""));
        index += 1;
      }
      blocks.push({ kind: "quote", lines: quoted });
      continue;
    }
    const bullet = /^([-*+]|\d+[.)])\s+(.*)$/u.exec(trimmed);
    if (bullet !== null) {
      flush();
      const ordered = /^\d/u.test(bullet[1] ?? "");
      const items: string[] = [];
      while (index < lines.length) {
        const item = /^([-*+]|\d+[.)])\s+(.*)$/u.exec((lines[index] ?? "").trim());
        if (item === null) break;
        items.push(item[2] ?? "");
        index += 1;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    paragraph.push(trimmed);
    index += 1;
  }
  flush();
  return frontmatter === undefined ? { blocks } : { blocks, frontmatter };
}

function inline(
  text: string,
  onOpenNote: (path: string) => void,
  keyPrefix: string,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\(([^)]+)\))/gu;
  let cursor = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${index}`;
    index += 1;
    if (token.startsWith("`")) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("**")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("*")) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else {
      const label = /^\[([^\]]+)\]/u.exec(token)?.[1] ?? token;
      const target = match[5] ?? "";
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(target) || target.startsWith("#")) {
        nodes.push(<span key={key} title={target}>{label}</span>);
      } else if (target.toLowerCase().endsWith(".md") && !target.includes("/") && !target.includes("\\")) {
        nodes.push(
          <button
            key={key}
            type="button"
            className="knowledge-link"
            title={`Open ${target}`}
            onClick={() => onOpenNote(target)}
          >
            {label}
          </button>,
        );
      } else {
        nodes.push(<span key={key} title={target}>{label}</span>);
      }
    }
    cursor = pattern.lastIndex;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

export function KnowledgePreview({ content, onOpenNote }: KnowledgePreviewProps) {
  const { blocks, frontmatter } = parseMarkdown(content);
  return (
    <div className="knowledge-preview">
      {frontmatter !== undefined && (
        <pre className="knowledge-frontmatter" aria-label="Frontmatter">
          {frontmatter}
        </pre>
      )}
      {blocks.map((block, at) => {
        switch (block.kind) {
          case "heading": {
            const Heading = `h${Math.min(6, Math.max(1, block.level))}` as "h1";
            return (
              <Heading key={at}>{inline(block.text, onOpenNote, `h${at}`)}</Heading>
            );
          }
          case "paragraph":
            return <p key={at}>{inline(block.text, onOpenNote, `p${at}`)}</p>;
          case "list": {
            const List = block.ordered ? "ol" : "ul";
            return (
              <List key={at}>
                {block.items.map((item, itemAt) => (
                  <li key={itemAt}>{inline(item, onOpenNote, `l${at}-${itemAt}`)}</li>
                ))}
              </List>
            );
          }
          case "code":
            return (
              <pre key={at} className="knowledge-code">
                <code>{block.lines.join("\n")}</code>
              </pre>
            );
          case "quote":
            return (
              <blockquote key={at}>
                {block.lines.map((line, lineAt) => (
                  <Fragment key={lineAt}>
                    {line}
                    {lineAt < block.lines.length - 1 && <br />}
                  </Fragment>
                ))}
              </blockquote>
            );
          case "table":
            return (
              <table key={at} className="knowledge-table">
                <tbody>
                  {block.rows.map((row, rowAt) => (
                    <tr key={rowAt}>
                      {row.map((cell, cellAt) =>
                        rowAt === 0 ? (
                          <th key={cellAt}>{inline(cell, onOpenNote, `t${at}-${rowAt}-${cellAt}`)}</th>
                        ) : (
                          <td key={cellAt}>{inline(cell, onOpenNote, `t${at}-${rowAt}-${cellAt}`)}</td>
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          case "rule":
            return <hr key={at} />;
        }
      })}
    </div>
  );
}