import {
  applyEvent as applyCatalogEvent,
  type ExecutionProjection,
} from "@nexa-commons/sdk/execution-events";
import { EVENT_CATALOG, type AcceptedEvent } from "./events.js";

export {
  createProjection,
  markProjectionGap,
  summarizeProjection,
  type ExecutionProjection,
  type OperationLink,
  type OperationStatus,
  type OperationSummary,
  type ProjectionSummary,
} from "@nexa-commons/sdk/execution-events";

/**
 * The shared order-tolerant reducer bound to the Nexa Harness catalog, so
 * the webview keeps calling `applyEvent(projection, event)`.
 */
export function applyEvent(
  projection: ExecutionProjection,
  event: AcceptedEvent,
): ExecutionProjection {
  return applyCatalogEvent(projection, event, EVENT_CATALOG);
}
