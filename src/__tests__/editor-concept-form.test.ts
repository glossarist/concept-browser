import { describe, expect, it } from 'vitest'
import {
  applyLocalization,
  DESIGNATION_TYPES,
  normalizeLocalization,
  NORMATIVE_STATUSES,
  primaryTerm,
  type LocalizationForm,
} from '../lib/editor/concept-form'
import type { JsonLdLocalizedConcept } from '../adapters/jsonld-types'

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
      designations: [], definitions: [], notes: [], examples: [],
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
      definitions: [], notes: [], examples: [],
    }
    expect(primaryTerm(form)).toBe('quantity')
    expect(primaryTerm(normalizeLocalization(null))).toBe('')
  })
})
