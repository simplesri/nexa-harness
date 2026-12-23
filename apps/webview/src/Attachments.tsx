import {
  CURRENT_FILE_ATTACHMENT_ID,
  MAX_DROPPED_URIS,
  type AttachmentRef,
} from "@nexa-harness/runtime/protocol";

export interface AttachmentItem extends AttachmentRef {
  readonly id: string;
}

export interface AttachmentsState {
  readonly items: readonly AttachmentItem[];
  readonly maxFiles: number;
  readonly maxTotalBytes: number;
}

const URI_LIST_TYPES = ["application/vnd.code.uri-list", "text/uri-list"];

/**
 * Reads file URIs from a drop. VS Code's Explorer and editor tabs provide a
 * URI list; files dragged from the operating system usually do not, because
 * webviews cannot see their paths.
 */
export function droppedUris(data: DataTransfer): {
  readonly uris: readonly string[];
  readonly hadFiles: boolean;
} {
  const uris = new Set<string>();
  for (const type of URI_LIST_TYPES) {
    for (const line of data.getData(type).split(/\r?\n/u)) {
      const value = line.trim();
      if (value.length > 0 && !value.startsWith("#")) uris.add(value);
    }
  }
  const resources = data.getData("resourceurls");
  if (uris.size === 0 && resources.length > 0) {
    try {
      const parsed: unknown = JSON.parse(resources);
      if (Array.isArray(parsed))
        for (const value of parsed)
          if (typeof value === "string" && value.length > 0) uris.add(value);
    } catch {
      // Not a resource list.
    }
  }
  return {
    uris: [...uris].slice(0, MAX_DROPPED_URIS),
    hadFiles: data.files.length > 0 || [...data.types].includes("Files"),
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / 104857.6) / 10} MB`;
}

function fileName(path: string): string {
  return path.split("/").pop() ?? path;
}

/** Removable chips for files that will be sent with the next prompt. */
export function AttachmentChips({
  state,
  disabled,
  onRemove,
}: {
  readonly state: AttachmentsState;
  readonly disabled: boolean;
  readonly onRemove: (id: string) => void;
}) {
  if (state.items.length === 0) return null;
  const explicit = state.items.filter(
    (item) => item.id !== CURRENT_FILE_ATTACHMENT_ID,
  );
  return (
    <ul
      className="attachment-chips"
      aria-label={`Attached files: ${explicit.length} of ${state.maxFiles}, up to ${formatBytes(state.maxTotalBytes)} in total`}
    >
      {state.items.map((item) => (
        <li
          key={item.id}
          className={`attachment-chip${item.current === true ? " current" : ""}`}
          title={`${item.path} · ${formatBytes(item.bytes)}${item.current === true ? " · current file, sent by default" : ""}`}
        >
          <span className="attachment-name">{fileName(item.path)}</span>
          {item.current === true && (
            <span className="attachment-tag">current file</span>
          )}
          <button
            type="button"
            className="attachment-remove"
            aria-label={`Remove ${fileName(item.path)}`}
            disabled={disabled}
            onClick={() => onRemove(item.id)}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Read-only list of the files that were sent with a prompt. */
export function SentAttachments({
  attachments,
}: {
  readonly attachments: readonly AttachmentRef[] | undefined;
}) {
  if (attachments === undefined || attachments.length === 0) return null;
  return (
    <ul
      className="attachment-chips sent"
      aria-label="Files sent with this message"
    >
      {attachments.map((item) => (
        <li
          key={item.path}
          className="attachment-chip"
          title={`${item.path} · ${formatBytes(item.bytes)}`}
        >
          <span className="attachment-name">{fileName(item.path)}</span>
          {item.current === true && (
            <span className="attachment-tag">current file</span>
          )}
        </li>
      ))}
    </ul>
  );
}
