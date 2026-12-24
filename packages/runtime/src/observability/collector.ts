import {
  EventCollector as CatalogEventCollector,
  type EventCollectorOptions,
  type ReadResult as CatalogReadResult,
  type SubscriberBatch as CatalogSubscriberBatch,
} from "@nexa-commons/sdk/execution-events";
import { EVENT_CATALOG, type AcceptedEvent } from "./events.js";

export type {
  EventGap,
  PublishResult,
} from "@nexa-commons/sdk/execution-events";
export type SubscriberBatch = CatalogSubscriberBatch<AcceptedEvent>;
export type ReadResult = CatalogReadResult<AcceptedEvent>;
export type CollectorOptions = Omit<EventCollectorOptions, "catalog">;

/**
 * The shared NexaCommons collector bound to the Nexa Harness event catalog:
 * validates, deduplicates and sequences envelopes, retains a bounded ring and
 * fans out to bounded subscriber queues without blocking producers.
 */
export class EventCollector extends CatalogEventCollector<AcceptedEvent> {
  constructor(options: CollectorOptions = {}) {
    super({ ...options, catalog: EVENT_CATALOG });
  }
}
