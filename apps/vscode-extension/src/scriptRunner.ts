import { lstat, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  parseLocalScriptArguments,
  searchLocalScripts,
  type VerifiedScriptRelease,
} from "@nexa-harness/runtime";
import { AgentToolError, type AgentWorkspace } from "./agentTools.js";
import { runProcess } from "./commandRunner.js";

export const DEFAULT_SCRIPT_TIMEOUT_MS = 10_000;
export const MAX_SCRIPT_TIMEOUT_MS = 30_000;
export const MAX_SCRIPT_STDOUT_BYTES = 64 * 1024;
export const MAX_SCRIPT_STDERR_BYTES = 4 * 1024;
export const MAX_SCRIPT_RESULT_CHARS = 4 * 1024;
export const MAX_SCRIPT_INPUT_BYTES = 16 * 1024 * 1024;

export type ScriptErrorCode =
  | "not_found"
  | "stale_snapshot"
  | "unavailable"
  | "invalid_arguments"
  | "timeout"
  | "cancelled"
  | "output_limit"
  | "invalid_output"
  | "execution_failed";

export interface ScriptToolResult {
  readonly ok: boolean;
  /** JSON returned to the model; never logged. */
  readonly content: string;
  readonly detail: string;
  readonly errorCode?: ScriptErrorCode;
}

export interface ScriptToolPort {
  search(args: Readonly<Record<string, unknown>>): ScriptToolResult;
  run(
    scriptId: string,
    args: unknown,
    signal: AbortSignal,
  ): Promise<ScriptToolResult>;
}

export interface PinnedScriptPortOptions {
  /** The verified release pinned at turn start. */
  readonly pinned: VerifiedScriptRelease;
  /** The toolbox's current release, checked again before each run. */
  readonly current: () => VerifiedScriptRelease | undefined;
  readonly workspace: AgentWorkspace;
  /** Node-compatible runtime; the extension host's own executable by default. */
  readonly nodePath?: string;
  readonly tempRoot?: string;
}

const DETAILS: Readonly<Record<ScriptErrorCode, string>> = {
  not_found: "Unknown script.",
  stale_snapshot: "The script release changed during this turn.",
  unavailable: "No verified script release is available.",
  invalid_arguments: "Invalid script arguments.",
  timeout: "The script timed out and was stopped.",
  cancelled: "The script was cancelled.",
  output_limit: "The script produced too much output.",
  invalid_output: "The script did not return one JSON value.",
  execution_failed: "The script failed.",
};

function failure(
  scriptId: string,
  code: ScriptErrorCode,
  message = DETAILS[code],
): ScriptToolResult {
  return {
    ok: false,
    content: JSON.stringify({ ok: false, scriptId, error: { code, message } }),
    detail: DETAILS[code],
    errorCode: code,
  };
}

/**
 * Builds the script tools for one turn. Each run uses the bytes verified at turn
 * start and fails closed if the toolbox has since moved to another release.
 */
export function pinnedScriptPort(
  options: PinnedScriptPortOptions,
): ScriptToolPort {
  const { pinned } = options;
  return {
    search(args) {
      try {
        const result = searchLocalScripts(pinned.catalog, args, () => true);
        return {
          ok: true,
          content: JSON.stringify(result),
          detail: `${result.matches.length} scripts`,
        };
      } catch {
        return {
          ok: false,
          content: "Invalid script search; check the category and query.",
          detail: "Invalid search.",
        };
      }
    },
    async run(scriptId, args, signal) {
      const current = options.current();
      if (current === undefined) return failure(scriptId, "unavailable");
      if (current.snapshotVersion !== pinned.snapshotVersion)
        return failure(scriptId, "stale_snapshot");
      const entry = pinned.catalog.entries.find(
        (candidate) => candidate.id === scriptId && candidate.enabled !== false,
      );
      const bytes = entry ? pinned.files.get(entry.file) : undefined;
      if (entry === undefined || bytes === undefined)
        return failure(scriptId, "not_found");

      let input: Record<string, string | number | boolean>;
      try {
        input = { ...parseLocalScriptArguments(entry, args) };
      } catch {
        return failure(scriptId, "invalid_arguments");
      }
      const readable: string[] = [];
      for (const name of entry.readPathParams ?? []) {
        const value = input[name];
        if (typeof value !== "string") continue;
        try {
          const target = await options.workspace.resolve(value, {
            forWrite: false,
          });
          const info = await lstat(target.absolute);
          if (!info.isFile() || info.size > MAX_SCRIPT_INPUT_BYTES)
            return failure(
              scriptId,
              "invalid_arguments",
              `"${name}" must be a project file of at most 16 MiB.`,
            );
          input[name] = target.absolute;
          readable.push(target.absolute);
        } catch (error) {
          return failure(
            scriptId,
            "invalid_arguments",
            error instanceof AgentToolError
              ? `"${name}": ${error.message}`
              : `"${name}" could not be resolved.`,
          );
        }
      }
      return execute(
        options,
        scriptId,
        basename(entry.file),
        bytes,
        input,
        readable,
        Math.min(
          entry.timeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS,
          MAX_SCRIPT_TIMEOUT_MS,
        ),
        signal,
      );
    },
  };
}

async function execute(
  options: PinnedScriptPortOptions,
  scriptId: string,
  fileName: string,
  bytes: Uint8Array,
  input: Readonly<Record<string, string | number | boolean>>,
  readable: readonly string[],
  timeoutMs: number,
  signal: AbortSignal,
): Promise<ScriptToolResult> {
  const folder = await mkdtemp(
    join(options.tempRoot ?? tmpdir(), "nexa-script-"),
  );
  try {
    const script = join(folder, fileName);
    await writeFile(script, bytes);
    const result = await runProcess(
      options.nodePath ?? process.execPath,
      [
        "--permission",
        `--allow-fs-read=${script}`,
        ...readable.map((path) => `--allow-fs-read=${path}`),
        script,
      ],
      {
        cwd: folder,
        // Minimal environment: no user secrets, no host handles, no NODE_OPTIONS.
        env: {
          SystemRoot: process.env["SystemRoot"] ?? "C:\\Windows",
          windir: process.env["windir"] ?? "C:\\Windows",
          TEMP: folder,
          TMP: folder,
          ELECTRON_RUN_AS_NODE: "1",
        },
        signal,
        timeoutMs,
        shell: false,
        stdin: JSON.stringify(input),
        maxStdoutBytes: MAX_SCRIPT_STDOUT_BYTES,
        maxStderrBytes: MAX_SCRIPT_STDERR_BYTES,
      },
    );
    if (result.cancelled) return failure(scriptId, "cancelled");
    if (result.timedOut) return failure(scriptId, "timeout");
    if (!result.started || result.exitCode !== 0)
      return failure(scriptId, "execution_failed");
    if (result.stdoutTruncated) return failure(scriptId, "output_limit");
    let data: unknown;
    try {
      data = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(result.stdout),
      );
    } catch {
      return failure(scriptId, "invalid_output");
    }
    const content = JSON.stringify({ ok: true, scriptId, data });
    if (content.length > MAX_SCRIPT_RESULT_CHARS)
      return failure(scriptId, "output_limit");
    return {
      ok: true,
      content,
      detail: `Completed in ${Math.round(result.durationMs / 100) / 10}s.`,
    };
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
