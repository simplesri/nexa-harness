import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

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
  /** Defaults to {@link commandEnvironment} of the extension host environment. */
  readonly env?: NodeJS.ProcessEnv;
}

const SECRET_NAME =
  /KEY|TOKEN|SECRET|PASSW|PWD|CREDENTIAL|AUTH|COOKIE|SESSION|ASKPASS|CONNECTION_?STRING|PRIVATE|CERT/i;
const HOST_PREFIX = /^(ELECTRON_|VSCODE_|NEXA_DEV_)/i;

/**
 * Removes likely credentials and VS Code/Electron host handles before an agent
 * command inherits the environment. This is a deny filter, not an allowlist.
 */
export function commandEnvironment(
  source: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || SECRET_NAME.test(name) || HOST_PREFIX.test(name))
      continue;
    env[name] = value;
  }
  return env;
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

export interface ProcessOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  readonly shell: boolean;
  readonly stdin?: string;
  readonly maxStdoutBytes: number;
  readonly maxStderrBytes: number;
  /** Receives decoded output in arrival order; used for merged command output. */
  readonly onText?: (text: string) => void;
}

export interface ProcessResult {
  readonly exitCode: number | null;
  readonly started: boolean;
  readonly timedOut: boolean;
  readonly cancelled: boolean;
  readonly stdout: Buffer;
  readonly stderr: Buffer;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
  readonly durationMs: number;
}

class BoundedBuffer {
  readonly #chunks: Buffer[] = [];
  readonly #limit: number;
  #size = 0;
  truncated = false;

  constructor(limit: number) {
    this.#limit = limit;
  }

  push(data: Buffer): void {
    const room = this.#limit - this.#size;
    if (data.length > room) this.truncated = true;
    if (room <= 0) return;
    const kept = data.length > room ? data.subarray(0, room) : data;
    this.#chunks.push(kept);
    this.#size += kept.length;
  }

  value(): Buffer {
    return Buffer.concat(this.#chunks);
  }
}

/** Shared spawn wrapper with bounded output, a timeout and process-tree cancellation. Not sandboxed. */
export function runProcess(
  file: string,
  args: readonly string[],
  options: ProcessOptions,
): Promise<ProcessResult> {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const stdout = new BoundedBuffer(options.maxStdoutBytes);
    const stderr = new BoundedBuffer(options.maxStderrBytes);
    let started = true;
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    const child = spawn(file, [...args], {
      cwd: options.cwd,
      env: options.env,
      shell: options.shell,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: [options.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    const decoders = [new StringDecoder("utf8"), new StringDecoder("utf8")];
    child.stdout?.on("data", (data: Buffer) => {
      stdout.push(data);
      options.onText?.(decoders[0]!.write(data));
    });
    child.stderr?.on("data", (data: Buffer) => {
      stderr.push(data);
      options.onText?.(decoders[1]!.write(data));
    });
    if (options.stdin !== undefined && child.stdin) {
      child.stdin.on("error", () => undefined);
      child.stdin.end(options.stdin, "utf8");
    }
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, options.timeoutMs);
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
      for (const decoder of decoders) {
        const rest = decoder.end();
        if (rest) options.onText?.(rest);
      }
      resolve({
        exitCode,
        started,
        timedOut,
        cancelled,
        stdout: stdout.value(),
        stderr: stderr.value(),
        stdoutTruncated: stdout.truncated,
        stderrTruncated: stderr.truncated,
        durationMs: Date.now() - startedAt,
      });
    };
    child.on("error", () => {
      started = false;
      finish(null);
    });
    child.on("close", (code) => finish(code));
    if (options.signal.aborted) onAbort();
  });
}

/** Runs an approved shell command with bounded output, a timeout and process-tree cancellation. Not sandboxed. */
export async function runShellCommand(
  command: string,
  options: CommandOptions,
): Promise<CommandResult> {
  const limit = options.maxOutputChars ?? MAX_COMMAND_OUTPUT_CHARS;
  let output = "";
  let truncated = false;
  const result = await runProcess(command, [], {
    cwd: options.cwd,
    env: options.env ?? commandEnvironment(process.env),
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? COMMAND_TIMEOUT_MS,
    shell: true,
    // Text is bounded below in characters; the byte buffers are not used.
    maxStdoutBytes: 0,
    maxStderrBytes: 0,
    onText: (text) => {
      const room = limit - output.length;
      if (text.length > room) truncated = true;
      if (room > 0) output += text.slice(0, room);
    },
  });
  if (!result.started) output += "The command could not be started.";
  return {
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    cancelled: result.cancelled,
    output,
    truncated,
    durationMs: result.durationMs,
  };
}
