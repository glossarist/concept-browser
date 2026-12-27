/**
 * readShaclShapeCount tests — the shape count a verification receipt names
 * (issue #338).
 *
 * Counts distinct `sh:NodeShape` declarations. An unreadable or unparseable
 * file yields `null` — the receipt then carries an absent count instead of a
 * fabricated one.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readShaclShapeCount } from '../lib/shacl-shapes';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VENDORED = join(__dirname, '..', '..', 'data', 'concept-model', 'shapes', 'glossarist.shacl.ttl');

const SHAPES = `@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix gloss: <https://www.glossarist.org/ontologies/> .

gloss:ConceptShape a sh:NodeShape ;
  sh:targetClass gloss:Concept .

gloss:LocalizedConceptShape a sh:NodeShape ;
  sh:targetClass gloss:LocalizedConcept .

# One shape, two a-sh-NodeShape triples on the same subject — counts once.
gloss:ExpressionShape a sh:NodeShape, sh:NodeShape ;
  sh:targetClass gloss:Expression .
`;

describe('readShaclShapeCount', () => {
  it('counts distinct sh:NodeShape subjects', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shacl-shapes-'));
    try {
      const file = join(dir, 'shapes.ttl');
      writeFileSync(file, SHAPES);
      expect(await readShaclShapeCount(file)).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the vendored shapes file the build actually ships', async () => {
    const count = await readShaclShapeCount(VENDORED);
    expect(count).not.toBeNull();
    expect(count!).toBeGreaterThan(10);
  });

  it('returns null for a missing file rather than an invented count', async () => {
    expect(await readShaclShapeCount('/does/not/exist.ttl')).toBeNull();
  });

  it('returns null for an unparseable file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shacl-shapes-'));
    try {
      const file = join(dir, 'broken.ttl');
      writeFileSync(file, 'this is not turtle <<<');
      expect(await readShaclShapeCount(file)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
