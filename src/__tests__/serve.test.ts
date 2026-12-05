// @vitest-environment node
// `concept-browser serve` (#225): real servers, real requests — the preview
// serves a dist tree with the deployment's SPA-fallback contract under the
// site's base path, and proxies the register's API surface to --api.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { normalizeBasePath, startPreviewServer } from '../../scripts/serve';

const dist = join(import.meta.dirname ?? '.', '.serve-test-dist');
let api: ReturnType<typeof createServer>;
let preview: { server: ReturnType<typeof createServer>; port: number; url: string };
let apiPort = 0;

beforeAll(async () => {
  mkdirSync(join(dist, 'data'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<html>home</html>');
  writeFileSync(join(dist, '404.html'), '<html>shell</html>');
  writeFileSync(join(dist, 'data', 'x.json'), '{"ok":true}');
  writeFileSync(join(dist, 'app.js'), 'console.log(1)');
  api = createServer((req, res) => {
    res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json', 'mcp-protocol-version': '2026-07-28' });
    res.end(JSON.stringify({ path: req.url, method: req.method }));
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', () => r()));
  apiPort = (api.address() as { port: number }).port;
  preview = await startPreviewServer({ dir: dist, port: 0, basePath: '/vocab/', api: `http://127.0.0.1:${apiPort}` });
});
afterAll(async () => {
  preview.server.close();
  api.close();
  rmSync(dist, { recursive: true, force: true });
});

describe('serve', () => {
  it('normalizes the site base path', () => {
    expect(normalizeBasePath('/vocab/')).toBe('/vocab/');
    expect(normalizeBasePath('vocab')).toBe('/vocab/');
    expect(normalizeBasePath(undefined)).toBe('/');
    expect(normalizeBasePath('/')).toBe('/');
  });

  it('redirects the origin root into the base path', async () => {
    const res = await fetch(`http://127.0.0.1:${preview.port}/`, { redirect: 'manual' });
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('/vocab/');
  });

  it('serves static files with content types under the base path', async () => {
    const home = await fetch(`http://127.0.0.1:${preview.port}/vocab/`);
    expect(await home.text()).toBe('<html>home</html>');
    const data = await fetch(`http://127.0.0.1:${preview.port}/vocab/data/x.json`);
    expect(data.headers.get('content-type')).toContain('application/json');
    expect(await data.json()).toEqual({ ok: true });
  });

  it('answers a page route with the shell and 200, a missing file with 404', async () => {
    const route = await fetch(`http://127.0.0.1:${preview.port}/vocab/ask`);
    expect(route.status).toBe(200);
    expect(await route.text()).toBe('<html>shell</html>');
    const missing = await fetch(`http://127.0.0.1:${preview.port}/vocab/no-such-chunk.js`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('<html>shell</html>');
  });

  it('proxies the API surface to --api, method and status intact', async () => {
    const get = await fetch(`http://127.0.0.1:${preview.port}/v1/registers`);
    expect(await get.json()).toEqual({ path: '/v1/registers', method: 'GET' });
    const post = await fetch(`http://127.0.0.1:${preview.port}/mcp`, { method: 'POST', body: '{}' });
    expect(post.status).toBe(201);
    expect(post.headers.get('mcp-protocol-version')).toBe('2026-07-28');
  });
});
