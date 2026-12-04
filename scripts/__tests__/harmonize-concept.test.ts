// loadConceptFile: managed-concept documents (the `data:` wrapper) keep their
// sources under `data.sources` — every OIML recommendation concept does — and
// the harmonizer used to read only the top-level key, dropping 6,031 concepts'
// authoritative citations from the site, the API and inline reference resolution.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConceptFile } from '../lib/harmonize-concept';

const withFile = (name: string, text: string, fn: (path: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'harmonize-'));
  try { fn(join(dir, name)); } finally { rmSync(dir, { recursive: true, force: true }); }
};

const SOURCE = { type: 'authoritative', origin: { ref: { source: 'OIML B 10-1:2004 (E)' } } };

describe('loadConceptFile — concept sources', () => {
  it('reads sources kept under the managed-concept `data` wrapper (OIML shape)', () => {
    const yaml = `---\ndata:\n  identifier: b10-1-2004-10\n  localized_concepts:\n    eng: 1b6fbe41-fd41-56e2-85bd-e1db3e66e2f5\n  domains:\n  - concept_id: b-10\n    source: urn:oiml:pub:b:10:2004\n  sources:\n  - type: authoritative\n    origin:\n      ref:\n        source: OIML B 10-1:2004 (E)\nstatus: valid\n`;
    withFile('c.yaml', yaml, (p) => {
      writeFileSync(p, yaml);
      expect(loadConceptFile(p)._sources).toEqual([SOURCE]);
    });
  });

  it('still reads top-level sources (CIE shape)', () => {
    const yaml = `---\ndata:\n  identifier: 17-21-001\nsources:\n- type: authoritative\n  origin:\n    ref:\n      source: CIE S 017:2020\nstatus: valid\n`;
    withFile('c.yaml', yaml, (p) => {
      writeFileSync(p, yaml);
      expect(loadConceptFile(p)._sources).toEqual([{ type: 'authoritative', origin: { ref: { source: 'CIE S 017:2020' } } }]);
    });
  });

  it('the shipped generate-data bundle carries the same fix (source/bundle drift guard)', () => {
    const bundle = readFileSync(resolve(process.cwd(), 'scripts', 'generate-data.js'), 'utf8');
    expect(bundle).toContain('mc.data?.sources ?? mc.sources');
  });
});
