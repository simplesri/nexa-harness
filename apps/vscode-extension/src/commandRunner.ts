import { spawn } from "node:child_process";

export const COMMAND_TIMEOUT_MS = 120_000;
export const MAX_COMMAND_OUTPUT_CHARS = 64 * 1024;

export interface CommandResult {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly cancelled: boolean;
  readonly output: string;
  readonly truncated: boolean;
  readonly durationMs: number;
}

export interface CommandOptions {
  readonly cwd: string;
  readonly signal: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxOutputChars?: number;
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/T", "/F", "/PID", String(pid)], {
      windowsHide: true,
      stdio: "ignore",
    }).on("error", () => undefined);
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // The process group has already exited.
    }
  }
}

/** Runs an approved shell command with bounded output, a timeout and process-tree cancellation. Not sandboxed. */
export function runShellCommand(
  command: string,
  options: CommandOptions,
): Promise<CommandResult> {
  const started = Date.now();
  const limit = options.maxOutputChars ?? MAX_COMMAND_OUTPUT_CHARS;
  return new Promise((resolve) => {
    let output = "";
    let truncated = false;
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    const child = spawn(command, {
      cwd: options.cwd,
      shell: true,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const append = (data: Buffer) => {
      if (output.length >= limit) {
        truncated = true;
        return;
      }
      const text = data.toString("utf8");
      const room = limit - output.length;
      output += text.slice(0, room);
      if (text.length > room) truncated = true;
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, options.timeoutMs ?? COMMAND_TIMEOUT_MS);
    const onAbort = () => {
      cancelled = true;
      killTree(child.pid);
    };
    options.signal.addEventListener("abort", onAbort, { once: true });
    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal.removeEventListener("abort", onAbort);
      resolve({
        exitCode,
        timedOut,
        cancelled,
        output,
        truncated,
        durationMs: Date.now() - started,
      });
    };
    child.on("error", () => {
      append(Buffer.from("The command could not be started."));
      finish(null);
    });
    child.on("close", (code) => finish(code));
    if (options.signal.aborted) onAbort();
  });
}
