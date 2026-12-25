/**
 * Context-editing primitives (stale-result elision, head+tail bounding and
 * repeat-call detection). The implementations live in `@nexa-commons/sdk/context`;
 * this module keeps the harness import path stable.
 */
export {
  DEFAULT_TOOL_RESULT_POLICY,
  boundContent,
  elideStaleToolResults,
  elisionMarker,
  fnv1a64,
  middleOmissionMarker,
  RepeatCallTracker,
  stableJson,
  toolCallFingerprint,
  type BoundContent,
  type BoundContentOptions,
  type RepeatCallCount,
  type ToolResultEntry,
  type ToolResultPolicy,
} from "@nexa-commons/sdk/context";
