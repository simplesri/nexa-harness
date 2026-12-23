/**
 * Synchronous resource governor. JavaScript runs reservations on one thread, so
 * a check-then-commit across the whole ancestor chain is atomic: either every
 * level accepts the reservation or none is charged.
 */
export const BUDGET_RESOURCES = [
  "tokens",
  "toolCalls",
  "concurrency",
  "time",
] as const;
export type BudgetResource = (typeof BUDGET_RESOURCES)[number];

export interface BudgetLimits {
  readonly maxTokens?: number;
  readonly maxToolCalls?: number;
  readonly maxDurationMs?: number;
  readonly maxConcurrent?: number;
}

export interface BudgetSnapshot {
  readonly tokens: number;
  /** Provider requests that reported no usage; counted, never estimated. */
  readonly unreportedRequests: number;
  readonly toolCalls: number;
  readonly active: number;
  readonly elapsedMs: number;
  /** Prices are not configured, so monetary cost is always disclosed as unknown. */
  readonly costKnown: false;
  readonly exhausted?: BudgetResource;
}

export interface BudgetLease {
  release(): void;
}

export type BudgetReservation =
  | { readonly ok: true; readonly lease: BudgetLease }
  | { readonly ok: false; readonly resource: BudgetResource };

export class ResourceGovernor {
  readonly #limits: BudgetLimits;
  readonly #parent: ResourceGovernor | undefined;
  readonly #now: () => number;
  readonly #startedAt: number;
  #tokens = 0;
  #unreported = 0;
  #toolCalls = 0;
  #active = 0;

  constructor(
    limits: BudgetLimits,
    options: {
      readonly parent?: ResourceGovernor;
      readonly now?: () => number;
    } = {},
  ) {
    for (const value of Object.values(limits))
      if (value !== undefined && (!Number.isFinite(value) || value < 0))
        throw new Error("Budget limits must be non-negative numbers.");
    this.#limits = limits;
    this.#parent = options.parent;
    this.#now =
      options.now ??
      (options.parent === undefined ? Date.now : options.parent.#now);
    this.#startedAt = this.#now();
  }

  /** A child charges itself and every ancestor; the strictest level wins. */
  child(limits: BudgetLimits): ResourceGovernor {
    return new ResourceGovernor(limits, { parent: this, now: this.#now });
  }

  #chain(): ResourceGovernor[] {
    const chain: ResourceGovernor[] = [];
    chain.push(this);
    for (let level = this.#parent; level !== undefined; level = level.#parent)
      chain.push(level);
    return chain;
  }

  #ownExhausted(): BudgetResource | undefined {
    const { maxTokens, maxDurationMs } = this.#limits;
    if (maxTokens !== undefined && this.#tokens >= maxTokens) return "tokens";
    if (
      maxDurationMs !== undefined &&
      this.#now() - this.#startedAt >= maxDurationMs
    )
      return "time";
    return undefined;
  }

  /** The first exhausted resource at this level or any ancestor. */
  exhausted(): BudgetResource | undefined {
    for (const level of this.#chain()) {
      const resource = level.#ownExhausted();
      if (resource !== undefined) return resource;
    }
    return undefined;
  }

  /** Reserves one tool call and one concurrency slot on every level, or none. */
  reserveToolCall(): BudgetReservation {
    const chain = this.#chain();
    for (const level of chain) {
      const exhausted = level.#ownExhausted();
      if (exhausted !== undefined) return { ok: false, resource: exhausted };
      const { maxToolCalls, maxConcurrent } = level.#limits;
      if (maxToolCalls !== undefined && level.#toolCalls >= maxToolCalls)
        return { ok: false, resource: "toolCalls" };
      if (maxConcurrent !== undefined && level.#active >= maxConcurrent)
        return { ok: false, resource: "concurrency" };
    }
    for (const level of chain) {
      level.#toolCalls += 1;
      level.#active += 1;
    }
    let released = false;
    return {
      ok: true,
      lease: {
        release: () => {
          if (released) return;
          released = true;
          for (const level of chain) level.#active -= 1;
        },
      },
    };
  }

  /** Charges provider-reported tokens; `undefined` records an unreported request. */
  recordTokens(tokens: number | undefined): void {
    for (const level of this.#chain()) {
      if (tokens === undefined) level.#unreported += 1;
      else level.#tokens += Math.max(0, Math.floor(tokens));
    }
  }

  snapshot(): BudgetSnapshot {
    const exhausted = this.exhausted();
    return {
      tokens: this.#tokens,
      unreportedRequests: this.#unreported,
      toolCalls: this.#toolCalls,
      active: this.#active,
      elapsedMs: Math.max(0, this.#now() - this.#startedAt),
      costKnown: false,
      ...(exhausted === undefined ? {} : { exhausted }),
    };
  }
}

export const BUDGET_RESOURCE_LABELS: Readonly<Record<BudgetResource, string>> =
  {
    tokens: "token budget",
    toolCalls: "tool-call budget",
    concurrency: "concurrency limit",
    time: "time limit",
  };
