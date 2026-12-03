// What the published tarball must contain. The `files` whitelist in
// package.json decides what npm ships; the repo checkout always has
// everything, so a whitelist miss is invisible to every other test — 0.8.0
// shipped without public/embed/glossarist-term.js and the CLI's copy step
// silently found nothing on the consumer's side. This test packs for real.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Everything the installed package needs at runtime: the CLI and its
// helpers, the build-time config it loads, and the assets it copies into
// the consumer's public/ (the embed widget).
const MUST_SHIP = [
  'cli/index.mjs',
  'cli/deployment-origin.mjs',
  'astro.config.mjs',
  'vite.config.ts',
  'public/favicon.svg',
  'public/embed/glossarist-term.js',
];

describe('published package contents (npm pack --dry-run)', () => {
  it('ships every runtime-critical file', () => {
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: pkgRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, npm_config_ignore_scripts: 'true' },
    });
    const pack = JSON.parse(out) as { files: { path: string }[]; entryCount: number }[];
    const shipped = new Set(pack[0].files.map((f) => f.path));
    const missing = MUST_SHIP.filter((p) => !shipped.has(p));
    expect(missing, `not in the tarball (add to package.json "files"): ${missing.join(', ')}`).toEqual([]);
  }, 60_000);
});
