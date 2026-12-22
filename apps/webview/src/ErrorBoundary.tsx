import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportDiagnostic } from "./bridge.js";

interface ErrorBoundaryState {
  readonly failed: boolean;
}

/** Keeps a render failure visible and reports only a static code to the host. */
export class ErrorBoundary extends Component<
  { readonly children: ReactNode },
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    reportDiagnostic("webview.error.render");
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="app-shell">
        <div className="error-banner" role="alert">
          The Nexa view hit an unexpected error. Reload the view, or run "Nexa:
          Show Extension Logs" for details.
          <button
            className="text-button"
            onClick={() => this.setState({ failed: false })}
          >
            Try again
          </button>
        </div>
      </main>
    );
  }
}
