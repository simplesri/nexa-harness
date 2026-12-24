import {
  FileMemoryProvider,
  looksLikeSecret,
  MEMORY_FILE_VERSION,
  purgeExpiredMemory,
  rankRecords,
  sanitizeMemoryRecords,
  type MemoryCategory,
  type MemoryFileEnvelope,
  type MemoryImportResult,
  type MemoryProvider,
  type MemoryRecord,
  type MemorySnapshot,
} from "@nexa-commons/sdk/memory";
import type { BootstrapCandidate } from "@nexa-commons/sdk/memory/bootstrap";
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
/** Source and origin of facts written by Project Memory Bootstrap. */
export const BOOTSTRAP_ORIGIN = "bootstrap";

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

  /** Project memory records, so a bootstrap run can skip facts already saved. */
  async projectRecords(): Promise<readonly MemoryRecord[]> {
    await this.#init();
    return this.#provider("project").list("project", PROJECT_SCOPE_ID);
  }

  /** Saves validated bootstrap facts to project memory; secret-like text is skipped. */
  async saveBootstrapFacts(
    facts: readonly BootstrapCandidate[],
    fingerprints: ReadonlyMap<string, string>,
  ): Promise<number> {
    await this.#init();
    const provider = this.#provider("project");
    const verifiedAt = new Date(this.#now()).toISOString();
    let saved = 0;
    for (const fact of facts) {
      const content = fact.content.trim().slice(0, MAX_MEMORY_CONTENT_CHARS);
      if (content.length === 0 || looksLikeSecret(content)) continue;
      const fingerprint =
        fact.sourcePath === undefined
          ? undefined
          : fingerprints.get(fact.sourcePath);
      await provider.upsert({
        scope: "project",
        scopeId: PROJECT_SCOPE_ID,
        content,
        category: fact.category,
        importance: fact.importance,
        tags: fact.tags,
        source: BOOTSTRAP_ORIGIN,
        origin: BOOTSTRAP_ORIGIN,
        memoryKind: fact.memoryKind,
        evidence: fact.evidence,
        verifiedAt,
        ...(fact.sourcePath === undefined
          ? {}
          : { sourcePath: fact.sourcePath }),
        ...(fact.sourceSection === undefined
          ? {}
          : { sourceSection: fact.sourceSection }),
        ...(fingerprint === undefined
          ? {}
          : { sourceFingerprint: fingerprint }),
      });
      saved += 1;
    }
    await provider.flush();
    this.#logger.log("info", "memory.bootstrap.saved", { count: saved });
    return saved;
  }

  /** Deletes unpinned bootstrap facts; manual, agent and pinned records stay. */
  async clearBootstrap(): Promise<number> {
    await this.#init();
    const provider = this.#provider("project");
    let removed = 0;
    for (const record of await provider.list("project", PROJECT_SCOPE_ID)) {
      const fromBootstrap =
        record.origin === BOOTSTRAP_ORIGIN ||
        record.source === BOOTSTRAP_ORIGIN;
      if (fromBootstrap && !record.pinned && (await provider.delete(record.id)))
        removed += 1;
    }
    await provider.flush();
    this.#logger.log("info", "memory.bootstrap.reset", { count: removed });
    return removed;
  }

  /** One portable snapshot of every local scope (records only, no credentials). */
  async exportSnapshot(): Promise<MemorySnapshot> {
    await this.purgeExpired();
    const partitions: MemoryFileEnvelope[] = [];
    for (const [scope, provider] of this.#providers) {
      const snapshot = await provider.export();
      partitions.push(
        ...snapshot.partitions.filter((envelope) => envelope.scope === scope),
      );
    }
    return {
      schemaVersion: MEMORY_FILE_VERSION,
      exportedAt: new Date(this.#now()).toISOString(),
      partitions,
    };
  }

  /**
   * Merges a snapshot into the matching local scopes. Pinned local records
   * win; anything that looks like a secret, or targets project memory with
   * no trusted project, is skipped and counted.
   */
  async importSnapshot(value: unknown): Promise<MemoryImportResult> {
    await this.#init();
    const snapshot = parseMemorySnapshot(value);
    let added = 0;
    let updated = 0;
    let skipped = 0;
    for (const envelope of snapshot.partitions) {
      const provider = this.#providers.get(envelope.scope);
      const records = envelope.records.filter(
        (record) => !looksLikeSecret(record.content),
      );
      skipped += envelope.records.length - records.length;
      if (provider === undefined) {
        skipped += records.length;
        continue;
      }
      const scopeId = this.#scopeId(envelope.scope);
      const result = await provider.import({
        schemaVersion: MEMORY_FILE_VERSION,
        exportedAt: snapshot.exportedAt,
        partitions: [
          {
            schemaVersion: MEMORY_FILE_VERSION,
            scope: envelope.scope,
            ...(scopeId === undefined ? {} : { scopeId }),
            records: records.map((record) => ({
              ...record,
              ...(scopeId === undefined ? {} : { scopeId }),
            })),
          },
        ],
      });
      added += result.added;
      updated += result.updated;
      skipped += result.skipped;
    }
    this.#logger.log("info", "memory.imported", { count: added + updated });
    return { added, updated, skipped };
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

/** Validates an imported snapshot's envelope; records are sanitized by the provider. */
export function parseMemorySnapshot(value: unknown): MemorySnapshot {
  if (typeof value !== "object" || value === null)
    throw new Error("This file is not a Nexa memory export.");
  const input = value as Record<string, unknown>;
  if (input.schemaVersion !== MEMORY_FILE_VERSION)
    throw new Error("This memory export uses an unsupported version.");
  if (!Array.isArray(input.partitions))
    throw new Error("This memory export has no partitions.");
  const partitions: MemoryFileEnvelope[] = [];
  for (const raw of input.partitions) {
    if (typeof raw !== "object" || raw === null) continue;
    const envelope = raw as Record<string, unknown>;
    if (envelope.scope !== "user" && envelope.scope !== "project") continue;
    const records = sanitizeMemoryRecords(
      (Array.isArray(envelope.records) ? envelope.records : []).map(
        (record: unknown) =>
          typeof record === "object" && record !== null
            ? {
                ...record,
                scope: envelope.scope,
                // Project records need a partition id to survive sanitizing; the
                // importer rebinds them to this project's partition.
                ...(envelope.scope === "project"
                  ? { scopeId: PROJECT_SCOPE_ID }
                  : {}),
              }
            : record,
      ),
    );
    partitions.push({
      schemaVersion: MEMORY_FILE_VERSION,
      scope: envelope.scope,
      ...(envelope.scope === "project" ? { scopeId: PROJECT_SCOPE_ID } : {}),
      records,
    });
  }
  return {
    schemaVersion: MEMORY_FILE_VERSION,
    exportedAt:
      typeof input.exportedAt === "string"
        ? input.exportedAt.slice(0, 64)
        : new Date().toISOString(),
    partitions,
  };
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
