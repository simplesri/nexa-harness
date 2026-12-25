import { useEffect, useId, useState } from "react";
import {
  HARNESS_PREFERENCE_DESCRIPTORS,
  MAX_MEMORY_CONTENT_CHARS,
  THEME_OPTIONS,
  DEFAULT_THEME,
  matchesSettingSearch,
  type ConfigFileGroup,
  type HarnessPreferenceDescriptor,
  type HarnessSection,
  type McpServerStatus,
  type MemoryRecordView,
  type MemoryScope,
  type PreferenceView,
  type ResourceSettingView,
  type VoiceProviderView,
} from "@nexa-harness/runtime/protocol";
import { send } from "./bridge.js";
import type { ConfigurationState, MemoryState } from "./types.js";

export type SectionId =
  | "models"
  | "prompts"
  | "skills"
  | "mcp"
  | "voice"
  | "context"
  | "budget"
  | "memory"
  | "supervisor"
  | "appearance";

export const HARNESS_SECTIONS: readonly {
  readonly id: SectionId;
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
}[] = [
  {
    id: "models",
    title: "Recommended models",
    description:
      'Models suggested for each provider. Your models.json adds models or replaces the publisher entry with the same provider and id; set "hidden": true to remove one.',
    keywords: ["models", "recommended", "catalog", "models.json", "context"],
  },
  {
    id: "prompts",
    title: "Prompts",
    description:
      "The instructions sent to the model, in order. Turn sections off, or customize one to keep your own copy in your config folder. The persona is always included.",
    keywords: ["prompts", "system prompt", "instructions", "persona", "policy"],
  },
  {
    id: "skills",
    title: "Skills",
    description:
      "Guidance the agent can load on demand in Agent mode. Enabling a skill does not authorize scripts.",
    keywords: ["skills", "instructions", "guidance"],
  },
  {
    id: "mcp",
    title: "MCP servers",
    description:
      "Tool servers from the publisher or your mcp.json. A server starts only after you allow it; its tools then appear in Agent mode and follow your permission preset.",
    keywords: [
      "mcp",
      "tools",
      "servers",
      "connection",
      "consent",
      "playwright",
    ],
  },
  {
    id: "voice",
    title: "Voice",
    description:
      "Speech providers from the publisher or your voice/providers.json. Customize, edit or reset them now; they take effect when voice input ships.",
    keywords: ["voice", "speech", "dictation", "stt", "tts"],
  },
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
    id: "memory",
    title: "Memory",
    description:
      "Optional memory stored only on this computer. Project memory lives in the project's .nexa folder; user memory follows you across projects. Nothing is uploaded.",
    keywords: ["memory", "remember", "recall", "retention", "privacy"],
  },
  {
    id: "supervisor",
    title: "Supervisor",
    description:
      "How much project history the observe-only Supervisor reads when it reports or re-scores. It never changes code, settings or permissions.",
    keywords: ["supervisor", "report", "rescore", "history", "audit"],
  },
  {
    id: "appearance",
    title: "Appearance",
    description:
      "Colour theme for the Nexa views. System follows VS Code; high-contrast themes always use VS Code colours.",
    keywords: ["appearance", "theme", "colour", "color", "dark", "look"],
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

const PREFERENCE_SECTIONS: ReadonlySet<SectionId> = new Set([
  "context",
  "budget",
  "memory",
  "supervisor",
]);

function descriptorsFor(
  section: SectionId,
): readonly HarnessPreferenceDescriptor[] {
  if (!PREFERENCE_SECTIONS.has(section)) return [];
  return HARNESS_PREFERENCE_DESCRIPTORS.filter(
    (item) => item.section === (section as HarnessSection),
  );
}

function sectionResources(
  id: SectionId,
  config: ConfigurationState,
): readonly { readonly id: string; readonly name: string }[] {
  switch (id) {
    case "models":
      return config.providers.flatMap((provider) =>
        provider.recommendedModels.map(({ id: key, displayName }) => ({
          id: key,
          name: displayName,
        })),
      );
    case "prompts":
      return config.resources?.prompts ?? [];
    case "skills":
      return config.resources?.skills ?? [];
    case "mcp":
      return config.resources?.mcpServers ?? [];
    case "voice":
      return (config.voice ?? []).map(({ id: key, label }) => ({
        id: key,
        name: label,
      }));
    case "appearance":
      return THEME_OPTIONS.map(({ id: key, label }) => ({
        id: key,
        name: label,
      }));
    default:
      return [];
  }
}

/** Config sections that match the search, in display order. */
export function visibleHarnessSections(
  query: string,
  config: ConfigurationState,
): readonly SectionId[] {
  if (!config.ready) return [];
  return HARNESS_SECTIONS.filter((section) =>
    matchesSettingSearch(query, [
      section.title,
      ...section.keywords,
      ...descriptorsFor(section.id).flatMap((item) => [
        item.label,
        item.description,
      ]),
      ...sectionResources(section.id, config).flatMap(({ id, name }) => [
        id,
        name,
      ]),
    ]),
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
      {HARNESS_SECTIONS.filter(({ id }) => visible.has(id)).map((section) => (
        <fieldset
          key={section.id}
          id={`config-${section.id}`}
          className="settings-form harness-section config-card"
          aria-labelledby={`settings-section-${section.id}`}
        >
          <legend id={`settings-section-${section.id}`}>{section.title}</legend>
          <p className="field-hint">{section.description}</p>
          {section.id === "models" && (
            <>
              <RecommendedModels providers={config.providers} />
              <ResetFileActions
                group="models"
                editLabel="Edit my models.json"
                resetLabel="Reset my models…"
              />
            </>
          )}
          {section.id === "prompts" && (
            <ResourceToggles
              group="prompts"
              resources={config.resources?.prompts ?? []}
              empty="No prompt files found."
            />
          )}
          {section.id === "skills" && (
            <>
              <ResourceToggles
                group="skills"
                resources={config.resources?.skills ?? []}
                empty="No skills configured."
              />
              <FolderHint what="a skill" path="skills/<id>/SKILL.md" />
            </>
          )}
          {section.id === "mcp" && (
            <>
              <McpServers
                resources={config.resources?.mcpServers ?? []}
                statuses={mcp}
              />
              <FileButton group="mcpServers" label="Add a server in mcp.json" />
            </>
          )}
          {section.id === "voice" && (
            <>
              <VoiceProviders providers={config.voice ?? []} />
              <FileButton
                group="voice"
                label="Add a provider in voice/providers.json"
              />
            </>
          )}
          {section.id === "appearance" && (
            <ThemePicker theme={config.appearance?.theme ?? DEFAULT_THEME} />
          )}
          {PREFERENCE_SECTIONS.has(section.id) && (
            <div className="settings-grid">
              {descriptorsFor(section.id).map((descriptor) => {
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
              })}
            </div>
          )}
          {section.id === "memory" && <MemoryRecords memory={memory} />}
        </fieldset>
      ))}
    </>
  );
}

/** Where an entry comes from: the publisher, the user, or a user copy replacing the publisher's. */
export function EntrySource({
  source,
  overridden,
}: {
  readonly source: "publisher" | "user";
  readonly overridden?: boolean | undefined;
}) {
  if (source === "publisher")
    return <span className="source-badge publisher">Publisher</span>;
  return (
    <span className={`source-badge user${overridden ? " overridden" : ""}`}>
      {overridden ? "Yours · replaces publisher" : "Yours"}
    </span>
  );
}

/** Customize (copy to the user folder) or edit the user copy, and reset it. */
function EntryActions({
  group,
  id,
  name,
  source,
}: {
  readonly group: ConfigFileGroup;
  readonly id: string;
  readonly name: string;
  readonly source: "publisher" | "user";
}) {
  return (
    <span className="entry-actions">
      <button
        type="button"
        className="text-button"
        aria-label={`${source === "user" ? "Edit" : "Customize"} ${name}`}
        onClick={() => send({ type: "config.file.edit", group, id })}
      >
        {source === "user" ? "Edit" : "Customize"}
      </button>
      {source === "user" && (
        <button
          type="button"
          className="text-button"
          aria-label={`Reset ${name}`}
          onClick={() => send({ type: "config.file.reset", group, id })}
        >
          Reset
        </button>
      )}
    </span>
  );
}

function FileButton({
  group,
  label,
}: {
  readonly group: ConfigFileGroup;
  readonly label: string;
}) {
  return (
    <span className="inline-actions">
      <button
        type="button"
        className="secondary-button"
        onClick={() => send({ type: "config.file.edit", group })}
      >
        {label}
      </button>
    </span>
  );
}

/** Opens the user's copy of a whole config file, and removes it after host confirmation. */
export function ResetFileActions({
  group,
  editLabel,
  resetLabel,
  disabled = false,
}: {
  readonly group: ConfigFileGroup;
  readonly editLabel: string;
  readonly resetLabel: string;
  readonly disabled?: boolean;
}) {
  return (
    <span className="inline-actions">
      <button
        type="button"
        className="secondary-button"
        disabled={disabled}
        onClick={() => send({ type: "config.file.edit", group })}
      >
        {editLabel}
      </button>
      <button
        type="button"
        className="text-button danger"
        disabled={disabled}
        onClick={() => send({ type: "config.file.reset", group })}
      >
        {resetLabel}
      </button>
    </span>
  );
}

function RecommendedModels({
  providers,
}: {
  readonly providers: ConfigurationState["providers"];
}) {
  const rows = providers.flatMap((provider) =>
    provider.recommendedModels.map((model) => ({ provider, model })),
  );
  if (rows.length === 0)
    return <p className="field-hint">No recommended models configured.</p>;
  return (
    <ul className="resource-list" aria-label="Recommended models">
      {rows.map(({ provider, model }) => (
        <li key={`${provider.id}:${model.id}`} className="resource-row">
          <span className="entry-main">
            <span className="entry-name">{model.displayName}</span>
            <span className="field-hint">
              {provider.name} · <code>{model.id}</code>
              {model.contextWindowTokens === undefined
                ? ""
                : ` · ${model.contextWindowTokens.toLocaleString("en-US")} tokens`}
            </span>
          </span>
          {model.source !== undefined && <EntrySource source={model.source} />}
        </li>
      ))}
    </ul>
  );
}

function FolderHint({
  what,
  path,
}: {
  readonly what: string;
  readonly path: string;
}) {
  return (
    <span className="inline-actions">
      <button
        type="button"
        className="secondary-button"
        onClick={() => send({ type: "config.folder.open", zone: "user" })}
      >
        Open my config folder
      </button>
      <span className="field-hint">
        To add {what}, create <code>{path}</code> there.
      </span>
    </span>
  );
}

function ThemePicker({ theme }: { readonly theme: string }) {
  return (
    <div className="theme-picker" role="group" aria-label="Colour theme">
      {THEME_OPTIONS.map((option) => (
        <button
          key={option.id}
          type="button"
          className={
            option.id === theme ? "theme-option selected" : "theme-option"
          }
          aria-pressed={option.id === theme}
          onClick={() => send({ type: "config.theme.set", theme: option.id })}
        >
          <span
            className="theme-swatch"
            aria-hidden="true"
            style={{ background: option.swatch }}
          />
          <span className="theme-text">
            <strong>{option.label}</strong>
            <span className="field-hint">{option.description}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function VoiceProviders({
  providers,
}: {
  readonly providers: readonly VoiceProviderView[];
}) {
  if (providers.length === 0)
    return <p className="field-hint">No voice providers configured.</p>;
  return (
    <ul className="resource-list" aria-label="Voice providers">
      {providers.map((provider) => (
        <li key={provider.id} className="resource-row">
          <span className="entry-main">
            <span className="entry-name">{provider.label}</span>
            <span className="field-hint">
              {provider.mode === "offline" ? "On this computer" : "Cloud"} ·{" "}
              {provider.capabilities
                .map((item) => (item === "stt" ? "dictation" : "speech"))
                .join(", ")}
              {provider.enabled ? "" : " · off"}
            </span>
          </span>
          <EntrySource
            source={provider.source}
            overridden={provider.overridden}
          />
          <EntryActions
            group="voice"
            id={provider.id}
            name={provider.label}
            source={provider.source}
          />
        </li>
      ))}
    </ul>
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

const CHOICE_LABELS: Readonly<Record<string, string>> = {
  auto: "Auto (full if no notes, sync otherwise)",
  full: "Full discovery",
  targeted: "Targeted discovery",
  refresh: "Refresh (sync) existing",
  project: "Project",
  user: "User",
};

function choiceLabel(option: string): string {
  return CHOICE_LABELS[option] ?? option;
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

  if (descriptor.spec.kind === "choice") {
    const options = descriptor.spec.options;
    return (
      <div className="preference-field">
        <label>
          {descriptor.label}
          <select
            aria-describedby={hintId}
            value={String(view.value)}
            disabled={locked}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value !== view.value)
                send({
                  type: "config.preference.set",
                  key: view.key,
                  value,
                });
            }}
          >
            {options.map((option) => (
              <option key={option} value={option}>
                {choiceLabel(option)}
              </option>
            ))}
          </select>
        </label>
        <span className="preference-meta">
          <SourceBadge view={view} />
          <ResetButton descriptor={descriptor} view={view} />
        </span>
        <span id={hintId} className="field-hint">
          {descriptor.description}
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
  empty,
}: {
  readonly group: "skills" | "prompts";
  readonly resources: readonly ResourceSettingView[];
  readonly empty: string;
}) {
  if (resources.length === 0) return <p className="field-hint">{empty}</p>;
  return (
    <ul className="resource-list">
      {resources.map((resource) => (
        <li key={resource.id} className="resource-row">
          <span className="entry-main">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={resource.enabled}
                disabled={resource.locked === true}
                onChange={(event) =>
                  send({
                    type: "config.resource.set",
                    group,
                    id: resource.id,
                    enabled: event.currentTarget.checked,
                  })
                }
              />
              <span className="entry-name">{resource.name}</span>
            </label>
            {(resource.detail !== undefined || resource.locked === true) && (
              <span className="field-hint">
                {resource.locked === true ? "Always included" : resource.detail}
              </span>
            )}
            {resource.description !== undefined && (
              <span className="entry-description">{resource.description}</span>
            )}
          </span>
          <EntrySource
            source={resource.source}
            overridden={resource.overridden}
          />
          <EntryActions
            group={group}
            id={resource.id}
            name={resource.name}
            source={resource.source}
          />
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
  if (resources.length === 0)
    return <p className="field-hint">No MCP servers configured.</p>;
  const byId = new Map(statuses.map((status) => [status.id, status]));
  return (
    <ul className="resource-list" aria-label="MCP servers">
      {resources.map((resource) => {
        const status = byId.get(resource.id);
        return (
          <li key={resource.id} className="resource-row mcp-row">
            <span className="entry-main">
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
                <span className="entry-name">{resource.name}</span>
              </label>
              {resource.description !== undefined && (
                <span className="entry-description">
                  {resource.description}
                </span>
              )}
            </span>
            <EntrySource
              source={resource.source}
              overridden={resource.overridden}
            />
            <EntryActions
              group="mcpServers"
              id={resource.id}
              name={resource.name}
              source={resource.source}
            />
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
            {(status !== undefined || resource.detail !== undefined) && (
              <code className="field-hint mcp-detail">
                {status?.origin ?? resource.detail}
                {status?.message === undefined ? "" : ` — ${status.message}`}
              </code>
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
