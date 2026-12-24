import {
  FileMemoryProvider,
  looksLikeSecret,
  purgeExpiredMemory,
  rankRecords,
  type MemoryCategory,
  type MemoryProvider,
  type MemoryRecord,
} from "@nexa-commons/sdk/memory";
import {
  MAX_MEMORY_CONTENT_CHARS,
  MAX_MEMORY_VIEW_RECORDS,
  MEMORY_CATEGORIES,
  type MemoryRecordView,
  type MemoryScope,
} from "@nexa-harness/runtime";
import type { MemoryToolPort, PortResult } from "./agentExecutor.js";
import type { Logger } from "./logging.js";

/** Token budget for recalled memory text across every scope in one recall. */
const RECALL_CONTEXT_TOKENS = 2_000;
/** The project provider is rooted per project, so one fixed partition suffices. */
const PROJECT_SCOPE_ID = "workspace";

/** Rejects content that looks like a credential; shared with NexaCommons. */
export { looksLikeSecret };

export interface MemoryServiceOptions {
  /** `<project>\.nexa\data\memory`; absent with no trusted project. */
  readonly projectRoot: string | undefined;
  /** Under the extension's global storage. */
  readonly userRoot: string;
  readonly logger: Logger;
  readonly now?: () => number;
  readonly createProvider?: (root: string) => MemoryProvider;
}

/**
 * Local project and user memory. Records stay on this machine; nothing is sent
 * anywhere except recalled text the model receives during a turn the user runs.
 */
export class MemoryService {
  readonly #providers = new Map<MemoryScope, MemoryProvider>();
  readonly #logger: Logger;
  readonly #now: () => number;
  #ready: Promise<void> | undefined;
  #retentionDays = 180;

  constructor(options: MemoryServiceOptions) {
    const create =
      options.createProvider ??
      ((root: string) =>
        new FileMemoryProvider(root, {
          onError: () =>
            options.logger.log("warn", "memory.write.failed", {
              reason: "provider",
            }),
        }));
    this.#logger = options.logger;
    this.#now = options.now ?? Date.now;
    this.#providers.set("user", create(options.userRoot));
    if (options.projectRoot !== undefined)
      this.#providers.set("project", create(options.projectRoot));
  }

  get hasProjectScope(): boolean {
    return this.#providers.has("project");
  }

  setRetentionDays(days: number): void {
    this.#retentionDays = days;
  }

  #init(): Promise<void> {
    this.#ready ??= Promise.all(
      [...this.#providers.values()].map((provider) => provider.init()),
    ).then(() => undefined);
    return this.#ready;
  }

  #scopeId(scope: MemoryScope): string | undefined {
    return scope === "project" ? PROJECT_SCOPE_ID : undefined;
  }

  #provider(scope: MemoryScope): MemoryProvider {
    const provider = this.#providers.get(scope);
    if (provider === undefined)
      throw new Error("Project memory needs a trusted project folder.");
    return provider;
  }

  /** Deletes unpinned records older than the retention period. */
  async purgeExpired(): Promise<number> {
    await this.#init();
    let removed = 0;
    for (const [scope, provider] of this.#providers) {
      const scopeId = this.#scopeId(scope);
      removed += await purgeExpiredMemory(provider, scope, {
        retentionDays: this.#retentionDays,
        now: this.#now(),
        ...(scopeId === undefined ? {} : { scopeId }),
      });
    }
    if (removed > 0)
      this.#logger.log("info", "memory.retention.purged", { count: removed });
    return removed;
  }

  async list(): Promise<{
    readonly records: MemoryRecordView[];
    readonly truncated: boolean;
  }> {
    await this.purgeExpired();
    const records: MemoryRecordView[] = [];
    for (const [scope, provider] of this.#providers)
      for (const record of await provider.list(scope, this.#scopeId(scope)))
        records.push(view(record));
    records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return {
      records: records.slice(0, MAX_MEMORY_VIEW_RECORDS),
      truncated: records.length > MAX_MEMORY_VIEW_RECORDS,
    };
  }

  async remember(input: {
    readonly content: string;
    readonly scope: MemoryScope;
    readonly category: string;
    readonly source?: string;
  }): Promise<MemoryRecordView> {
    await this.#init();
    const content = input.content.trim().slice(0, MAX_MEMORY_CONTENT_CHARS);
    if (content.length === 0) throw new Error("Memory content is empty.");
    if (looksLikeSecret(content))
      throw new Error("This looks like a secret, so it was not saved.");
    const category = (MEMORY_CATEGORIES as readonly string[]).includes(
      input.category,
    )
      ? (input.category as MemoryCategory)
      : "convention";
    const provider = this.#provider(input.scope);
    const scopeId = this.#scopeId(input.scope);
    const record = await provider.upsert({
      scope: input.scope,
      ...(scopeId === undefined ? {} : { scopeId }),
      content,
      category,
      source: input.source ?? "agent",
    });
    await provider.flush();
    return view(record);
  }

  async update(id: string, content: string, pinned: boolean): Promise<void> {
    await this.#init();
    const trimmed = content.trim().slice(0, MAX_MEMORY_CONTENT_CHARS);
    if (looksLikeSecret(trimmed))
      throw new Error("This looks like a secret, so it was not saved.");
    const found = await this.#find(id);
    if (found === undefined) throw new Error("That memory no longer exists.");
    const scopeId = this.#scopeId(found.record.scope);
    await found.provider.upsert({
      id,
      scope: found.record.scope,
      ...(scopeId === undefined ? {} : { scopeId }),
      content: trimmed,
      pinned,
      source: "user",
    });
    await found.provider.flush();
  }

  async delete(id: string): Promise<boolean> {
    await this.#init();
    const found = await this.#find(id);
    if (found === undefined) return false;
    const deleted = await found.provider.delete(id);
    await found.provider.flush();
    return deleted;
  }

  async clear(scope: MemoryScope): Promise<number> {
    await this.#init();
    const provider = this.#providers.get(scope);
    if (provider === undefined) return 0;
    const removed = await provider.clear(scope, this.#scopeId(scope));
    await provider.flush();
    return removed;
  }

  async recall(
    query: string,
    scope: MemoryScope | "all",
    maxResults: number,
  ): Promise<readonly MemoryRecord[]> {
    await this.purgeExpired();
    const budget = { maxResults, maxContextTokens: RECALL_CONTEXT_TOKENS };
    const candidates: MemoryRecord[] = [];
    for (const [providerScope, provider] of this.#providers) {
      if (scope !== "all" && scope !== providerScope) continue;
      const found = await provider.search(
        query,
        providerScope,
        this.#scopeId(providerScope),
        budget,
      );
      candidates.push(...found.records);
    }
    // Each provider ranks only its own scope; rank the union so one scope
    // cannot crowd out a better match from the other, under one shared budget.
    return rankRecords(query, candidates, budget).records;
  }

  /** The agent-facing port; recall results cite each record. */
  port(maxResults: () => number): MemoryToolPort {
    return {
      recall: async (query, scope): Promise<PortResult> => {
        const records = await this.recall(query, scope, maxResults());
        if (records.length === 0)
          return {
            ok: true,
            content: "No saved memories matched.",
            detail: "0 memories",
          };
        return {
          ok: true,
          content: records
            .map(
              (record) =>
                `[memory ${record.id} | ${record.scope} | ${record.category} | source ${record.source} | updated ${record.updatedAt.slice(0, 10)}]\n${record.content}`,
            )
            .join("\n\n"),
          detail: `${records.length} memories`,
        };
      },
      remember: async (input): Promise<PortResult> => {
        try {
          const record = await this.remember(input);
          return {
            ok: true,
            content: `Saved memory ${record.id} (${record.scope}).`,
            detail: `${record.scope} memory saved`,
          };
        } catch (error) {
          return {
            ok: false,
            content:
              error instanceof Error ? error.message : "Memory was not saved.",
            detail: "not saved",
          };
        }
      },
    };
  }

  async dispose(): Promise<void> {
    await Promise.all(
      [...this.#providers.values()].map((provider) =>
        provider.dispose().catch(() => undefined),
      ),
    );
  }

  async #find(
    id: string,
  ): Promise<
    | { readonly provider: MemoryProvider; readonly record: MemoryRecord }
    | undefined
  > {
    for (const [scope, provider] of this.#providers)
      for (const record of await provider.list(scope, this.#scopeId(scope)))
        if (record.id === id) return { provider, record };
    return undefined;
  }
}

function view(record: MemoryRecord): MemoryRecordView {
  return {
    id: record.id.slice(0, 128),
    scope: record.scope,
    category: record.category,
    content: record.content.slice(0, MAX_MEMORY_CONTENT_CHARS),
    pinned: record.pinned,
    source: record.source.slice(0, 128),
    createdAt: record.createdAt.slice(0, 64),
    updatedAt: record.updatedAt.slice(0, 64),
  };
}
