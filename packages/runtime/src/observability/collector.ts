import {
  EVENT_REGISTRY,
  MAX_EVENT_BYTES,
  eventEnvelopeSchema,
  type AcceptedEvent,
  type CollectorHealth,
} from "./events.js";

export type PublishResult = "accepted" | "duplicate" | "conflict" | "rejected";

export interface EventGap {
  readonly fromSequence: number;
  readonly toSequence: number;
}

export interface SubscriberBatch {
  readonly events: readonly AcceptedEvent[];
  readonly gap?: EventGap;
}

export type ReadResult =
  | {
      readonly resetRequired: false;
      readonly streamId: string;
      readonly watermark: number;
      readonly events: readonly AcceptedEvent[];
    }
  | {
      readonly resetRequired: true;
      readonly streamId: string;
      readonly watermark: number;
      readonly reason: "stream-changed" | "ring-overflow";
    };

export interface CollectorOptions {
  readonly ringSize?: number;
  readonly dedupSize?: number;
  readonly subscriberQueue?: number;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

interface Subscriber {
  readonly listener: (batch: SubscriberBatch) => void;
  readonly maxQueue: number;
  queue: AcceptedEvent[];
  gap: EventGap | undefined;
  scheduled: boolean;
  closed: boolean;
}

/**
 * Authoritative in-process event collector: validates and deduplicates
 * producer envelopes, assigns a contiguous stream cursor, retains a bounded
 * ring for late subscribers and fans out to isolated, bounded subscriber
 * queues. It never blocks the producer on a consumer.
 */
export class EventCollector {
  readonly #ringSize: number;
  readonly #dedupSize: number;
  readonly #subscriberQueue: number;
  readonly #now: () => Date;
  readonly #ring: AcceptedEvent[] = [];
  readonly #seen = new Map<string, string>();
  readonly #subscribers = new Set<Subscriber>();
  #streamId: string;
  #sequence = 0;
  #accepted = 0;
  #duplicates = 0;
  #conflicts = 0;
  #rejected = 0;
  #gaps = 0;

  constructor(options: CollectorOptions = {}) {
    this.#ringSize = Math.max(1, options.ringSize ?? 5_000);
    this.#dedupSize = Math.max(this.#ringSize, options.dedupSize ?? 10_000);
    this.#subscriberQueue = Math.max(1, options.subscriberQueue ?? 2_000);
    this.#now = options.now ?? (() => new Date());
    this.#streamId = (options.newId ?? (() => crypto.randomUUID()))();
  }

  get streamId(): string {
    return this.#streamId;
  }

  publish(candidate: unknown): PublishResult {
    const parsed = eventEnvelopeSchema.safeParse(candidate);
    if (!parsed.success) {
      this.#rejected++;
      return "rejected";
    }
    const envelope = parsed.data;
    const registration = EVENT_REGISTRY[envelope.type];
    const fingerprint = JSON.stringify(envelope);
    if (
      registration === undefined ||
      registration.category !== envelope.category ||
      fingerprint.length > MAX_EVENT_BYTES
    ) {
      this.#rejected++;
      return "rejected";
    }
    const previous = this.#seen.get(envelope.eventId);
    if (previous !== undefined) {
      if (previous === fingerprint) {
        this.#duplicates++;
        return "duplicate";
      }
      this.#conflicts++;
      return "conflict";
    }
    this.#seen.set(envelope.eventId, fingerprint);
    if (this.#seen.size > this.#dedupSize) {
      const oldest = this.#seen.keys().next().value;
      if (oldest !== undefined) this.#seen.delete(oldest);
    }
    const accepted: AcceptedEvent = Object.freeze({
      ...envelope,
      payload: Object.freeze({ ...envelope.payload }),
      streamId: this.#streamId,
      sequence: ++this.#sequence,
      receivedAt: this.#now().toISOString(),
    });
    this.#accepted++;
    this.#ring.push(accepted);
    if (this.#ring.length > this.#ringSize) this.#ring.shift();
    for (const subscriber of this.#subscribers)
      this.#enqueue(subscriber, accepted);
    return "accepted";
  }

  read(
    afterSequence: number,
    streamId?: string,
    limit = this.#ringSize,
  ): ReadResult {
    const watermark = this.#sequence;
    if (streamId !== undefined && streamId !== this.#streamId)
      return {
        resetRequired: true,
        reason: "stream-changed",
        streamId: this.#streamId,
        watermark,
      };
    const earliest = this.#ring[0]?.sequence ?? watermark + 1;
    if (afterSequence < earliest - 1)
      return {
        resetRequired: true,
        reason: "ring-overflow",
        streamId: this.#streamId,
        watermark,
      };
    const events = this.#ring
      .filter((event) => event.sequence > afterSequence)
      .slice(-Math.max(0, limit));
    return {
      resetRequired: false,
      streamId: this.#streamId,
      watermark,
      events,
    };
  }

  /**
   * Captures the retained tail and attaches a live subscription in one
   * synchronous step, so no accepted event falls between snapshot and tail.
   */
  attach(
    listener: (batch: SubscriberBatch) => void,
    options: {
      readonly snapshotLimit?: number;
      readonly maxQueue?: number;
    } = {},
  ): { readonly snapshot: ReadResult; readonly unsubscribe: () => void } {
    const earliest = this.#ring[0]?.sequence ?? this.#sequence + 1;
    const snapshot = this.read(
      earliest - 1,
      undefined,
      options.snapshotLimit ?? this.#ringSize,
    );
    const unsubscribe = this.subscribe(listener, options.maxQueue);
    return { snapshot, unsubscribe };
  }

  subscribe(
    listener: (batch: SubscriberBatch) => void,
    maxQueue = this.#subscriberQueue,
  ): () => void {
    const subscriber: Subscriber = {
      listener,
      maxQueue: Math.max(1, maxQueue),
      queue: [],
      gap: undefined,
      scheduled: false,
      closed: false,
    };
    this.#subscribers.add(subscriber);
    return () => {
      subscriber.closed = true;
      subscriber.queue = [];
      this.#subscribers.delete(subscriber);
    };
  }

  health(): CollectorHealth {
    return {
      streamId: this.#streamId,
      accepted: this.#accepted,
      duplicates: this.#duplicates,
      conflicts: this.#conflicts,
      rejected: this.#rejected,
      gaps: this.#gaps,
      earliestSequence: this.#ring[0]?.sequence ?? 0,
      latestSequence: this.#sequence,
      subscribers: this.#subscribers.size,
    };
  }

  #enqueue(subscriber: Subscriber, event: AcceptedEvent): void {
    if (subscriber.queue.length >= subscriber.maxQueue) {
      const first = subscriber.queue[0]?.sequence ?? event.sequence;
      subscriber.gap = {
        fromSequence: subscriber.gap?.fromSequence ?? first,
        toSequence: event.sequence,
      };
      subscriber.queue = [];
      this.#gaps++;
    } else {
      subscriber.queue.push(event);
    }
    if (subscriber.scheduled) return;
    subscriber.scheduled = true;
    queueMicrotask(() => {
      subscriber.scheduled = false;
      if (subscriber.closed) return;
      const events = subscriber.queue;
      const gap = subscriber.gap;
      subscriber.queue = [];
      subscriber.gap = undefined;
      try {
        subscriber.listener(gap === undefined ? { events } : { events, gap });
      } catch {
        // A failing consumer is isolated from producers and other consumers.
      }
    });
  }
}
