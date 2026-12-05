// scripts/serve.ts
import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
var CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".jsonld": "application/ld+json",
  ".ttl": "text/turtle",
  ".tbx": "application/xml",
  ".xml": "application/xml",
  ".csv": "text/csv",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".gcr": "application/zip",
  ".zip": "application/zip",
  ".pdf": "application/pdf"
};
var API_PATH = /^\/(v1|sparql|mcp|id|dcat|prov|ontologies|conformance|admin|healthz)(\/|$)|^\/(openapi\.json|llms\.txt|llms-full\.txt)$/;
function normalizeBasePath(basePath) {
  const b = String(basePath ?? "").trim().replace(/^\/+|\/+$/g, "");
  return b ? `/${b}/` : "/";
}
function startPreviewServer(opts) {
  const root = resolve(opts.dir);
  if (!existsSync(root)) return Promise.reject(new Error(`dist directory not found: ${root} (run \`concept-browser build\` first)`));
  const base = normalizeBasePath(opts.basePath);
  const api = (opts.api ?? "").replace(/\/+$/, "");
  const host = opts.host ?? "127.0.0.1";
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "local"}`);
    try {
      if (api && API_PATH.test(url.pathname)) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const headers = {};
        for (const k of ["content-type", "accept", "authorization"]) {
          const v = req.headers[k];
          if (v) headers[k] = Array.isArray(v) ? v.join(",") : v;
        }
        const upstream = await fetch(`${api}${url.pathname}${url.search}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : void 0 });
        const out = Buffer.from(await upstream.arrayBuffer());
        const outHeaders = { "access-control-allow-origin": "*" };
        for (const k of ["content-type", "cache-control", "etag", "location", "mcp-protocol-version"]) {
          const v = upstream.headers.get(k);
          if (v) outHeaders[k] = v;
        }
        res.writeHead(upstream.status, outHeaders);
        res.end(out);
        return;
      }
      if (base !== "/" && (url.pathname === "/" || url.pathname === base.slice(0, -1))) {
        res.writeHead(308, { location: base });
        res.end();
        return;
      }
      const rel = decodeURIComponent(base !== "/" && url.pathname.startsWith(base) ? url.pathname.slice(base.length) : url.pathname.slice(1));
      if (rel.includes("..")) {
        res.writeHead(403);
        res.end("forbidden");
        return;
      }
      let file = join(root, rel === "" ? "index.html" : rel);
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (existsSync(file)) {
        res.writeHead(200, { "content-type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
        createReadStream(file).pipe(res);
        return;
      }
      const shell = join(root, "404.html");
      const isPageRoute = !(rel.split("/").pop() ?? "").includes(".");
      if (existsSync(shell)) {
        res.writeHead(isPageRoute ? 200 : 404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        createReadStream(shell).pipe(res);
        return;
      }
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
    } catch (e) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ title: "preview failed", detail: String(e?.message ?? e) }));
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 4321, host, () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : opts.port ?? 4321;
      resolvePromise({ server, port, url: `http://${host}:${port}${base}` });
    });
  });
}
async function serveMain(opts = {}) {
  const { url } = await startPreviewServer({
    dir: opts.dir ?? "dist",
    port: opts.port ? Number(opts.port) : 4321,
    basePath: opts.basePath ?? null,
    api: opts.api ?? null
  });
  console.log(`serving ${resolve(opts.dir ?? "dist")} at ${url}${opts.api ? `  (API proxied to ${opts.api})` : ""}
Ctrl-C to stop.`);
}
export {
  normalizeBasePath,
  serveMain,
  startPreviewServer
};
