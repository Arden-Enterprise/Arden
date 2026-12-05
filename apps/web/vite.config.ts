import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { localPdfEditor } from "./localPdfEditor";

export default defineConfig(({ command, mode }) => {
  const apiPort = Number(process.env.ARDEN_DEV_API_PORT ?? loadEnv(mode, ".", "ARDEN_DEV_API_PORT").ARDEN_DEV_API_PORT ?? 3001);
  if (!Number.isInteger(apiPort) || apiPort < 1024 || apiPort > 65535) {
    throw new Error("ARDEN_DEV_API_PORT must be an integer between 1024 and 65535");
  }
  const pdfEditor = command === "serve" && mode === "development"
    ? localPdfEditor(process.env.ARDEN_LOCAL_PDF_EDITOR_PACKAGE) : null;
  return {
    plugins: [react(), pdfEditor],
    define: { __ARDEN_LOCAL_PDF_CORRECTION__: JSON.stringify(Boolean(pdfEditor)) },
    server: {
      port: 5180,
      strictPort: true,
      proxy: {
        "/api": `http://127.0.0.1:${apiPort}`,
        "/auth": `http://127.0.0.1:${apiPort}`,
        "/verify": `http://127.0.0.1:${apiPort}`,
      }
    }
  };
});
