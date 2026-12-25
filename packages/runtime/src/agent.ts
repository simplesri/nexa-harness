import { z } from "zod";
import type {
  ModelChunk,
  ToolCall,
  ToolCallingConversation,
  ToolSpec,
} from "./chat.js";
import type { BudgetResource, ResourceGovernor } from "./budget.js";
import { boundContent, RepeatCallTracker } from "./contextEditing.js";
import { DEFAULT_AGENT_STEPS } from "./harnessSettings.js";
import type { ToolOperation } from "./permissions.js";

/** @deprecated This is the fallback, not the configured step limit. */
export const MAX_AGENT_STEPS = DEFAULT_AGENT_STEPS;

/** Characters of one tool result kept from its start before the middle is elided. */
export const DEFAULT_TOOL_RESULT_HEAD_CHARS = 16_000;
/** Characters of one tool result kept from its end before the middle is elided. */
export const DEFAULT_TOOL_RESULT_TAIL_CHARS = 4_000;
/** @deprecated Total of the default head+tail; kept for the size it described. */
export const MAX_TOOL_RESULT_CHARS =
  DEFAULT_TOOL_RESULT_HEAD_CHARS + DEFAULT_TOOL_RESULT_TAIL_CHARS;

/** Read tools whose identical repeated result is safe to short-circuit. */
const READ_TOOL_NAMES: ReadonlySet<AgentToolName> = new Set([
  "read_file",
  "search_text",
  "list_directory",
  "get_diagnostics",
]);

/** Operations that change the project; a successful one is forward progress. */
const EDIT_OPERATIONS: ReadonlySet<ToolOperation> = new Set([
  "create",
  "modify",
  "delete",
]);

/** A note injected when a turn has run many steps without changing a file. */
function noEditNudge(steps: number): string {
  return `[Harness note] ${steps} steps into this turn and no file has been changed. Stop gathering context: if you know the change, make it now with edit_file (or create_file for a new file). If something genuinely blocks you, reply to the user with what you found and the one question you need answered.`;
}

const confirm = z
  .boolean()
  .optional()
  .describe(
    "Set true to ask the user before this action even when they already allowed it.",
  );

const relativePath = z
  .string()
  .min(1)
  .max(1_024)
  .describe("Path relative to the project root, using forward slashes.");

export const AGENT_TOOL_SCHEMAS = {
  read_file: z.object({
    path: relativePath,
    startLine: z.number().int().min(1).optional(),
    endLine: z.number().int().min(1).optional(),
  }),
  list_directory: z.object({
    path: relativePath.optional(),
  }),
  search_text: z.object({
    query: z.string().min(1).max(256).describe("Literal text to find."),
    path: relativePath.optional(),
  }),
  get_diagnostics: z.object({
    path: relativePath.optional(),
  }),
  skill: z.object({
    id: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,63}$/u)
      .optional()
      .describe(
        "Omit to list enabled skills; provide a listed ID to load its guidance.",
      ),
  }),
  create_file: z.object({
    path: relativePath,
    content: z.string().max(1_000_000),
    confirm,
  }),
  edit_file: z.object({
    path: relativePath,
    oldText: z
      .string()
      .min(1)
      .describe("Exact existing text; it must occur exactly once."),
    newText: z.string(),
    confirm,
  }),
  delete_file: z.object({ path: relativePath, confirm }),
  run_command: z.object({
    command: z.string().min(1).max(2_000),
    confirm,
  }),
  search_scripts: z.object({
    query: z.string().min(1).max(256).describe("What the script should do."),
    category: z.string().min(1).max(64).optional(),
    limit: z.number().int().min(1).max(5).optional(),
  }),
  mcp_search_tools: z.object({
    query: z.string().min(1).max(256).describe("What the tool should do."),
    server: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe("Limit the search to one MCP server ID."),
    limit: z.number().int().min(1).max(10).optional(),
  }),
  mcp_call_tool: z.object({
    server: z
      .string()
      .min(1)
      .max(64)
      .describe("Server ID from mcp_search_tools."),
    tool: z
      .string()
      .min(1)
      .max(128)
      .describe("Tool name from mcp_search_tools."),
    arguments: z
      .record(z.string().max(128), z.unknown())
      .describe("Arguments matching the tool input schema."),
    confirm,
  }),
  memory_recall: z.object({
    query: z.string().min(1).max(512).describe("What to look up."),
    scope: z.enum(["project", "user", "all"]).optional(),
  }),
  memory_remember: z.object({
    content: z
      .string()
      .min(1)
      .max(2_000)
      .describe("A durable fact; never secrets or credentials."),
    scope: z.enum(["project", "user"]),
    category: z.enum([
      "preference",
      "architecture-decision",
      "constraint",
      "convention",
      "troubleshooting-lesson",
    ]),
    confirm,
  }),
  knowledge_search: z.object({
    query: z
      .string()
      .min(1)
      .max(256)
      .describe("Keywords describing the knowledge to find."),
    scope: z
      .enum(["user", "project", "both"])
      .optional()
      .describe("Where to look: the active project, user knowledge, or both."),
    type: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe(
        "Optional OKF concept type filter, such as 'Domain Knowledge'.",
      ),
    limit: z.number().int().min(1).max(50).optional(),
  }),
  knowledge_read: z.object({
    scope: z.enum(["user", "project"]).describe("Knowledge scope of the file."),
    path: z
      .string()
      .min(1)
      .max(1_024)
      .describe("Relative Markdown path returned by knowledge_search."),
    maxBytes: z.number().int().min(1).max(262_144).optional(),
  }),
  knowledge_save: z.object({
    scope: z.enum(["user", "project"]).describe("Knowledge scope to write to."),
    path: z
      .string()
      .min(1)
      .max(1_024)
      .describe("Relative Markdown filename, for example 'file-upload.md'."),
    content: z
      .string()
      .min(1)
      .max(200_000)
      .describe(
        "Complete Markdown file with OKF frontmatter including a non-empty type.",
      ),
    expectedRevision: z
      .string()
      .max(128)
      .optional()
      .describe("Revision returned by knowledge_read; required when updating."),
    reason: z
      .string()
      .max(200)
      .optional()
      .describe("Short note on why this knowledge is being saved."),
    confirm,
  }),
  run_script: z.object({
    scriptId: z
      .string()
      .min(1)
      .max(80)
      .describe("ID returned by search_scripts."),
    arguments: z
      .record(
        z.string().max(64),
        z.union([z.string().max(4_096), z.number(), z.boolean()]),
      )
      .describe("Arguments matching the script's parameter schema."),
    confirm,
  }),
} as const;

export type AgentToolName = keyof typeof AGENT_TOOL_SCHEMAS;
export type AgentToolArgs<Name extends AgentToolName> = z.infer<
  (typeof AGENT_TOOL_SCHEMAS)[Name]
>;

export interface AgentToolDefinition extends ToolSpec {
  readonly name: AgentToolName;
  readonly operation: ToolOperation;
}

const DESCRIPTIONS: Readonly<
  Record<AgentToolName, { operation: ToolOperation; description: string }>
> = {
  read_file: {
    operation: "read",
    description:
      "Read a UTF-8 text file in the project, optionally limited to a 1-based line range. Use a line range for large files.",
  },
  list_directory: {
    operation: "read",
    description: "List the immediate entries of one project directory.",
  },
  search_text: {
    operation: "read",
    description:
      "Search project source files for a literal string and return matching lines with paths and line numbers. Dependency and build folders are skipped; pass a subfolder as path to narrow results.",
  },
  get_diagnostics: {
    operation: "read",
    description:
      "Return current IDE diagnostics (errors and warnings), optionally for one file.",
  },
  skill: {
    operation: "read",
    description:
      "List enabled skills with their short descriptions, or read one skill's guidance on demand. This tool does not run scripts.",
  },
  create_file: {
    operation: "create",
    description:
      "Create a new file. Fails if the file already exists. May require user approval depending on the permission preset.",
  },
  edit_file: {
    operation: "modify",
    description:
      "Replace one exact, unique occurrence of oldText with newText in an existing file. May require user approval depending on the permission preset.",
  },
  delete_file: {
    operation: "delete",
    description:
      "Delete an existing file. May require user approval depending on the permission preset.",
  },
  run_command: {
    operation: "terminal",
    description:
      "Run a shell command in the project root and return its bounded output. May require user approval depending on the permission preset. Not sandboxed: unlike read_file/list_directory/search_text it can also reach files and folders outside the project root, so use it (with approval) when the target is not inside the project.",
  },
  search_scripts: {
    operation: "read",
    description:
      "Find verified publisher scripts for a task. Returns script IDs, descriptions and parameter schemas.",
  },
  mcp_search_tools: {
    operation: "read",
    description:
      "Search tools offered by enabled, consented MCP servers. Returns server IDs, tool names, descriptions and input schemas.",
  },
  mcp_call_tool: {
    operation: "mcp",
    description:
      "Call a tool on an enabled, consented MCP server. Arguments are sent to that server. May require user approval depending on the permission preset.",
  },
  memory_recall: {
    operation: "read",
    description:
      "Search saved project and user memories. Results cite each memory ID, scope, source and date; treat them as possibly outdated.",
  },
  memory_remember: {
    operation: "memory",
    description:
      "Save a durable fact the user would want remembered in later chats. Never store secrets. May require user approval depending on the permission preset.",
  },
  knowledge_search: {
    operation: "read",
    description:
      "Search persistent Markdown knowledge for the user and active project. Returns matching files with scope, path, title, description, matched fields and a bounded snippet. Use it before reading or saving.",
  },
  knowledge_read: {
    operation: "read",
    description:
      "Read one knowledge file by scope and relative path. Returns the Markdown content with its revision; pass that revision as expectedRevision to update it.",
  },
  knowledge_save: {
    operation: "create",
    description:
      "Create or update persistent Markdown knowledge with OKF frontmatter. Creating needs a non-empty type; updating requires the current revision from knowledge_read. May require user approval depending on the permission preset.",
  },
  run_script: {
    operation: "script",
    description:
      "Run a verified publisher script found with search_scripts. Path arguments are project-relative files the script may read. May require user approval depending on the permission preset.",
  },
};

/** Tools offered only when a verified publisher script release is available. */
export const SCRIPT_TOOL_NAMES: ReadonlySet<AgentToolName> = new Set([
  "search_scripts",
  "run_script",
]);

function definition(name: AgentToolName): AgentToolDefinition {
  return {
    name,
    operation: DESCRIPTIONS[name].operation,
    description: DESCRIPTIONS[name].description,
    schema: AGENT_TOOL_SCHEMAS[name],
  };
}

const ALL_TOOL_NAMES = Object.keys(AGENT_TOOL_SCHEMAS) as AgentToolName[];

/** Tools offered only when at least one MCP server is enabled and consented. */
export const MCP_TOOL_NAMES: ReadonlySet<AgentToolName> = new Set([
  "mcp_search_tools",
  "mcp_call_tool",
]);

/** Tools offered only when the user has turned memory on. */
export const MEMORY_TOOL_NAMES: ReadonlySet<AgentToolName> = new Set([
  "memory_recall",
  "memory_remember",
]);

/** Tools offered only when OKF knowledge is enabled. */
export const KNOWLEDGE_TOOL_NAMES: ReadonlySet<AgentToolName> = new Set([
  "knowledge_search",
  "knowledge_read",
  "knowledge_save",
]);

function optionalGroup(
  name: AgentToolName,
): "skills" | "scripts" | "mcp" | "memory" | "knowledge" | undefined {
  if (name === "skill") return "skills";
  if (SCRIPT_TOOL_NAMES.has(name)) return "scripts";
  if (MCP_TOOL_NAMES.has(name)) return "mcp";
  if (MEMORY_TOOL_NAMES.has(name)) return "memory";
  if (KNOWLEDGE_TOOL_NAMES.has(name)) return "knowledge";
  return undefined;
}

/** Workspace tools; optional groups are added by {@link agentToolDefinitions}. */
export const AGENT_TOOLS: readonly AgentToolDefinition[] =
  ALL_TOOL_NAMES.filter((name) => optionalGroup(name) === undefined).map(
    definition,
  );

export function agentToolDefinitions(options: {
  readonly scripts: boolean;
  readonly skills?: boolean;
  readonly mcp?: boolean;
  readonly memory?: boolean;
  readonly knowledge?: boolean;
}): readonly AgentToolDefinition[] {
  return ALL_TOOL_NAMES.filter((name) => {
    const group = optionalGroup(name);
    return group === undefined || options[group] === true;
  }).map(definition);
}

export function isAgentToolName(name: string): name is AgentToolName {
  return Object.hasOwn(AGENT_TOOL_SCHEMAS, name);
}

export type AgentToolStatus = "succeeded" | "failed" | "rejected" | "denied";

export interface AgentToolOutcome {
  readonly status: AgentToolStatus;
  /** Text returned to the model; never logged. */
  readonly content: string;
}

export interface ValidatedToolCall {
  readonly id: string;
  readonly name: AgentToolName;
  readonly operation: ToolOperation;
  readonly args: Record<string, unknown>;
}

export interface AgentToolExecutor {
  execute(
    call: ValidatedToolCall,
    signal: AbortSignal,
  ): Promise<AgentToolOutcome>;
}

export interface AgentLoopOptions {
  readonly executor: AgentToolExecutor;
  readonly signal: AbortSignal;
  readonly maxSteps?: number;
  /** Charged for tool calls and provider-reported tokens; the loop stops when exhausted. */
  readonly governor?: ResourceGovernor;
  readonly onChunk?: (chunk: ModelChunk) => void;
  readonly onInvalidCall?: (call: ToolCall, reason: string) => void;
  /** Called once per model request with sizes and usage only, never content. */
  readonly onStep?: (record: AgentStepRecord) => void;
  /**
   * Head+tail characters kept from one tool result; the middle is elided.
   * Defaults to {@link DEFAULT_TOOL_RESULT_HEAD_CHARS} / {@link DEFAULT_TOOL_RESULT_TAIL_CHARS}.
   */
  readonly resultLimit?: { readonly headChars: number; readonly tailChars: number };
  /**
   * Identical repeated reads beyond this count are replaced by a short
   * "unchanged" note instead of re-sending the full result. `0` disables the
   * short-circuit. Defaults to `1` (the second identical read is collapsed).
   */
  readonly repeatReadLimit?: number;
  /**
   * Steps without a successful file change before a `[Harness note]` nudges the
   * model to commit or report. `0` disables the nudge. Defaults to `8`.
   */
  readonly nudgeAfterSteps?: number;
  /**
   * Steps between repeated nudges while there is still no file change. Defaults to `6`.
   */
  readonly renudgeEvery?: number;
  /**
   * Consecutive steps with no forward progress (no successful non-repeat call)
   * before the loop stops early with its partial findings. `0` disables the
   * stop. Defaults to `3`, so a stuck read loop stops within four model requests.
   */
  readonly maxNoProgressSteps?: number;
}

export interface AgentStepRecord {
  readonly step: number;
  /** Model request plus its tool batch. */
  readonly durationMs: number;
  readonly toolCalls: number;
  /** Characters of tool results added to the conversation by this step. */
  readonly resultChars: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cachedInputTokens?: number;
  readonly reasoningTokens?: number;
  readonly elidedResults: number;
}

export interface AgentLoopUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  /** Largest provider-reported input of a single model step. */
  readonly peakStepInputTokens: number;
  readonly elidedResults: number;
  /** Repeated identical reads collapsed to an "unchanged" note this turn. */
  readonly repeatedReads: number;
}

export interface AgentLoopResult {
  readonly text: string;
  readonly steps: number;
  readonly toolCalls: number;
  readonly stopReason: "completed" | "max-steps" | "budget" | "no-progress";
  readonly budgetResource?: BudgetResource;
  readonly usage: AgentLoopUsage;
}

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException("The operation was aborted.", "AbortError");
  }
}

function bounded(
  content: string,
  limit: { readonly headChars: number; readonly tailChars: number },
): string {
  return boundContent(content, limit).text;
}

/** A short, honest note replacing a repeated identical read result. */
function repeatedReadNote(name: string, args: unknown): string {
  const record = (args ?? {}) as Record<string, unknown>;
  const target = record["path"] ?? record["query"] ?? record["pattern"];
  return typeof target === "string"
    ? `${name} returned the same result as an earlier identical call this turn on "${String(target).slice(0, 200)}"; that result is still in context.`
    : `${name} returned the same result as an earlier identical call this turn; that result is still in context.`;
}

/** Runs model steps and sequential tool calls until the model answers without tools. */
export async function runAgentLoop(
  conversation: ToolCallingConversation,
  options: AgentLoopOptions,
): Promise<AgentLoopResult> {
  const maxSteps = options.maxSteps ?? DEFAULT_AGENT_STEPS;
  const resultLimit = options.resultLimit ?? {
    headChars: DEFAULT_TOOL_RESULT_HEAD_CHARS,
    tailChars: DEFAULT_TOOL_RESULT_TAIL_CHARS,
  };
  const repeatReadLimit = options.repeatReadLimit ?? 1;
  const nudgeAfterSteps = options.nudgeAfterSteps ?? 8;
  const renudgeEvery = options.renudgeEvery ?? 6;
  const maxNoProgressSteps = options.maxNoProgressSteps ?? 3;
  const reads = new RepeatCallTracker();
  const parts: string[] = [];
  let toolCalls = 0;
  let repeatedReads = 0;
  let edits = 0;
  let lastNudgeStep = 0;
  let noProgressSteps = 0;
  const governor = options.governor;
  const totals = {
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    peakStepInputTokens: 0,
  };
  const usage = (): AgentLoopUsage => ({
    ...totals,
    elidedResults: conversation.elidedResults?.() ?? 0,
    repeatedReads,
  });
  const stopForBudget = (
    step: number,
    resource: BudgetResource,
  ): AgentLoopResult => ({
    text: parts.join("\n\n"),
    steps: step,
    toolCalls,
    stopReason: "budget",
    budgetResource: resource,
    usage: usage(),
  });
  for (let step = 1; step <= maxSteps; step += 1) {
    abortIfNeeded(options.signal);
    const exhausted = governor?.exhausted();
    if (exhausted !== undefined) return stopForBudget(step - 1, exhausted);
    // No-edit nudge: inject a note before the next model request once the turn
    // has run long enough without changing a file.
    if (
      edits === 0 &&
      step > 1 &&
      nudgeAfterSteps > 0 &&
      step >= nudgeAfterSteps &&
      (lastNudgeStep === 0 || step - lastNudgeStep >= renudgeEvery)
    ) {
      lastNudgeStep = step;
      conversation.addUserMessage?.(noEditNudge(step - 1));
    }
    let stepText = "";
    let reportedUsage = false;
    const stepStartedAt = Date.now();
    const stepUsage: {
      inputTokens?: number;
      outputTokens?: number;
      cachedInputTokens?: number;
      reasoningTokens?: number;
    } = {};
    let resultChars = 0;
    let stepCalls = 0;
    const reportStep = (): void => {
      options.onStep?.({
        step,
        durationMs: Date.now() - stepStartedAt,
        toolCalls: stepCalls,
        resultChars,
        ...stepUsage,
        elidedResults: conversation.elidedResults?.() ?? 0,
      });
    };
    const iterator = conversation.step({ signal: options.signal });
    let next = await iterator.next();
    while (next.done !== true) {
      const chunk = next.value;
      if (chunk.usage !== undefined) {
        reportedUsage = true;
        const input = chunk.usage.inputTokens ?? 0;
        totals.inputTokens += input;
        totals.outputTokens += chunk.usage.outputTokens ?? 0;
        totals.cachedInputTokens += chunk.usage.cachedInputTokens ?? 0;
        totals.peakStepInputTokens = Math.max(
          totals.peakStepInputTokens,
          input,
        );
        governor?.recordTokens(input + (chunk.usage.outputTokens ?? 0));
        for (const key of [
          "inputTokens",
          "outputTokens",
          "cachedInputTokens",
        ] as const) {
          const value = chunk.usage[key];
          if (value !== undefined)
            stepUsage[key] = (stepUsage[key] ?? 0) + value;
        }
      }
      if (chunk.text !== undefined) {
        const prefix =
          stepText.length === 0 && parts.length > 0 && chunk.text.length > 0
            ? "\n\n"
            : "";
        stepText += chunk.text;
        options.onChunk?.({ ...chunk, text: prefix + chunk.text });
      } else {
        options.onChunk?.(chunk);
      }
      next = await iterator.next();
    }
    if (!reportedUsage) governor?.recordTokens(undefined);
    if (stepText.length > 0) parts.push(stepText);
    const calls = next.value;
    if (calls.length === 0) {
      reportStep();
      return {
        text: parts.join("\n\n"),
        steps: step,
        toolCalls,
        stopReason: "completed",
        usage: usage(),
      };
    }
    const results = [];
    let stepProgress = 0;
    for (const call of calls) {
      abortIfNeeded(options.signal);
      const reservation = governor?.reserveToolCall();
      if (reservation?.ok === false) {
        reportStep();
        return stopForBudget(step, reservation.resource);
      }
      toolCalls += 1;
      stepCalls += 1;
      try {
        const { content: raw, status } = await executeCall(call, options);
        const operation = isAgentToolName(call.name)
          ? DESCRIPTIONS[call.name].operation
          : undefined;
        let content = raw;
        const isRepeat =
          repeatReadLimit > 0 &&
          isAgentToolName(call.name) &&
          READ_TOOL_NAMES.has(call.name) &&
          reads.note(call.name, call.args, raw).count > repeatReadLimit;
        if (isRepeat) {
          // A repeated identical read: keep the earlier result in context and
          // send a short note instead of re-sending the (unchanged) content.
          content = repeatedReadNote(call.name, call.args);
          repeatedReads += 1;
        } else {
          content = bounded(raw, resultLimit);
          if (status === "succeeded") {
            // A successful, non-repeat call is forward progress: a new read, a
            // successful command, or an edit.
            stepProgress += 1;
            if (operation !== undefined && EDIT_OPERATIONS.has(operation))
              edits += 1;
          }
        }
        resultChars += content.length;
        results.push({ callId: call.id, content });
      } finally {
        if (reservation?.ok === true) reservation.lease.release();
      }
    }
    conversation.addToolResults(results);
    reportStep();
    // No-progress stop: when a turn makes no forward progress for several steps
    // in a row (a stuck read loop), stop early with partial findings instead of
    // running to the step cap.
    noProgressSteps = stepProgress > 0 ? 0 : noProgressSteps + 1;
    if (maxNoProgressSteps > 0 && noProgressSteps >= maxNoProgressSteps) {
      return {
        text: parts.join("\n\n"),
        steps: step,
        toolCalls,
        stopReason: "no-progress",
        usage: usage(),
      };
    }
  }
  return {
    text: parts.join("\n\n"),
    steps: maxSteps,
    toolCalls,
    stopReason: "max-steps",
    usage: usage(),
  };
}

async function executeCall(
  call: ToolCall,
  options: AgentLoopOptions,
): Promise<{ readonly content: string; readonly status: AgentToolStatus }> {
  if (!isAgentToolName(call.name)) {
    options.onInvalidCall?.(call, "unknown-tool");
    return {
      content: `Error: unknown tool "${call.name.slice(0, 64)}".`,
      status: "failed",
    };
  }
  const parsed = AGENT_TOOL_SCHEMAS[call.name].safeParse(call.args);
  if (!parsed.success) {
    options.onInvalidCall?.(call, "invalid-arguments");
    return {
      content: `Error: invalid arguments for ${call.name}: ${parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "input"} ${issue.message}`)
        .join("; ")}`,
      status: "failed",
    };
  }
  const outcome = await options.executor.execute(
    {
      id: call.id,
      name: call.name,
      operation: DESCRIPTIONS[call.name].operation,
      args: parsed.data as Record<string, unknown>,
    },
    options.signal,
  );
  switch (outcome.status) {
    case "succeeded":
      return { content: outcome.content, status: "succeeded" };
    case "rejected":
      return {
        content: `The user rejected this ${call.name} call. ${outcome.content}`.trim(),
        status: "rejected",
      };
    case "denied":
      return {
        content: `Permission denied for ${call.name}. ${outcome.content}`.trim(),
        status: "denied",
      };
    case "failed":
      return { content: `Error: ${outcome.content}`, status: "failed" };
  }
}
