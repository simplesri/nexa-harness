import { useEffect, useRef, useState } from "react";
import { send } from "./bridge.js";
import { MessageContent } from "./MessageContent.js";
import { sectionCopyText, splitReplySections } from "./replySections.js";

/** Small icon button that copies the exact source text (Markdown kept). */
export function CopyButton({
  text,
  label,
  className,
}: {
  readonly text: string;
  readonly label: string;
  readonly className?: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className={
        className === undefined ? "copy-button" : `copy-button ${className}`
      }
      aria-label={copied ? `${label}: copied` : label}
      title={copied ? "Copied" : label}
      disabled={text.length === 0}
      onClick={() => {
        send({ type: "clipboard.copy", text });
        setCopied(true);
      }}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {copied ? (
          <path d="M20 6 9 17l-5-5" />
        ) : (
          <>
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </>
        )}
      </svg>
    </button>
  );
}

/**
 * A reply rendered section by section (Markdown headings), with fenced code
 * blocks as nested segments. Each section and each code block gets its own
 * copy icon; the rendered text is identical to the unsplit reply.
 */
export function ReplyContent({ text }: { readonly text: string }) {
  const sections = splitReplySections(text);
  const perSection = sections.length > 1;
  return (
    <div className="reply-content">
      {sections.map((section, sectionIndex) => (
        <div
          key={sectionIndex}
          className={perSection ? "reply-section has-copy" : "reply-section"}
        >
          {perSection && (
            <CopyButton
              className="floating-copy"
              text={sectionCopyText(section)}
              label={
                section.title === undefined
                  ? "Copy introduction"
                  : `Copy section: ${section.title}`
              }
            />
          )}
          {section.segments.map((segment, segmentIndex) =>
            segment.kind === "code" ? (
              <div key={segmentIndex} className="reply-code has-copy">
                <CopyButton
                  className="floating-copy"
                  text={segment.code ?? ""}
                  label={`Copy ${segment.language ?? "code"} block`}
                />
                <MessageContent text={segment.text} />
              </div>
            ) : (
              <MessageContent key={segmentIndex} text={segment.text} />
            ),
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Provider-exposed reasoning shown inline with its turn. It lives only in
 * webview memory: never sent back to the host, saved or restored.
 */
export function ReasoningBlock({
  text,
  streaming,
}: {
  readonly text: string;
  readonly streaming: boolean;
}) {
  const bodyRef = useRef<HTMLPreElement>(null);
  const pinnedRef = useRef(true);
  useEffect(() => {
    const body = bodyRef.current;
    if (body !== null && streaming && pinnedRef.current)
      body.scrollTop = body.scrollHeight;
  }, [text, streaming]);
  return (
    <section className="reasoning" aria-label="Provider reasoning">
      <div className="section-header">
        <span className="reasoning-label">
          Reasoning{streaming ? "…" : ""}{" "}
          <span className="reasoning-note">(not saved)</span>
        </span>
        <CopyButton text={text} label="Copy reasoning" />
      </div>
      <pre
        ref={bodyRef}
        tabIndex={0}
        onScroll={(event) => {
          const body = event.currentTarget;
          pinnedRef.current =
            body.scrollHeight - body.scrollTop - body.clientHeight < 8;
        }}
      >
        {text}
      </pre>
    </section>
  );
}
