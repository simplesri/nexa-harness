import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  GrantableOperation,
  Instrumentation,
  PermissionPreset,
  ToolActivity,
  ValidatedToolCall,
} from "@nexa-harness/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgentToolHost,
  type AgentExecutorPorts,
  type PendingApprovalContext,
} from "./agentExecutor.js";
import { AgentWorkspace } from "./agentTools.js";
import { ApprovalBroker } from "./approvals.js";
import type { Logger } from "./logging.js";
import type { ScriptToolPort } from "./scriptRunner.js";
import type { StoredRunEvent } from "./sessionStore.js";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "nexa-exec-"));
  writeFileSync(join(root, "a.txt"), "hello\n");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function harness(
  preset: PermissionPreset = "ask-tools",
  scripts?: ScriptToolPort,
  skill?: AgentExecutorPorts["skill"],
  toolRule?: AgentExecutorPorts["toolRule"],
) {
  const activities: ToolActivity[] = [];
  const audits: StoredRunEvent[] = [];
  const logs: unknown[] = [];
  const grants = new Set<GrantableOperation>();
  const approvals = new ApprovalBroker<PendingApprovalContext>();
  const runCommand = vi.fn(async () => ({
    exitCode: 0,
    timedOut: false,
    cancelled: false,
    output: "ok",
    truncated: false,
    durationMs: 5,
  }));
  const handle = {
    complete: vi.fn(),
    fail: vi.fn(),
    cancel: vi.fn(),
  };
  const instrumentation = {
    start: () => handle,
    emit: vi.fn(),
  } as unknown as Instrumentation;
  const logger: Logger = {
    log: (...args: unknown[]) => logs.push(args),
    child: () => logger,
  } as unknown as Logger;
  let current = preset;
  const host = new AgentToolHost({
    runId: "run-1",
    workspace: new AgentWorkspace(root),
    turnPreset: preset,
    permissions: {
      preset: () => current,
      grants,
      onGrantsChanged: () => {},
    },
    approvals,
    publish: (activity) => activities.push(activity),
    audit: (event) => audits.push(event),
    diagnostics: async () => "No problems reported.",
    runCommand,
    ...(scripts ? { scripts } : {}),
    ...(skill ? { skill } : {}),
    ...(toolRule ? { toolRule } : {}),
    logger,
    instrumentation,
  });
  const answerNext = async (
    decision: "approve" | "approve-session" | "reject",
  ) => {
    await vi.waitFor(() =>
      expect(activities.at(-1)?.status).toBe("awaiting-approval"),
    );
    approvals.respond(activities.at(-1)!.approval!.id, decision);
  };
  return {
    host,
    activities,
    audits,
    logs,
    grants,
    approvals,
    runCommand,
    answerNext,
    setPreset: (value: PermissionPreset) => (current = value),
  };
}

function call(
  name: string,
  operation: ValidatedToolCall["operation"],
  args: Record<string, unknown>,
): ValidatedToolCall {
  return { id: `call-${name}`, name, operation, args } as ValidatedToolCall;
}

const signal = new AbortController().signal;
const edit = call("edit_file", "modify", {
  path: "a.txt",
  oldText: "hello",
  newText: "bye",
});

describe("AgentToolHost", () => {
  it("uses the read approval boundary for skill guidance and never runs a command", async () => {
    const skill = vi.fn(async () => "Review one file at a time.");
    const h = harness("ask-everything", undefined, skill);
    const pending = h.host.execute(
      call("skill", "read", { id: "review" }),
      signal,
    );
    expect(skill).not.toHaveBeenCalled();
    await h.answerNext("approve");
    expect(await pending).toMatchObject({
      status: "succeeded",
      content: "Review one file at a time.",
    });
    expect(skill).toHaveBeenCalledOnce();
    expect(h.runCommand).not.toHaveBeenCalled();
  });

  it("denies writes under read-only without touching the file", async () => {
    const h = harness("read-only");
    const outcome = await h.host.execute(edit, signal);
    expect(outcome.status).toBe("denied");
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("hello\n");
  });

  it("applies an edit only after approval and leaves it on rejection", async () => {
    const h = harness();
    const rejected = h.host.execute(edit, signal);
    await h.answerNext("reject");
    expect((await rejected).status).toBe("rejected");
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("hello\n");

    const approved = h.host.execute(edit, signal);
    await h.answerNext("approve");
    expect((await approved).status).toBe("succeeded");
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("bye\n");
    expect(h.host.summary.files.size).toBe(1);
  });

  it("remembers a session grant for the operation but still asks for commands", async () => {
    const h = harness();
    const first = h.host.execute(
      call("create_file", "create", { path: "b.txt", content: "b" }),
      signal,
    );
    await h.answerNext("approve-session");
    expect((await first).status).toBe("succeeded");
    expect(h.grants.has("create")).toBe(true);
    const second = await h.host.execute(
      call("create_file", "create", { path: "c.txt", content: "c" }),
      signal,
    );
    expect(second.status).toBe("succeeded");

    h.setPreset("auto-edit");
    const command = h.host.execute(
      call("run_command", "terminal", { command: "echo hi" }),
      signal,
    );
    await h.answerNext("approve");
    expect((await command).status).toBe("succeeded");
    expect(h.runCommand).toHaveBeenCalledOnce();
  });

  it("asks before reads under ask-every-time", async () => {
    const h = harness("ask-everything");
    const read = h.host.execute(
      call("read_file", "read", { path: "a.txt" }),
      signal,
    );
    await h.answerNext("approve");
    expect((await read).status).toBe("succeeded");
  });

  it("runs commands without asking when fully autonomous unless the model asks to confirm", async () => {
    const h = harness("unrestricted");
    const ran = await h.host.execute(
      call("run_command", "terminal", { command: "echo hi" }),
      signal,
    );
    expect(ran.status).toBe("succeeded");
    expect(h.activities.some((a) => a.status === "awaiting-approval")).toBe(
      false,
    );

    const confirmed = h.host.execute(
      call("delete_file", "delete", { path: "a.txt", confirm: true }),
      signal,
    );
    await vi.waitFor(() =>
      expect(h.activities.at(-1)?.status).toBe("awaiting-approval"),
    );
    expect(h.activities.at(-1)?.approval?.canGrantSession).toBe(false);
    h.approvals.respond(h.activities.at(-1)!.approval!.id, "reject");
    expect((await confirmed).status).toBe("rejected");
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("hello\n");
  });

  it("uses the stricter of the turn and current presets", async () => {
    const h = harness("auto-edit");
    h.setPreset("read-only");
    expect((await h.host.execute(edit, signal)).status).toBe("denied");
  });

  it("lets the tool catalog block a tool or force a fresh approval, never widen", async () => {
    const blocked = harness("unrestricted", undefined, undefined, async () => ({
      disabled: true,
    }));
    expect((await blocked.host.execute(edit, signal)).status).toBe("denied");
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("hello\n");

    const asking = harness("unrestricted", undefined, undefined, async () => ({
      disabled: false,
      decision: "ask",
    }));
    const pending = asking.host.execute(edit, signal);
    await vi.waitFor(() =>
      expect(asking.activities.at(-1)?.status).toBe("awaiting-approval"),
    );
    expect(asking.activities.at(-1)?.approval?.canGrantSession).toBe(false);
    asking.approvals.respond(asking.activities.at(-1)!.approval!.id, "approve");
    expect((await pending).status).toBe("succeeded");

    const widening = harness("read-only", undefined, undefined, async () => ({
      disabled: false,
      decision: "allow",
    }));
    expect((await widening.host.execute(edit, signal)).status).toBe("denied");
  });

  it("expires a pending approval when the run is cancelled", async () => {
    const h = harness();
    const controller = new AbortController();
    const pending = h.host.execute(edit, controller.signal);
    await vi.waitFor(() =>
      expect(h.activities.at(-1)?.status).toBe("awaiting-approval"),
    );
    controller.abort();
    expect((await pending).status).toBe("rejected");
    expect(h.approvals.size).toBe(0);
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("hello\n");
  });

  it("keeps paths and commands out of audit records and logs", async () => {
    const h = harness("auto-edit");
    await h.host.execute(
      call("create_file", "create", { path: "secret-name.txt", content: "x" }),
      signal,
    );
    const command = h.host.execute(
      call("run_command", "terminal", { command: "echo canary-cmd" }),
      signal,
    );
    await h.answerNext("approve");
    await command;
    const recorded = JSON.stringify([h.audits, h.logs]);
    expect(recorded).not.toContain("secret-name");
    expect(recorded).not.toContain("canary-cmd");
    expect(h.audits).toHaveLength(2);
  });

  it("asks before running a publisher script and fails cleanly without the toolbox", async () => {
    const run = vi.fn(async () => ({
      ok: true,
      content: '{"ok":true,"scriptId":"text.word_count","data":{"words":1}}',
      detail: "Completed.",
    }));
    const scripts: ScriptToolPort = {
      search: () => ({ ok: true, content: "{}", detail: "0 scripts" }),
      run,
    };
    const scriptCall = call("run_script", "script", {
      scriptId: "text.word_count",
      arguments: { path: "a.txt" },
    });
    const h = harness("ask-tools", scripts);
    const pending = h.host.execute(scriptCall, signal);
    await h.answerNext("approve");
    expect((await pending).status).toBe("succeeded");
    expect(run).toHaveBeenCalledWith(
      "text.word_count",
      { path: "a.txt" },
      signal,
    );
    expect(h.activities.at(-1)?.target).toBe(
      'text.word_count {"path":"a.txt"}',
    );

    expect(
      (await harness("read-only", scripts).host.execute(scriptCall, signal))
        .status,
    ).toBe("denied");
    expect(
      (await harness("unrestricted").host.execute(scriptCall, signal)).status,
    ).toBe("failed");
  });
});
