import {
  OBSERVER_PROTOCOL_VERSION,
  PROTOCOL_VERSION,
  runtimeEventSchema,
  webviewMessageSchema,
  type RuntimeEvent,
  type WebviewDiagnosticCode,
  type WebviewMessage,
} from "@nexa-harness/runtime/protocol";

declare global {
  interface Window {
    acquireVsCodeApi?: () => {
      postMessage(message: WebviewMessage): void;
    };
  }
}

const vscode = (() => {
  const api = window.acquireVsCodeApi?.();
  if (api === undefined)
    throw new Error("Nexa Harness webview requires the VS Code host bridge.");
  return api;
})();

export function send(message: WebviewMessage): void {
  const validated = webviewMessageSchema.parse(message);
  vscode.postMessage(validated);
}

export function subscribe(listener: (event: RuntimeEvent) => void): () => void {
  const handler = (messageEvent: MessageEvent<unknown>) => {
    const parsed = runtimeEventSchema.safeParse(messageEvent.data);
    if (parsed.success) {
      listener(parsed.data);
    } else if (isHostMessage(messageEvent.data)) {
      reportDiagnostic("webview.bridge.invalid");
    }
  };
  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}

/**
 * Sends a static, allowlisted diagnostic code to the host. Error messages,
 * stacks and payloads stay in the browser; the host decides severity.
 */
export function reportDiagnostic(
  code: WebviewDiagnosticCode,
  metrics: { readonly durationMs?: number; readonly count?: number } = {},
): void {
  try {
    send({
      type: "diagnostics.log",
      version: OBSERVER_PROTOCOL_VERSION,
      code,
      ...(metrics.durationMs === undefined
        ? {}
        : { durationMs: Math.max(0, Math.round(metrics.durationMs)) }),
      ...(metrics.count === undefined ? {} : { count: metrics.count }),
    });
  } catch {
    // Diagnostics must never break the UI.
  }
}

let errorHandlersInstalled = false;

export function installErrorReporting(): void {
  if (errorHandlersInstalled) return;
  errorHandlersInstalled = true;
  window.addEventListener("error", () =>
    reportDiagnostic("webview.error.unhandled"),
  );
  window.addEventListener("unhandledrejection", () =>
    reportDiagnostic("webview.error.rejection"),
  );
}

function isHostMessage(data: unknown): boolean {
  return typeof data === "object" && data !== null && "type" in data;
}

export { OBSERVER_PROTOCOL_VERSION, PROTOCOL_VERSION };
