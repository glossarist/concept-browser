// loadConceptFile: managed-concept documents (the `data:` wrapper) keep their
// sources under `data.sources` — every OIML recommendation concept does — and
// the harmonizer used to read only the top-level key, dropping 6,031 concepts'
// authoritative citations from the site, the API and inline reference resolution.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConceptFile } from '../lib/harmonize-concept';

const load = (yaml: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'harmonize-'));
  try { const file = join(dir, 'c.yaml'); writeFileSync(file, yaml); return loadConceptFile(file); } finally { rmSync(dir, { recursive: true, force: true }); }
};

describe('loadConceptFile — concept sources', () => {
  it('reads sources kept under the managed-concept `data` wrapper (OIML shape)', () => {
    const c = load(`---\ndata:\n  identifier: b10-1-2004-10\n  localized_concepts:\n    eng: 1b6fbe41-fd41-56e2-85bd-e1db3e66e2f5\n  domains:\n  - concept_id: b-10\n    source: urn:oiml:pub:b:10:2004\n  sources:\n  - type: authoritative\n    origin:\n      ref:\n        source: OIML B 10-1:2004 (E)\nstatus: valid\n`) as Record<string, unknown>;
    expect(c.termid).toBe('b10-1-2004-10');
    expect(c._sources).toEqual([{ type: 'authoritative', origin: { ref: { source: 'OIML B 10-1:2004 (E)' } } }]);
  });

  it('still reads top-level sources (CIE shape)', () => {
    const c = load(`---\ndata:\n  identifier: 17-21-001\nsources:\n- type: authoritative\n  origin:\n    ref:\n      source: CIE S 017:2020\nstatus: valid\n`) as Record<string, unknown>;
    expect(c._sources).toEqual([{ type: 'authoritative', origin: { ref: { source: 'CIE S 017:2020' } } }]);
  });

  it('leaves _sources absent when the concept declares none (VIM entries cite nothing)', () => {
    const c = load(`---\ndata:\n  identifier: '1.1'\nstatus: valid\n`) as Record<string, unknown>;
    expect(c._sources).toBeUndefined();
  });
});
