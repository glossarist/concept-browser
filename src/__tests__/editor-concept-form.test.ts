import { describe, expect, it } from 'vitest'
import {
  applyLocalization,
  applyRelations,
  DESIGNATION_TYPES,
  formsEqual,
  isDirty,
  normalizeLocalization,
  normalizeRelations,
  NORMATIVE_STATUSES,
  primaryTerm,
  RELATIONSHIP_TYPES,
  SOURCE_TYPES,
  type LocalizationForm,
} from '../lib/editor/concept-form'
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../adapters/jsonld-types'

/**
 * Real fixture: the English localization of vim-2012 concept 1.1 ("quantity"),
 * copied from the SPA's own static data shape
 * (dist/data/vim-2012/concepts/1.1.json, gl:-prefixed JSON-LD wire format).
 */
const VIM_1_1_ENG: JsonLdLocalizedConcept = {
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
      'gl:content':
        'A reference can be a {{1.9,measurement unit}}, a {{2.6,measurement procedure}}, a {{5.13,reference material}}, or a combination of such.',
    },
    {
      '@type': 'gl:DetailedDefinition',
      'gl:content':
        'Symbols for quantities are given in the ISO 80000 and IEC 80000 series Quantities and units. The symbols for quantities are written in italics. A given symbol can indicate different quantities.',
    },
  ],
  'gl:dates': [{ 'gl:dateType': 'accepted', 'gl:date': '2012-01-01T00:00:00+00:00' }],
  'gl:references': [
    { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.9', 'gl:term': 'measurement unit' },
    { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/2.6', 'gl:term': 'measurement procedure' },
    { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/5.13', 'gl:term': 'reference material' },
    { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.4', 'gl:term': 'base quantity' },
    { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.5', 'gl:term': 'derived quantity' },
  ],
}

describe('editor concept form (#47 slice 2a)', () => {
  it('round-trips an untouched form without adding or dropping keys', () => {
    const form = normalizeLocalization(VIM_1_1_ENG)
    expect(primaryTerm(form)).toBe('quantity')
    expect(form.designations).toEqual([
      { term: 'quantity', normativeStatus: 'preferred', type: 'gl:Expression' },
    ])
    expect(form.definitions).toHaveLength(1)
    expect(form.notes).toHaveLength(2)
    expect(form.examples).toEqual([])
    expect(applyLocalization(VIM_1_1_ENG, form)).toEqual(VIM_1_1_ENG)
  })

  it('preserves fields outside the form groups when edits are applied', () => {
    const form = normalizeLocalization(VIM_1_1_ENG)
    form.designations[0]!.term = 'measurable property'
    form.designations[0]!.normativeStatus = 'admitted'
    form.definitions[0]!.content = 'edited definition'
    form.notes.splice(0, 1) // remove the first note
    form.notes.push({ content: 'a brand-new note' })

    const out = applyLocalization(VIM_1_1_ENG, form)
    // Unmodeled localization fields survive verbatim.
    expect(out['@id']).toBe(VIM_1_1_ENG['@id'])
    expect(out['@type']).toBe(VIM_1_1_ENG['@type'])
    expect(out['gl:languageCode']).toBe('eng')
    expect(out['gl:entryStatus']).toBe('valid')
    expect(out['gl:dates']).toEqual(VIM_1_1_ENG['gl:dates'])
    expect(out['gl:references']).toEqual(VIM_1_1_ENG['gl:references'])
    // The surviving note keeps its wire @type; edits land where aimed.
    expect(out['gl:notes']).toEqual([
      {
        '@type': 'gl:DetailedDefinition',
        'gl:content':
          'Symbols for quantities are given in the ISO 80000 and IEC 80000 series Quantities and units. The symbols for quantities are written in italics. A given symbol can indicate different quantities.',
      },
      { '@type': 'gl:DetailedDefinition', 'gl:content': 'a brand-new note' },
    ])
    expect(out['gl:designation']).toEqual([
      { '@type': 'gl:Expression', 'gl:normativeStatus': 'admitted', 'gl:term': 'measurable property' },
    ])
  })

  it('preserves unknown per-entry fields on positionally paired entries', () => {
    const wire: JsonLdLocalizedConcept = {
      'gl:notes': [
        { '@type': 'gl:DetailedDefinition', 'gl:content': 'kept', 'gl:source': [{ 'gl:id': 's1' }] },
        { '@type': 'gl:DetailedDefinition', 'gl:content': 'removed by splice below' },
      ],
    }
    const form = normalizeLocalization(wire)
    form.notes[0]!.content = 'kept (edited)'
    form.notes.splice(1, 1)
    const out = applyLocalization(wire, form)
    expect(out['gl:notes']).toEqual([
      { '@type': 'gl:DetailedDefinition', 'gl:content': 'kept (edited)', 'gl:source': [{ 'gl:id': 's1' }] },
    ])
  })

  it('emits explicit empty arrays for emptied collections, omits never-present ones', () => {
    const form = normalizeLocalization(VIM_1_1_ENG)
    form.notes.splice(0, form.notes.length)
    const out = applyLocalization(VIM_1_1_ENG, form)
    expect(out['gl:notes']).toEqual([])
    // 1.1 has no examples and the form adds none — no empty key is invented.
    expect('gl:examples' in out).toBe(false)
  })

  it('builds fresh wire objects for entries added on an absent localization', () => {
    const form: LocalizationForm = {
      designations: [{ term: 'grandeur', normativeStatus: 'preferred', type: 'gl:Expression' }],
      definitions: [{ content: 'propriété…' }],
      notes: [],
      examples: [{ content: 'e.g. length, l' }],
      sources: [],
    }
    const out = applyLocalization(undefined, form)
    expect(out).toEqual({
      'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'grandeur' }],
      'gl:definition': [{ '@type': 'gl:DetailedDefinition', 'gl:content': 'propriété…' }],
      'gl:examples': [{ '@type': 'gl:DetailedDefinition', 'gl:content': 'e.g. length, l' }],
    })
  })

  it('normalizes missing or sparse wire objects to empty form groups', () => {
    expect(normalizeLocalization(null)).toEqual({
      designations: [], definitions: [], notes: [], examples: [], sources: [],
    })
    const sparse = normalizeLocalization({
      'gl:designation': [{ 'gl:term': 'unit' }],
      'gl:definition': [{ 'gl:content': 'a unit' }],
    })
    expect(sparse.designations).toEqual([{ term: 'unit', normativeStatus: '', type: 'gl:Expression' }])
    expect(sparse.definitions).toEqual([{ content: 'a unit' }])
    expect(sparse.notes).toEqual([])
    expect(sparse.examples).toEqual([])
  })

  it('derives select options from the taxonomy SSOT and covers the fixture values', () => {
    const types = DESIGNATION_TYPES.map((t) => t.type)
    expect(types).toContain('gl:Expression')
    expect(types).toContain('gl:Abbreviation')
    expect(types).toContain('gl:Symbol')
    expect(types).toContain('gl:LetterSymbol')
    expect(types).toContain('gl:GraphicalSymbol')
    expect(DESIGNATION_TYPES.find((t) => t.type === 'gl:Expression')?.label).toBe('expression')
    for (const status of ['preferred', 'admitted', 'deprecated', 'superseded']) {
      expect(NORMATIVE_STATUSES).toContain(status)
    }
    expect(NORMATIVE_STATUSES).toContain(VIM_1_1_ENG['gl:designation']?.[0]?.['gl:normativeStatus'])
  })

  it('picks the first non-empty term for labels', () => {
    const form: LocalizationForm = {
      designations: [
        { term: '', normativeStatus: '', type: 'gl:Expression' },
        { term: 'quantity', normativeStatus: '', type: 'gl:Expression' },
      ],
      definitions: [], notes: [], examples: [], sources: [],
    }
    expect(primaryTerm(form)).toBe('quantity')
    expect(primaryTerm(normalizeLocalization(null))).toBe('')
  })
})

/**
 * Real fixtures (gl:-prefixed JSON-LD wire format):
 *  - the source entry mirrors viml-2000 concept 4.2 (OIML V 2:1993, clause 1.12);
 *  - the relations mirror vim-2012 concept 1.1's gl:related entries.
 */
const OIML_SOURCE: JsonLdLocalizedConcept['gl:source'] = [
  {
    '@type': 'gl:ConceptSource',
    'gl:sourceType': 'authoritative',
    'gl:origin': {
      '@type': 'gl:Citation',
      'gl:ref': { '@type': 'gl:Ref', 'gl:source': 'OIML V 2:1993' },
      'gl:locality': { 'gl:localityType': 'clause', 'gl:referenceFrom': '1.12' },
    },
  },
]

const VIM_1_1_RELATED: JsonLdConcept['gl:related'] = [
  { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'supersedes', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '1.1' } },
  { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'related_concept', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:id': '1.19' } },
  { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'broader_generic', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:id': '1.26' } },
]

describe('editor concept form: sources (gl:source, localization level)', () => {
  it('round-trips untouched sources without adding or dropping keys', () => {
    const wire: JsonLdLocalizedConcept = { 'gl:source': OIML_SOURCE }
    const form = normalizeLocalization(wire)
    expect(form.sources).toEqual([
      { type: 'authoritative', source: 'OIML V 2:1993', clause: '1.12', link: '', modification: '' },
    ])
    expect(applyLocalization(wire, form)).toEqual(wire)
  })

  it('preserves unmodeled per-entry siblings on positionally paired entries', () => {
    // gl:sourceStatus, gl:id, origin.gl:ref.gl:id are real wire fields the form does not model.
    const wire: JsonLdLocalizedConcept = {
      'gl:source': [
        {
          '@type': 'gl:ConceptSource',
          'gl:id': 'src-1',
          'gl:sourceType': 'authoritative',
          'gl:sourceStatus': 'modified',
          'gl:modification': 'adapted to SI',
          'gl:origin': {
            '@type': 'gl:Citation',
            'gl:link': 'https://example.com/oiml',
            'gl:ref': { '@type': 'gl:Ref', 'gl:source': 'OIML V 2:1993', 'gl:id': 'ref-42' },
            'gl:locality': { 'gl:localityType': 'clause', 'gl:referenceFrom': '1.12' },
          },
        },
        { '@type': 'gl:ConceptSource', 'gl:sourceType': 'lineage', 'gl:origin': { '@type': 'gl:Citation', 'gl:ref': 'OIML V 1:1984' } },
      ],
    }
    const form = normalizeLocalization(wire)
    expect(form.sources[1]).toEqual({ type: 'lineage', source: 'OIML V 1:1984', clause: '', link: '', modification: '' })
    form.sources[0]!.clause = '1.13'
    form.sources[0]!.modification = 'adapted to SI (2012)'
    form.sources.splice(1, 1)
    const out = applyLocalization(wire, form)
    expect(out['gl:source']).toEqual([
      {
        '@type': 'gl:ConceptSource',
        'gl:id': 'src-1',
        'gl:sourceType': 'authoritative',
        'gl:sourceStatus': 'modified',
        'gl:modification': 'adapted to SI (2012)',
        'gl:origin': {
          '@type': 'gl:Citation',
          'gl:link': 'https://example.com/oiml',
          'gl:ref': { '@type': 'gl:Ref', 'gl:source': 'OIML V 2:1993', 'gl:id': 'ref-42' },
          'gl:locality': { 'gl:localityType': 'clause', 'gl:referenceFrom': '1.13' },
        },
      },
    ])
  })

  it('lifts a string-form origin ref into the managed object shape without losing it', () => {
    const wire: JsonLdLocalizedConcept = {
      'gl:source': [{ 'gl:sourceType': 'lineage', 'gl:origin': { 'gl:ref': 'OIML V 1:1984' } }],
    }
    const form = normalizeLocalization(wire)
    expect(form.sources[0]!.source).toBe('OIML V 1:1984')
    const out = applyLocalization(wire, form)
    expect(out['gl:source']![0]!['gl:origin']).toEqual({
      'gl:ref': { 'gl:source': 'OIML V 1:1984' },
    })
  })

  it('emits clean fresh entries: no empty link, modification, or locality keys invented', () => {
    const form = normalizeLocalization(null)
    form.sources.push({ type: 'lineage', source: 'VIML 1:1984', clause: '', link: '', modification: '' })
    form.sources.push({ type: 'authoritative', source: 'ISO 10241:2011', clause: '3.1', link: '', modification: 'renumbered' })
    const out = applyLocalization(undefined, form)
    expect(out['gl:source']).toEqual([
      {
        '@type': 'gl:ConceptSource',
        'gl:sourceType': 'lineage',
        'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { '@type': 'gl:Ref', 'gl:source': 'VIML 1:1984' } },
      },
      {
        '@type': 'gl:ConceptSource',
        'gl:sourceType': 'authoritative',
        'gl:modification': 'renumbered',
        'gl:origin': {
          '@type': 'gl:Citation',
          'gl:ref': { '@type': 'gl:Ref', 'gl:source': 'ISO 10241:2011' },
          'gl:locality': { 'gl:localityType': 'clause', 'gl:referenceFrom': '3.1' },
        },
      },
    ])
  })

  it('clears a present optional field, emits an explicit empty array for emptied sources, omits never-present ones', () => {
    const wire: JsonLdLocalizedConcept = {
      'gl:source': [
        {
          '@type': 'gl:ConceptSource',
          'gl:sourceType': 'authoritative',
          'gl:modification': 'original prose',
          'gl:origin': { '@type': 'gl:Citation', 'gl:link': 'https://example.com/a', 'gl:ref': { 'gl:source': 'A' } },
        },
      ],
    }
    const form = normalizeLocalization(wire)
    form.sources[0]!.modification = ''
    const out = applyLocalization(wire, form)
    // The key existed in the original — the explicit clear lands as an empty string.
    expect(out['gl:source']![0]!['gl:modification']).toBe('')

    // Emptied collection → explicit empty array; never-present → no key invented.
    expect(applyLocalization(wire, { ...normalizeLocalization(wire), sources: [] })['gl:source']).toEqual([])
    expect('gl:source' in applyLocalization(undefined, { ...normalizeLocalization(null), sources: [] })).toBe(false)
  })
})

describe('editor concept form: relations (gl:related, concept level)', () => {
  const concept: JsonLdConcept = {
    '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.1',
    '@type': 'gl:Concept',
    'gl:identifier': '1.1',
    'gl:domain': [{ 'gl:conceptId': 'section-1', 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:refType': 'section' }],
    'gl:related': VIM_1_1_RELATED,
  }

  it('round-trips untouched relations without adding or dropping keys', () => {
    const form = normalizeRelations(concept)
    expect(form).toEqual([
      { type: 'supersedes', source: 'urn:oiml:pub:v:2:2007', id: '1.1', target: '' },
      { type: 'related_concept', source: 'urn:oiml:pub:v:2:2012', id: '1.19', target: '' },
      { type: 'broader_generic', source: 'urn:oiml:pub:v:2:2012', id: '1.26', target: '' },
    ])
    expect(applyRelations(concept, form)).toEqual(concept)
  })

  it('normalizes relations from a null concept to an empty array', () => {
    expect(normalizeRelations(null)).toEqual([])
    expect(normalizeRelations({})).toEqual([])
  })

  it('preserves unmodeled per-entry siblings (gl:citation, gl:target edits) and top-level fields', () => {
    const wire: JsonLdConcept = {
      'gl:identifier': '7.3',
      'gl:related': [
        {
          '@type': 'gl:RelatedConcept',
          'gl:relationshipType': 'supersedes',
          'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '1.1' },
          'gl:citation': { 'gl:ref': { 'gl:source': 'OIML V 2:2007' } },
        },
        {
          '@type': 'gl:RelatedConcept',
          'gl:relationshipType': 'supersedes',
          'gl:target': 'https://example.com/old-definition',
          'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '2.1' },
        },
      ],
    }
    const form = normalizeRelations(wire)
    expect(form[1]!.target).toBe('https://example.com/old-definition')
    form[0]!.type = 'deprecates'
    form[1]!.target = ''
    form.push({ type: 'related_concept', source: 'urn:oiml:pub:v:2:2012', id: '1.2', target: '' })
    const out = applyRelations(wire, form)
    expect(out['gl:identifier']).toBe('7.3')
    expect(out['gl:related']).toEqual([
      {
        '@type': 'gl:RelatedConcept',
        'gl:relationshipType': 'deprecates',
        'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '1.1' },
        'gl:citation': { 'gl:ref': { 'gl:source': 'OIML V 2:2007' } },
      },
      {
        // The target existed in the original — the explicit clear lands as an empty string.
        '@type': 'gl:RelatedConcept',
        'gl:relationshipType': 'supersedes',
        'gl:target': '',
        'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '2.1' },
      },
      {
        // Fresh entry beyond the original list — no gl:target invented.
        '@type': 'gl:RelatedConcept',
        'gl:relationshipType': 'related_concept',
        'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:id': '1.2' },
      },
    ])
  })

  it('emits fresh entries without inventing gl:target, and omits never-present gl:related', () => {
    const form = normalizeRelations(null)
    form.push({ type: 'broader_generic', source: 'urn:oiml:pub:v:2:2012', id: '1.26', target: '' })
    const out = applyRelations({ 'gl:identifier': '1.1' }, form)
    expect(out).toEqual({
      'gl:identifier': '1.1',
      'gl:related': [
        { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'broader_generic', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:id': '1.26' } },
      ],
    })
    expect('gl:related' in applyRelations({ 'gl:identifier': '1.1' }, [])).toBe(false)
  })

  it('re-baselines an emptied gl:related as an explicit empty array', () => {
    expect(applyRelations(concept, [])['gl:related']).toEqual([])
  })

  it('isDirty covers the composed model (localization groups + relations)', () => {
    const loc: JsonLdLocalizedConcept = { 'gl:designation': [{ 'gl:term': 'quantity' }] }
    const snapshot = { ...normalizeLocalization(loc), relations: normalizeRelations(concept) }
    expect(isDirty(snapshot, { ...snapshot, relations: [...snapshot.relations] })).toBe(false)
    const retyped = {
      ...snapshot,
      relations: snapshot.relations.map((r) => ({ ...r, type: 'deprecates' })),
    }
    expect(isDirty(snapshot, retyped)).toBe(true)
    expect(formsEqual(snapshot, { ...snapshot })).toBe(true)
    expect(formsEqual(snapshot, retyped)).toBe(false)
  })

  it('derives source and relation select options from the taxonomy SSOT and covers the fixture values', () => {
    expect(SOURCE_TYPES.map((t) => t.type)).toEqual(['authoritative', 'lineage'])
    const relationTypes = RELATIONSHIP_TYPES.map((t) => t.type)
    expect(relationTypes.length).toBeGreaterThanOrEqual(50)
    for (const type of ['supersedes', 'related_concept', 'broader_generic', 'deprecates']) {
      expect(relationTypes).toContain(type)
    }
    expect(RELATIONSHIP_TYPES.find((t) => t.type === 'supersedes')?.label).toBe('supersedes')
  })
})
