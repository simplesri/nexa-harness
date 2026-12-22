import { Fragment, type ReactNode } from "react";
import { send } from "./bridge.js";
import { findFileReferences } from "./fileReferences.js";

export function MessageContent({ text }: { readonly text: string }) {
  const references = findFileReferences(text);
  if (references.length === 0)
    return <div className="message-content">{text}</div>;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const reference of references) {
    parts.push(text.slice(cursor, reference.start));
    const label = text.slice(reference.start, reference.end);
    parts.push(
      <button
        key={reference.start}
        type="button"
        className="file-link"
        title={`Open ${reference.path} in the editor`}
        onClick={() =>
          send({
            type: "workspace.open",
            path: reference.path,
            ...(reference.line === undefined ? {} : { line: reference.line }),
          })
        }
      >
        {label}
      </button>,
    );
    cursor = reference.end;
  }
  parts.push(text.slice(cursor));
  return (
    <div className="message-content">
      {parts.map((part, index) => (
        <Fragment key={index}>{part}</Fragment>
      ))}
    </div>
  );
}
