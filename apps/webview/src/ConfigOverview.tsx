import { useEffect, useState } from "react";
import { send } from "./bridge.js";
import type { ConfigurationState } from "./types.js";

const HIGH_CONTRAST_CLASSES = [
  "vscode-high-contrast",
  "vscode-high-contrast-light",
] as const;

function isHighContrast(): boolean {
  return HIGH_CONTRAST_CLASSES.some((name) =>
    document.body.classList.contains(name),
  );
}

/** Tracks VS Code's high-contrast body class, which changes with the theme. */
export function useHighContrast(): boolean {
  const [value, setValue] = useState(isHighContrast);
  useEffect(() => {
    const observer = new MutationObserver(() => setValue(isHighContrast()));
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  return value;
}

export function ConfigOverview({
  config,
}: {
  readonly config: ConfigurationState;
}) {
  const issues = config.configInfo?.issues ?? [];
  return (
    <section
      id="config-overview"
      className="config-card config-overview"
      aria-label="Configuration source"
    >
      <div className="overview-row">
        <div className="overview-text">
          <strong>
            {config.configInfo === undefined
              ? "Publisher configuration"
              : `Publisher configuration ${config.configInfo.version}`}
          </strong>
          <span className="field-hint">
            {config.configInfo?.canSave === false
              ? "Showing publisher defaults. Open or select a project folder to save preferences."
              : "Project files add to or override publisher entries with the same ID. Sync does not overwrite project files."}
          </span>
        </div>
        <span
          className={issues.length === 0 ? "sync-state ok" : "sync-state warn"}
        >
          {issues.length === 0
            ? "All files valid"
            : `${issues.length} file${issues.length === 1 ? "" : "s"} skipped`}
        </span>
      </div>
      <div className="inline-actions">
        <button
          type="button"
          className="primary-button"
          onClick={() => send({ type: "config.sync" })}
        >
          Sync now
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={config.configInfo?.canSave === false}
          onClick={() => send({ type: "config.folder.open", zone: "user" })}
        >
          Open my config folder
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() =>
            send({ type: "config.folder.open", zone: "publisher" })
          }
        >
          Open publisher folder
        </button>
      </div>
      {issues.length > 0 && (
        <div className="config-issues" role="alert">
          <p>
            These files were skipped; the rest of the configuration still
            applies. Fix or reset them to use them again.
          </p>
          <ul>
            {issues.map((issue) => (
              <li key={`${issue.zone}:${issue.file}`}>
                <code>
                  {issue.zone === "user" ? "Yours" : "Publisher"} · {issue.file}
                </code>
                <span className="field-hint">{issue.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
