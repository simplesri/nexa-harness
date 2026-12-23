export const TOOL_OPERATIONS = [
  "read",
  "create",
  "modify",
  "delete",
  "terminal",
  "script",
  "network",
  "mcp",
  "memory",
] as const;
export type ToolOperation = (typeof TOOL_OPERATIONS)[number];

export const PERMISSION_PRESETS = [
  "read-only",
  "ask-always",
  "ask-tools",
  "auto-edit",
  "session-unrestricted",
  "autonomous",
] as const;
export type PermissionPreset = (typeof PERMISSION_PRESETS)[number];
export const DEFAULT_PERMISSION_PRESET: PermissionPreset = "ask-tools";

export const PERMISSION_PRESET_LABELS: Readonly<
  Record<PermissionPreset, string>
> = {
  "read-only": "Read-only",
  "ask-always": "Ask every time",
  "ask-tools": "Ask to run tools",
  "auto-edit": "Auto-edit files",
  "session-unrestricted": "Unrestricted in session",
  autonomous: "Fully autonomous",
};

export const PERMISSION_PRESET_DESCRIPTIONS: Readonly<
  Record<PermissionPreset, string>
> = {
  "read-only": "The agent may read project files; every change is blocked.",
  "ask-always": "Asks before every tool call, including file reads.",
  "ask-tools":
    "Reads freely; asks before creating, editing or deleting files and running commands.",
  "auto-edit":
    "Creates and edits files without asking; asks before deletes and commands.",
  "session-unrestricted":
    "Runs every tool without asking for this chat only; a new chat returns to the default.",
  autonomous:
    "Runs every tool, including commands and publisher scripts, without asking. Commands are not sandboxed.",
};

/** Presets that apply to the current chat only and are never persisted. */
export const SESSION_ONLY_PRESETS: ReadonlySet<PermissionPreset> = new Set([
  "session-unrestricted",
]);

/** Ordering used to apply the stricter of a turn snapshot and the live preset. */
export const PERMISSION_PRESET_STRICTNESS: Readonly<
  Record<PermissionPreset, number>
> = {
  "read-only": 0,
  "ask-always": 1,
  "ask-tools": 2,
  "auto-edit": 3,
  "session-unrestricted": 4,
  autonomous: 4,
};

/** Operations "Allow for this chat" may upgrade from ask to allow. */
export const GRANTABLE_OPERATIONS = [
  "read",
  "create",
  "modify",
  "delete",
  "terminal",
  "script",
  "mcp",
  "memory",
] as const;
export type GrantableOperation = (typeof GRANTABLE_OPERATIONS)[number];

export type PermissionDecision = "allow" | "ask" | "deny";

const ALLOW_WORKSPACE_TOOLS: Readonly<
  Record<ToolOperation, PermissionDecision>
> = {
  read: "allow",
  create: "allow",
  modify: "allow",
  delete: "allow",
  terminal: "allow",
  script: "allow",
  // No network tool exists; it stays blocked until enforced at its boundary.
  network: "deny",
  mcp: "allow",
  memory: "allow",
};

const PRESET_POLICY: Readonly<
  Record<PermissionPreset, Readonly<Record<ToolOperation, PermissionDecision>>>
> = {
  "read-only": {
    read: "allow",
    create: "deny",
    modify: "deny",
    delete: "deny",
    terminal: "deny",
    script: "deny",
    network: "deny",
    mcp: "deny",
    memory: "deny",
  },
  "ask-always": {
    read: "ask",
    create: "ask",
    modify: "ask",
    delete: "ask",
    terminal: "ask",
    script: "ask",
    network: "deny",
    mcp: "ask",
    memory: "ask",
  },
  "ask-tools": {
    read: "allow",
    create: "ask",
    modify: "ask",
    delete: "ask",
    terminal: "ask",
    script: "ask",
    network: "deny",
    mcp: "ask",
    memory: "ask",
  },
  "auto-edit": {
    read: "allow",
    create: "allow",
    modify: "allow",
    delete: "ask",
    terminal: "ask",
    script: "ask",
    network: "deny",
    mcp: "ask",
    memory: "allow",
  },
  "session-unrestricted": ALLOW_WORKSPACE_TOOLS,
  autonomous: ALLOW_WORKSPACE_TOOLS,
};

export function isGrantableOperation(
  operation: ToolOperation,
): operation is GrantableOperation {
  return (GRANTABLE_OPERATIONS as readonly string[]).includes(operation);
}

/**
 * Evaluates a tool operation. Grants only relax `ask`; nothing overrides `deny`.
 * `confirmRequested` is the model asking for confirmation, which turns an
 * `allow` back into `ask`.
 */
export function decidePermission(
  preset: PermissionPreset,
  operation: ToolOperation,
  sessionGrants: ReadonlySet<GrantableOperation>,
  confirmRequested = false,
): PermissionDecision {
  const base = PRESET_POLICY[preset][operation];
  if (base === "deny") return "deny";
  if (confirmRequested) return "ask";
  if (
    base === "ask" &&
    isGrantableOperation(operation) &&
    sessionGrants.has(operation)
  ) {
    return "allow";
  }
  return base;
}

/** Returns the stricter of two presets. */
export function stricterPreset(
  a: PermissionPreset,
  b: PermissionPreset,
): PermissionPreset {
  return PERMISSION_PRESET_STRICTNESS[a] <= PERMISSION_PRESET_STRICTNESS[b]
    ? a
    : b;
}

/** Maps presets stored by earlier versions to their current identifiers. */
export function migratePermissionPreset(
  value: unknown,
): PermissionPreset | undefined {
  if (value === "ask") return "ask-tools";
  return isPermissionPreset(value) ? value : undefined;
}

export function isPermissionPreset(value: unknown): value is PermissionPreset {
  return (
    typeof value === "string" &&
    (PERMISSION_PRESETS as readonly string[]).includes(value)
  );
}
