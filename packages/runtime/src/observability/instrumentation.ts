import {
  createInstrumentation as createCatalogInstrumentation,
  type Instrumentation as CatalogInstrumentation,
  type OperationHandle as CatalogOperationHandle,
  type OperationSpec as CatalogOperationSpec,
} from "@nexa-commons/sdk/execution-events/instrumentation";
import {
  EVENT_CATALOG,
  type EventEnvelope,
  type EventPayload,
  type EventPayloadKey,
  type OperationFamily,
} from "./events.js";

export type {
  CorrelationContext,
  EmitOptions,
} from "@nexa-commons/sdk/execution-events/instrumentation";
export type { OperationRelation } from "@nexa-commons/sdk/execution-events";

type HarnessStandaloneEvent = keyof typeof EVENT_CATALOG.standaloneEvents;
export type OperationSpec = CatalogOperationSpec<
  OperationFamily,
  EventPayloadKey
>;
export type OperationHandle = CatalogOperationHandle<EventPayloadKey>;
export type Instrumentation = CatalogInstrumentation<
  OperationFamily,
  HarnessStandaloneEvent,
  EventPayloadKey
>;

export interface InstrumentationOptions {
  readonly hostSessionId: string;
  readonly publish: (envelope: EventEnvelope) => unknown;
  readonly producerId?: string;
  readonly now?: () => Date;
}

/** Keeps only allowlisted payload keys whose values have a safe scalar shape. */
export function sanitizeEventPayload(payload: unknown): EventPayload {
  return EVENT_CATALOG.sanitizePayload(payload);
}

/**
 * The shared NexaCommons producer instrumentation bound to the Nexa Harness
 * catalog: AsyncLocalStorage-scoped correlation, exactly one terminal event
 * per operation, allowlisted payloads and isolated publisher faults.
 */
export function createInstrumentation(
  options: InstrumentationOptions,
): Instrumentation {
  return createCatalogInstrumentation({ ...options, catalog: EVENT_CATALOG });
}
