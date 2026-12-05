import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { afterEach, describe, it } from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import { localPdfEditor } from "./localPdfEditor.ts";

type Middleware = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createFakePackage() {
  const root = mkdtempSync(join(tmpdir(), "arden-pdf-editor-test-"));
  tempDirs.push(root);
  const pkg = join(root, "pkg");
  mkdirSync(join(pkg, "public", "core"), { recursive: true });
  writeFileSync(join(pkg, "webviewer.esm.js"), "export default {};\n");
  writeFileSync(join(pkg, "public", "core", "webviewer-core.min.js"), "console.log('core');\n");
  writeFileSync(join(pkg, "public", "large.bin"), Buffer.alloc(512 * 1024, 0x41));
  writeFileSync(join(root, "secret.txt"), "top-secret");
  return { root, pkg };
}

function mountMiddleware(pkg: string): Middleware {
  const plugin = localPdfEditor(pkg);
  assert.ok(plugin && typeof plugin.configureServer === "function");
  let mounted: Middleware | null = null;
  plugin.configureServer({
    middlewares: {
      use(path: string, handler: Middleware) {
        assert.equal(path, "/_arden-pdf-editor");
        mounted = handler;
      },
    },
  } as never);
  assert.ok(mounted);
  return mounted;
}

class MockResponse extends Writable {
  statusCode = 200;
  headers = new Map<string, string>();
  chunks: Buffer[] = [];

  setHeader(name: string, value: string) {
    this.headers.set(name.toLowerCase(), value);
  }
  writeHead(code: number) {
    this.statusCode = code;
    return this;
  }
  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    this.chunks.push(Buffer.from(chunk));
    callback();
  }
  override end(chunk?: unknown, cb?: () => void) {
    if (typeof chunk === "string" || Buffer.isBuffer(chunk)) this.chunks.push(Buffer.from(chunk));
    super.end();
    cb?.();
    return this;
  }
}

describe("localPdfEditor middleware", () => {
  it("rejects non-loopback Host headers with 404", async () => {
    const { pkg } = createFakePackage();
    const middleware = mountMiddleware(pkg);
    const res = new MockResponse();
    await middleware({ url: "/webviewer.esm.js", method: "GET", headers: { host: "evil.example:5180" } } as IncomingMessage, res as unknown as ServerResponse);
    assert.equal(res.statusCode, 404);
    assert.equal(res.chunks.length, 0);
  });

  it("blocks path traversal and symlinks pointing outside public/", async () => {
    const { root, pkg } = createFakePackage();
    try {
      symlinkSync(join(root, "secret.txt"), join(pkg, "public", "escape.txt"));
    } catch {
      // Symlink creation may require Developer Mode on Windows; traversal check still runs below.
    }
    const middleware = mountMiddleware(pkg);

    const traversalRes = new MockResponse();
    await middleware({ url: "/..%2F..%2Fsecret.txt", method: "GET", headers: { host: "127.0.0.1:5180" } } as IncomingMessage, traversalRes as unknown as ServerResponse);
    assert.equal(traversalRes.statusCode, 404);

    const symlinkRes = new MockResponse();
    await middleware({ url: "/escape.txt", method: "GET", headers: { host: "localhost:5180" } } as IncomingMessage, symlinkRes as unknown as ServerResponse);
    assert.equal(symlinkRes.statusCode, 404);
  });

  it("serves allowed assets with CSP and Content-Type headers", async () => {
    const { pkg } = createFakePackage();
    const middleware = mountMiddleware(pkg);
    const res = new MockResponse();
    const done = new Promise<void>(resolve => res.once("finish", resolve));
    await middleware({ url: "/core/webviewer-core.min.js", method: "GET", headers: { host: "127.0.0.1:5180" } } as IncomingMessage, res as unknown as ServerResponse);
    await done;
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.equal(res.headers.get("content-security-policy"), "connect-src 'self' blob: data:; form-action 'none'");
    assert.equal(Buffer.concat(res.chunks).toString("utf8"), "console.log('core');\n");
  });

  it("destroys the file read stream if the response closes before completion", async () => {
    const { pkg } = createFakePackage();
    const middleware = mountMiddleware(pkg);
    let pipedSource: (EventEmitter & { destroyed?: boolean }) | null = null;
    const stalledRes = new Writable({
      highWaterMark: 1,
      write(_chunk, _enc, _cb) {
        // Intentionally stall backpressure so the read stream stays open until close fires.
      },
    }) as Writable & {
      statusCode: number;
      writableEnded: boolean;
      setHeader: (name: string, value: string) => void;
      writeHead: (code: number) => unknown;
    };
    stalledRes.statusCode = 200;
    stalledRes.setHeader = () => undefined;
    stalledRes.writeHead = (code: number) => { stalledRes.statusCode = code; return stalledRes; };
    stalledRes.once("pipe", src => { pipedSource = src as EventEmitter & { destroyed?: boolean }; });

    await middleware({ url: "/large.bin", method: "GET", headers: { host: "127.0.0.1:5180" } } as IncomingMessage, stalledRes as unknown as ServerResponse);
    assert.ok(pipedSource, "expected a read stream to be piped");
    const stream = pipedSource as EventEmitter & { destroyed?: boolean };
    assert.equal(stream.destroyed, false);

    stalledRes.emit("close");
    assert.equal(stream.destroyed, true);
  });
});
