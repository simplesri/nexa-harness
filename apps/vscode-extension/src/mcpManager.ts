import {
  McpClient,
  buildMcpNamespaces,
  describeUrl,
  searchMcpNamespaces,
  type McpCallResult,
  type McpNamespace,
  type McpToolDescriptor,
} from "@nexa-commons/sdk/mcp";
import type {
  EffectiveMcpServer,
  Instrumentation,
  McpServerState,
  McpServerStatus,
} from "@nexa-harness/runtime";
import type { McpToolPort, PortResult } from "./agentExecutor.js";
import type { Logger } from "./logging.js";

export const MCP_CONSENT_KEY = "nexa.mcp.consent.v1";
const MAX_RESULT_CHARS = 30_000;
const MAX_SEARCH_LIMIT = 10;

export interface McpClientHandle {
  start(): Promise<readonly McpToolDescriptor[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult>;
  dispose(): Promise<void>;
}

export type McpClientFactory = (
  server: EffectiveMcpServer,
  callTimeoutMs: number,
) => McpClientHandle;

/** Minimal Memento surface so tests need no VS Code. */
export interface ConsentStore {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

const defaultFactory: McpClientFactory = (server, callTimeoutMs) =>
  new McpClient({ transport: "http", url: server.endpoint, callTimeoutMs });

interface Connection {
  readonly endpoint: string;
  readonly client: McpClientHandle;
  state: "connecting" | "connected" | "failed";
  tools: readonly McpToolDescriptor[];
  message?: string;
}

/**
 * Owns MCP connections for enabled servers the user has consented to. Consent
 * is bound to the endpoint, so a publisher endpoint change asks again.
 */
export class McpManager {
  readonly #factory: McpClientFactory;
  readonly #consent: ConsentStore;
  readonly #logger: Logger;
  readonly #instrumentation: Instrumentation | undefined;
  readonly #onStatus: (servers: readonly McpServerStatus[]) => void;
  readonly #connections = new Map<string, Connection>();
  #servers: readonly EffectiveMcpServer[] = [];
  #callTimeoutMs = 120_000;
  #disposed = false;

  constructor(options: {
    readonly consent: ConsentStore;
    readonly logger: Logger;
    readonly onStatus: (servers: readonly McpServerStatus[]) => void;
    readonly instrumentation?: Instrumentation;
    readonly factory?: McpClientFactory;
  }) {
    this.#consent = options.consent;
    this.#logger = options.logger;
    this.#onStatus = options.onStatus;
    this.#instrumentation = options.instrumentation;
    this.#factory = options.factory ?? defaultFactory;
  }

  #consents(): Readonly<Record<string, string>> {
    const value = this.#consent.get<Record<string, string>>(MCP_CONSENT_KEY);
    return typeof value === "object" && value !== null ? value : {};
  }

  #consented(server: EffectiveMcpServer): boolean {
    return this.#consents()[server.id] === server.endpoint;
  }

  /** Applies the effective server list; safe to call on every configuration change. */
  reconcile(
    servers: readonly EffectiveMcpServer[],
    callTimeoutSeconds: number,
  ): void {
    if (this.#disposed) return;
    this.#servers = servers;
    this.#callTimeoutMs = callTimeoutSeconds * 1_000;
    const wanted = new Map(
      servers
        .filter((server) => server.enabled && this.#consented(server))
        .map((server) => [server.id, server]),
    );
    for (const [id, connection] of this.#connections) {
      const server = wanted.get(id);
      if (server === undefined || server.endpoint !== connection.endpoint)
        this.#close(id);
    }
    for (const server of wanted.values())
      if (!this.#connections.has(server.id)) this.#connect(server);
    this.#publish();
  }

  async setConsent(serverId: string, granted: boolean): Promise<void> {
    const server = this.#servers.find(({ id }) => id === serverId);
    if (server === undefined) return;
    const next = { ...this.#consents() };
    if (granted) next[serverId] = server.endpoint;
    else delete next[serverId];
    await this.#consent.update(MCP_CONSENT_KEY, next);
    this.#instrumentation?.emit(
      "mcp.consent.changed",
      { decision: granted ? "granted" : "revoked" },
      { source: "extension.mcp" },
    );
    this.reconcile(this.#servers, this.#callTimeoutMs / 1_000);
  }

  reconnect(serverId: string): void {
    this.#close(serverId);
    this.reconcile(this.#servers, this.#callTimeoutMs / 1_000);
  }

  statuses(): McpServerStatus[] {
    return this.#servers.map((server) => {
      const connection = this.#connections.get(server.id);
      const consented = this.#consented(server);
      const state: McpServerState = !server.enabled
        ? "disabled"
        : !consented
          ? "needs-consent"
          : (connection?.state ?? "connecting");
      return {
        id: server.id,
        name: server.name,
        origin: safeOrigin(server.endpoint),
        state,
        consented,
        toolCount:
          connection?.state === "connected" ? connection.tools.length : 0,
        ...(connection?.message === undefined
          ? {}
          : { message: connection.message }),
      };
    });
  }

  /** A port over currently connected servers, or undefined when none are connected. */
  port(): McpToolPort | undefined {
    const connected = [...this.#connections.values()].some(
      ({ state }) => state === "connected",
    );
    if (!connected) return undefined;
    return {
      search: (args) => this.#search(args),
      call: (serverId, toolName, args, signal) =>
        this.#call(serverId, toolName, args, signal),
    };
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    const ids = [...this.#connections.keys()];
    await Promise.all(ids.map((id) => this.#close(id)));
  }

  #connect(server: EffectiveMcpServer): void {
    const client = this.#factory(server, this.#callTimeoutMs);
    const connection: Connection = {
      endpoint: server.endpoint,
      client,
      state: "connecting",
      tools: [],
    };
    this.#connections.set(server.id, connection);
    const operation = this.#instrumentation?.start({
      family: "mcp.connection",
      source: "extension.mcp",
      name: "connect",
      payload: {},
    });
    client.start().then(
      (tools) => {
        if (this.#connections.get(server.id) !== connection) return;
        connection.state = "connected";
        connection.tools = tools;
        delete connection.message;
        operation?.complete({ count: tools.length });
        this.#logger.log("info", "mcp.connected", { count: tools.length });
        this.#publish();
      },
      () => {
        if (this.#connections.get(server.id) !== connection) return;
        connection.state = "failed";
        connection.message =
          "Could not connect. Check the endpoint and that the server is running, then reconnect.";
        operation?.fail("mcp.connect.failed");
        this.#logger.log("warn", "mcp.connect.failed", {
          reason: "handshake",
        });
        void client.dispose().catch(() => undefined);
        this.#publish();
      },
    );
  }

  #close(id: string): Promise<void> {
    const connection = this.#connections.get(id);
    if (connection === undefined) return Promise.resolve();
    this.#connections.delete(id);
    return connection.client.dispose().catch(() => undefined);
  }

  #publish(): void {
    if (!this.#disposed) this.#onStatus(this.statuses());
  }

  #namespaces(): readonly McpNamespace[] {
    const entries = [];
    for (const server of this.#servers) {
      const connection = this.#connections.get(server.id);
      if (connection?.state !== "connected") continue;
      for (const tool of connection.tools)
        entries.push({
          name: `mcp__${server.id}__${tool.name}`,
          server: server.id,
          tool: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        });
    }
    return buildMcpNamespaces(entries);
  }

  #search(args: Record<string, unknown>): PortResult {
    const query = typeof args["query"] === "string" ? args["query"] : "";
    const server =
      typeof args["server"] === "string" ? args["server"] : undefined;
    const limit =
      typeof args["limit"] === "number"
        ? Math.min(MAX_SEARCH_LIMIT, args["limit"])
        : 5;
    const result = searchMcpNamespaces(this.#namespaces(), {
      query,
      ...(server === undefined ? {} : { namespace: server }),
      limit,
    });
    if (result.matches.length === 0)
      return {
        ok: true,
        content: "No MCP tools matched. Try different words.",
        detail: "0 tools",
      };
    const content = result.matches
      .map(
        (match) =>
          `server: ${match.server}\ntool: ${match.name}\ndescription: ${match.description}\ninputSchema: ${JSON.stringify(match.inputSchema)}`,
      )
      .join("\n\n");
    return {
      ok: true,
      content: bounded(content),
      detail: `${result.matches.length} tools`,
    };
  }

  async #call(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<PortResult> {
    // Re-check live state: the server may have been disabled or consent revoked mid-turn.
    const server = this.#servers.find(({ id }) => id === serverId);
    const connection = this.#connections.get(serverId);
    if (
      server === undefined ||
      !server.enabled ||
      !this.#consented(server) ||
      connection?.state !== "connected" ||
      connection.endpoint !== server.endpoint
    )
      return {
        ok: false,
        content: `MCP server "${serverId.slice(0, 64)}" is not connected or is no longer enabled.`,
        detail: "server unavailable",
      };
    const tool = connection.tools.find(({ name }) => name === toolName);
    if (tool === undefined)
      return {
        ok: false,
        content: `Unknown tool "${toolName.slice(0, 128)}" on ${serverId}. Use mcp_search_tools first.`,
        detail: "unknown tool",
      };
    const invalid = validateArguments(tool.inputSchema, args);
    if (invalid !== undefined)
      return { ok: false, content: invalid, detail: "invalid arguments" };
    if (signal.aborted) throw signal.reason;
    const result = await raceAbort(
      connection.client.callTool(toolName, args),
      signal,
    );
    return {
      ok: !result.isError,
      content: bounded(result.text),
      detail: result.isError ? "tool reported an error" : "tool returned",
    };
  }
}

function safeOrigin(endpoint: string): string {
  try {
    return new URL(endpoint).origin;
  } catch {
    return describeUrl(endpoint).slice(0, 256);
  }
}

function bounded(text: string): string {
  return text.length <= MAX_RESULT_CHARS
    ? text
    : `${text.slice(0, MAX_RESULT_CHARS)}\n[truncated ${text.length - MAX_RESULT_CHARS} characters]`;
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

const JSON_TYPES: Readonly<Record<string, (value: unknown) => boolean>> = {
  string: (value) => typeof value === "string",
  number: (value) => typeof value === "number" && Number.isFinite(value),
  integer: (value) => typeof value === "number" && Number.isInteger(value),
  boolean: (value) => typeof value === "boolean",
  object: (value) =>
    typeof value === "object" && value !== null && !Array.isArray(value),
  array: (value) => Array.isArray(value),
  null: (value) => value === null,
};

/** Checks required properties and top-level types; the server validates the rest. */
export function validateArguments(
  schema: Record<string, unknown>,
  args: Record<string, unknown>,
): string | undefined {
  const required = Array.isArray(schema["required"])
    ? schema["required"].filter(
        (name): name is string => typeof name === "string",
      )
    : [];
  const missing = required.filter((name) => !Object.hasOwn(args, name));
  if (missing.length > 0)
    return `Missing required arguments: ${missing.slice(0, 10).join(", ")}.`;
  const properties =
    typeof schema["properties"] === "object" && schema["properties"] !== null
      ? (schema["properties"] as Record<string, unknown>)
      : {};
  for (const [name, value] of Object.entries(args)) {
    const property = properties[name];
    if (typeof property !== "object" || property === null) {
      if (schema["additionalProperties"] === false)
        return `Unknown argument "${name.slice(0, 64)}".`;
      continue;
    }
    const declared = (property as Record<string, unknown>)["type"];
    const types = (Array.isArray(declared) ? declared : [declared]).filter(
      (type): type is string => typeof type === "string",
    );
    if (types.length === 0) continue;
    if (!types.some((type) => JSON_TYPES[type]?.(value) ?? true))
      return `Argument "${name.slice(0, 64)}" must be ${types.join(" or ")}.`;
  }
  return undefined;
}
