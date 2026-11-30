import { describe, expect, it, beforeEach } from 'vitest'
import {
  addConceptRef,
  batchChanges,
  conceptRefKey,
  createCollection,
  collectionsStorageKey,
  deleteCollection,
  evaluateFilter,
  loadCollections,
  parseFilterExpression,
  removeConceptRef,
  renameCollection,
  saveCollections,
  setCollectionFilter,
  summarizeChanges,
  transformSummary,
  type Collection,
  type ConceptRef,
} from '../lib/editor/collections'
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../adapters/jsonld-types'

/**
 * Real fixtures: vim-2012 concepts 1.16 ("International System of Units")
 * and 1.9 ("measurement unit"), copied from the SPA's own static data
 * shape (dist/data/vim-2012/concepts/*.json, gl:-prefixed JSON-LD wire
 * format). Structure is the real record's; the one elision is the long
 * AsciiDoc table inside 1.16's first note (same practice as the
 * editor-concept-form / editor-translate fixtures).
 */
const VIM_1_16_ENG: JsonLdLocalizedConcept = {
  '@id': 'https://oimlsmart.github.io/vocab/vim-2012/concept/1.16/eng',
  '@type': 'gl:LocalizedConcept',
  'gl:languageCode': 'eng',
  'gl:entryStatus': 'valid',
  'gl:designation': [
    { '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'International System of Units' },
    {
      '@type': 'gl:Abbreviation',
      'gl:normativeStatus': 'admitted',
      'gl:term': 'SI',
      'gl:related': [
        { 'gl:relationshipType': 'abbreviated_form_for', 'gl:target': 'International System of Units' },
      ],
    },
  ],
  'gl:definition': [
    {
      '@type': 'gl:DetailedDefinition',
      'gl:content':
        '{{1.13,system of units}}, based on the {{1.6,International System of Quantities}}, their names and symbols, including a series of prefixes and their names and symbols, together with rules for their use, adopted by the General Conference on Weights and Measures (CGPM)',
    },
  ],
  'gl:notes': [
    // Real record: the content is a full AsciiDoc base-units table — elided here, shape kept.
    { '@type': 'gl:DetailedDefinition', 'gl:content': 'The SI is founded on the seven {{1.4,base quantities}} … [table]' },
    {
      '@type': 'gl:DetailedDefinition',
      'gl:content': 'The *base units* and the {{1.12,coherent derived units}} of the SI form a coherent set, designated the "set of coherent SI units".',
    },
    {
      '@type': 'gl:DetailedDefinition',
      'gl:content': 'For a full description and explanation of the International System of Units, see the current edition of the SI brochure published by the Bureau International des Poids et Mesures (BIPM) and available on the BIPM website.',
    },
  ],
  'gl:dates': [{ 'gl:dateType': 'accepted', 'gl:date': '2012-01-01T00:00:00+00:00' }],
  'gl:references': [
    { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.13', 'gl:term': 'system of units' },
    { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.6', 'gl:term': 'International System of Quantities' },
    { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.4', 'gl:term': 'base quantities' },
  ],
}

const VIM_1_16_CONCEPT: JsonLdConcept = {
  '@context': 'https://glossarist.org/ns/context.jsonld',
  '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.16',
  '@type': 'gl:Concept',
  'gl:identifier': '1.16',
  'gl:localizedConcept': { eng: VIM_1_16_ENG },
  'gl:status': 'valid',
  'gl:schemaVersion': '3',
  'gl:related': [
    {
      '@type': 'gl:RelatedConcept',
      'gl:relationshipType': 'supersedes',
      'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '1.16' },
    },
  ],
}

const VIM_1_9_ENG: JsonLdLocalizedConcept = {
  '@id': 'https://oimlsmart.github.io/vocab/vim-2012/concept/1.9/eng',
  '@type': 'gl:LocalizedConcept',
  'gl:languageCode': 'eng',
  'gl:entryStatus': 'valid',
  'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'measurement unit' }],
  'gl:definition': [
    {
      '@type': 'gl:DetailedDefinition',
      'gl:content':
        'real scalar {{1.1,quantity}}, defined and adopted by convention, with which any other quantity of the same kind can be compared to express a ratio of two quantities as a number',
    },
  ],
  'gl:notes': [
    { '@type': 'gl:DetailedDefinition', 'gl:content': 'Measurement units are designated by conventionally assigned names and symbols.' },
  ],
  'gl:dates': [{ 'gl:dateType': 'accepted', 'gl:date': '2012-01-01T00:00:00+00:00' }],
  'gl:references': [{ '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.1', 'gl:term': 'quantity' }],
}

const VIM_1_9_CONCEPT: JsonLdConcept = {
  '@context': 'https://glossarist.org/ns/context.jsonld',
  '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.9',
  '@type': 'gl:Concept',
  'gl:identifier': '1.9',
  'gl:localizedConcept': { eng: VIM_1_9_ENG },
  'gl:status': 'valid',
  'gl:schemaVersion': '3',
  'gl:domain': [
    { '@type': 'gl:ConceptReference', 'gl:conceptId': 'section-1', 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:refType': 'section' },
  ],
}

const REF_1_16: ConceptRef = { uuid: '1.16', register: 'vim-2012' }
const REF_1_9: ConceptRef = { uuid: '1.9', register: 'vim-2012' }

const DOCS = new Map<string, JsonLdConcept>([
  [conceptRefKey(REF_1_16), VIM_1_16_CONCEPT],
  [conceptRefKey(REF_1_9), VIM_1_9_CONCEPT],
])

/** Before-state for summarizeChanges — keyed by uuid (the key changes carry). */
const BEFORE_DOCS = new Map<string, JsonLdConcept>([
  [REF_1_16.uuid, VIM_1_16_CONCEPT],
  [REF_1_9.uuid, VIM_1_9_CONCEPT],
])

/**
 * Sources/relations fixture for the new groups' batch transforms: mirrors
 * the real viml-2013 wire shape (gl:source entries on the localization,
 * one with gl:sourceStatus 'modified', one without) plus a gl:related
 * entry on the concept.
 */
const SOURCED_ENG: JsonLdLocalizedConcept = {
  'gl:languageCode': 'eng',
  'gl:entryStatus': 'valid',
  'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'sourced concept' }],
  'gl:source': [
    {
      '@type': 'gl:ConceptSource',
      'gl:sourceType': 'authoritative',
      'gl:sourceStatus': 'modified',
      'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { 'gl:source': 'OIML V 2:1993' } },
    },
    {
      '@type': 'gl:ConceptSource',
      'gl:sourceType': 'lineage',
      'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { 'gl:source': 'VIML 1:1984' } },
    },
  ],
}

const SOURCED_CONCEPT: JsonLdConcept = {
  '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/4.2',
  '@type': 'gl:Concept',
  'gl:identifier': '4.2',
  'gl:localizedConcept': { eng: SOURCED_ENG },
  'gl:related': [
    { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'supersedes', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '4.1' } },
  ],
}

const REF_4_2: ConceptRef = { uuid: '4.2', register: 'vim-2012' }

function collectionWith(refs: ConceptRef[], filter?: string): Collection {
  return { name: 'retirees', label: 'Retirement candidates', refs, filter }
}

// ---------------------------------------------------------------------------
// Collection state operations
// ---------------------------------------------------------------------------

describe('editor collections — state operations (#47 slice 5)', () => {
  it('creates a collection with a trimmed name/label and optional filter', () => {
    const created = createCollection([], '  retirees  ', { label: ' Retirement candidates ', filter: 'entryStatus == retired' })
    expect(created).toEqual([
      { name: 'retirees', label: 'Retirement candidates', refs: [], filter: 'entryStatus == retired' },
    ])
  })

  it('rejects duplicate, empty, and route-unsafe names', () => {
    const base = createCollection([], 'retirees')
    expect(() => createCollection(base, 'retirees')).toThrow('already exists')
    expect(() => createCollection(base, '   ')).toThrow('must not be empty')
    expect(() => createCollection(base, 'a/b')).toThrow('must not contain "/"')
    expect(() => renameCollection(base, 'retirees', 'x/y')).toThrow('must not contain "/"')
  })

  it('renames keeping refs and rejects missing originals and colliding targets', () => {
    const base = addConceptRef(createCollection([], 'retirees'), 'retirees', REF_1_16)
    const renamed = renameCollection(base, 'retirees', 'to-retire')
    expect(renamed[0]?.name).toBe('to-retire')
    expect(renamed[0]?.refs).toEqual([REF_1_16])
    expect(() => renameCollection(base, 'missing', 'other')).toThrow('no collection named "missing"')
    expect(() => renameCollection([...base, ...createCollection([], 'other')], 'retirees', 'other')).toThrow('already exists')
    // Same name is a no-op, not a collision.
    expect(renameCollection(base, 'retirees', '  retirees  ')[0]?.name).toBe('retirees')
  })

  it('deletes a collection and rejects missing ones', () => {
    const base = createCollection([], 'retirees')
    expect(deleteCollection([...base, ...createCollection([], 'keep')], 'retirees').map((c) => c.name)).toEqual(['keep'])
    expect(() => deleteCollection(base, 'missing')).toThrow('no collection named "missing"')
  })

  it('adds refs in order, deduplicating on register + uuid', () => {
    let base = createCollection([], 'retirees')
    base = addConceptRef(base, 'retirees', REF_1_16)
    base = addConceptRef(base, 'retirees', REF_1_9)
    base = addConceptRef(base, 'retirees', REF_1_16) // duplicate — keeps position, no append
    expect(base[0]?.refs).toEqual([REF_1_16, REF_1_9])
    // Same uuid in another register is a distinct ref.
    base = addConceptRef(base, 'retirees', { uuid: '1.9', register: 'vim-2022' })
    expect(base[0]?.refs).toHaveLength(3)
    expect(() => addConceptRef(base, 'retirees', { uuid: '  ', register: 'vim-2012' })).toThrow('non-empty uuid')
    expect(() => addConceptRef(base, 'missing', REF_1_16)).toThrow('no collection named "missing"')
  })

  it('removes only the matching ref', () => {
    const base = addConceptRef(
      addConceptRef(createCollection([], 'retirees'), 'retirees', REF_1_16),
      'retirees',
      REF_1_9,
    )
    const without = removeConceptRef(base, 'retirees', REF_1_16)
    expect(without[0]?.refs).toEqual([REF_1_9])
    // Same uuid, other register — untouched.
    const mixed = removeConceptRef(base, 'retirees', { uuid: '1.16', register: 'vim-2022' })
    expect(mixed[0]?.refs).toEqual([REF_1_16, REF_1_9])
  })

  it('sets and clears the filter expression', () => {
    let base = createCollection([], 'retirees')
    base = setCollectionFilter(base, 'retirees', '  entryStatus == retired  ')
    expect(base[0]?.filter).toBe('entryStatus == retired')
    base = setCollectionFilter(base, 'retirees', '')
    expect(base[0]?.filter).toBeUndefined()
  })

  it('keys refs as register/uuid', () => {
    expect(conceptRefKey(REF_1_16)).toBe('vim-2012/1.16')
  })
})

// ---------------------------------------------------------------------------
// localStorage persistence
// ---------------------------------------------------------------------------

describe('editor collections — localStorage persistence (#47 slice 5)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('derives the storage key from BASE_URL — never a hardcoded host', () => {
    expect(collectionsStorageKey('/deploy/')).toBe('gcb:collections:v1:/deploy/')
    expect(collectionsStorageKey('/')).toBe('gcb:collections:v1:/')
  })

  it('round-trips collections through localStorage', () => {
    const list = addConceptRef(
      setCollectionFilter(
        addConceptRef(createCollection([], 'retirees', { label: 'Retirement candidates' }), 'retirees', REF_1_16),
        'retirees',
        'term startsWith International',
      ),
      'retirees',
      REF_1_9,
    )
    saveCollections(list, '/deploy/')
    expect(loadCollections('/deploy/')).toEqual(list)
  })

  it('returns [] when nothing was saved', () => {
    expect(loadCollections('/deploy/')).toEqual([])
  })

  it('throws an honest error on corrupt JSON, naming the key', () => {
    localStorage.setItem('gcb:collections:v1:/deploy/', '{not json')
    expect(() => loadCollections('/deploy/')).toThrow(/gcb:collections:v1:\/deploy\//)
    localStorage.setItem('gcb:collections:v1:/deploy/', '{"name":"retirees"}')
    expect(() => loadCollections('/deploy/')).toThrow(/expected a JSON array/)
  })

  it('drops invalid rows and keeps the first of duplicate names', () => {
    localStorage.setItem(
      'gcb:collections:v1:/deploy/',
      JSON.stringify([
        { name: '', refs: [] },
        { name: 'retirees', label: 'first', refs: [REF_1_16] },
        { name: 'retirees', label: 'second', refs: [] },
        { name: 'badrefs', label: '', refs: [{ uuid: '1.9' }, 'nope', { uuid: '1.16', register: 'vim-2012' }] },
        'not-an-object',
      ]),
    )
    expect(loadCollections('/deploy/')).toEqual([
      { name: 'retirees', label: 'first', refs: [REF_1_16] },
      { name: 'badrefs', label: '', refs: [REF_1_16] },
    ])
  })
})

// ---------------------------------------------------------------------------
// Filter grammar
// ---------------------------------------------------------------------------

describe('editor collections — filter grammar (#47 slice 5)', () => {
  it('parses field/op/value with plain string handling', () => {
    expect(parseFilterExpression('entryStatus == retired')).toEqual({ field: 'entryStatus', op: '==', value: 'retired' })
    expect(parseFilterExpression("term startsWith 'measurement '")).toEqual({
      field: 'term',
      op: 'startsWith',
      value: 'measurement ',
    })
    expect(parseFilterExpression('gl:status != superseded')).toEqual({ field: 'gl:status', op: '!=', value: 'superseded' })
  })

  it('matches friendly aliases against the eng localization', () => {
    expect(evaluateFilter(VIM_1_9_CONCEPT, 'entryStatus == valid')).toBe(true)
    expect(evaluateFilter(VIM_1_9_CONCEPT, 'entryStatus == retired')).toBe(false)
    expect(evaluateFilter(VIM_1_9_CONCEPT, 'entryStatus != retired')).toBe(true)
    expect(evaluateFilter(VIM_1_9_CONCEPT, 'term startsWith measurement')).toBe(true)
    expect(evaluateFilter(VIM_1_16_CONCEPT, 'term startsWith measurement')).toBe(false)
    expect(evaluateFilter(VIM_1_16_CONCEPT, 'identifier == 1.16')).toBe(true)
    // Concept-level gl:status, not the localization entryStatus.
    expect(evaluateFilter(VIM_1_9_CONCEPT, 'gl:status == valid')).toBe(true)
  })

  it('reads a missing field as the empty string', () => {
    const noStatus: JsonLdConcept = { 'gl:localizedConcept': { eng: { 'gl:languageCode': 'eng' } } }
    expect(evaluateFilter(noStatus, 'entryStatus == retired')).toBe(false)
    expect(evaluateFilter(noStatus, 'entryStatus != retired')).toBe(true)
    expect(evaluateFilter(noStatus, 'term startsWith x')).toBe(false)
    // An unquoted empty value is a grammar error; a quoted empty value matches everything.
    expect(() => evaluateFilter(noStatus, 'term startsWith')).toThrow(/empty value/)
    expect(evaluateFilter(noStatus, 'term startsWith ""')).toBe(true)
  })

  it('supports literal wire paths with array indices', () => {
    expect(evaluateFilter(VIM_1_9_CONCEPT, 'gl:localizedConcept.eng.gl:entryStatus == valid')).toBe(true)
    expect(evaluateFilter(VIM_1_9_CONCEPT, 'gl:domain.0.gl:conceptId == section-1')).toBe(true)
    expect(evaluateFilter(VIM_1_9_CONCEPT, 'gl:domain.7.gl:conceptId == section-1')).toBe(false)
  })

  it('honors the lang option for the friendly aliases', () => {
    const bilingual: JsonLdConcept = {
      'gl:localizedConcept': { eng: { 'gl:entryStatus': 'valid' }, fra: { 'gl:entryStatus': 'retired' } },
    }
    expect(evaluateFilter(bilingual, 'entryStatus == valid')).toBe(true)
    expect(evaluateFilter(bilingual, 'entryStatus == valid', { lang: 'fra' })).toBe(false)
    expect(evaluateFilter(bilingual, 'entryStatus == retired', { lang: 'fra' })).toBe(true)
  })

  it('throws honest errors for invalid expressions', () => {
    expect(() => evaluateFilter(VIM_1_9_CONCEPT, '   ')).toThrow(/empty/)
    expect(() => evaluateFilter(VIM_1_9_CONCEPT, 'entryStatus retired')).toThrow(/no operator/)
    expect(() => evaluateFilter(VIM_1_9_CONCEPT, '== retired')).toThrow(/empty field/)
    expect(() => evaluateFilter(VIM_1_9_CONCEPT, 'entryStatus ==   ')).toThrow(/empty value/)
    expect(() => parseFilterExpression('entryStatus = retired')).toThrow(/no operator/)
  })
})

// ---------------------------------------------------------------------------
// batchChanges — preservation contract + skips
// ---------------------------------------------------------------------------

describe('editor collections — batchChanges preservation (#47 slice 5)', () => {
  it('adds a note to every touched concept while unknown fields survive verbatim', () => {
    const collection = collectionWith([REF_1_16, REF_1_9])
    const result = batchChanges(collection, { kind: 'addNote', content: 'Batch review: pending retirement.' }, { docs: DOCS })

    expect(result.summary).toBe('add note')
    expect(result.skipped).toEqual([])
    expect(result.changes.map((c) => [c.op, c.uuid])).toEqual([
      ['update', '1.16'],
      ['update', '1.9'],
    ])

    for (const change of result.changes) {
      const original = (change.uuid === '1.16' ? VIM_1_16_ENG : VIM_1_9_ENG) as JsonLdLocalizedConcept
      const data = change.data as JsonLdLocalizedConcept
      // Unmanaged localization fields survive byte-identically.
      expect(data['gl:dates']).toEqual(original['gl:dates'])
      expect(data['gl:references']).toEqual(original['gl:references'])
      expect(data['gl:languageCode']).toBe('eng')
      expect(data['@id']).toBe(original['@id'])
      // Designations survive including per-entry siblings (the Abbreviation's gl:related).
      expect(data['gl:designation']).toEqual(original['gl:designation'])
      // The note was appended after the existing ones.
      expect(data['gl:notes']).toEqual([
        ...(original['gl:notes'] ?? []),
        { '@type': 'gl:DetailedDefinition', 'gl:content': 'Batch review: pending retirement.' },
      ])
      // The input doc was never mutated.
      expect(original['gl:notes']).toHaveLength(change.uuid === '1.16' ? 3 : 1)
    }
  })

  it('sets entryStatus through the preservation contract, leaving other localizations alone', () => {
    const result = batchChanges(
      collectionWith([REF_1_16, REF_1_9]),
      { kind: 'setEntryStatus', value: 'retired' },
      { docs: DOCS },
    )
    expect(result.summary).toBe('set entryStatus = retired')
    for (const change of result.changes) {
      const original = (change.uuid === '1.16' ? VIM_1_16_ENG : VIM_1_9_ENG) as JsonLdLocalizedConcept
      const data = change.data as JsonLdLocalizedConcept
      expect(data['gl:entryStatus']).toBe('retired')
      expect(data['gl:dates']).toEqual(original['gl:dates'])
      expect(data['gl:definition']).toEqual(original['gl:definition'])
      // Change data is localization-level: the fra (and concept-level) docs are untouched inputs.
      expect('gl:localizedConcept' in (data as object)).toBe(false)
    }
  })

  it('sets editor-managed scalar fields via setField and rejects anything else', () => {
    const result = batchChanges(
      collectionWith([REF_1_9]),
      { kind: 'setField', path: 'languageCode', value: 'eng' },
      { docs: DOCS },
    )
    expect((result.changes[0]?.data as JsonLdLocalizedConcept)['gl:languageCode']).toBe('eng')
    expect(transformSummary({ kind: 'setField', path: 'languageCode', value: 'eng' })).toBe('set languageCode = eng')

    expect(() =>
      batchChanges(collectionWith([REF_1_9]), { kind: 'setField', path: 'gl:notes', value: 'x' }, { docs: DOCS }),
    ).toThrow(/not editor-managed/)
    expect(() =>
      batchChanges(collectionWith([REF_1_9]), { kind: 'setEntryStatus', value: ' ' }, { docs: DOCS }),
    ).toThrow(/non-empty value/)
    expect(() =>
      batchChanges(collectionWith([REF_1_9]), { kind: 'addNote', content: '  ' }, { docs: DOCS }),
    ).toThrow(/non-empty content/)
  })

  it('skips refs excluded by the collection filter, with the reason', () => {
    // Real data: 1.9's term starts with "measurement", 1.16's does not.
    const collection = collectionWith([REF_1_16, REF_1_9], 'term startsWith measurement')
    const result = batchChanges(collection, { kind: 'addNote', content: 'note' }, { docs: DOCS })
    expect(result.changes.map((c) => c.uuid)).toEqual(['1.9'])
    expect(result.skipped).toEqual([{ uuid: '1.16', register: 'vim-2012', reason: 'excluded by filter (term startsWith measurement)' }])
  })

  it('skips refs without a doc, without the target localization, and honors register scoping', () => {
    const collection = collectionWith([REF_1_16, REF_1_9, { uuid: '2.1', register: 'vim-2022' }])

    const missingDoc = batchChanges(collection, { kind: 'addNote', content: 'note' }, { docs: DOCS })
    expect(missingDoc.skipped).toEqual([
      { uuid: '2.1', register: 'vim-2022', reason: 'concept doc not provided' },
    ])

    const noDeu = batchChanges(collection, { kind: 'addNote', content: 'note' }, { docs: DOCS, lang: 'deu' })
    expect(noDeu.changes).toEqual([])
    // 2.1 has no doc at all — the doc check comes before the localization check.
    expect(noDeu.skipped.map((s) => s.reason)).toEqual([
      'no deu localization',
      'no deu localization',
      'concept doc not provided',
    ])

    const scoped = batchChanges(collection, { kind: 'addNote', content: 'note' }, { docs: DOCS, register: 'vim-2012' })
    expect(scoped.changes.map((c) => c.uuid)).toEqual(['1.16', '1.9'])
    const otherRegister = batchChanges(collection, { kind: 'addNote', content: 'note' }, { docs: DOCS, register: 'vim-2022' })
    expect(otherRegister.changes).toEqual([])
    expect(otherRegister.skipped.map((s) => s.uuid)).toEqual(['2.1'])
  })

  it('sets sourceStatus on every source of the touched localization through the preservation contract', () => {
    const result = batchChanges(
      collectionWith([REF_4_2]),
      { kind: 'setSourceStatus', value: 'identical' },
      { docs: new Map([[conceptRefKey(REF_4_2), SOURCED_CONCEPT]]) },
    )
    expect(result.summary).toBe('set sourceStatus = identical')
    expect(result.skipped).toEqual([])
    expect(result.changes).toHaveLength(1)

    const data = result.changes[0]!.data as JsonLdLocalizedConcept
    // Every source got the status — including the one that had none.
    expect(data['gl:source']).toEqual([
      {
        '@type': 'gl:ConceptSource',
        'gl:sourceType': 'authoritative',
        'gl:sourceStatus': 'identical',
        'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { 'gl:source': 'OIML V 2:1993' } },
      },
      {
        '@type': 'gl:ConceptSource',
        'gl:sourceType': 'lineage',
        'gl:sourceStatus': 'identical',
        'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { 'gl:source': 'VIML 1:1984' } },
      },
    ])
    // Unmanaged localization fields ride the preservation contract.
    expect(data['gl:designation']).toEqual(SOURCED_ENG['gl:designation'])
    expect(data['gl:entryStatus']).toBe('valid')
    expect(data['gl:languageCode']).toBe('eng')
    // The input doc was never mutated.
    expect(SOURCED_CONCEPT['gl:localizedConcept']!.eng!['gl:source']![0]!['gl:sourceStatus']).toBe('modified')
  })

  it('skips refs with no sources for setSourceStatus, and empty values are rejected', () => {
    const docs = new Map([
      [conceptRefKey(REF_1_16), VIM_1_16_CONCEPT],
      [conceptRefKey(REF_4_2), SOURCED_CONCEPT],
    ])
    const result = batchChanges(collectionWith([REF_1_16, REF_4_2]), { kind: 'setSourceStatus', value: 'similar' }, { docs })
    expect(result.changes.map((c) => c.uuid)).toEqual(['4.2'])
    expect(result.skipped).toEqual([
      { uuid: '1.16', register: 'vim-2012', reason: 'no sources to set the status on' },
    ])
    expect(() => batchChanges(collectionWith([REF_4_2]), { kind: 'setSourceStatus', value: ' ' }, { docs })).toThrow(/non-empty value/)
    expect(transformSummary({ kind: 'setSourceStatus', value: 'similar' })).toBe('set sourceStatus = similar')
  })

  it('sets relationType through the concept-level contract: whole-doc payload, other fields survive', () => {
    const docs = new Map([
      [conceptRefKey(REF_1_16), VIM_1_16_CONCEPT],
      [conceptRefKey(REF_1_9), VIM_1_9_CONCEPT],
      [conceptRefKey(REF_4_2), SOURCED_CONCEPT],
    ])
    const result = batchChanges(collectionWith([REF_1_16, REF_1_9, REF_4_2]), { kind: 'setRelationType', value: 'deprecates' }, { docs })
    expect(result.summary).toBe('set relationType = deprecates')
    // 1.9 has no gl:related — skipped with the honest reason.
    expect(result.skipped).toEqual([
      { uuid: '1.9', register: 'vim-2012', reason: 'no relations to set the type on' },
    ])
    expect(result.changes.map((c) => c.uuid)).toEqual(['1.16', '4.2'])

    // 1.16: the payload is the WHOLE concept doc (gl:related is concept-level),
    // with the eng localization and concept-level fields carried unchanged.
    const data16 = result.changes[0]!.data as JsonLdConcept
    expect(data16['gl:localizedConcept']).toEqual(VIM_1_16_CONCEPT['gl:localizedConcept'])
    expect(data16['gl:identifier']).toBe('1.16')
    expect(data16['gl:related']).toEqual([
      { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'deprecates', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '1.16' } },
    ])
    // 4.2's localization (and its sources) survive untouched.
    const data42 = result.changes[1]!.data as JsonLdConcept
    expect(data42['gl:localizedConcept']).toEqual(SOURCED_CONCEPT['gl:localizedConcept'])
    expect(data42['gl:related']![0]!['gl:relationshipType']).toBe('deprecates')
    // The input doc was never mutated.
    expect(VIM_1_16_CONCEPT['gl:related']![0]!['gl:relationshipType']).toBe('supersedes')
    expect(() => batchChanges(collectionWith([REF_4_2]), { kind: 'setRelationType', value: ' ' }, { docs })).toThrow(/non-empty value/)
  })

  it('setRelationType works without the target localization (relations are concept-level)', () => {
    const noEng: JsonLdConcept = {
      '@id': 'x',
      'gl:identifier': '7.7',
      'gl:localizedConcept': { fra: { 'gl:languageCode': 'fra' } },
      'gl:related': [{ 'gl:relationshipType': 'related_concept', 'gl:ref': { 'gl:source': 'urn:x', 'gl:id': '1.1' } }],
    }
    const result = batchChanges(
      collectionWith([{ uuid: '7.7', register: 'vim-2012' }]),
      { kind: 'setRelationType', value: 'supersedes' },
      { docs: new Map([['vim-2012/7.7', noEng]]) },
    )
    // No 'no eng localization' skip: the transform never touches localizations.
    expect(result.skipped).toEqual([])
    const data = result.changes[0]!.data as JsonLdConcept
    expect(data['gl:related']![0]!['gl:relationshipType']).toBe('supersedes')
    expect(data['gl:localizedConcept']).toEqual(noEng['gl:localizedConcept'])
  })
})

// ---------------------------------------------------------------------------
// summarizeChanges
// ---------------------------------------------------------------------------

describe('editor collections — summarizeChanges (#47 slice 5)', () => {
  it('counts true per-field deltas when before-docs are given', () => {
    const collection = collectionWith([REF_1_16, REF_1_9])
    const statusResult = batchChanges(collection, { kind: 'setEntryStatus', value: 'retired' }, { docs: DOCS })
    const statusSummary = summarizeChanges(statusResult.changes, { before: BEFORE_DOCS })
    expect(statusSummary).toEqual({
      total: 2,
      concepts: 2,
      perField: [{ field: 'entryStatus', count: 2 }],
    })

    const noteResult = batchChanges(collection, { kind: 'addNote', content: 'note' }, { docs: DOCS })
    const noteSummary = summarizeChanges(noteResult.changes, { before: BEFORE_DOCS })
    expect(noteSummary).toEqual({
      total: 2,
      concepts: 2,
      perField: [{ field: 'notes', count: 2 }],
    })
  })

  it('reports the documented upper bound without before-docs (preservation rides fields along)', () => {
    const statusResult = batchChanges(collectionWith([REF_1_9]), { kind: 'setEntryStatus', value: 'retired' }, { docs: DOCS })
    const summary = summarizeChanges(statusResult.changes)
    expect(summary.total).toBe(1)
    expect(summary.concepts).toBe(1)
    // Fields the payload carries non-empty: the three managed collections 1.9 has,
    // the set entryStatus, and the languageCode the preservation contract keeps.
    expect(summary.perField).toEqual([
      { field: 'definitions', count: 1 },
      { field: 'designations', count: 1 },
      { field: 'entryStatus', count: 1 },
      { field: 'languageCode', count: 1 },
      { field: 'notes', count: 1 },
    ])
  })

  it('treats a before-null (new) doc as everything-set and unwraps concept-level data docs', () => {
    const before = new Map<string, JsonLdConcept | JsonLdLocalizedConcept | null>([
      [REF_1_9.uuid, null],
    ])
    const change = batchChanges(collectionWith([REF_1_9]), { kind: 'addNote', content: 'note' }, { docs: DOCS }).changes[0]!
    const summary = summarizeChanges([change], { before })
    // Against a null before, every set field counts as changed — all count 1, alphabetical tie-break.
    expect(summary.perField).toEqual([
      { field: 'definitions', count: 1 },
      { field: 'designations', count: 1 },
      { field: 'entryStatus', count: 1 },
      { field: 'languageCode', count: 1 },
      { field: 'notes', count: 1 },
    ])
    // Concept-level payload (translate's new-localization shape) unwraps to its eng member.
    const conceptDocChange = {
      op: 'update',
      uuid: '1.9',
      data: { ...VIM_1_9_CONCEPT, 'gl:localizedConcept': { eng: VIM_1_9_ENG } },
    }
    const editedLocalization: JsonLdLocalizedConcept = {
      ...VIM_1_9_ENG,
      'gl:definition': [{ '@type': 'gl:DetailedDefinition', 'gl:content': 'edited definition' }],
    }
    const conceptSummary = summarizeChanges(
      [{ op: 'update', uuid: '1.9', data: { ...VIM_1_9_CONCEPT, 'gl:localizedConcept': { eng: editedLocalization } } }],
      { before: new Map([[conceptDocChange.uuid, conceptDocChange.data as JsonLdConcept]]) },
    )
    expect(conceptSummary.perField).toEqual([{ field: 'definitions', count: 1 }])
  })

  it('counts unrecognized payloads and empty batches honestly', () => {
    const summary = summarizeChanges([
      { op: 'update', uuid: '1.9', data: 'not-a-doc' },
      { op: 'update', uuid: '1.16', data: null },
    ])
    expect(summary).toEqual({
      total: 2,
      concepts: 2,
      perField: [{ field: 'unrecognized payload', count: 2 }],
    })
    expect(summarizeChanges([])).toEqual({ total: 0, concepts: 0, perField: [] })
  })

  it('sorts per-field counts by count desc then field name', () => {
    const before = new Map<string, JsonLdConcept | JsonLdLocalizedConcept | null>([
      ['a', { 'gl:localizedConcept': { eng: { 'gl:languageCode': 'eng' } } }],
      ['b', { 'gl:localizedConcept': { eng: { 'gl:languageCode': 'eng' } } }],
      ['c', null],
    ])
    const summary = summarizeChanges(
      [
        { op: 'update', uuid: 'a', data: { 'gl:designation': [{ 'gl:term': 'x' }], 'gl:entryStatus': 'retired', 'gl:languageCode': 'eng' } },
        { op: 'update', uuid: 'b', data: { 'gl:entryStatus': 'retired', 'gl:languageCode': 'eng' } },
        { op: 'update', uuid: 'c', data: { 'gl:languageCode': 'fra' } },
      ],
      { before },
    )
    expect(summary.perField).toEqual([
      { field: 'entryStatus', count: 2 },
      { field: 'designations', count: 1 },
      { field: 'languageCode', count: 1 },
    ])
  })

  it('covers the new groups: sourceStatus deltas count under sources, relation deltas under relations', () => {
    const beforeDocs = new Map<string, JsonLdConcept | JsonLdLocalizedConcept | null>([
      [REF_4_2.uuid, SOURCED_CONCEPT],
      [REF_1_16.uuid, VIM_1_16_CONCEPT],
    ])

    // setSourceStatus: the sources collection differs (both entries change).
    const statusResult = batchChanges(collectionWith([REF_4_2]), { kind: 'setSourceStatus', value: 'identical' }, {
      docs: new Map([[conceptRefKey(REF_4_2), SOURCED_CONCEPT]]),
    })
    expect(summarizeChanges(statusResult.changes, { before: beforeDocs })).toEqual({
      total: 1,
      concepts: 1,
      perField: [{ field: 'sources', count: 1 }],
    })

    // setRelationType: the whole-doc payload diffs at the concept level.
    const relationResult = batchChanges(
      collectionWith([REF_4_2, REF_1_16]),
      { kind: 'setRelationType', value: 'deprecates' },
      { docs: new Map([[conceptRefKey(REF_4_2), SOURCED_CONCEPT], [conceptRefKey(REF_1_16), VIM_1_16_CONCEPT]]) },
    )
    expect(summarizeChanges(relationResult.changes, { before: beforeDocs })).toEqual({
      total: 2,
      concepts: 2,
      perField: [{ field: 'relations', count: 2 }],
    })
    // The localizations rode along unchanged — they contribute no entries.
    expect(summarizeChanges(relationResult.changes, { before: beforeDocs }).perField.some((f) => f.field === 'sources')).toBe(false)
  })

  it('reports relations in the upper bound for concept-shaped payloads without before-docs', () => {
    const change = batchChanges(collectionWith([REF_4_2]), { kind: 'setRelationType', value: 'deprecates' }, {
      docs: new Map([[conceptRefKey(REF_4_2), SOURCED_CONCEPT]]),
    }).changes[0]!
    const summary = summarizeChanges([change])
    // Fields the payload carries non-empty: the eng localization's designations,
    // entryStatus, languageCode, sources, plus the concept-level relations.
    expect(summary.perField).toEqual([
      { field: 'designations', count: 1 },
      { field: 'entryStatus', count: 1 },
      { field: 'languageCode', count: 1 },
      { field: 'relations', count: 1 },
      { field: 'sources', count: 1 },
    ])
  })

  it('skips the relation field when the before-side is localization-shaped (before-state unknown)', () => {
    const change = batchChanges(collectionWith([REF_4_2]), { kind: 'setRelationType', value: 'deprecates' }, {
      docs: new Map([[conceptRefKey(REF_4_2), SOURCED_CONCEPT]]),
    }).changes[0]!
    const summary = summarizeChanges([change], { before: new Map([[REF_4_2.uuid, SOURCED_ENG]]) })
    // The localization delta is empty (untouched ride-along) and relations
    // cannot be compared against a bare localization — honestly absent.
    expect(summary.perField).toEqual([])
  })
})
