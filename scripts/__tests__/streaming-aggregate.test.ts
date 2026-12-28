// Streaming aggregate writers (concept-browser#339).
//
// The streaming path must reproduce glossarist's emitOutputSet output byte
// for byte for both aggregate formats — over two registers, over a
// register whose concepts share a subject (partitive member quads attach to
// the member's IRI and to urn: refs, so more than one concept emits quads
// for the same node), over a single-node register and over an empty one.

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Concept, PartitiveHyperedge, emitOutputSet, naturalSort, parseConceptYaml } from 'glossarist';
import { StreamingAggregate } from '../lib/streaming-aggregate';
import { buildConceptUriPrefix } from '../lib/concept-uri';

interface RegisterFixture {
  registerId: string;
  uriBase: string;
  languageOrder?: readonly string[];
  conceptUriPrefix?: string;
  concepts: Concept[];
}

function richConcept(id: string, opts: { languages?: readonly string[] } = {}): Concept {
  const languages = opts.languages ?? ['eng', 'fra'];
  const localizations: Record<string, unknown> = {};
  if (languages.includes('eng')) {
    localizations.eng = {
      terms: [
        { designation: `Term ${id}`, normative_status: 'preferred' },
        { designation: `Alias ${id}`, normative_status: 'admitted' },
      ],
      definition: [{ content: `Definition of ${id}.` }],
      notes: [{ content: `Note one for ${id}.` }, { content: 'Note two.' }],
      examples: [{ content: 'An example.' }],
    };
  }
  if (languages.includes('fra')) {
    localizations.fra = {
      terms: [{ designation: `Terme ${id}`, normative_status: 'preferred' }],
      definition: [{ content: `Définition de ${id}.` }],
    };
  }
  return new Concept({
    id,
    termid: id,
    status: 'valid',
    domains: [{ conceptId: 'section-1' }],
    sources: [{
      type: 'authoritative',
      origin: { ref: { source: 'VOCAB-A', id: '1' }, link: 'https://example.test/source' },
    }],
    localizations,
  });
}

function bareConcept(id: string): Concept {
  return new Concept({ id, termid: id });
}

function partitiveRelation(comprehensiveId: string, members: unknown[]): PartitiveHyperedge {
  return new PartitiveHyperedge({
    comprehensive: { source: 'VOCAB-A', id: comprehensiveId },
    members: members as never,
    completeness: 'complete',
  });
}

function registerA(): RegisterFixture {
  // 1-1-020 is the member a partitive relation points at: the carrier's
  // member quads land on 1-1-020's own concept IRI. Two concepts also
  // reference an id-less external member, which lands on the shared
  // urn:glossarist:EXTERNAL: subject.
  const member = richConcept('1-1-020', { languages: ['eng'] });
  const carrier = new Concept({
    id: '1-1-030',
    termid: '1-1-030',
    localizations: { eng: { terms: [{ designation: 'Carrier', normative_status: 'preferred' }] } },
    relations: [
      partitiveRelation('1-1-030', [
        { ref: { source: 'VOCAB-A', id: '1-1-020' }, presence: 'required', count: 'exactly_one', is_delimiting: true },
        { ref: { source: 'EXTERNAL' }, presence: 'optional' },
      ]),
    ],
  });
  const secondCarrier = new Concept({
    id: '1-1-050',
    termid: '1-1-050',
    localizations: { eng: { terms: [{ designation: 'Other carrier', normative_status: 'preferred' }] } },
    relations: [
      partitiveRelation('1-1-050', [
        { ref: { source: 'EXTERNAL' }, presence: 'required', count: 'at_least_one' },
        { ref: { source: 'VOCAB-A', id: '1-1-040' }, presence: 'optional' },
      ]),
    ],
  });
  return {
    registerId: 'vocab-a',
    uriBase: 'https://example.test',
    languageOrder: ['fra', 'eng'],
    conceptUriPrefix: 'https://example.test/dataset/vocab-a/concept/',
    concepts: [richConcept('1-1-010'), member, carrier, bareConcept('1-1-040'), secondCarrier],
  };
}

function registerB(): RegisterFixture {
  return {
    registerId: 'other-vocab',
    uriBase: 'https://other.example.org',
    languageOrder: ['eng'],
    concepts: [
      richConcept('2-1-001', { languages: ['eng'] }),
      richConcept('2-1-002', { languages: ['eng', 'fra'] }),
      bareConcept('2-1-003'),
    ],
  };
}

interface StreamedResult {
  csv: string;
  jsonld: string;
  concepts: number;
  nodes: number;
  sharedNodes: number;
}

function stream(fixture: RegisterFixture, concepts: Concept[] = fixture.concepts): StreamedResult {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'streaming-aggregate-'));
  try {
    const csvPath = path.join(dir, `${fixture.registerId}.csv`);
    const jsonldPath = path.join(dir, `${fixture.registerId}.jsonld`);
    const sourceOf = new Map<string, Concept>();
    concepts.forEach((concept, i) => sourceOf.set(`concept-${i}.yaml`, concept));
    const aggregate = new StreamingAggregate({
      registerId: fixture.registerId,
      uriBase: fixture.uriBase,
      languageOrder: fixture.languageOrder,
      conceptUriPrefix: fixture.conceptUriPrefix,
      csvPath,
      jsonldPath,
      reloadConcept: (file) => sourceOf.get(file) ?? null,
      spoolDir: dir,
    });
    for (const [file, concept] of sourceOf) aggregate.addConcept(concept, file);
    const result = aggregate.finish();
    return {
      csv: fs.readFileSync(csvPath, 'utf8'),
      jsonld: fs.readFileSync(jsonldPath, 'utf8'),
      concepts: result.concepts,
      nodes: result.nodes,
      sharedNodes: result.sharedNodes,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function inMemory(fixture: RegisterFixture, concepts: Concept[] = fixture.concepts) {
  return emitOutputSet(concepts, {
    registerId: fixture.registerId,
    uriBase: fixture.uriBase,
    formats: ['csv', 'jsonld'],
    languageOrder: fixture.languageOrder,
    conceptUriPrefix: fixture.conceptUriPrefix,
  });
}

describe('StreamingAggregate parity with emitOutputSet', () => {
  it('register A: CSV and JSON-LD are byte-identical to the in-memory writers', async () => {
    const fixture = registerA();
    const reference = await inMemory(fixture);
    const streamed = stream(fixture);
    expect(streamed.csv).toBe(reference.csv);
    expect(streamed.jsonld).toBe(reference.jsonld);
    expect(streamed.concepts).toBe(fixture.concepts.length);
    expect(streamed.nodes).toBeGreaterThan(fixture.concepts.length);
  });

  it('register A: shared subjects are detected and rebuilt into one node each', async () => {
    const fixture = registerA();
    const streamed = stream(fixture);
    // 1-1-020 and 1-1-040's concept IRIs (member quads from the carriers)
    // and urn:glossarist:EXTERNAL: (member quads from 1-1-030 and 1-1-050).
    expect(streamed.sharedNodes).toBe(3);
    const doc = JSON.parse(streamed.jsonld);
    const ids = (doc['@graph'] as { '@id': string }[]).map((n) => n['@id']);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('register B: CSV and JSON-LD are byte-identical to the in-memory writers', async () => {
    const fixture = registerB();
    const reference = await inMemory(fixture);
    const streamed = stream(fixture);
    expect(streamed.csv).toBe(reference.csv);
    expect(streamed.jsonld).toBe(reference.jsonld);
    expect(streamed.sharedNodes).toBe(0);
  });

  it('single-node register: a lone bare concept matches the in-memory single-node document', async () => {
    const fixture: RegisterFixture = {
      registerId: 'solo',
      uriBase: 'https://solo.example.test',
      concepts: [bareConcept('9-1')],
    };
    const reference = await inMemory(fixture);
    const streamed = stream(fixture);
    expect(streamed.csv).toBe(reference.csv);
    expect(streamed.jsonld).toBe(reference.jsonld);
    expect(streamed.nodes).toBe(1);
  });

  it('empty register: header-only CSV and context-only JSON-LD match the in-memory writers', async () => {
    const fixture: RegisterFixture = {
      registerId: 'empty',
      uriBase: 'https://empty.example.test',
      concepts: [],
    };
    const reference = await inMemory(fixture);
    const streamed = stream(fixture);
    expect(streamed.csv).toBe(reference.csv);
    expect(streamed.jsonld).toBe(reference.jsonld);
    expect(streamed.nodes).toBe(0);
  });
});

// ── end to end through the generator ────────────────────────────────────────

function conceptYaml(id: string, langs: Record<string, string>, extra = ''): string {
  const lines = [`termid: "${id}"`];
  for (const [lang, designation] of Object.entries(langs)) {
    lines.push(`${lang}:`);
    lines.push('  terms:');
    lines.push(`  - designation: "${designation}"`);
    lines.push('    normative_status: preferred');
    lines.push('  definition:');
    lines.push(`  - content: "Definition of ${id}."`);
    lines.push('  entry_status: valid');
  }
  if (extra) lines.push(extra);
  return lines.join('\n') + '\n';
}

describe('generate-data end to end: streamed aggregate files equal emitOutputSet', () => {
  it('two-register fixture, with a shared partitive-member subject', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'streaming-aggregate-e2e-'));
    const generator = path.resolve('scripts/generate-data.ts');
    const tsx = path.resolve('node_modules/tsx/dist/loader.mjs');
    const uriBase = 'https://e2e.example.test';
    const write = (rel: string, content: string) => {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };
    try {
      write('site-config.json', JSON.stringify({
        id: 'streaming-e2e',
        title: 'Streaming E2E',
        uri_base: uriBase,
        datasets: [
          { id: 'alpha', title: 'Alpha', local_path: 'alpha', languages: ['eng'] },
          { id: 'beta', title: 'Beta', local_path: 'beta', languages: ['fra', 'eng'], language_order: ['eng', 'fra'] },
        ],
      }));

      write('alpha/concepts/1-1-010.yaml', conceptYaml('1-1-010', { eng: 'Alpine' }));
      write('alpha/concepts/1-1-020.yaml', conceptYaml('1-1-020', { eng: 'Member' }));
      write('alpha/concepts/1-1-030.yaml', conceptYaml('1-1-030', { eng: 'Carrier' }, [
        'partitive_relations:',
        '- comprehensive:',
        '    source: ALPHA',
        '    id: "1-1-030"',
        '  members:',
        '  - ref:',
        '      source: ALPHA',
        '      id: "1-1-020"',
        '    presence: required',
        '    count: exactly_one',
        '  - ref:',
        '      source: EXTERNAL',
        '    presence: optional',
        '  completeness: complete',
      ].join('\n')));
      write('beta/concepts/2-1-001.yaml', conceptYaml('2-1-001', { eng: 'Beta one', fra: 'Bêta un' }));
      write('beta/concepts/2-1-002.yaml', conceptYaml('2-1-002', { fra: 'Bêta deux' }));

      execFileSync(process.execPath, ['--import', tsx, generator], {
        cwd: root,
        env: { ...process.env, SITE_CONFIG: path.join(root, 'site-config.json'), GCB_WORKERS: '0' },
        stdio: 'pipe',
        timeout: 180_000,
      });

      const registers: { id: string; languageOrder: string[] }[] = [
        { id: 'alpha', languageOrder: ['eng'] },
        { id: 'beta', languageOrder: ['eng', 'fra'] },
      ];
      for (const reg of registers) {
        const dir = path.join(root, reg.id, 'concepts');
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.yaml'))
          .sort((a, b) => naturalSort(a.replace('.yaml', ''), b.replace('.yaml', '')));
        const concepts = files.map((f) => parseConceptYaml(fs.readFileSync(path.join(dir, f), 'utf8'), f));
        const reference = await emitOutputSet(concepts, {
          registerId: reg.id,
          uriBase,
          formats: ['csv', 'jsonld'],
          languageOrder: reg.languageOrder,
          conceptUriPrefix: buildConceptUriPrefix(uriBase, reg.id),
        });
        const outDir = path.join(root, 'public', 'data', reg.id);
        expect(fs.readFileSync(path.join(outDir, `${reg.id}.csv`), 'utf8')).toBe(reference.csv);
        expect(fs.readFileSync(path.join(outDir, `${reg.id}.jsonld`), 'utf8')).toBe(reference.jsonld);
      }
      // The partitive member quads attach to 1-1-020's IRI, so the
      // generator took the shared-subject path for alpha: one node carries
      // both 1-1-020's own quads (@type) and the carrier's member quads.
      const alphaJsonld = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'alpha', 'alpha.jsonld'), 'utf8'));
      const graph = alphaJsonld['@graph'] as Record<string, unknown>[];
      const ids = graph.map((n) => String(n['@id']));
      expect(new Set(ids).size).toBe(ids.length);
      const memberNode = graph.find((n) => String(n['@id']).endsWith('/concept/1-1-020'));
      expect(memberNode).toBeTruthy();
      expect(Object.keys(memberNode!)).toContain('@type');
      expect(Object.keys(memberNode!)).toContain('gloss:presence');
      expect(graph.find((n) => n['@id'] === 'urn:glossarist:EXTERNAL:')).toBeTruthy();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 300_000);
});
