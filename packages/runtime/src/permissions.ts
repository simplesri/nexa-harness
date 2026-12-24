import {
  decidePermission as decideUnified,
  normalizePermissionPreset,
  PERMISSION_PRESET_LABELS as UNIFIED_LABELS,
  presetPolicy,
  SESSION_ONLY_PRESETS as UNIFIED_SESSION_ONLY,
  stricterPolicy,
  type PermissionPolicy,
} from "@nexa-commons/sdk/permissions";

export type { PermissionPolicy } from "@nexa-commons/sdk/permissions";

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

/** The unified presets this harness offers, strictest first. */
export const PERMISSION_PRESETS = [
  "read-only",
  "ask-everything",
  "ask-tools",
  "auto-edit",
  "session-unrestricted",
  "unrestricted",
] as const;
export type PermissionPreset = (typeof PERMISSION_PRESETS)[number];
export const DEFAULT_PERMISSION_PRESET: PermissionPreset = "ask-tools";

export const PERMISSION_PRESET_LABELS: Readonly<
  Record<PermissionPreset, string>
> = Object.fromEntries(
  PERMISSION_PRESETS.map((preset) => [preset, UNIFIED_LABELS[preset]]),
) as Record<PermissionPreset, string>;

export const PERMISSION_PRESET_DESCRIPTIONS: Readonly<
  Record<PermissionPreset, string>
> = {
  "read-only": "The agent may read project files; every change is blocked.",
  "ask-everything": "Asks before every tool call, including file reads.",
  "ask-tools":
    "Reads freely; asks before creating, editing or deleting files and running commands.",
  "auto-edit":
    "Creates and edits files without asking; asks before deletes and commands.",
  "session-unrestricted":
    "Runs every tool without asking for this chat only; a new chat returns to the default.",
  unrestricted:
    "Runs every tool, including commands and publisher scripts, without asking. Commands are not sandboxed.",
};

/** Presets that apply to the current chat only and are never persisted. */
export const SESSION_ONLY_PRESETS: ReadonlySet<PermissionPreset> = new Set(
  PERMISSION_PRESETS.filter((preset) => UNIFIED_SESSION_ONLY.has(preset)),
);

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
const GRANTABLE: ReadonlySet<ToolOperation> = new Set(GRANTABLE_OPERATIONS);

export type PermissionDecision = "allow" | "ask" | "deny";

/**
 * Capability floor: no network tool exists, and every path is contained to the
 * project, so both stay denied until enforced at their own boundary.
 */
export const HARNESS_PERMISSION_FLOOR: Partial<PermissionPolicy> = {
  network: "deny",
  "outside-workspace": "deny",
};

/** The unified policy for a preset under this harness's floor; `propose` becomes `ask`. */
export function permissionPolicy(preset: PermissionPreset): PermissionPolicy {
  return presetPolicy(preset, {
    floor: HARNESS_PERMISSION_FLOOR,
    proposeAs: "ask",
  });
}

/** Cell-wise stricter of a turn snapshot and the live preset. */
export function effectivePermissionPolicy(
  a: PermissionPreset,
  b: PermissionPreset,
): PermissionPolicy {
  return stricterPolicy(permissionPolicy(a), permissionPolicy(b));
}

export function isGrantableOperation(
  operation: ToolOperation,
): operation is GrantableOperation {
  return GRANTABLE.has(operation);
}

/**
 * Evaluates a tool operation. Grants only relax `ask`; nothing overrides `deny`.
 * `confirmRequested` is the model asking for confirmation, which turns an
 * `allow` back into `ask`.
 */
export function decidePermission(
  preset: PermissionPreset | PermissionPolicy,
  operation: ToolOperation,
  sessionGrants: ReadonlySet<GrantableOperation>,
  confirmRequested = false,
): PermissionDecision {
  const policy = typeof preset === "string" ? permissionPolicy(preset) : preset;
  const decision = decideUnified(policy, operation, {
    grants: sessionGrants,
    grantable: GRANTABLE,
    confirmRequested,
  });
  return decision === "propose" ? "ask" : decision;
}

/** Maps presets stored by earlier versions to the unified identifiers this harness offers. */
export function migratePermissionPreset(
  value: unknown,
): PermissionPreset | undefined {
  const unified = normalizePermissionPreset(value);
  return isPermissionPreset(unified) ? unified : undefined;
}

export function isPermissionPreset(value: unknown): value is PermissionPreset {
  return (
    typeof value === "string" &&
    (PERMISSION_PRESETS as readonly string[]).includes(value)
  );
}
