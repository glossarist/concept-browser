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
 */
import { describe, expect, it } from 'vitest';
import { editionDiff, parseLineageFile, unmatchedConcepts, conceptLabel } from '../lib/edition-diff';
import type { LineageEdge } from '../lib/edition-diff';
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../adapters/jsonld-types';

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

describe('conceptLabel', () => {
  it('joins identifier and first designation term', () => {
    expect(conceptLabel(VIM_1984_1_01, '1.01')).toBe('1.01 (measurable) quantity');
  });

  it('falls back to the identifier, then the key', () => {
    expect(conceptLabel({ 'gl:identifier': '7.3' }, 'k')).toBe('7.3');
    expect(conceptLabel(undefined, 'k')).toBe('k');
  });
});

describe('parseLineageFile', () => {
  it('reads the { edges: [...] } wrapper shape', () => {
    const parsed = parseLineageFile({
      edges: [
        { from_uuid: '1.01', to_uuid: '1.1', kind: 'supersededBy', note: 'OIML V 2-200:2012 edition' },
        { from_uuid: 'a', to_uuid: 'b', kind: 'supersededBy', note: 'n' },
      ],
    });
    expect(parsed.edges).toEqual([VIM_EDGE, { fromUuid: 'a', toUuid: 'b', kind: 'supersededBy', note: 'n' }]);
    expect(parsed.dropped).toBe(0);
  });

  it('reads a bare edge array', () => {
    const parsed = parseLineageFile([{ from_uuid: 'x', to_uuid: 'y', kind: 'supersededBy', note: '' }]);
    expect(parsed.edges).toEqual([{ fromUuid: 'x', toUuid: 'y', kind: 'supersededBy', note: '' }]);
  });

  it('counts malformed rows as dropped instead of swallowing them', () => {
    const parsed = parseLineageFile({
      edges: [
        { from_uuid: 'a', to_uuid: 'b', kind: 'supersededBy' }, // ok
        { from_uuid: '', to_uuid: 'b' }, // missing endpoint
        { to_uuid: 'b' }, // missing endpoint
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
