// Equivalence gate for the compiled script twins (#289): every committed
// `scripts/*.js` twin must be byte-identical to a fresh sequential compile of
// its `scripts/*.ts` source. A twin that was bundled from a sibling read
// mid-rewrite (`void 0` in place of an import) fails here before a release.
import { build } from 'esbuild';
import { globSync } from 'glob';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

// Mirrors scripts/build-scripts.mjs (same set, same options, sequential).
const DEV_ONLY = new Set(['scripts/smoke.ts']);
const files = globSync('scripts/*.ts').filter((f) => !f.includes('__tests__') && !DEV_ONLY.has(f));
const outDir = mkdtempSync(join(tmpdir(), 'twins-'));
const stale = [];
try {
  for (const file of files) {
    const fresh = join(outDir, file.replace(/\.ts$/, '.js'));
    await build({ entryPoints: [file], bundle: true, format: 'esm', platform: 'node', outfile: fresh, packages: 'external', sourcemap: false, logLevel: 'silent' });
    const committed = readFileSync(file.replace(/\.ts$/, '.js'));
    if (!committed.equals(readFileSync(fresh))) stale.push(relative(process.cwd(), file.replace(/\.ts$/, '.js')));
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
if (stale.length) {
  console.error(`stale or corrupt twins (run \`npm run build:scripts\` and commit):\n  ${stale.join('\n  ')}`);
  process.exit(1);
}
console.log(`twins OK: ${files.length} committed twins are byte-identical to a fresh sequential build`);
