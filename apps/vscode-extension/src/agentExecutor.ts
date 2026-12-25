import {
  decidePermission,
  effectivePermissionPolicy,
  fnv1a64,
  isGrantableOperation,
  MAX_TOOL_TARGET_CHARS,
  permissionPolicy,
  stableJson,
  type AgentToolExecutor,
  type AgentToolOutcome,
  type GrantableOperation,
  type Instrumentation,
  type PermissionDecision,
  type PermissionPolicy,
  type PermissionPreset,
  type ToolActivity,
  type ToolActivityStatus,
  type ToolOperation,
  type ValidatedToolCall,
} from "@nexa-harness/runtime";
import {
  classifyCommand,
  compilePatterns,
  DEFAULT_VERIFICATION_PATTERNS,
  type ShellClass,
} from "@nexa-commons/sdk/supervisor";
import type { ApprovalBroker } from "./approvals.js";
import { type ApprovalOutcome } from "./approvals.js";
import {
  AgentToolError,
  type AgentWorkspace,
  type StagedChange,
} from "./agentTools.js";
import type { CommandResult } from "./commandRunner.js";
import type { Logger } from "./logging.js";
import type { ScriptToolPort } from "./scriptRunner.js";
import type { StoredRunEvent } from "./sessionStore.js";

/** Shell-class patterns compiled once; content-free classification of commands. */
const SHELL_PATTERNS = compilePatterns(DEFAULT_VERIFICATION_PATTERNS);

export interface PendingApprovalContext {
  readonly change?: StagedChange;
  readonly command?: string;
}

/** Per-tool catalog outcome for one call: blocked, or an optional stricter decision. */
export interface ToolRule {
  readonly disabled: boolean;
  readonly decision?: PermissionDecision;
}

export interface AgentPermissionState {
  /** Current user preset; the stricter of this and the turn snapshot applies. */
  readonly preset: () => PermissionPreset;
  readonly grants: Set<GrantableOperation>;
  readonly onGrantsChanged: () => void;
}

/** Result of an MCP or memory port; `content` goes to the model and is never logged. */
export interface PortResult {
  readonly ok: boolean;
  readonly content: string;
  readonly detail: string;
}

export interface McpToolPort {
  search(args: Record<string, unknown>): PortResult;
  call(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<PortResult>;
}

export interface MemoryToolPort {
  recall(
    query: string,
    scope: "project" | "user" | "all",
    signal: AbortSignal,
  ): Promise<PortResult>;
  remember(input: {
    readonly content: string;
    readonly scope: "project" | "user";
    readonly category: string;
  }): Promise<PortResult>;
}

/** OKF knowledge port; `content` goes to the model and is never logged. */
export interface KnowledgeToolPort {
  search(input: {
    readonly query: string;
    readonly scope: "project" | "user" | "both";
    readonly type: string | undefined;
    readonly limit: number | undefined;
  }): Promise<PortResult>;
  read(input: {
    readonly scope: "project" | "user";
    readonly path: string;
    readonly maxBytes: number | undefined;
  }): Promise<PortResult>;
  save(input: {
    readonly scope: "project" | "user";
    readonly path: string;
    readonly content: string;
    readonly expectedRevision: string | undefined;
    readonly reason: string | undefined;
  }): Promise<PortResult>;
}

export interface AgentExecutorPorts {
  readonly runId: string;
  readonly workspace: AgentWorkspace;
  /**
   * The user's tool catalog, read live per call. It can only narrow the
   * preset's decision or block a tool; it never widens access.
   */
  readonly toolRule?: (names: readonly string[]) => Promise<ToolRule>;
  /** Writes an approved change; the host routes it through change review. Defaults to a direct write. */
  readonly applyChange?: (change: StagedChange) => Promise<void>;
  readonly turnPreset: PermissionPreset;
  readonly permissions: AgentPermissionState;
  readonly approvals: ApprovalBroker<PendingApprovalContext>;
  readonly publish: (activity: ToolActivity) => void;
  readonly audit: (
    event: Extract<StoredRunEvent, { readonly type: "tool.decision" }>,
  ) => void;
  readonly diagnostics: (relativePath: string | undefined) => Promise<string>;
  readonly runCommand: (
    command: string,
    signal: AbortSignal,
  ) => Promise<CommandResult>;
  /** Verified publisher scripts pinned for this turn; absent when unavailable. */
  readonly scripts?: ScriptToolPort;
  readonly skill?: (
    id: string | undefined,
    signal: AbortSignal,
  ) => Promise<string>;
  /** Enabled, consented MCP servers; absent when none are connected. */
  readonly mcp?: McpToolPort;
  /** Present only when the user has turned memory on. */
  readonly memory?: MemoryToolPort;
  /** Present only when OKF knowledge is enabled in settings. */
  readonly knowledge?: KnowledgeToolPort;
  readonly logger: Logger;
  readonly instrumentation: Instrumentation;
}

export interface AgentChangeSummary {
  readonly files: ReadonlySet<string>;
  readonly addedLines: number;
  readonly removedLines: number;
  readonly commands: number;
}

/** Enforces permissions at the tool boundary and reports every call to the UI and audit trail. */
export class AgentToolHost implements AgentToolExecutor {
  readonly #ports: AgentExecutorPorts;
  readonly #files = new Set<string>();
  #addedLines = 0;
  #removedLines = 0;
  #commands = 0;

  constructor(ports: AgentExecutorPorts) {
    this.#ports = ports;
  }

  get summary(): AgentChangeSummary {
    return {
      files: this.#files,
      addedLines: this.#addedLines,
      removedLines: this.#removedLines,
      commands: this.#commands,
    };
  }

  async execute(
    call: ValidatedToolCall,
    signal: AbortSignal,
  ): Promise<AgentToolOutcome> {
    const target = targetOf(call);
    const confirmRequested = call.args["confirm"] === true;
    const rule = (await this.#ports.toolRule?.(catalogNames(call))) ?? {
      disabled: false,
    };
    const presetDecision = decidePermission(
      this.#effectivePolicy(),
      call.operation,
      this.#ports.permissions.grants,
      confirmRequested,
    );
    const decision = rule.disabled
      ? "deny"
      : stricterDecision(presetDecision, rule.decision);
    // A tool the catalog sets to "Ask" asks every time, so a chat grant would be inert.
    const grantable = (allowed: boolean): boolean =>
      allowed && rule.decision !== "ask";
    const operation = this.#ports.instrumentation.start({
      family: "tool.call",
      source: "extension.tools",
      name: call.name,
      runId: this.#ports.runId,
      payload: { toolName: call.name, operation: call.operation, decision },
    });
    const activity = (
      status: ToolActivityStatus,
      extra: Partial<Pick<ToolActivity, "detail" | "approval">> = {},
    ): void =>
      this.#ports.publish({
        callId: call.id,
        tool: call.name,
        operation: call.operation,
        target,
        status,
        ...extra,
      });
    const finish = (
      status: ToolActivityStatus,
      auditDecision: string,
      outcome: AgentToolOutcome,
      detail?: string,
      shell?: {
        readonly class: ShellClass;
        readonly exitCode: number | null;
        readonly timedOut: boolean;
      },
    ): AgentToolOutcome => {
      activity(status, detail === undefined ? {} : { detail });
      this.#audit(call, auditDecision, status, outcome.content, shell);
      if (status === "succeeded") operation.complete();
      else if (status === "failed") operation.fail(`tool.${call.name}.failed`);
      else operation.cancel({ reason: status });
      this.#ports.logger.log(
        status === "failed" ? "warn" : "info",
        `agent.tool.${status}`,
        {
          runId: this.#ports.runId,
          toolName: call.name,
          operation: call.operation,
          decision: auditDecision,
        },
      );
      return outcome;
    };

    if (decision === "deny") {
      const byCatalog = presetDecision !== "deny";
      return finish(
        "denied",
        "deny",
        {
          status: "denied",
          content: byCatalog
            ? "The user's tool catalog blocks this tool. Do not retry it; if it is needed, ask the user to change it with â€œNexa: Manage Tool Catalogâ€."
            : `The "${this.#denyingPreset(call.operation)}" permission preset does not allow ${call.operation} operations.`,
        },
        byCatalog
          ? "Blocked by your tool catalog."
          : "Blocked by the current permission preset.",
      );
    }

    try {
      if (call.operation === "read") {
        const approved = await this.#approve(
          call,
          decision,
          {},
          activity,
          grantable(!confirmRequested),
          signal,
        );
        if (!isApproved(approved))
          return finish(
            "rejected",
            approved,
            { status: "rejected", content: "" },
            approved === "expired" ? "Approval expired." : "Rejected.",
          );
        activity("running");
        const result = await this.#read(call, signal);
        return finish(
          "succeeded",
          approved,
          { status: "succeeded", content: result.content },
          result.detail,
        );
      }

      if (call.operation === "terminal") {
        const command = String(call.args["command"]);
        const approved = await this.#approve(
          call,
          decision,
          { command },
          activity,
          grantable(!confirmRequested),
          signal,
        );
        if (!isApproved(approved))
          return finish(
            "rejected",
            approved,
            { status: "rejected", content: "" },
            approved === "expired" ? "Approval expired." : "Rejected.",
          );
        activity("running");
        this.#commands += 1;
        const result = await this.#ports.runCommand(command, signal);
        const summary = commandSummary(result);
        const content = `${summary}\n${result.output}${result.truncated ? "\n[output truncated]" : ""}`;
        return finish(
          result.exitCode === 0 ? "succeeded" : "failed",
          approved,
          {
            status: result.exitCode === 0 ? "succeeded" : "failed",
            content,
          },
          summary,
          {
            class: classifyCommand(command, SHELL_PATTERNS),
            exitCode: result.exitCode,
            timedOut: result.timedOut,
          },
        );
      }

      if (call.operation === "script") {
        const scripts = this.#ports.scripts;
        if (scripts === undefined)
          throw new AgentToolError(
            "Publisher scripts are not available.",
            "unavailable",
          );
        const approved = await this.#approve(
          call,
          decision,
          { command: target },
          activity,
          grantable(!confirmRequested),
          signal,
        );
        if (!isApproved(approved))
          return finish(
            "rejected",
            approved,
            { status: "rejected", content: "" },
            approved === "expired" ? "Approval expired." : "Rejected.",
          );
        activity("running");
        const result = await scripts.run(
          String(call.args["scriptId"]),
          call.args["arguments"],
          signal,
        );
        if (signal.aborted) throw signal.reason;
        return finish(
          result.ok ? "succeeded" : "failed",
          approved,
          {
            status: result.ok ? "succeeded" : "failed",
            content: result.content,
          },
          result.detail,
        );
      }

      if (
        call.operation === "mcp" ||
        call.operation === "memory" ||
        call.name === "knowledge_save"
      ) {
        const approved = await this.#approve(
          call,
          decision,
          { command: target },
          activity,
          grantable(!confirmRequested),
          signal,
        );
        if (!isApproved(approved))
          return finish(
            "rejected",
            approved,
            { status: "rejected", content: "" },
            approved === "expired" ? "Approval expired." : "Rejected.",
          );
        activity("running");
        const result = await this.#external(call, signal);
        if (signal.aborted) throw signal.reason;
        return finish(
          result.ok ? "succeeded" : "failed",
          approved,
          {
            status: result.ok ? "succeeded" : "failed",
            content: result.content,
          },
          result.detail,
        );
      }

      const change = await this.#stage(call);
      const approved = await this.#approve(
        call,
        decision,
        { change },
        activity,
        grantable(!confirmRequested && isGrantableOperation(call.operation)),
        signal,
      );
      if (!isApproved(approved))
        return finish(
          "rejected",
          approved,
          { status: "rejected", content: "" },
          approved === "expired" ? "Approval expired." : "Rejected.",
        );
      activity("running");
      await (this.#ports.applyChange
        ? this.#ports.applyChange(change)
        : this.#ports.workspace.apply(change));
      this.#files.add(change.target.relative);
      this.#addedLines += change.addedLines;
      this.#removedLines += change.removedLines;
      const detail = changeDetail(change);
      return finish(
        "succeeded",
        approved,
        {
          status: "succeeded",
          content: `${verb(change)} ${change.target.relative} (${detail}).`,
        },
        detail,
      );
    } catch (error) {
      if (signal.aborted) {
        operation.cancel();
        throw error;
      }
      const message =
        error instanceof AgentToolError
          ? error.message
          : "The tool failed unexpectedly.";
      return finish(
        "failed",
        decision,
        { status: "failed", content: message },
        message,
      );
    }
  }

  #effectivePolicy(): PermissionPolicy {
    return effectivePermissionPolicy(
      this.#ports.permissions.preset(),
      this.#ports.turnPreset,
    );
  }

  #denyingPreset(operation: ToolOperation): PermissionPreset {
    const live = this.#ports.permissions.preset();
    return permissionPolicy(live)[operation] === "deny"
      ? live
      : this.#ports.turnPreset;
  }

  async #approve(
    call: ValidatedToolCall,
    decision: PermissionDecision,
    context: PendingApprovalContext,
    activity: (
      status: ToolActivityStatus,
      extra?: Partial<Pick<ToolActivity, "detail" | "approval">>,
    ) => void,
    canGrantSession: boolean,
    signal: AbortSignal,
  ): Promise<ApprovalOutcome | "allow"> {
    if (decision === "allow") return "allow";
    if (signal.aborted) return "expired";
    const request = this.#ports.approvals.request(this.#ports.runId, context);
    this.#ports.instrumentation.emit(
      "approval.requested",
      { toolName: call.name, operation: call.operation },
      { source: "extension.approvals" },
    );
    activity("awaiting-approval", {
      ...(context.change === undefined
        ? {}
        : { detail: changeDetail(context.change) }),
      approval: {
        id: request.id,
        canGrantSession,
        hasDiff: context.change !== undefined,
      },
    });
    const onAbort = () => this.#ports.approvals.expireRun(this.#ports.runId);
    signal.addEventListener("abort", onAbort, { once: true });
    let outcome: ApprovalOutcome;
    try {
      outcome = await request.outcome;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
    this.#ports.instrumentation.emit(
      "approval.decided",
      { toolName: call.name, operation: call.operation, decision: outcome },
      { source: "extension.approvals" },
    );
    if (outcome === "approve-session" && isGrantableOperation(call.operation)) {
      this.#ports.permissions.grants.add(call.operation);
      this.#ports.permissions.onGrantsChanged();
    }
    return outcome;
  }

  async #read(
    call: ValidatedToolCall,
    signal: AbortSignal,
  ): Promise<{ readonly content: string; readonly detail: string }> {
    const args = call.args;
    const workspace = this.#ports.workspace;
    switch (call.name) {
      case "read_file": {
        const result = await workspace.readFile(
          String(args["path"]),
          optionalNumber(args["startLine"]),
          optionalNumber(args["endLine"]),
        );
        return {
          content: result.content,
          detail: `${result.content.split(/\r?\n/u).length} lines`,
        };
      }
      case "list_directory": {
        const result = await workspace.listDirectory(
          optionalString(args["path"]) ?? ".",
        );
        return {
          content: result.content,
          detail: `${result.content.split("\n").length} entries`,
        };
      }
      case "search_text": {
        const result = await workspace.searchText(
          String(args["query"]),
          optionalString(args["path"]),
          signal,
        );
        const count =
          result.content === "No matches."
            ? 0
            : result.content.split("\n").length;
        return { content: result.content, detail: `${count} matches` };
      }
      case "get_diagnostics": {
        const path = optionalString(args["path"]);
        if (path !== undefined)
          await workspace.resolve(path, { forWrite: false });
        const content = await this.#ports.diagnostics(path);
        return { content, detail: "diagnostics read" };
      }
      case "search_scripts": {
        const scripts = this.#ports.scripts;
        if (scripts === undefined)
          throw new AgentToolError(
            "Publisher scripts are not available.",
            "unavailable",
          );
        const result = scripts.search(args);
        if (!result.ok) throw new AgentToolError(result.content, "invalid");
        return { content: result.content, detail: result.detail };
      }
      case "skill": {
        const skill = this.#ports.skill;
        if (skill === undefined)
          throw new AgentToolError("Skills are not available.", "unavailable");
        const id = optionalString(args["id"]);
        return {
          content: await skill(id, signal),
          detail: id === undefined ? "skills listed" : "guidance read",
        };
      }
      case "mcp_search_tools": {
        const mcp = this.#ports.mcp;
        if (mcp === undefined)
          throw new AgentToolError(
            "No MCP server is connected.",
            "unavailable",
          );
        const result = mcp.search(args);
        if (!result.ok) throw new AgentToolError(result.content, "invalid");
        return { content: result.content, detail: result.detail };
      }
      case "memory_recall": {
        const memory = this.#ports.memory;
        if (memory === undefined)
          throw new AgentToolError("Memory is turned off.", "unavailable");
        const scope = optionalString(args["scope"]);
        const result = await memory.recall(
          String(args["query"]),
          scope === "project" || scope === "user" ? scope : "all",
          signal,
        );
        if (!result.ok) throw new AgentToolError(result.content, "invalid");
        return { content: result.content, detail: result.detail };
      }
      case "knowledge_search": {
        const knowledge = this.#ports.knowledge;
        if (knowledge === undefined)
          throw new AgentToolError("Knowledge is turned off.", "unavailable");
        const scope = optionalString(args["scope"]);
        const result = await knowledge.search({
          query: String(args["query"]),
          scope: scope === "user" || scope === "project" ? scope : "both",
          type: optionalString(args["type"]),
          limit: optionalNumber(args["limit"]),
        });
        return { content: result.content, detail: result.detail };
      }
      case "knowledge_read": {
        const knowledge = this.#ports.knowledge;
        if (knowledge === undefined)
          throw new AgentToolError("Knowledge is turned off.", "unavailable");
        const result = await knowledge.read({
          scope: args["scope"] === "project" ? "project" : "user",
          path: String(args["path"]),
          maxBytes: optionalNumber(args["maxBytes"]),
        });
        return { content: result.content, detail: result.detail };
      }
      default:
        throw new AgentToolError("Unsupported read tool.", "unsupported");
    }
  }

  async #external(
    call: ValidatedToolCall,
    signal: AbortSignal,
  ): Promise<PortResult> {
    const args = call.args;
    if (call.name === "mcp_call_tool") {
      const mcp = this.#ports.mcp;
      if (mcp === undefined)
        throw new AgentToolError("No MCP server is connected.", "unavailable");
      return mcp.call(
        String(args["server"]),
        String(args["tool"]),
        (args["arguments"] ?? {}) as Record<string, unknown>,
        signal,
      );
    }
    if (call.name === "memory_remember") {
      const memory = this.#ports.memory;
      if (memory === undefined)
        throw new AgentToolError("Memory is turned off.", "unavailable");
      return memory.remember({
        content: String(args["content"]),
        scope: args["scope"] === "user" ? "user" : "project",
        category: String(args["category"]),
      });
    }
    if (call.name === "knowledge_save") {
      const knowledge = this.#ports.knowledge;
      if (knowledge === undefined)
        throw new AgentToolError("Knowledge is turned off.", "unavailable");
      return knowledge.save({
        scope: args["scope"] === "user" ? "user" : "project",
        path: String(args["path"]),
        content: String(args["content"]),
        expectedRevision: optionalString(args["expectedRevision"]),
        reason: optionalString(args["reason"]),
      });
    }
    throw new AgentToolError("Unsupported tool.", "unsupported");
  }

  async #stage(call: ValidatedToolCall): Promise<StagedChange> {
    const args = call.args;
    const workspace = this.#ports.workspace;
    switch (call.name) {
      case "create_file":
        return workspace.stageCreate(
          String(args["path"]),
          String(args["content"]),
        );
      case "edit_file":
        return workspace.stageEdit(
          String(args["path"]),
          String(args["oldText"]),
          String(args["newText"]),
        );
      case "delete_file":
        return workspace.stageDelete(String(args["path"]));
      default:
        throw new AgentToolError("Unsupported change tool.", "unsupported");
    }
  }

  #audit(
    call: ValidatedToolCall,
    decision: string,
    status: string,
    content: string,
    shell?: {
      readonly class: ShellClass;
      readonly exitCode: number | null;
      readonly timedOut: boolean;
    },
  ): void {
    this.#ports.audit({
      type: "tool.decision",
      runId: this.#ports.runId,
      callId: call.id.slice(0, 128),
      toolName: call.name,
      operation: call.operation,
      decision,
      status,
      // Stable, order-insensitive hashes so the Supervisor can count repeated
      // identical calls and their result sizes without storing any content.
      argsHash: fnv1a64(stableJson(call.args)),
      resultHash: fnv1a64(content),
      resultChars: content.length,
      // Content-free command classification; the command string is never kept.
      ...(shell === undefined
        ? {}
        : {
            shellClass: shell.class,
            ...(shell.exitCode === null
              ? {}
              : { shellExitCode: shell.exitCode }),
            shellTimedOut: shell.timedOut,
          }),
    });
  }
}

function isApproved(outcome: ApprovalOutcome | "allow"): boolean {
  return (
    outcome === "approve" ||
    outcome === "approve-session" ||
    outcome === "allow"
  );
}

const DECISION_RANK: Readonly<Record<PermissionDecision, number>> = {
  allow: 0,
  ask: 1,
  deny: 2,
};

/** The stricter of a decision and an optional override; never the more permissive one. */
export function stricterDecision(
  base: PermissionDecision,
  override: PermissionDecision | undefined,
): PermissionDecision {
  return override !== undefined && DECISION_RANK[override] > DECISION_RANK[base]
    ? override
    : base;
}

/** Catalog names for a call: the tool, plus `server/tool` for an MCP call. */
export function catalogNames(call: ValidatedToolCall): readonly string[] {
  return call.name === "mcp_call_tool"
    ? [call.name, `${String(call.args["server"])}/${String(call.args["tool"])}`]
    : [call.name];
}

function targetOf(call: ValidatedToolCall): string {
  const value =
    call.name === "run_command"
      ? call.args["command"]
      : call.name === "run_script"
        ? `${String(call.args["scriptId"])} ${JSON.stringify(call.args["arguments"] ?? {})}`
        : call.name === "search_scripts"
          ? call.args["query"]
          : call.name === "skill"
            ? (call.args["id"] ?? "list")
            : call.name === "mcp_call_tool"
              ? `${String(call.args["server"])}/${String(call.args["tool"])} ${JSON.stringify(call.args["arguments"] ?? {})}`
              : call.name === "mcp_search_tools" ||
                  call.name === "memory_recall"
                ? call.args["query"]
                : call.name === "memory_remember"
                  ? `${String(call.args["scope"])}: ${String(call.args["content"])}`
                  : (call.args["path"] ?? ".");
  return String(value).slice(0, MAX_TOOL_TARGET_CHARS);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function verb(change: StagedChange): string {
  return change.kind === "create"
    ? "Created"
    : change.kind === "delete"
      ? "Deleted"
      : "Edited";
}

function changeDetail(change: StagedChange): string {
  return `+${change.addedLines} âˆ’${change.removedLines} lines`;
}

function commandSummary(result: CommandResult): string {
  if (result.cancelled) return "Command cancelled.";
  if (result.timedOut) return "Command timed out and was stopped.";
  return `Exit code ${result.exitCode ?? "unknown"} after ${Math.round(result.durationMs / 100) / 10}s.`;
}
