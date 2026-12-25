import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { commandEnvironment, runShellCommand } from "./commandRunner.js";

describe("runShellCommand", () => {
  it("captures output and exit code", async () => {
    const result = await runShellCommand("echo nexa-ok", {
      cwd: tmpdir(),
      signal: new AbortController().signal,
    });
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("nexa-ok");
  });

  it("stops a long command when cancelled or timed out", async () => {
    const controller = new AbortController();
    const long =
      process.platform === "win32" ? "ping -n 30 127.0.0.1" : "sleep 30";
    const cancelled = runShellCommand(long, {
      cwd: tmpdir(),
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 300);
    expect((await cancelled).cancelled).toBe(true);
    const timed = await runShellCommand(long, {
      cwd: tmpdir(),
      signal: new AbortController().signal,
      timeoutMs: 300,
    });
    expect(timed.timedOut).toBe(true);
  }, 15_000);

  it("does not pass credentials or VS Code host handles to commands", async () => {
    const env = commandEnvironment({
      Path: "C:\\Windows",
      SystemRoot: "C:\\Windows",
      GITHUB_TOKEN: "canary-token",
      OPENAI_API_KEY: "canary-key",
      VSCODE_GIT_IPC_HANDLE: "canary-ipc",
      ELECTRON_RUN_AS_NODE: "1",
    });
    expect(env).toEqual({ Path: "C:\\Windows", SystemRoot: "C:\\Windows" });

    process.env.NEXA_CANARY_SECRET = "canary-secret-value";
    try {
      const echo =
        process.platform === "win32"
          ? "echo $env:NEXA_CANARY_SECRET"
          : "echo $NEXA_CANARY_SECRET";
      const result = await runShellCommand(echo, {
        cwd: tmpdir(),
        signal: new AbortController().signal,
      });
      expect(result.exitCode).toBe(0);
      expect(result.output).not.toContain("canary-secret-value");
    } finally {
      delete process.env.NEXA_CANARY_SECRET;
    }
  });
});
