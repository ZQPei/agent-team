import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { configureMojoShell } from "./shell/mojo";
import "./fonts/sarasa-mono-sc/regular/result.css";
import "./fonts/sarasa-mono-sc/bold/result.css";
import "./fonts/sarasa-mono-sc/italic/result.css";
import "./fonts/sarasa-mono-sc/bold-italic/result.css";
import "./styles.css";

// Run after the relay's deferred script has set the outer document's metadata.
window.addEventListener("DOMContentLoaded", configureMojoShell, { once: true });

createRoot(document.getElementById("root")!, {
  onUncaughtError(error) {
    console.error(error);
    window.dispatchEvent(
      new CustomEvent("ui:fatal", {
        detail: { message: error instanceof Error ? error.message : String(error) },
      }),
    );
  },
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
