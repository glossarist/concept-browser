/**
 * Edition diff (ROADMAP 2.7 P1) — pure module tests.
 *
 * Fixtures are the REAL vim wire shapes across two OIML VIM editions:
 * vim-1984 concept 1.01 and vim-2012 concept 1.1 (the same physical
 * concept, "quantity", as actually deployed at
 * oimlsmart.github.io/vocab — ids, terms, and definition wording are
 * the real ones; long note bodies are trimmed to two entries).
 *
 * Covered: paired field-level diff (managed projection, same engine as
 * the proposal review), unmanaged-wire-field invisibility, added
 * languages, missing-edge endpoints, unrelated-edge exclusion, unmatched
 * reporting (numeric-aware order), the honest-empty state (edges []),
 * parseLineageFile tolerance, and input no-mutation (deep-frozen
 * fixtures — any mutation throws in strict mode).
 *
 * Orientation: the static pipeline emits `data/<register>/lineage.json`
 * as camelCase `LineageEdge` rows written from the newer edition's side
 * — `fromUuid` is the file owner's concept (the superseding edition),
 * `toUuid` is `<register>:<concept id>` naming the older edition's
 * concept. The diff always reads older → newer, so `orientLineageEdges`
 * turns the rows into diff-oriented edges. The 84 real vim-2012 →
 * vim-2007 supersedes edges (deployed edges.json) exercise the whole
 * consumer path.
 */
import { describe, expect, it } from 'vitest';
import { editionDiff, orientLineageEdges, parseLineageFile, unmatchedConcepts } from '../lib/edition-diff';
import type { LineageEdge } from '../lib/edition-diff';
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../adapters/jsonld-types';
import fixture from './__fixtures__/vim-lineage-2012-2007.json';

/** Real vim-1984 concept 1.01 — "(measurable) quantity" (eng + fra). */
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
      'gl:notes': [
        {
          '@type': 'gl:DetailedDefinition',
          'gl:content': 'Measurable quantities are also called physical quantities.',
        },
      ],
      'gl:dates': [{ 'gl:dateType': 'accepted', 'gl:date': '1984-01-01T00:00:00+00:00' }],
    },
    fra: {
      '@id': 'https://oimlsmart.github.io/vocab/vim-1984/concept/1.01/fra',
      '@type': 'gl:LocalizedConcept',
      'gl:languageCode': 'fra',
      'gl:entryStatus': 'valid',
      'gl:designation': [
        { '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'grandeur (mesurable)' },
      ],
      'gl:definition': [
        {
          '@type': 'gl:DetailedDefinition',
          'gl:content':
            "Attribut d'un phénomène, d'un corps ou d'une substance, qui est susceptible d'être distingué qualitativement et déterminé quantitativement.",
        },
      ],
    },
  },
};

/** Real vim-2012 concept 1.1 — "quantity" (eng + fra), notes trimmed. */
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
      'gl:notes': [
        {
          '@type': 'gl:DetailedDefinition',
          'gl:content': 'Measurable quantities are also called physical quantities.',
        },
        {
          '@type': 'gl:DetailedDefinition',
          'gl:content':
            'Symbols for quantities are given in the ISO 80000 and IEC 80000 series Quantities and units.',
        },
      ],
      'gl:dates': [{ 'gl:dateType': 'accepted', 'gl:date': '2012-01-01T00:00:00+00:00' }],
      // Unmanaged wire fields differ across editions — the managed-view
      // diff must never surface them (see the invisibility test below).
      'gl:references': [
        { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.9', 'gl:term': 'measurement unit' },
      ],
    },
    fra: {
      '@id': 'https://oimlsmart.github.io/vocab/vim-2012/concept/1.1/fra',
      '@type': 'gl:LocalizedConcept',
      'gl:languageCode': 'fra',
      'gl:entryStatus': 'valid',
      'gl:designation': [
        { '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'grandeur' },
      ],
      'gl:definition': [
        {
          '@type': 'gl:DetailedDefinition',
          'gl:content':
            "propriété d'un phénomène, d'un corps ou d'une substance, que l'on peut exprimer quantitativement sous forme d'un nombre et d'une référence",
        },
      ],
    },
  },
};

const VIM_EDGE: LineageEdge = { fromUuid: '1.01', toUuid: '1.1', kind: 'supersededBy', note: 'OIML V 2-200:2012 edition' };

/** Identical managed content on both sides — exercises the empty-diff path. */
const UNCHANGED_CONCEPT: JsonLdConcept = {
  'gl:identifier': '2.1',
  'gl:localizedConcept': {
    eng: {
      'gl:languageCode': 'eng',
      'gl:entryStatus': 'valid',
      'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'measurement' }],
      'gl:definition': [{ 'gl:content': 'set of operations having the object of determining a value of a quantity' }],
    },
  },
};

function deepFreeze<T>(value: T): T {
  if (value != null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

describe('editionDiff — paired concepts', () => {
  it('pairs the real vim-1984 → vim-2012 supersession edge with field-level diffs', () => {
    const result = editionDiff(
      'vim-1984',
      'vim-2012',
      [VIM_EDGE],
      new Map([['1.01', VIM_1984_1_01]]),
      new Map([['1.1', VIM_2012_1_1]]),
    );

    expect(result.hasLineage).toBe(true);
    expect(result.pairs).toHaveLength(1);
    const pair = result.pairs[0]!;
    expect(pair.status).toBe('diffed');
    expect(pair.kind).toBe('supersededBy');
    expect(pair.note).toBe('OIML V 2-200:2012 edition');
    expect(pair.fromIdentifier).toBe('1.01');
    expect(pair.toIdentifier).toBe('1.1');

    // Languages are the union of both sides, sorted.
    expect(pair.languages.map((l) => l.language)).toEqual(['eng', 'fra']);
    expect(pair.languages.every((l) => !l.isNewLanguage)).toBe(true);

    const eng = pair.languages.find((l) => l.language === 'eng')!;
    const fields = Object.fromEntries(eng.entries.map((e) => [e.field, e]));

    // Term narrowed: "(measurable) quantity" → "quantity".
    expect(fields['designations[0].term']).toMatchObject({ kind: 'changed', before: '(measurable) quantity', after: 'quantity' });
    // Definition rewritten: 1984 "attribute…" → 2012 "property…".
    expect(fields['definitions[0]']).toMatchObject({ kind: 'changed' });
    expect(fields['definitions[0]']!.before).toContain('An attribute of a phenomenon');
    expect(fields['definitions[0]']!.after).toContain('property of a phenomenon');
    // Second 2012 note is new; the first is unchanged.
    expect(fields['notes[1]']).toMatchObject({ kind: 'added' });
    expect(fields['notes[0]']).toBeUndefined();
    // entryStatus identical on both sides → no entry.
    expect(fields['entryStatus']).toBeUndefined();

    const fra = pair.languages.find((l) => l.language === 'fra')!;
    const fraFields = Object.fromEntries(fra.entries.map((e) => [e.field, e]));
    expect(fraFields['designations[0].term']).toMatchObject({ kind: 'changed', before: 'grandeur (mesurable)', after: 'grandeur' });
    expect(fraFields['definitions[0]']).toMatchObject({ kind: 'changed' });
  });

  it('keeps unmanaged wire fields (dates, references) invisible to the diff', () => {
    const result = editionDiff(
      'vim-1984',
      'vim-2012',
      [VIM_EDGE],
      new Map([['1.01', VIM_1984_1_01]]),
      new Map([['1.1', VIM_2012_1_1]]),
    );
    const eng = result.pairs[0]!.languages.find((l) => l.language === 'eng')!;
    // gl:dates differ (1984 vs 2012) and gl:references exist only in the
    // 2012 payload — neither may appear as a diff entry.
    for (const entry of eng.entries) {
      expect(entry.field.startsWith('dates')).toBe(false);
      expect(entry.field.startsWith('references')).toBe(false);
    }
  });

  it('reports scalar entry-status changes as changed entries', () => {
    const from: JsonLdConcept = {
      'gl:identifier': '5.1',
      'gl:localizedConcept': {
        eng: { 'gl:languageCode': 'eng', 'gl:entryStatus': 'valid', 'gl:designation': [{ 'gl:term': 'etalon' }] },
      },
    };
    const to: JsonLdConcept = {
      'gl:identifier': '5.1',
      'gl:localizedConcept': {
        eng: { 'gl:languageCode': 'eng', 'gl:entryStatus': 'retired', 'gl:designation': [{ 'gl:term': 'etalon' }] },
      },
    };
    const result = editionDiff('vim-1984', 'vim-2012', [{ fromUuid: '5.1', toUuid: '5.1', kind: 'supersededBy', note: '' }], new Map([['5.1', from]]), new Map([['5.1', to]]));
    const eng = result.pairs[0]!.languages[0]!;
    expect(eng.entries).toEqual([{ field: 'entryStatus', before: 'valid', after: 'retired', kind: 'changed' }]);
  });

  it('marks a language added in the to-edition and reads it as added', () => {
    const from: JsonLdConcept = {
      'gl:identifier': '1.2',
      'gl:localizedConcept': { eng: { 'gl:languageCode': 'eng', 'gl:designation': [{ 'gl:term': 'kind of quantity' }] } },
    };
    const to: JsonLdConcept = {
      'gl:identifier': '1.2',
      'gl:localizedConcept': {
        eng: { 'gl:languageCode': 'eng', 'gl:designation': [{ 'gl:term': 'kind of quantity' }] },
        fra: { 'gl:languageCode': 'fra', 'gl:designation': [{ 'gl:term': 'nature de grandeur' }] },
      },
    };
    const result = editionDiff('vim-1984', 'vim-2012', [{ fromUuid: '1.2', toUuid: '1.2', kind: 'supersededBy', note: '' }], new Map([['1.2', from]]), new Map([['1.2', to]]));
    const fra = result.pairs[0]!.languages.find((l) => l.language === 'fra')!;
    expect(fra.isNewLanguage).toBe(true);
    expect(fra.entries.every((e) => e.kind === 'added')).toBe(true);
    const eng = result.pairs[0]!.languages.find((l) => l.language === 'eng')!;
    expect(eng.isNewLanguage).toBe(false);
    expect(eng.entries).toHaveLength(0);
  });

  it('treats identical sides as an empty managed diff', () => {
    const result = editionDiff(
      'vim-1984',
      'vim-2012',
      [{ fromUuid: '2.1', toUuid: '2.1', kind: 'supersededBy', note: '' }],
      new Map([['2.1', UNCHANGED_CONCEPT]]),
      new Map([['2.1', structuredClone(UNCHANGED_CONCEPT)]]),
    );
    const eng = result.pairs[0]!.languages[0]!;
    expect(eng.entries).toHaveLength(0);
  });

  it('reports edges with one absent endpoint as missing-from / missing-to', () => {
    const edges: LineageEdge[] = [
      { fromUuid: 'ghost-1984', toUuid: '1.1', kind: 'supersededBy', note: '' },
      { fromUuid: '1.01', toUuid: 'ghost-2012', kind: 'supersededBy', note: '' },
    ];
    const result = editionDiff(
      'vim-1984',
      'vim-2012',
      edges,
      new Map([['1.01', VIM_1984_1_01]]),
      new Map([['1.1', VIM_2012_1_1]]),
    );
    expect(result.pairs).toHaveLength(2);
    const missingFrom = result.pairs.find((p) => p.fromUuid === 'ghost-1984')!;
    expect(missingFrom.status).toBe('missing-from');
    expect(missingFrom.fromIdentifier).toBe('');
    expect(missingFrom.languages).toHaveLength(0);
    const missingTo = result.pairs.find((p) => p.toUuid === 'ghost-2012')!;
    expect(missingTo.status).toBe('missing-to');
    expect(missingTo.toIdentifier).toBe('');
  });

  it('excludes edges that resolve on neither side and counts them honestly', () => {
    const edges: LineageEdge[] = [
      VIM_EDGE,
      // Another edition pair's edge (vim-1993 → vim-2007): neither
      // endpoint exists in these two concept sets.
      { fromUuid: '2.3', toUuid: '2.9', kind: 'supersededBy', note: '' },
    ];
    const result = editionDiff(
      'vim-1984',
      'vim-2012',
      edges,
      new Map([['1.01', VIM_1984_1_01]]),
      new Map([['1.1', VIM_2012_1_1]]),
    );
    expect(result.pairs.map((p) => p.fromUuid)).toEqual(['1.01']);
    expect(result.unrelatedEdgeCount).toBe(1);
  });

  it('sorts pairs in numeric-aware id order (1.2 before 1.10)', () => {
    const mk = (id: string): JsonLdConcept => ({
      'gl:identifier': id,
      'gl:localizedConcept': { eng: { 'gl:languageCode': 'eng', 'gl:designation': [{ 'gl:term': `t-${id}` }] } },
    });
    const edges: LineageEdge[] = [
      { fromUuid: '1.10', toUuid: '1.10', kind: 'supersededBy', note: '' },
      { fromUuid: '1.2', toUuid: '1.2', kind: 'supersededBy', note: '' },
    ];
    const result = editionDiff(
      'vim-1984',
      'vim-2012',
      edges,
      new Map([
        ['1.10', mk('1.10')],
        ['1.2', mk('1.2')],
      ]),
      new Map([
        ['1.10', mk('1.10')],
        ['1.2', mk('1.2')],
      ]),
    );
    expect(result.pairs.map((p) => p.fromUuid)).toEqual(['1.2', '1.10']);
  });
});

describe('editionDiff — unmatched reporting', () => {
  const edges: LineageEdge[] = [
    VIM_EDGE,
    { fromUuid: '2.1', toUuid: '2.1', kind: 'supersededBy', note: '' },
  ];
  const conceptsFrom = new Map<string, JsonLdConcept>([
    ['1.01', VIM_1984_1_01],
    ['2.1', UNCHANGED_CONCEPT],
    ['9.1', { 'gl:identifier': '9.1' }],
    ['9.2', { 'gl:identifier': '9.2' }],
    ['9.10', { 'gl:identifier': '9.10' }],
  ]);
  const conceptsTo = new Map<string, JsonLdConcept>([
    ['1.1', VIM_2012_1_1],
    ['2.1', UNCHANGED_CONCEPT],
    ['9.1', { 'gl:identifier': '9.1' }],
  ]);

  it('lists concepts with no lineage edge per side, in numeric-aware order', () => {
    const result = editionDiff('vim-1984', 'vim-2012', edges, conceptsFrom, conceptsTo);
    expect(result.unmatchedFrom).toEqual(['9.1', '9.2', '9.10']);
    expect(result.unmatchedTo).toEqual(['9.1']);
  });

  it('unmatchedConcepts is side-aware and exported standalone', () => {
    expect(unmatchedConcepts(conceptsFrom, edges, 'from')).toEqual(['9.1', '9.2', '9.10']);
    expect(unmatchedConcepts(conceptsTo, edges, 'to')).toEqual(['9.1']);
    expect(unmatchedConcepts(new Map(), edges, 'from')).toEqual([]);
  });
});

describe('editionDiff — honest-empty state', () => {
  it('reports no lineage when the edge set is empty, without inventing pairs', () => {
    const result = editionDiff(
      'vim-1984',
      'vim-2012',
      [],
      new Map([['1.01', VIM_1984_1_01]]),
      new Map([['1.1', VIM_2012_1_1]]),
    );
    expect(result.hasLineage).toBe(false);
    expect(result.pairs).toEqual([]);
    expect(result.unrelatedEdgeCount).toBe(0);
    // Honest remainder: with no edges, every concept is unmatched.
    expect(result.unmatchedFrom).toEqual(['1.01']);
    expect(result.unmatchedTo).toEqual(['1.1']);
  });
});

describe('parseLineageFile', () => {
  it('reads the { edges: [...] } wrapper shape', () => {
    const parsed = parseLineageFile({
      edges: [
        { fromUuid: '1.01', toUuid: '1.1', kind: 'supersededBy', note: 'OIML V 2-200:2012 edition' },
        { fromUuid: 'a', toUuid: 'b', kind: 'supersededBy', note: 'n' },
      ],
    });
    expect(parsed.edges).toEqual([VIM_EDGE, { fromUuid: 'a', toUuid: 'b', kind: 'supersededBy', note: 'n' }]);
    expect(parsed.dropped).toBe(0);
  });

  it('reads a bare edge array', () => {
    const parsed = parseLineageFile([{ fromUuid: 'x', toUuid: 'y', kind: 'supersededBy', note: '' }]);
    expect(parsed.edges).toEqual([{ fromUuid: 'x', toUuid: 'y', kind: 'supersededBy', note: '' }]);
  });

  it('tolerates the snake_case endpoint names of the server D1 columns as a legacy alias', () => {
    // camelCase wins when both are present.
    const parsed = parseLineageFile({
      edges: [
        { from_uuid: '1.01', to_uuid: '1.1', kind: 'supersededBy', note: 'legacy' },
        { fromUuid: 'a', from_uuid: 'ignored', toUuid: 'b', to_uuid: 'ignored', kind: '', note: '' },
      ],
    });
    expect(parsed.edges).toEqual([
      { fromUuid: '1.01', toUuid: '1.1', kind: 'supersededBy', note: 'legacy' },
      { fromUuid: 'a', toUuid: 'b', kind: '', note: '' },
    ]);
    expect(parsed.dropped).toBe(0);
  });

  it('counts malformed rows as dropped instead of swallowing them', () => {
    const parsed = parseLineageFile({
      edges: [
        { fromUuid: 'a', toUuid: 'b', kind: 'supersededBy' }, // ok
        { fromUuid: '', toUuid: 'b' }, // missing endpoint
        { toUuid: 'b' }, // missing endpoint
        'not-an-object',
        null,
      ],
    });
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.dropped).toBe(4);
  });

  it('treats a non-array payload as honest absence', () => {
    expect(parseLineageFile(undefined)).toEqual({ edges: [], dropped: 0 });
    expect(parseLineageFile({ nope: true })).toEqual({ edges: [], dropped: 0 });
    expect(parseLineageFile(null)).toEqual({ edges: [], dropped: 0 });
  });
});

describe('editionDiff — no mutation', () => {
  it('does not mutate edges or concept maps (inputs deep-frozen)', () => {
    // Strict mode throws TypeError on any write to a frozen object, so
    // running the diff against frozen fixtures proves read-only behavior.
    const edges = deepFreeze([VIM_EDGE, { fromUuid: '1.01', toUuid: 'ghost-2012', kind: 'supersededBy', note: '' }] as LineageEdge[]);
    const conceptsFrom = new Map([['1.01', deepFreeze(VIM_1984_1_01)]]);
    const conceptsTo = new Map([['1.1', deepFreeze(VIM_2012_1_1)], ['ghost-2012', deepFreeze({ 'gl:identifier': 'x' })]]);
    Object.freeze(conceptsFrom);
    Object.freeze(conceptsTo);

    const result = editionDiff('vim-1984', 'vim-2012', edges, conceptsFrom, conceptsTo);
    expect(result.pairs).toHaveLength(2);
    expect(result.pairs[0]!.status).toBe('diffed');
    // The frozen wire fixtures are intact.
    expect((VIM_1984_1_01['gl:localizedConcept']!.eng!['gl:designation']![0]!['gl:term']))//
      .toBe('(measurable) quantity');
    expect(conceptsFrom.get('1.01')).toBe(VIM_1984_1_01);
  });

  it('works when the same localization object is shared across maps', () => {
    const shared: JsonLdLocalizedConcept = {
      'gl:languageCode': 'eng',
      'gl:entryStatus': 'valid',
      'gl:designation': [{ 'gl:term': 'measurement' }],
    };
    const concept: JsonLdConcept = { 'gl:identifier': '2.1', 'gl:localizedConcept': { eng: shared } };
    const result = editionDiff(
      'a',
      'b',
      [{ fromUuid: '2.1', toUuid: '2.1', kind: '', note: '' }],
      new Map([['2.1', concept]]),
      new Map([['2.1', concept]]),
    );
    expect(result.pairs[0]!.languages[0]!.entries).toHaveLength(0);
    // The shared object was never touched.
    expect(shared['gl:designation']).toHaveLength(1);
  });
});

describe('orientLineageEdges — lineage.json rows → diff orientation', () => {
  it('flips a row read from the newer edition into older → newer order', () => {
    // vim-2012's lineage.json: the 2012 concept supersedes the 2007 one.
    const oriented = orientLineageEdges(
      [{ fromUuid: '1.1', toUuid: 'vim-2007:1.1', kind: 'supersedes', note: 'modeled in dataset' }],
      'vim-2007',
      'vim-2012',
    );
    expect(oriented.excludedCount).toBe(0);
    expect(oriented.edges).toEqual([
      { fromUuid: '1.1', toUuid: '1.1', kind: 'supersededBy', note: 'modeled in dataset' },
    ]);
  });

  it('keeps equivalent symmetric — no kind inversion', () => {
    const oriented = orientLineageEdges(
      [{ fromUuid: '1.1', toUuid: 'vim-1984:1.01', kind: 'equivalent', note: 'modeled in dataset' }],
      'vim-1984',
      'vim-1984-cor-1987',
    );
    expect(oriented.edges).toEqual([
      { fromUuid: '1.01', toUuid: '1.1', kind: 'equivalent', note: 'modeled in dataset' },
    ]);
  });

  it('strips the prefix of an already diff-oriented composite to-side', () => {
    // A from-edition file whose edges point forward at the to-edition.
    const oriented = orientLineageEdges(
      [{ fromUuid: '1.01', toUuid: 'vim-2012:1.1', kind: 'supersedes', note: 'n' }],
      'vim-1984',
      'vim-2012',
    );
    expect(oriented.edges).toEqual([{ fromUuid: '1.01', toUuid: '1.1', kind: 'supersedes', note: 'n' }]);
  });

  it('passes plain diff-oriented edges through unchanged (legacy shape)', () => {
    const oriented = orientLineageEdges([VIM_EDGE], 'vim-1984', 'vim-2012');
    expect(oriented.edges).toEqual([VIM_EDGE]);
    expect(oriented.excludedCount).toBe(0);
  });

  it('excludes edges naming a third edition and counts them honestly', () => {
    const oriented = orientLineageEdges(
      [
        { fromUuid: '1.1', toUuid: 'vim-2007:1.1', kind: 'supersedes', note: '' },
        { fromUuid: '1.1', toUuid: 'vim-1993:1.1', kind: 'supersedes', note: '' }, // vim-2007's own older pair
        { fromUuid: '2.1', toUuid: 'viml-2022:4.7', kind: 'compare', note: '' },
      ],
      'vim-2007',
      'vim-2012',
    );
    expect(oriented.edges).toHaveLength(1);
    expect(oriented.excludedCount).toBe(2);
  });

  it('strips a prefixed from-side in the legacy composite shape', () => {
    const oriented = orientLineageEdges(
      [{ fromUuid: 'vim-1984:1.01', toUuid: '1.1', kind: 'supersededBy', note: '' }],
      'vim-1984',
      'vim-2012',
    );
    expect(oriented.edges).toEqual([{ fromUuid: '1.01', toUuid: '1.1', kind: 'supersededBy', note: '' }]);
  });

  it('returns honest emptiness for an empty edge set', () => {
    expect(orientLineageEdges([], 'vim-2007', 'vim-2012')).toEqual({ edges: [], excludedCount: 0 });
  });
});

describe('editionDiff — the real vim-2012 ↔ vim-2007 lineage (84 supersedes edges)', () => {
  const pairs = fixture.pairs as [string, string][];
  const ids2012 = fixture.vim2012Ids as string[];
  const ids2007 = fixture.vim2007Ids as string[];

  /** The emitter's output for vim-2012: camelCase LineageEdge rows, one per real edge. */
  const serverRows: LineageEdge[] = pairs.map(([from, to]) => ({
    fromUuid: from,
    toUuid: `vim-2007:${to}`,
    kind: 'supersedes',
    note: 'modeled in dataset',
  }));

  /** Real vim-2007 concept 1.10 — "base unit", plain-text definition. */
  const VIM_2007_1_10: JsonLdConcept = {
    '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2007/concept/1.10',
    '@type': 'gl:Concept',
    'gl:identifier': '1.10',
    'gl:localizedConcept': {
      eng: {
        '@id': 'https://oimlsmart.github.io/vocab/vim-2007/concept/1.10/eng',
        '@type': 'gl:LocalizedConcept',
        'gl:languageCode': 'eng',
        'gl:entryStatus': 'valid',
        'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'base unit' }],
        'gl:definition': [
          { '@type': 'gl:DetailedDefinition', 'gl:content': '*measurement unit* that is adopted by convention for a *base quantity*' },
        ],
      },
    },
  };

  /** Real vim-2012 concept 1.10 — "base unit", definition rewritten as {{id,term}} mentions. */
  const VIM_2012_1_10: JsonLdConcept = {
    '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.10',
    '@type': 'gl:Concept',
    'gl:identifier': '1.10',
    'gl:localizedConcept': {
      eng: {
        '@id': 'https://oimlsmart.github.io/vocab/vim-2012/concept/1.10/eng',
        '@type': 'gl:LocalizedConcept',
        'gl:languageCode': 'eng',
        'gl:entryStatus': 'valid',
        'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'base unit' }],
        'gl:definition': [
          { '@type': 'gl:DetailedDefinition', 'gl:content': '{{1.9,measurement unit}} that is adopted by convention for a {{1.4,base quantity}}' },
        ],
      },
    },
  };

  function conceptSet(ids: string[], full: Record<string, JsonLdConcept>): Map<string, JsonLdConcept> {
    const map = new Map<string, JsonLdConcept>();
    for (const id of ids) map.set(id, full[id] ?? { 'gl:identifier': id });
    return map;
  }

  it('pairs all 84 real edges older → newer and reports the honest unmatched remainder', () => {
    const oriented = orientLineageEdges(serverRows, 'vim-2007', 'vim-2012');
    expect(oriented.excludedCount).toBe(0);
    expect(oriented.edges).toHaveLength(84);
    // Every row flipped into diff order with the inverted predicate.
    expect(oriented.edges.every((e) => !e.toUuid.includes(':'))).toBe(true);
    expect(oriented.edges.every((e) => e.kind === 'supersededBy')).toBe(true);

    const concepts2007 = conceptSet(ids2007, { '1.10': VIM_2007_1_10 });
    const concepts2012 = conceptSet(ids2012, { '1.10': VIM_2012_1_10 });
    const result = editionDiff('vim-2007', 'vim-2012', oriented.edges, concepts2007, concepts2012);

    expect(result.hasLineage).toBe(true);
    expect(result.pairs).toHaveLength(84);
    // Every real edge resolves on both sides — no fabricated missing-* pairs.
    expect(result.pairs.every((p) => p.status === 'diffed')).toBe(true);
    expect(result.unrelatedEdgeCount).toBe(0);
    // Honest remainder: the concepts each edition has that carry no edge.
    expect(result.unmatchedFrom).toHaveLength(ids2007.length - 84);
    expect(result.unmatchedTo).toHaveLength(ids2012.length - 84);
    expect(result.unmatchedFrom.length).toBe(60);
    expect(result.unmatchedTo.length).toBe(62);
    // Numeric-aware order on the real id set.
    expect(result.unmatchedFrom).toEqual([...result.unmatchedFrom].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })));
  });

  it('renders the real 2007 → 2012 definition rewrite as a changed field', () => {
    const oriented = orientLineageEdges(serverRows, 'vim-2007', 'vim-2012');
    const result = editionDiff(
      'vim-2007',
      'vim-2012',
      oriented.edges,
      conceptSet(ids2007, { '1.10': VIM_2007_1_10 }),
      conceptSet(ids2012, { '1.10': VIM_2012_1_10 }),
    );
    const pair = result.pairs.find((p) => p.fromUuid === '1.10' && p.toUuid === '1.10')!;
    expect(pair.kind).toBe('supersededBy');
    expect(pair.note).toBe('modeled in dataset');
    expect(pair.fromIdentifier).toBe('1.10');
    expect(pair.toIdentifier).toBe('1.10');
    const eng = pair.languages[0]!;
    const fields = Object.fromEntries(eng.entries.map((e) => [e.field, e]));
    expect(fields['definitions[0]']).toMatchObject({
      kind: 'changed',
      before: '*measurement unit* that is adopted by convention for a *base quantity*',
      after: '{{1.9,measurement unit}} that is adopted by convention for a {{1.4,base quantity}}',
    });
    // Designation unchanged → no entry for it.
    expect(fields['designations[0].term']).toBeUndefined();
  });

  it('reads the emitted lineage.json through parseLineageFile first (the view path)', () => {
    const parsed = parseLineageFile({ registerId: 'vim-2012', edgeCount: 84, edges: pairs.map(([from, to]) => ({ fromUuid: from, toUuid: `vim-2007:${to}`, kind: 'supersedes', note: 'modeled in dataset' })) });
    expect(parsed.dropped).toBe(0);
    expect(parsed.edges).toEqual(serverRows);
    const oriented = orientLineageEdges(parsed.edges, 'vim-2007', 'vim-2012');
    expect(oriented.edges).toHaveLength(84);
  });
});
