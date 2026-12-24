import {
  commandEnvironment as filterCommandEnvironment,
  runShellCommand as runCommonsShellCommand,
  type CommandOptions,
  type CommandResult,
} from "@nexa-commons/sdk/workspace";

export {
  COMMAND_TIMEOUT_MS,
  MAX_COMMAND_OUTPUT_CHARS,
  runProcess,
  type CommandOptions,
  type CommandResult,
  type ProcessOptions,
  type ProcessResult,
} from "@nexa-commons/sdk/workspace";

/** VS Code/Electron host handles plus Nexa development switches. */
const HOST_ENV_PREFIXES = ["ELECTRON_", "VSCODE_", "NEXA_DEV_"] as const;

/**
 * Removes likely credentials and VS Code/Electron host handles before an agent
 * command inherits the environment. This is a deny filter, not an allowlist.
 */
export function commandEnvironment(
  source: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return filterCommandEnvironment(source, { hostPrefixes: HOST_ENV_PREFIXES });
}

/** Runs an approved shell command with bounded output, a timeout and process-tree cancellation. Not sandboxed. */
export function runShellCommand(
  command: string,
  options: CommandOptions,
): Promise<CommandResult> {
  return runCommonsShellCommand(command, {
    ...options,
    env: options.env ?? commandEnvironment(process.env),
  });
}
