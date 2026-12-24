import { useEffect, useId, useState } from "react";
import {
  HARNESS_PREFERENCE_DESCRIPTORS,
  MAX_MEMORY_CONTENT_CHARS,
  matchesSettingSearch,
  type HarnessPreferenceDescriptor,
  type HarnessSection,
  type McpServerStatus,
  type MemoryRecordView,
  type MemoryScope,
  type PreferenceView,
  type ResourceSettingView,
} from "@nexa-harness/runtime/protocol";
import { send } from "./bridge.js";
import type { ConfigurationState, MemoryState } from "./types.js";

type SectionId = "context" | "budget" | "mcp" | "skills" | "memory";

const SECTIONS: readonly {
  readonly id: SectionId;
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
}[] = [
  {
    id: "context",
    title: "Context",
    description:
      "How long conversations are kept within the model's context window. Compaction summarizes older messages in prompts; the saved history is unchanged.",
    keywords: ["context", "compaction", "compact", "summary", "window"],
  },
  {
    id: "budget",
    title: "Budgets",
    description:
      "Limits that stop an Agent turn cleanly before it runs away. Token limits use provider-reported usage.",
    keywords: ["budget", "limit", "tokens", "time", "tool calls", "cost"],
  },
  {
    id: "mcp",
    title: "MCP servers",
    description:
      "Remote MCP tool servers from the publisher or your settings. A server connects only after you allow it; its tools then appear in Agent mode and follow your permission preset.",
    keywords: ["mcp", "tools", "servers", "connection", "consent"],
  },
  {
    id: "skills",
    title: "Skills",
    description:
      "Enabled skills are available on demand in Agent mode when their guidance file is installed. Enabling a skill does not authorize scripts.",
    keywords: ["skills", "instructions", "guidance"],
  },
  {
    id: "memory",
    title: "Memory",
    description:
      "Optional memory stored only on this computer. Project memory lives in the project's .nexa folder; user memory follows you across projects. Nothing is uploaded.",
    keywords: ["memory", "remember", "recall", "retention", "privacy"],
  },
];

const SOURCE_LABELS: Readonly<Record<PreferenceView["source"], string>> = {
  user: "Your setting",
  publisher: "Publisher default",
  default: "Built-in default",
};

const MCP_STATE_LABELS: Readonly<Record<McpServerStatus["state"], string>> = {
  disabled: "Off",
  "needs-consent": "Waiting for your permission",
  connecting: "Connecting…",
  connected: "Connected",
  failed: "Connection failed",
};

function descriptorsFor(
  section: HarnessSection,
): readonly HarnessPreferenceDescriptor[] {
  return HARNESS_PREFERENCE_DESCRIPTORS.filter(
    (item) => item.section === section,
  );
}

function sectionMatches(
  query: string,
  section: (typeof SECTIONS)[number],
  config: ConfigurationState,
): boolean {
  const descriptors =
    section.id === "skills" ? [] : descriptorsFor(section.id as HarnessSection);
  const resources =
    section.id === "mcp"
      ? (config.resources?.mcpServers ?? [])
      : section.id === "skills"
        ? (config.resources?.skills ?? [])
        : [];
  return matchesSettingSearch(query, [
    section.title,
    ...section.keywords,
    ...descriptors.flatMap((item) => [item.label, item.description]),
    ...resources.flatMap(({ id, name }) => [id, name]),
  ]);
}

/** Sections that match the Settings search, for the "no results" message. */
export function visibleHarnessSections(
  query: string,
  config: ConfigurationState,
): readonly SectionId[] {
  if (!config.ready) return [];
  return SECTIONS.filter((section) =>
    sectionMatches(query, section, config),
  ).map(({ id }) => id);
}

export interface HarnessSettingsProps {
  readonly config: ConfigurationState;
  readonly mcp: readonly McpServerStatus[];
  readonly memory: MemoryState | undefined;
  readonly query: string;
}

export function HarnessSettings({
  config,
  mcp,
  memory,
  query,
}: HarnessSettingsProps) {
  const visible = new Set(visibleHarnessSections(query, config));
  const preferences = new Map(
    (config.preferences ?? []).map((item) => [item.key, item]),
  );
  return (
    <>
      {SECTIONS.filter(({ id }) => visible.has(id)).map((section) => (
        <fieldset
          key={section.id}
          className="settings-form harness-section"
          aria-labelledby={`settings-section-${section.id}`}
        >
          <legend id={`settings-section-${section.id}`}>{section.title}</legend>
          <p className="field-hint">{section.description}</p>
          {section.id === "mcp" && (
            <McpServers
              resources={config.resources?.mcpServers ?? []}
              statuses={mcp}
            />
          )}
          {section.id === "skills" && (
            <ResourceToggles
              group="skills"
              resources={config.resources?.skills ?? []}
            />
          )}
          {section.id !== "skills" && (
            <div className="settings-grid">
              {descriptorsFor(section.id as HarnessSection).map(
                (descriptor) => {
                  const view = preferences.get(descriptor.key);
                  return view === undefined ? null : (
                    <PreferenceField
                      key={descriptor.key}
                      descriptor={descriptor}
                      view={view}
                      locked={
                        descriptor.key === "memory.enabled" &&
                        config.memoryAvailable === false
                      }
                    />
                  );
                },
              )}
            </div>
          )}
          {section.id === "memory" && <MemoryRecords memory={memory} />}
        </fieldset>
      ))}
    </>
  );
}

function SourceBadge({ view }: { readonly view: PreferenceView }) {
  return (
    <span className={`source-badge ${view.source}`}>
      {SOURCE_LABELS[view.source]}
    </span>
  );
}

function ResetButton({
  descriptor,
  view,
}: {
  readonly descriptor: HarnessPreferenceDescriptor;
  readonly view: PreferenceView;
}) {
  if (view.source !== "user") return null;
  return (
    <button
      type="button"
      className="text-button"
      aria-label={`Reset ${descriptor.label}`}
      onClick={() =>
        send({ type: "config.preference.set", key: view.key, value: null })
      }
    >
      Reset
    </button>
  );
}

function PreferenceField({
  descriptor,
  view,
  locked,
}: {
  readonly descriptor: HarnessPreferenceDescriptor;
  readonly view: PreferenceView;
  readonly locked: boolean;
}) {
  const hintId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState(String(view.value));
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    setDraft(String(view.value));
    setProblem(undefined);
  }, [view.value]);

  if (descriptor.spec.kind === "boolean") {
    return (
      <div className="preference-field">
        <label className="checkbox-row">
          <input
            type="checkbox"
            aria-describedby={hintId}
            checked={view.value === true}
            disabled={locked}
            onChange={(event) =>
              send({
                type: "config.preference.set",
                key: view.key,
                value: event.currentTarget.checked,
              })
            }
          />
          <span>{descriptor.label}</span>
        </label>
        <span className="preference-meta">
          <SourceBadge view={view} />
          <ResetButton descriptor={descriptor} view={view} />
        </span>
        <span id={hintId} className="field-hint">
          {locked
            ? "The publisher has turned memory off for this app."
            : descriptor.description}
        </span>
      </div>
    );
  }

  const { min, max } = descriptor.spec;
  function commit() {
    const value = Number(draft);
    if (!Number.isInteger(value) || value < min || value > max) {
      setProblem(
        `Enter a whole number from ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}.`,
      );
      return;
    }
    setProblem(undefined);
    if (value !== view.value)
      send({ type: "config.preference.set", key: view.key, value });
  }
  return (
    <div className="preference-field">
      <label>
        {descriptor.label}
        <input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={draft}
          aria-describedby={
            problem === undefined ? hintId : `${errorId} ${hintId}`
          }
          aria-invalid={problem !== undefined}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            }
          }}
        />
      </label>
      <span className="preference-meta">
        <SourceBadge view={view} />
        <ResetButton descriptor={descriptor} view={view} />
      </span>
      {problem !== undefined && (
        <span id={errorId} className="field-error" role="alert">
          {problem}
        </span>
      )}
      <span id={hintId} className="field-hint">
        {descriptor.description} Range {min.toLocaleString("en-US")}–
        {max.toLocaleString("en-US")}.
      </span>
    </div>
  );
}

function ResourceToggles({
  group,
  resources,
}: {
  readonly group: "skills" | "mcpServers";
  readonly resources: readonly ResourceSettingView[];
}) {
  if (resources.length === 0) return <p>None configured.</p>;
  return (
    <ul className="resource-list">
      {resources.map(({ id, name, source, enabled }) => (
        <li key={id} className="resource-row">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) =>
                send({
                  type: "config.resource.set",
                  group,
                  id,
                  enabled: event.currentTarget.checked,
                })
              }
            />
            <span>{name}</span>
          </label>
          <span className={`source-badge ${source}`}>
            {source === "user" ? "Your entry" : "Publisher"}
          </span>
        </li>
      ))}
    </ul>
  );
}

function McpServers({
  resources,
  statuses,
}: {
  readonly resources: readonly ResourceSettingView[];
  readonly statuses: readonly McpServerStatus[];
}) {
  if (resources.length === 0) return <p>No MCP servers configured.</p>;
  const byId = new Map(statuses.map((status) => [status.id, status]));
  return (
    <ul className="resource-list" aria-label="MCP servers">
      {resources.map((resource) => {
        const status = byId.get(resource.id);
        return (
          <li key={resource.id} className="resource-row mcp-row">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={resource.enabled}
                onChange={(event) =>
                  send({
                    type: "config.resource.set",
                    group: "mcpServers",
                    id: resource.id,
                    enabled: event.currentTarget.checked,
                  })
                }
              />
              <span>{resource.name}</span>
            </label>
            <span className={`source-badge ${resource.source}`}>
              {resource.source === "user" ? "Your entry" : "Publisher"}
            </span>
            {status !== undefined && (
              <span
                className={`mcp-state ${status.state}`}
                role="status"
                aria-label={`${resource.name}: ${MCP_STATE_LABELS[status.state]}`}
              >
                {MCP_STATE_LABELS[status.state]}
                {status.state === "connected" &&
                  ` · ${status.toolCount} tool${status.toolCount === 1 ? "" : "s"}`}
              </span>
            )}
            {status !== undefined && (
              <span className="field-hint mcp-detail">
                {status.origin}
                {status.message === undefined ? "" : ` — ${status.message}`}
              </span>
            )}
            <span className="inline-actions">
              {resource.enabled && status?.consented === false && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() =>
                    send({
                      type: "mcp.consent",
                      serverId: resource.id,
                      granted: true,
                    })
                  }
                >
                  Allow connection
                </button>
              )}
              {status?.consented === true && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    send({
                      type: "mcp.consent",
                      serverId: resource.id,
                      granted: false,
                    })
                  }
                >
                  Revoke permission
                </button>
              )}
              {status?.state === "failed" && status.consented && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    send({ type: "mcp.reconnect", serverId: resource.id })
                  }
                >
                  Reconnect
                </button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const SCOPE_TITLES: Readonly<Record<MemoryScope, string>> = {
  project: "Project memory",
  user: "User memory",
};

function MemoryRecords({
  memory,
}: {
  readonly memory: MemoryState | undefined;
}) {
  const [confirmClear, setConfirmClear] = useState<MemoryScope>();
  if (memory === undefined) return null;
  if (!memory.available) return null;
  return (
    <div className="memory-records">
      <div className="inline-actions">
        <button
          type="button"
          className="secondary-button"
          onClick={() => send({ type: "memory.refresh" })}
        >
          {memory.enabled ? "Refresh memories" : "Show saved memories"}
        </button>
        {memory.truncated && (
          <span className="field-hint">Showing the newest 500 memories.</span>
        )}
      </div>
      {memory.message !== undefined && (
        <p className="field-hint" role="note">
          {memory.message}
        </p>
      )}
      {(["project", "user"] as const).map((scope) => {
        const records = memory.records.filter((item) => item.scope === scope);
        return (
          <section key={scope} aria-label={SCOPE_TITLES[scope]}>
            <h3 className="memory-scope-title">
              {SCOPE_TITLES[scope]} ({records.length})
            </h3>
            {records.length === 0 ? (
              <p className="field-hint">No saved memories.</p>
            ) : (
              <ul className="memory-list">
                {records.map((record) => (
                  <MemoryRow key={record.id} record={record} />
                ))}
              </ul>
            )}
            {records.length > 0 &&
              (confirmClear === scope ? (
                <span className="inline-actions">
                  <button
                    type="button"
                    className="text-button danger"
                    onClick={() => {
                      setConfirmClear(undefined);
                      send({ type: "memory.clear", scope });
                    }}
                  >
                    Delete all {records.length}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setConfirmClear(undefined)}
                  >
                    Keep them
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setConfirmClear(scope)}
                >
                  Clear {SCOPE_TITLES[scope].toLowerCase()}…
                </button>
              ))}
          </section>
        );
      })}
    </div>
  );
}

function MemoryRow({ record }: { readonly record: MemoryRecordView }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(record.content);
  useEffect(() => setDraft(record.content), [record.content]);
  const updated = new Date(record.updatedAt);
  return (
    <li className="memory-row">
      <div className="memory-meta">
        <span className="source-badge">{record.category}</span>
        {record.pinned && <span className="source-badge user">Pinned</span>}
        <span className="field-hint">
          {record.source} ·{" "}
          {Number.isNaN(updated.getTime())
            ? record.updatedAt
            : updated.toLocaleDateString()}
        </span>
      </div>
      {editing ? (
        <form
          className="memory-edit"
          onSubmit={(event) => {
            event.preventDefault();
            const content = draft.trim();
            if (content.length === 0) return;
            send({
              type: "memory.update",
              id: record.id,
              content,
              pinned: record.pinned,
            });
            setEditing(false);
          }}
        >
          <textarea
            aria-label="Memory text"
            value={draft}
            maxLength={MAX_MEMORY_CONTENT_CHARS}
            rows={3}
            onChange={(event) => setDraft(event.currentTarget.value)}
          />
          <span className="inline-actions">
            <button type="submit" className="secondary-button">
              Save
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setDraft(record.content);
                setEditing(false);
              }}
            >
              Cancel
            </button>
          </span>
        </form>
      ) : (
        <p className="memory-content">{record.content}</p>
      )}
      {!editing && (
        <span className="inline-actions">
          <button
            type="button"
            className="text-button"
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() =>
              send({
                type: "memory.update",
                id: record.id,
                content: record.content,
                pinned: !record.pinned,
              })
            }
          >
            {record.pinned ? "Unpin" : "Pin"}
          </button>
          <button
            type="button"
            className="text-button"
            aria-label={`Delete memory: ${record.content.slice(0, 40)}`}
            onClick={() => send({ type: "memory.delete", id: record.id })}
          >
            Delete
          </button>
        </span>
      )}
    </li>
  );
}
