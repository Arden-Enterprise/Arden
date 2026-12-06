import { createReadStream, existsSync, realpathSync } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type { Plugin } from "vite";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".map": "application/json", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
};

const fontCataloguePath = "/ui/assets/fonts/webfonts/fonts.json";
const fontCatalogue = JSON.stringify({
  versionMajor: 2,
  versionMinor: 0,
  fontList: [{
    id: "liberationserif1",
    family: "Liberation Serif",
    variants: { "500": "LiberationSerif" },
    ext: ["ttf"],
    coverage: "U+20-7F,U+A0-370,U+1EA0-1EFA,U+20A0-20B6",
  }],
  matchPatterns: [
    { type: "Wildcard", match: "Liberation*Serif*", target: "liberationserif1" },
    { type: "Wildcard", match: "Times*New*Roman*", target: "liberationserif1" },
    { type: "String", match: "Serif", target: "liberationserif1" },
  ],
});

/** Serve a developer-installed trial only from the loopback development server. */
export function localPdfEditor(packagePath: string | undefined): Plugin | null {
  if (!packagePath) return null;
  const loader = resolve(packagePath, "webviewer.esm.js");
  const assets = resolve(packagePath, "public");
  const hasSerifFont = existsSync(resolve(assets, "ui/assets/fonts/webfonts/LiberationSerif.ttf"));
  if (!existsSync(loader) || !existsSync(resolve(assets, "core", "webviewer-core.min.js"))) {
    throw new Error("ARDEN_LOCAL_PDF_EDITOR_PACKAGE must point to a locally installed @pdftron/webviewer package.");
  }
  return {
    name: "arden-local-pdf-editor",
    configureServer(server) {
      server.middlewares.use("/_arden-pdf-editor", async (request, response) => {
        try {
          if (!/^(?:127\.0\.0\.1|localhost):\d+$/.test(request.headers.host ?? "")) {
            response.writeHead(404).end();
            return;
          }
          const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
          if (pathname === fontCataloguePath && hasSerifFont) {
            // Use the SDK's bundled full font when new glyphs are absent from an embedded PDF subset.
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(request.method === "HEAD" ? undefined : fontCatalogue);
            return;
          }
          const file = pathname === "/webviewer.esm.js" ? loader : realpathSync(resolve(assets, `.${pathname}`));
          if ((file !== loader && !file.startsWith(realpathSync(assets) + sep)) || !(await stat(file)).isFile()) {
            response.writeHead(404).end();
            return;
          }
          response.setHeader("Content-Type", contentTypes[extname(file)] ?? "application/octet-stream");
          response.setHeader("Content-Security-Policy", "connect-src 'self' blob: data:; form-action 'none'");
          if (request.method === "HEAD") { response.end(); return; }
          const stream = createReadStream(file);
          const cleanup = () => { if (!stream.destroyed) stream.destroy(); };
          response.once("close", cleanup);
          stream.on("error", () => { cleanup(); response.destroy(); }).pipe(response);
        } catch { response.writeHead(404).end(); }
      });
    },
  };
}
