import React from "react";
import { createRoot } from "react-dom/client";
import { ArdenShell, initializeAppearance, installStaleChunkRecovery } from "@arden/ui";
import "@arden/ui/styles.css";

// A deploy removes the previous release's chunks; an open tab reloads once instead of showing an error.
installStaleChunkRecovery();
initializeAppearance();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ArdenShell platform="web" />
  </React.StrictMode>
);
