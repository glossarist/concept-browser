/**
 * EditionDiffView mount tests — the honest-degradation paths and the
 * static lineage orientation.
 *
 * The field-level diff engine itself is covered purely in
 * edition-diff.test.ts; here the VIEW is exercised against a mocked
 * static-data deployment (two vim editions in datasets.json) to pin:
 *   1. no lineage.json on either side → "does not model edition
 *      supersession",
 *   2. a real lineage edge → paired-concept diff with changed badges
 *      and the unmatched remainder,
 *   3. the from-edition absent from the deployment → the not-available
 *      warning instead of a fabricated empty diff,
 *   4. emitted rows (composite `toUuid`, read from the newer
 *      edition) oriented into older → newer pairs, and third-edition
 *      rows excluded rather than mis-paired.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import EditionDiffView from '../views/EditionDiffView.vue';
import { createTestRouter, setupPinia, makeManifest } from './test-helpers';
import { resetFactory } from '../adapters/factory';
import type { JsonLdConcept } from '../adapters/jsonld-types';

/** Real vim-1984 concept 1.01 wire document (trimmed). */
const VIM_1984_1_01: JsonLdConcept = {
  '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-1984/concept/1.01',
  '@type': 'gl:Concept',
  'gl:identifier': '1.01',
  'gl:localizedConcept': {
    eng: {
      '@id': 'https://oimlsmart.github.io/vocab/vim-1984/concept/1.01/eng',
      '@type': 'gl:LocalizedConcept',
      'gl:languageCode': 'eng',
      'gl:entryStatus': 'valid',
      'gl:designation': [
        { '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': '(measurable) quantity' },
      ],
      'gl:definition': [
        {
          '@type': 'gl:DetailedDefinition',
          'gl:content':
            'An attribute of a phenomenon, body or substance, which may be distinguished qualitatively and determined quantitatively.',
        },
      ],
    },
  },
};

/** Real vim-2012 concept 1.1 wire document (trimmed). */
const VIM_2012_1_1: JsonLdConcept = {
  '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.1',
  '@type': 'gl:Concept',
  'gl:identifier': '1.1',
  'gl:localizedConcept': {
    eng: {
      '@id': 'https://oimlsmart.github.io/vocab/vim-2012/concept/1.1/eng',
      '@type': 'gl:LocalizedConcept',
      'gl:languageCode': 'eng',
      'gl:entryStatus': 'valid',
      'gl:designation': [
        { '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'quantity' },
      ],
      'gl:definition': [
        {
          '@type': 'gl:DetailedDefinition',
          'gl:content':
            'property of a phenomenon, body, or substance, where the property has a magnitude that can be expressed as a number and a reference',
        },
      ],
    },
  },
};

const REGISTRY = [
  { id: 'vim-1984', manifestUrl: '/data/vim-1984/manifest.json' },
  { id: 'vim-2012', manifestUrl: '/data/vim-2012/manifest.json' },
];

const manifests: Record<string, Record<string, unknown>> = {
  'vim-1984': { id: 'vim-1984', title: 'OIML V 1984 edition', ref: 'OIML V 1:1984', conceptCount: 2, languages: ['eng'] },
  'vim-2012': { id: 'vim-2012', title: 'OIML V 2-200:2012', ref: 'OIML V 2-200:2012', conceptCount: 2, languages: ['eng'] },
};

const indexes: Record<string, Record<string, unknown>> = {
  'vim-1984': {
    registerId: 'vim-1984',
    schemaVersion: '1.0.0',
    conceptCount: 2,
    chunkSize: 500,
    chunks: [],
    concepts: [
      { id: '1.01', designations: { eng: '(measurable) quantity' }, eng: '(measurable) quantity', status: 'valid' },
      { id: '9.9', designations: { eng: '1984-only concept' }, eng: '1984-only concept', status: 'valid' },
    ],
  },
  'vim-2012': {
    registerId: 'vim-2012',
    schemaVersion: '1.0.0',
    conceptCount: 2,
    chunkSize: 500,
    chunks: [],
    concepts: [
      { id: '1.1', designations: { eng: 'quantity' }, eng: 'quantity', status: 'valid' },
      { id: '9.9', designations: { eng: 'still here' }, eng: 'still here', status: 'valid' },
    ],
  },
};

const wire: Record<string, JsonLdConcept> = {
  '/data/vim-1984/concepts/1.01.json': VIM_1984_1_01,
  '/data/vim-2012/concepts/1.1.json': VIM_2012_1_1,
};

/** Route a mocked fetch by path. `lineage` maps register → body or null (404). */
function installFetch(lineage: Record<string, unknown | null>, registry: unknown[] = REGISTRY): void {
  globalThis.fetch = vi.fn().mockImplementation(async (url: string | URL | Request) => {
    const path = typeof url === 'string' ? url : url instanceof URL ? url.pathname : url.url;
    const respond = (body: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(body) });
    if (path === '/datasets.json') return respond(registry);
    const manifestMatch = path.match(/^\/data\/([^/]+)\/manifest\.json$/);
    if (manifestMatch && manifests[manifestMatch[1]!]) return respond(makeManifest(manifests[manifestMatch[1]!] as never));
    const indexMatch = path.match(/^\/data\/([^/]+)\/index\.json$/);
    if (indexMatch && indexes[indexMatch[1]!]) return respond(indexes[indexMatch[1]!]);
    if (path.endsWith('/lineage.json')) {
      const register = path.match(/^\/data\/([^/]+)\/lineage\.json$/)?.[1];
      const body = register ? lineage[register] : undefined;
      if (body === undefined || body === null) return { ok: false, status: 404, json: () => Promise.resolve({}) };
      return respond(body);
    }
    if (wire[path]) return respond(wire[path]);
    return { ok: false, status: 404, json: () => Promise.resolve({}) };
  }) as unknown as typeof fetch;
}

let originalFetch: typeof globalThis.fetch;

beforeEach(() => {
  resetFactory();
  originalFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

async function mountDiff(props = { registerId: 'vim-2012', fromEdition: 'vim-1984', toEdition: 'vim-2012' }) {
  const pinia = setupPinia();
  const router = await createTestRouter('dataset', '/dataset/vim-2012/diff/vim-1984/vim-2012');
  const wrapper = mount(EditionDiffView, {
    global: { plugins: [pinia, router] },
    props,
  });
  await flushPromises();
  await flushPromises();
  return wrapper;
}

describe('EditionDiffView — honest empty', () => {
  it('says the dataset does not model supersession when no lineage.json exists', async () => {
    installFetch({ 'vim-1984': null, 'vim-2012': null });
    const wrapper = await mountDiff();
    expect(wrapper.text()).toContain('This dataset does not model edition supersession.');
    expect(wrapper.text()).toContain('cross-register supersedes/equivalent edges');
    // No invented pairs, no fabricated unmatched counts.
    expect(wrapper.text()).not.toContain('Paired concepts');
    expect(wrapper.text()).not.toContain('Unmatched concepts');
  });

  it('treats an explicit empty lineage.json as the honest no-supersession state', async () => {
    // The static emitter writes the file for every register; zero edges
    // means the dataset does not model edition supersession.
    installFetch({ 'vim-1984': null, 'vim-2012': { registerId: 'vim-2012', edgeCount: 0, edges: [] } });
    const wrapper = await mountDiff();
    expect(wrapper.text()).toContain('This dataset does not model edition supersession.');
    expect(wrapper.text()).not.toContain('Paired concepts');
  });
});

describe('EditionDiffView — paired diff', () => {
  it('renders the paired concept with kind, note, changed badges and unmatched lists', async () => {
    installFetch({
      'vim-2012': { edges: [{ fromUuid: '1.01', toUuid: '1.1', kind: 'supersededBy', note: 'OIML V 2-200:2012 edition' }] },
    });
    const wrapper = await mountDiff();
    const text = wrapper.text();
    expect(text).toContain('Edition diff:');
    expect(text).toContain('OIML V 1:1984');
    expect(text).toContain('OIML V 2-200:2012');
    expect(text).toContain('Paired concepts (1)');
    expect(text).toContain('supersededBy');
    expect(text).toContain('OIML V 2-200:2012 edition');
    // Field-level diff content from both editions.
    expect(text).toContain('(measurable) quantity');
    expect(text).toContain('An attribute of a phenomenon');
    expect(text).toContain('property of a phenomenon');
    // Diff-kind badges and the managed-view field anchor.
    expect(wrapper.findAll('.badge.changed').length).toBeGreaterThan(0);
    expect(wrapper.findAll('.entry.changed').length).toBeGreaterThan(0);
    expect(text).toContain('designations[0].term');
    // Unmatched remainder, honest per side, with the unlinked 9.9.
    expect(text).toContain('Unmatched concepts');
    expect(text).toContain('Only in OIML V 1:1984 (1)');
    expect(text).toContain('Only in OIML V 2-200:2012 (1)');
    expect(text).toContain('9.9');
  });

  it('counts unresolvable edges honestly instead of showing them as pairs', async () => {
    installFetch({
      'vim-2012': {
        edges: [
          { fromUuid: '1.01', toUuid: '1.1', kind: 'supersededBy', note: '' },
          { fromUuid: 'server-uuid-a', toUuid: 'server-uuid-b', kind: 'supersededBy', note: '' },
        ],
      },
    });
    const wrapper = await mountDiff();
    const text = wrapper.text();
    expect(text).toContain('Paired concepts (1)');
    expect(text).toContain('did not resolve against these two editions');
    expect(text).not.toContain('server-uuid-a');
  });

  it('orients emitted rows (composite toUuid read from the newer edition) into older → newer pairs', async () => {
    // What the static emitter writes into vim-2012/lineage.json: the 2012
    // concept is the SOURCE (fromUuid), the 1984 concept is named by the
    // composite toUuid. The diff reads 1984 → 2012, so the view flips it.
    installFetch({
      'vim-2012': {
        registerId: 'vim-2012',
        edgeCount: 1,
        edges: [{ fromUuid: '1.1', toUuid: 'vim-1984:1.01', kind: 'supersedes', note: 'modeled in dataset' }],
      },
    });
    const wrapper = await mountDiff();
    const text = wrapper.text();
    expect(text).toContain('Paired concepts (1)');
    // Predicate inverted with the endpoints so the row reads honestly.
    expect(text).toContain('supersededBy');
    expect(text).toContain('modeled in dataset');
    // Field-level diff content from both editions, resolved per side.
    expect(text).toContain('(measurable) quantity');
    expect(text).toContain('An attribute of a phenomenon');
    expect(text).toContain('property of a phenomenon');
    expect(wrapper.findAll('.badge.changed').length).toBeGreaterThan(0);
    // Unmatched remainder unchanged by orientation.
    expect(text).toContain('Only in OIML V 1:1984 (1)');
    expect(text).toContain('Only in OIML V 2-200:2012 (1)');
  });

  it('counts edges naming a third edition as excluded instead of pairing them', async () => {
    installFetch({
      'vim-2012': {
        edges: [
          { fromUuid: '1.01', toUuid: '1.1', kind: 'supersededBy', note: '' },
          // Belongs to the vim-2007 → vim-1993 pair, not this one. Its plain
          // from-side id would collide with a real vim-1984 id if paired.
          { fromUuid: '1.01', toUuid: 'vim-1993:1.01', kind: 'supersedes', note: '' },
        ],
      },
    });
    const wrapper = await mountDiff();
    const text = wrapper.text();
    expect(text).toContain('Paired concepts (1)');
    expect(text).toContain('1 lineage edge(s) did not resolve against these two editions');
    expect(text).toContain('Only in OIML V 1:1984 (1)');
  });
});

describe('EditionDiffView — from-edition not deployed', () => {
  it('warns instead of fabricating a diff when the from-edition is absent', async () => {
    installFetch({}, [{ id: 'vim-2012', manifestUrl: '/data/vim-2012/manifest.json' }]);
    const wrapper = await mountDiff();
    expect(wrapper.text()).toContain('Earlier edition not available');
    expect(wrapper.text()).toContain('vim-1984');
    expect(wrapper.text()).not.toContain('Paired concepts');
  });

  it('bounds concurrent concept-document fetches (a 300-pair comparison must not fan out 600 requests at once)', async () => {
    // Live, the 1,312-pair CIE comparison fired every document request at
    // once and Chromium refused most of them (ERR_INSUFFICIENT_RESOURCES).
    const N = 300;
    const manyWire: Record<string, JsonLdConcept> = {};
    for (let i = 0; i < N; i++) {
      const id = `p-${String(i).padStart(3, '0')}`;
      manyWire[`/data/vim-1984/concepts/${id}.json`] = { ...VIM_1984_1_01, 'gl:identifier': id } as JsonLdConcept;
      manyWire[`/data/vim-2012/concepts/${id}.json`] = { ...VIM_2012_1_1, 'gl:identifier': id } as JsonLdConcept;
    }
    let inFlight = 0, peak = 0, served = 0;
    globalThis.fetch = vi.fn().mockImplementation(async (url: string | URL | Request) => {
      const path = typeof url === 'string' ? url : url instanceof URL ? url.pathname : url.url;
      const respond = (body: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(body) });
      if (path === '/datasets.json') return respond(REGISTRY);
      const manifestMatch = path.match(/^\/data\/([^/]+)\/manifest\.json$/);
      if (manifestMatch && manifests[manifestMatch[1]!]) return respond(makeManifest(manifests[manifestMatch[1]!] as never));
      const indexMatch = path.match(/^\/data\/([^/]+)\/index\.json$/);
      if (indexMatch && indexes[indexMatch[1]!]) return respond(indexes[indexMatch[1]!]);
      if (path.endsWith('/vim-2012/lineage.json')) {
        return respond({ registerId: 'vim-2012', edgeCount: N, edges: Array.from({ length: N }, (_, i) => ({ fromUuid: `p-${String(i).padStart(3, '0')}`, toUuid: `vim-1984:p-${String(i).padStart(3, '0')}`, kind: 'supersedes', note: 'modeled in dataset' })) });
      }
      if (manyWire[path]) {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 2));
        inFlight--;
        served++;
        return respond(manyWire[path]);
      }
      return { ok: false, status: 404, json: () => Promise.resolve({}) };
    }) as unknown as typeof fetch;

    const wrapper = await mountDiff();
    await vi.waitFor(() => expect(wrapper.text()).toContain(`Paired concepts (${N})`), { timeout: 20_000 });
    expect(served).toBe(2 * N);
    // 12 per edition, and the two editions load in parallel.
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(24);
  }, 30_000);
});
