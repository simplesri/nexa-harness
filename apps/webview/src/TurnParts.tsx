import { useEffect, useRef, useState } from "react";
import type { ToolActivity } from "@nexa-harness/runtime/protocol";
import { send } from "./bridge.js";
import { reviewPathKey, useReviewPaths } from "./ChangesPanel.js";
import { MessageContent } from "./MessageContent.js";
import { sectionCopyText, splitReplySections } from "./replySections.js";

const WRITE_TOOLS = new Set(["create_file", "edit_file", "delete_file"]);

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

const TOOL_LABELS: Readonly<Record<string, string>> = {
  read_file: "Read",
  list_directory: "List",
  search_text: "Search",
  get_diagnostics: "Problems",
  create_file: "Create",
  edit_file: "Edit",
  delete_file: "Delete",
  run_command: "Run",
  search_scripts: "Find script",
  run_script: "Run script",
};

const STATUS_LABELS: Readonly<Record<ToolActivity["status"], string>> = {
  running: "Running",
  "awaiting-approval": "Needs approval",
  succeeded: "Done",
  failed: "Failed",
  rejected: "Rejected",
  denied: "Blocked",
};

/** Agent tool calls for one turn; approval buttons appear only while a call waits. */
export function ToolActivityList({
  activities,
}: {
  readonly activities: readonly ToolActivity[];
}) {
  const inReview = useReviewPaths();
  if (activities.length === 0) return null;
  return (
    <ul className="tool-activity-list" aria-label="Agent actions">
      {activities.map((activity) => (
        <li
          key={activity.callId}
          className={`tool-activity tool-${activity.status}`}
        >
          <div className="tool-activity-line">
            <span className="tool-activity-name">
              {TOOL_LABELS[activity.tool] ?? activity.tool}
            </span>
            <code className="tool-activity-target" title={activity.target}>
              {activity.target}
            </code>
            <span className="tool-activity-status">
              {STATUS_LABELS[activity.status]}
              {activity.detail ? ` · ${activity.detail}` : ""}
            </span>
          </div>
          {activity.status === "awaiting-approval" &&
            activity.approval !== undefined && (
              <ApprovalActions approval={activity.approval} />
            )}
          {activity.status === "succeeded" &&
            WRITE_TOOLS.has(activity.tool) &&
            inReview.has(reviewPathKey(activity.target)) && (
              <div className="tool-approval">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() =>
                    send({ type: "review.open", path: activity.target })
                  }
                >
                  Review change
                </button>
              </div>
            )}
        </li>
      ))}
    </ul>
  );
}

function ApprovalActions({
  approval,
}: {
  readonly approval: NonNullable<ToolActivity["approval"]>;
}) {
  const respond = (decision: "approve" | "approve-session" | "reject") =>
    send({ type: "approval.respond", approvalId: approval.id, decision });
  return (
    <div className="tool-approval" role="group" aria-label="Approve action">
      {approval.hasDiff && (
        <button
          type="button"
          className="secondary-button"
          onClick={() =>
            send({ type: "approval.diff", approvalId: approval.id })
          }
        >
          View diff
        </button>
      )}
      <button
        type="button"
        className="approve-button"
        onClick={() => respond("approve")}
      >
        Approve
      </button>
      {approval.canGrantSession && (
        <button
          type="button"
          className="secondary-button"
          title="Allow this kind of change for the rest of this chat"
          onClick={() => respond("approve-session")}
        >
          Allow for chat
        </button>
      )}
      <button
        type="button"
        className="secondary-button"
        onClick={() => respond("reject")}
      >
        Reject
      </button>
    </div>
  );
}
