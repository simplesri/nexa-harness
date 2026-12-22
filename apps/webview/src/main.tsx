import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { installErrorReporting } from "./bridge.js";
import { ErrorBoundary } from "./ErrorBoundary.js";
import "./styles.css";

installErrorReporting();

const container = document.getElementById("root");
if (container === null) throw new Error("Webview root element is missing.");

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <App
        initialScreen={
          document.documentElement.dataset["initialScreen"] ?? "chat"
        }
      />
    </ErrorBoundary>
  </StrictMode>,
);
