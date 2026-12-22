import {
  EVENT_REGISTRY,
  type AcceptedEvent,
  type OperationKind,
} from "./events.js";

export type OperationStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "unknown";

export interface OperationSummary {
  readonly operationId: string;
  runId?: string;
  parentOperationId?: string;
  kind?: OperationKind;
  name?: string;
  status: OperationStatus;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  errorCode?: string;
  startMissing: boolean;
  anomaly: boolean;
}

export interface OperationLink {
  readonly fromOperationId: string;
  readonly toOperationId: string;
  readonly relation: string;
}

export interface ExecutionProjection {
  streamId?: string;
  lastSequence: number;
  incomplete: boolean;
  readonly operations: Map<string, OperationSummary>;
  readonly links: OperationLink[];
  readonly seenEventIds: Set<string>;
}

const MAX_OPERATIONS = 2_000;
const MAX_LINKS = 2_000;
const MAX_SEEN = 10_000;

export function createProjection(): ExecutionProjection {
  return {
    lastSequence: 0,
    incomplete: false,
    operations: new Map(),
    links: [],
    seenEventIds: new Set(),
  };
}

/** Marks the projection as partial after a capture gap or reset. */
export function markProjectionGap(projection: ExecutionProjection): void {
  projection.incomplete = true;
  for (const operation of projection.operations.values()) {
    if (operation.status === "running") operation.status = "unknown";
  }
}

/**
 * Deterministic, order-tolerant reducer: a terminal event before its start
 * creates a placeholder, duplicates are ignored and a conflicting terminal
 * outcome is flagged rather than overwriting the first one.
 */
export function applyEvent(
  projection: ExecutionProjection,
  event: AcceptedEvent,
): ExecutionProjection {
  if (projection.seenEventIds.has(event.eventId)) return projection;
  if (
    projection.streamId !== undefined &&
    projection.streamId !== event.streamId
  )
    markProjectionGap(projection);
  projection.streamId = event.streamId;
  projection.lastSequence = Math.max(projection.lastSequence, event.sequence);
  projection.seenEventIds.add(event.eventId);
  if (projection.seenEventIds.size > MAX_SEEN) {
    const oldest = projection.seenEventIds.values().next().value;
    if (oldest !== undefined) projection.seenEventIds.delete(oldest);
  }

  if (event.type === "operation.linked") {
    const { fromOperationId, toOperationId, relation } = event.payload;
    if (
      typeof fromOperationId === "string" &&
      typeof toOperationId === "string" &&
      typeof relation === "string"
    ) {
      projection.links.push({ fromOperationId, toOperationId, relation });
      if (projection.links.length > MAX_LINKS) projection.links.shift();
    }
    return projection;
  }
  if (event.type === "observability.gap") {
    markProjectionGap(projection);
    return projection;
  }

  const registration = EVENT_REGISTRY[event.type];
  if (registration?.phase === undefined || event.operationId === undefined)
    return projection;
  const operation = upsertOperation(projection, event.operationId);
  if (operation.runId === undefined && event.runId !== undefined)
    operation.runId = event.runId;
  if (
    operation.parentOperationId === undefined &&
    event.parentOperationId !== undefined
  )
    operation.parentOperationId = event.parentOperationId;
  if (operation.kind === undefined && event.operationKind !== undefined)
    operation.kind = event.operationKind;
  if (operation.name === undefined && event.operationName !== undefined)
    operation.name = event.operationName;

  if (registration.phase === "started") {
    operation.startMissing = false;
    operation.startedAt ??= event.timestamp;
    return projection;
  }
  const terminal = registration.phase;
  if (operation.status !== "running" && operation.status !== "unknown") {
    if (operation.status !== terminal) operation.anomaly = true;
    return projection;
  }
  operation.status = terminal;
  operation.endedAt = event.timestamp;
  if (typeof event.payload.durationMs === "number")
    operation.durationMs = event.payload.durationMs;
  if (typeof event.payload.errorCode === "string")
    operation.errorCode = event.payload.errorCode;
  return projection;
}

function upsertOperation(
  projection: ExecutionProjection,
  operationId: string,
): OperationSummary {
  const existing = projection.operations.get(operationId);
  if (existing !== undefined) return existing;
  const created: OperationSummary = {
    operationId,
    status: "running",
    startMissing: true,
    anomaly: false,
  };
  projection.operations.set(operationId, created);
  if (projection.operations.size > MAX_OPERATIONS) {
    for (const [id, operation] of projection.operations) {
      if (operation.status !== "running") {
        projection.operations.delete(id);
        break;
      }
    }
  }
  return created;
}

export function summarizeProjection(projection: ExecutionProjection): {
  readonly active: number;
  readonly completed: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly unknown: number;
} {
  const counts = {
    active: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    unknown: 0,
  };
  for (const operation of projection.operations.values()) {
    if (operation.status === "running") counts.active++;
    else counts[operation.status]++;
  }
  return counts;
}
