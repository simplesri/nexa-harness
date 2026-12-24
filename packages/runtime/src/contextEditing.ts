/**
 * Stale tool-result elision. The policy lives in `@nexa-commons/sdk/context`;
 * this module keeps the harness import path stable.
 */
export {
  DEFAULT_TOOL_RESULT_POLICY,
  elideStaleToolResults,
  elisionMarker,
  type ToolResultEntry,
  type ToolResultPolicy,
} from "@nexa-commons/sdk/context";
