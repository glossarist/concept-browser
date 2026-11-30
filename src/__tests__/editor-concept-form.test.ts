import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type RouteRecordRaw } from 'vue-router'
import {
  applyLocalization,
  applyRelations,
  DESIGNATION_TYPES,
  formsEqual,
  GRAMMAR_GENDERS,
  GRAMMAR_NUMBERS,
  GRAMMAR_PARTS_OF_SPEECH,
  inSelectOptions,
  isDirty,
  normalizeLocalization,
  normalizeRelations,
  needsFallback,
  NORMATIVE_STATUSES,
  primaryTerm,
  RELATIONSHIP_TYPES,
  SOURCE_STATUSES,
  SOURCE_TYPES,
  type LocalizationForm,
} from '../lib/editor/concept-form'
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../adapters/jsonld-types'
import ConceptEditView from '../views/editor/ConceptEditView.vue'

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
      { term: 'quantity', normativeStatus: 'preferred', type: 'gl:Expression', gender: '', number: '', partOfSpeech: '' },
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
      designations: [{ term: 'grandeur', normativeStatus: 'preferred', type: 'gl:Expression', gender: '', number: '', partOfSpeech: '' }],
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
    expect(sparse.designations).toEqual([{ term: 'unit', normativeStatus: '', type: 'gl:Expression', gender: '', number: '', partOfSpeech: '' }])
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
      { type: 'authoritative', status: '', source: 'OIML V 2:1993', clause: '1.12', link: '', modification: '' },
    ])
    expect(applyLocalization(wire, form)).toEqual(wire)
  })

  it('preserves per-entry siblings on positionally paired entries', () => {
    // gl:sourceStatus is now MANAGED (the Sources group's status select);
    // gl:id and origin.gl:ref.gl:id stay unmodeled and survive verbatim.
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
    expect(form.sources[0]!.status).toBe('modified')
    expect(form.sources[1]).toEqual({ type: 'lineage', status: '', source: 'OIML V 1:1984', clause: '', link: '', modification: '' })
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
    form.sources.push({ type: 'lineage', status: '', source: 'VIML 1:1984', clause: '', link: '', modification: '' })
    form.sources.push({ type: 'authoritative', status: '', source: 'ISO 10241:2011', clause: '3.1', link: '', modification: 'renumbered' })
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

  it('manages gl:sourceStatus: real viml-2013 wire value round-trips untouched', () => {
    // Real record shape: viml-2013 concept 0.03 carries gl:sourceStatus 'identical'
    // on its eng/fra sources (the only sourceStatus value in the live OIML data).
    const wire: JsonLdLocalizedConcept = {
      'gl:source': [
        {
          '@type': 'gl:ConceptSource',
          'gl:sourceType': 'authoritative',
          'gl:sourceStatus': 'identical',
          'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { 'gl:source': 'OIML V 2:2012' } },
        },
      ],
    }
    const form = normalizeLocalization(wire)
    expect(form.sources[0]!.status).toBe('identical')
    expect(applyLocalization(wire, form)).toEqual(wire)
  })

  it('writes an edited gl:sourceStatus, invents none on fresh entries, lands explicit clears', () => {
    const withStatus: JsonLdLocalizedConcept = {
      'gl:source': [
        { 'gl:sourceType': 'lineage', 'gl:sourceStatus': 'similar', 'gl:origin': { 'gl:ref': 'VIML 1:1984' } },
      ],
    }
    const form = normalizeLocalization(withStatus)
    form.sources[0]!.status = 'adapted'
    expect(applyLocalization(withStatus, form)['gl:source']![0]!['gl:sourceStatus']).toBe('adapted')

    // The explicit clear lands as an empty string (the original carried the key).
    form.sources[0]!.status = ''
    expect(applyLocalization(withStatus, form)['gl:source']![0]!['gl:sourceStatus']).toBe('')

    // A fresh entry with no status picked never invents the key.
    const fresh = normalizeLocalization(null)
    fresh.sources.push({ type: 'authoritative', status: '', source: 'ISO 1', clause: '', link: '', modification: '' })
    fresh.sources.push({ type: 'lineage', status: 'restyled', source: 'VIML 1', clause: '', link: '', modification: '' })
    const out = applyLocalization(undefined, fresh)
    expect('gl:sourceStatus' in (out['gl:source']![0] as object)).toBe(false)
    expect(out['gl:source']![1]!['gl:sourceStatus']).toBe('restyled')
  })

  it('derives source status options from the taxonomy SSOT: all 12 values', () => {
    const statuses = SOURCE_STATUSES.map((s) => s.type)
    expect(statuses).toHaveLength(12)
    for (const status of ['identical', 'similar', 'modified', 'restyle', 'context_added', 'generalisation', 'specialisation', 'unspecified', 'related', 'not_equal', 'restyled', 'adapted']) {
      expect(statuses).toContain(status)
    }
    // Real wire value (viml-2013) and labels come from the SSOT.
    expect(statuses).toContain('identical')
    expect(SOURCE_STATUSES.find((s) => s.type === 'not_equal')?.label).toBe('not equal')
    expect(SOURCE_STATUSES.find((s) => s.type === 'context_added')?.label).toBe('context added')
  })
})

describe('editor concept form: free-text fallback for out-of-taxonomy select values', () => {
  it('reports membership for string and labeled option lists', () => {
    expect(inSelectOptions(NORMATIVE_STATUSES, 'preferred')).toBe(true)
    expect(inSelectOptions(NORMATIVE_STATUSES, 'full')).toBe(false)
    expect(inSelectOptions(SOURCE_TYPES, 'lineage')).toBe(true)
    expect(inSelectOptions(SOURCE_TYPES, 'bibliographic')).toBe(false)
    expect(inSelectOptions(RELATIONSHIP_TYPES, 'supersedes')).toBe(true)
    expect(inSelectOptions(SOURCE_STATUSES, 'identical')).toBe(true)
    expect(inSelectOptions(SOURCE_STATUSES, 'archived')).toBe(false)
    // The empty string matches nothing by construction — membership-wise
    // it is not an option.
    expect(inSelectOptions(NORMATIVE_STATUSES, '')).toBe(false)
  })

  it('gates the free-text fallback on NON-EMPTY out-of-taxonomy values (unset renders blank)', () => {
    expect(needsFallback(NORMATIVE_STATUSES, 'full')).toBe(true)
    expect(needsFallback(NORMATIVE_STATUSES, 'preferred')).toBe(false)
    expect(needsFallback(SOURCE_STATUSES, 'archived')).toBe(true)
    // An unset optional field is absent, not out-of-taxonomy: no fallback.
    expect(needsFallback(SOURCE_STATUSES, '')).toBe(false)
    expect(needsFallback(RELATIONSHIP_TYPES, '')).toBe(false)
  })

  it('preserves out-of-taxonomy wire values on round-trip (never dropped or coerced)', () => {
    const wire: JsonLdLocalizedConcept = {
      'gl:designation': [{ '@type': 'gl:Designation', 'gl:normativeStatus': 'full', 'gl:term': 'weird term' }],
      'gl:source': [
        {
          'gl:sourceType': 'bibliographic',
          'gl:sourceStatus': 'archived',
          'gl:origin': { 'gl:ref': { 'gl:source': 'Odd Source 1999' } },
        },
      ],
    }
    const form = normalizeLocalization(wire)
    expect(form.designations[0]!.normativeStatus).toBe('full')
    expect(form.sources[0]!.type).toBe('bibliographic')
    expect(form.sources[0]!.status).toBe('archived')
    expect(applyLocalization(wire, form)).toEqual(wire)
    // Even after an unrelated edit, the out-of-taxonomy siblings survive.
    form.designations[0]!.term = 'edited term'
    const out = applyLocalization(wire, form)
    expect(out['gl:designation']![0]!['gl:normativeStatus']).toBe('full')
    expect(out['gl:source']![0]!['gl:sourceType']).toBe('bibliographic')
    expect(out['gl:source']![0]!['gl:sourceStatus']).toBe('archived')
  })

  it('preserves an out-of-taxonomy relationship type through applyRelations', () => {
    const wire: JsonLdConcept = {
      'gl:identifier': '9.9',
      'gl:related': [
        { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'see_also', 'gl:ref': { 'gl:source': 'urn:x', 'gl:id': '1.1' } },
      ],
    }
    const form = normalizeRelations(wire)
    expect(form[0]!.type).toBe('see_also')
    expect(applyRelations(wire, form)).toEqual(wire)
    form[0]!.id = '1.2'
    expect(applyRelations(wire, form)['gl:related']![0]!['gl:relationshipType']).toBe('see_also')
  })
})

describe('editor concept form: designation grammar fields (gl:grammarInfo[0])', () => {
  // Real wire shapes:
  //  - cie-2020 concept 17-32-005 carries gl:grammarInfo: [{ gl:number: ["plural"] }]
  //    (the harmonized datasets emit the taxonomy values as single-element arrays);
  //  - cie-2020 concept 17-21-027 carries gl:grammarInfo: [{ gl:adj: true }] — a
  //    boolean POS flag the form preserves but does not manage;
  //  - glossarist-server's editor-changes fixture carries
  //    gl:grammarInfo: [{ gl:gender: "m", gl:partOfSpeech: "noun", gl:noun: true }].
  const CIE_CONES: JsonLdLocalizedConcept = {
    'gl:designation': [
      { '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'cones', 'gl:grammarInfo': [{ 'gl:number': ['plural'] }] },
    ],
  }
  const SERVER_RADAR: JsonLdLocalizedConcept = {
    'gl:designation': [
      {
        '@type': 'gl:Abbreviation',
        'gl:normativeStatus': 'admitted',
        'gl:term': 'radar',
        'gl:grammarInfo': [{ 'gl:gender': 'm', 'gl:partOfSpeech': 'noun', 'gl:noun': true }],
      },
    ],
  }

  it('reads the managed grammar strings from gl:grammarInfo[0] (string and array wire forms)', () => {
    const cones = normalizeLocalization(CIE_CONES)
    expect(cones.designations[0]).toEqual({
      term: 'cones', normativeStatus: 'preferred', type: 'gl:Expression',
      gender: '', number: 'plural', partOfSpeech: '',
    })
    const radar = normalizeLocalization(SERVER_RADAR)
    expect(radar.designations[0]).toEqual({
      term: 'radar', normativeStatus: 'admitted', type: 'gl:Abbreviation',
      gender: 'm', number: '', partOfSpeech: 'noun',
    })
  })

  it('round-trips untouched grammar (array wire shape included) without adding or dropping keys', () => {
    expect(applyLocalization(CIE_CONES, normalizeLocalization(CIE_CONES))).toEqual(CIE_CONES)
    expect(applyLocalization(SERVER_RADAR, normalizeLocalization(SERVER_RADAR))).toEqual(SERVER_RADAR)
  })

  it('preserves boolean POS flags and grammar entries beyond the first through a managed edit', () => {
    const wire: JsonLdLocalizedConcept = {
      'gl:designation': [
        {
          '@type': 'gl:Expression',
          'gl:term': 'deck',
          'gl:grammarInfo': [
            { 'gl:gender': 'm', 'gl:noun': true, 'gl:usage_note': 'kept sibling' },
            { 'gl:number': ['plural'] },
          ],
        },
      ],
    }
    const form = normalizeLocalization(wire)
    expect(form.designations[0]!.number).toBe('') // entry [1] is preserved-only, never projected
    form.designations[0]!.gender = 'f'
    form.designations[0]!.partOfSpeech = 'verb'
    const out = applyLocalization(wire, form)
    expect(out['gl:designation']![0]!['gl:grammarInfo']).toEqual([
      // Entry [0]: managed fields landed as plain strings; the boolean flag
      // and the unknown sibling survived the positional pairing.
      { 'gl:gender': 'f', 'gl:noun': true, 'gl:usage_note': 'kept sibling', 'gl:partOfSpeech': 'verb' },
      // Entry [1]: preserved verbatim.
      { 'gl:number': ['plural'] },
    ])
  })

  it('rewrites an untouched array value only when the field is actually edited', () => {
    const form = normalizeLocalization(CIE_CONES)
    form.designations[0]!.term = 'cones (optical)'
    // The term edit must not canonicalize gl:number's array into a string.
    const out = applyLocalization(CIE_CONES, form)
    expect(out['gl:designation']![0]!['gl:grammarInfo']).toEqual([{ 'gl:number': ['plural'] }])
    // An actual edit writes the plain string.
    form.designations[0]!.number = 'singular'
    expect(applyLocalization(CIE_CONES, form)['gl:designation']![0]!['gl:grammarInfo']).toEqual([
      { 'gl:number': 'singular' },
    ])
  })

  it('invents no grammar keys on grammar-less designations; fresh grammar carries only non-empty keys', () => {
    // Untouched grammar-less designation: no gl:grammarInfo invented.
    expect(applyLocalization(VIM_1_1_ENG, normalizeLocalization(VIM_1_1_ENG))).toEqual(VIM_1_1_ENG)
    const noGrammar = normalizeLocalization(null)
    noGrammar.designations.push({ term: 'grandeurs', normativeStatus: 'preferred', type: 'gl:Expression', gender: '', number: '', partOfSpeech: '' })
    expect('gl:grammarInfo' in applyLocalization(undefined, noGrammar)['gl:designation']![0]!).toBe(false)
    // Fresh grammar on a grammar-less designation: only non-empty keys land.
    const form = normalizeLocalization(null)
    form.designations.push({ term: 'radar', normativeStatus: 'admitted', type: 'gl:Expression', gender: 'm', number: '', partOfSpeech: 'noun' })
    expect(applyLocalization(undefined, form)['gl:designation']![0]!['gl:grammarInfo']).toEqual([
      { 'gl:gender': 'm', 'gl:partOfSpeech': 'noun' },
    ])
  })

  it('lands explicit grammar clears as empty strings only when the original carried the key', () => {
    const form = normalizeLocalization(SERVER_RADAR)
    form.designations[0]!.gender = '' // original carried gl:gender — the clear lands
    form.designations[0]!.number = '' // original never carried gl:number — nothing invented
    const out = applyLocalization(SERVER_RADAR, form)
    const entry = (out['gl:designation']![0]!['gl:grammarInfo'] as Record<string, unknown>[])[0]!
    expect(entry['gl:gender']).toBe('')
    expect('gl:number' in entry).toBe(false)
  })

  it('preserves out-of-taxonomy grammar values on round-trip (never dropped or coerced)', () => {
    const wire: JsonLdLocalizedConcept = {
      'gl:designation': [
        {
          '@type': 'gl:Expression',
          'gl:normativeStatus': 'preferred',
          'gl:term': 'kunde',
          'gl:grammarInfo': [{ 'gl:gender': 'neutrum', 'gl:number': ['dual'] }],
        },
      ],
    }
    const form = normalizeLocalization(wire)
    expect(form.designations[0]!.gender).toBe('neutrum')
    expect(needsFallback(GRAMMAR_GENDERS, form.designations[0]!.gender)).toBe(true)
    expect(applyLocalization(wire, form)).toEqual(wire)
    // Even after an unrelated edit, the out-of-taxonomy value survives.
    form.designations[0]!.term = 'Kunden'
    expect(applyLocalization(wire, form)['gl:designation']![0]!['gl:grammarInfo']).toEqual([
      { 'gl:gender': 'neutrum', 'gl:number': ['dual'] },
    ])
  })

  it('derives grammar select options from the taxonomy SSOT and covers the fixture values', () => {
    expect(GRAMMAR_GENDERS).toEqual(['m', 'f', 'n', 'c'])
    expect(GRAMMAR_NUMBERS).toEqual(['singular', 'dual', 'plural'])
    expect(GRAMMAR_PARTS_OF_SPEECH.map((p) => p.type)).toEqual(['noun', 'verb', 'adj', 'adverb', 'preposition', 'participle'])
    // Labels come from the SSOT (concept-model ontologies/taxonomies/part-of-speech.ttl).
    expect(GRAMMAR_PARTS_OF_SPEECH.find((p) => p.type === 'adj')?.label).toBe('adjective')
    expect(inSelectOptions(GRAMMAR_GENDERS, 'm')).toBe(true)
    expect(inSelectOptions(GRAMMAR_NUMBERS, 'plural')).toBe(true)
    expect(inSelectOptions(GRAMMAR_PARTS_OF_SPEECH, 'noun')).toBe(true)
    expect(inSelectOptions(GRAMMAR_PARTS_OF_SPEECH, 'clause')).toBe(false)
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

// ---------------------------------------------------------------------------
// ConceptEditView — the free-text fallback for out-of-taxonomy select
// values (no network, fetch stubbed to the SPA's static-data shape)
// ---------------------------------------------------------------------------

describe('ConceptEditView free-text select fallback', () => {
  const mockFetch = vi.fn()

  const routes: RouteRecordRaw[] = [
    { path: '/', name: 'home', component: { template: '<div />' } },
    { path: '/edit/:registerId/:conceptId', name: 'edit', component: ConceptEditView, props: true },
  ]

  /**
   * Wire doc whose select values deliberately fall OUTSIDE their
   * taxonomies: normativeStatus 'full', sourceType 'bibliographic',
   * sourceStatus 'archived', relationshipType 'see_also' — next to
   * in-taxonomy siblings — so the honest fallback render is observable.
   */
  const FALLBACK_DOC: JsonLdConcept = {
    '@id': 'https://example.invalid/vim-2012/concept/9.9',
    '@type': 'gl:Concept',
    'gl:identifier': '9.9',
    'gl:localizedConcept': {
      eng: {
        'gl:languageCode': 'eng',
        'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'full', 'gl:term': 'fallback term' }],
        'gl:source': [
          {
            '@type': 'gl:ConceptSource',
            'gl:sourceType': 'bibliographic',
            'gl:sourceStatus': 'archived',
            'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { 'gl:source': 'Odd Source 1999' } },
          },
          {
            '@type': 'gl:ConceptSource',
            'gl:sourceType': 'authoritative',
            'gl:sourceStatus': 'identical',
            'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { 'gl:source': 'OIML V 2:2012' } },
          },
        ],
      },
      fra: { 'gl:languageCode': 'fra' },
    },
    'gl:related': [
      { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'see_also', 'gl:ref': { 'gl:source': 'urn:x', 'gl:id': '1.1' } },
    ],
  }

  function jsonOk(body: unknown): Response {
    return { ok: true, status: 200, json: async () => body } as unknown as Response
  }

  beforeEach(() => {
    mockFetch.mockReset()
    mockFetch.mockImplementation(async (url: string | URL | Request) => {
      const target = String(url instanceof Request ? url.url : url)
      if (target.includes('/concepts/9.9.json')) return jsonOk(FALLBACK_DOC)
      return { ok: false, status: 404 } as Response // manifest.json is optional
    })
    vi.stubGlobal('fetch', mockFetch)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function mountEdit() {
    const router = createRouter({ history: createMemoryHistory(), routes })
    router.push('/edit/vim-2012/9.9')
    await router.isReady()
    const wrapper = mount(
      { template: '<RouterView />' },
      { global: { plugins: [router] } },
    )
    await flushPromises()
    return wrapper
  }

  it('renders the select PLUS a pre-filled free-text input with the not-in-taxonomy hint', async () => {
    const wrapper = await mountEdit()
    // Four out-of-taxonomy values: designation normativeStatus, source[0]
    // type and status, relation type. The in-taxonomy siblings get none.
    expect(wrapper.findAll('.taxonomy-note')).toHaveLength(4)
    expect(wrapper.findAll('.taxonomy-note')[0]!.text()).toBe('(value not in taxonomy)')
    // The fallback inputs carry the wire values — nothing is dropped.
    expect((wrapper.find('.designation .taxonomy-fallback').element as HTMLInputElement).value).toBe('full')
    const firstSourceFallbacks = wrapper.findAll('.source-entry')[0]!.findAll('.taxonomy-fallback')
    expect(firstSourceFallbacks).toHaveLength(2)
    expect((firstSourceFallbacks[0]!.element as HTMLInputElement).value).toBe('bibliographic')
    expect((firstSourceFallbacks[1]!.element as HTMLInputElement).value).toBe('archived')
    expect((wrapper.find('.relation-entry .taxonomy-fallback').element as HTMLInputElement).value).toBe('see_also')
    // In-taxonomy source[1] (authoritative + identical): no fallback row.
    expect(wrapper.findAll('.source-entry')[1]!.find('.taxonomy-fallback').exists()).toBe(false)
    // The managed sourceStatus select renders the taxonomy value directly.
    const secondSourceSelects = wrapper.findAll('.source-entry')[1]!.findAll('select')
    expect((secondSourceSelects[1]!.element as HTMLSelectElement).value).toBe('identical')
  })

  it('keeps the model in sync: a fallback edit counts as a dirty edit (guard holds the switch)', async () => {
    const wrapper = await mountEdit()
    await wrapper.find('.relation-entry .taxonomy-fallback').setValue('consult')

    // The typed value is still out-of-taxonomy: the fallback stays and the
    // select stays blank — and the edit IS in the model (dirty guard fires).
    expect((wrapper.find('.relation-entry .taxonomy-fallback').element as HTMLInputElement).value).toBe('consult')
    await wrapper.find('select').setValue('fra')
    await flushPromises()
    expect(wrapper.find('.dirty-confirm').exists()).toBe(true)
    expect(wrapper.find('.dirty-confirm').text()).toContain('switch to fra')
  })

  it('choosing a taxonomy option replaces the value and removes the fallback', async () => {
    const wrapper = await mountEdit()
    const relationSelect = wrapper.find('.relation-entry select')
    await relationSelect.setValue('supersedes')
    await flushPromises()

    expect((relationSelect.element as HTMLSelectElement).value).toBe('supersedes')
    expect(wrapper.find('.relation-entry .taxonomy-fallback').exists()).toBe(false)
    // Only the three genuinely out-of-taxonomy values still show fallback rows.
    expect(wrapper.findAll('.taxonomy-note')).toHaveLength(3)
  })

  it('round-trips untouched out-of-taxonomy values without arming the dirty guard', async () => {
    const wrapper = await mountEdit()
    // Loading values outside the taxonomy is NOT an edit: no confirm row,
    // and the wire values sit in the fallback inputs ready to survive.
    expect(wrapper.find('.dirty-confirm').exists()).toBe(false)
    expect((wrapper.find('.designation .taxonomy-fallback').element as HTMLInputElement).value).toBe('full')
    expect((wrapper.find('.relation-entry .taxonomy-fallback').element as HTMLInputElement).value).toBe('see_also')
    await wrapper.find('select').setValue('fra')
    await flushPromises()
    expect(wrapper.find('.dirty-confirm').exists()).toBe(false)
  })
})

describe('ConceptEditView designation grammar fields', () => {
  const mockFetch = vi.fn()

  const routes: RouteRecordRaw[] = [
    { path: '/', name: 'home', component: { template: '<div />' } },
    { path: '/edit/:registerId/:conceptId', name: 'edit', component: ConceptEditView, props: true },
  ]

  /**
   * Wire doc mirroring the real grammar shapes: designation[0] carries
   * the array-form number (cie-2020) plus a gender and an
   * out-of-taxonomy partOfSpeech; designation[1] is grammar-less
   * (vim-2012 1.1's shape).
   */
  const GRAMMAR_DOC: JsonLdConcept = {
    '@id': 'https://example.invalid/cie-2020/concept/17-22-002',
    '@type': 'gl:Concept',
    'gl:identifier': '17-22-002',
    'gl:localizedConcept': {
      eng: {
        'gl:languageCode': 'eng',
        'gl:designation': [
          {
            '@type': 'gl:Expression',
            'gl:normativeStatus': 'preferred',
            'gl:term': 'cones',
            'gl:grammarInfo': [{ 'gl:gender': 'f', 'gl:number': ['plural'], 'gl:partOfSpeech': 'substantive' }],
          },
          { '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'cone' },
        ],
      },
      fra: { 'gl:languageCode': 'fra' },
    },
  }

  function jsonOk(body: unknown): Response {
    return { ok: true, status: 200, json: async () => body } as unknown as Response
  }

  beforeEach(() => {
    mockFetch.mockReset()
    mockFetch.mockImplementation(async (url: string | URL | Request) => {
      const target = String(url instanceof Request ? url.url : url)
      if (target.includes('/concepts/17-22-002.json')) return jsonOk(GRAMMAR_DOC)
      return { ok: false, status: 404 } as Response // manifest.json is optional
    })
    vi.stubGlobal('fetch', mockFetch)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function mountEdit() {
    const router = createRouter({ history: createMemoryHistory(), routes })
    router.push('/edit/cie-2020/17-22-002')
    await router.isReady()
    const wrapper = mount(
      { template: '<RouterView />' },
      { global: { plugins: [router] } },
    )
    await flushPromises()
    return wrapper
  }

  function grammarSelects(
    wrapper: Awaited<ReturnType<typeof mountEdit>>,
    index: number,
  ) {
    return wrapper.findAll('.designation')[index]!.findAll('.designation-grammar select')
  }

  it('renders the three grammar selects under each designation with the wire values pre-filled', async () => {
    const wrapper = await mountEdit()
    const first = grammarSelects(wrapper, 0)
    expect(first).toHaveLength(3)
    expect((first[0]!.element as HTMLSelectElement).value).toBe('f')
    expect((first[1]!.element as HTMLSelectElement).value).toBe('plural')
    // Out-of-taxonomy partOfSpeech: the select stays blank AND the #281
    // fallback input carries the value — nothing looks lost.
    expect((first[2]!.element as HTMLSelectElement).value).toBe('')
    const fallback = wrapper.findAll('.designation')[0]!.find('.designation-grammar .taxonomy-fallback')
    expect((fallback.element as HTMLInputElement).value).toBe('substantive')
    expect(wrapper.findAll('.designation')[0]!.find('.designation-grammar .taxonomy-note').text())
      .toBe('(value not in taxonomy)')
    // The grammar-less designation renders the same three selects, unset.
    const second = grammarSelects(wrapper, 1)
    expect(second).toHaveLength(3)
    for (const select of second) {
      expect((select.element as HTMLSelectElement).value).toBe('')
    }
    expect(wrapper.findAll('.designation')[1]!.find('.designation-grammar .taxonomy-fallback').exists()).toBe(false)
  })

  it('a grammar edit arms the dirty guard; untouched grammar never does', async () => {
    // Loading grammar values (out-of-taxonomy included) is not an edit:
    // switching language is not vetoed.
    const pristine = await mountEdit()
    expect(pristine.find('.dirty-confirm').exists()).toBe(false)
    await pristine.find('.lang-select').setValue('fra')
    await flushPromises()
    expect(pristine.find('.dirty-confirm').exists()).toBe(false)

    // A grammar select edit lands in the model — the next language
    // switch is vetoed by the inline confirm row.
    const wrapper = await mountEdit()
    await grammarSelects(wrapper, 0)[1]!.setValue('dual')
    await flushPromises()
    await wrapper.find('.lang-select').setValue('fra')
    await flushPromises()
    expect(wrapper.find('.dirty-confirm').exists()).toBe(true)
    expect(wrapper.find('.dirty-confirm').text()).toContain('switch to fra')
  })
})
