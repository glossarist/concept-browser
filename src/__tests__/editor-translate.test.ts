import { describe, expect, it } from 'vitest'
import {
  availableTranslationLanguages,
  DATEDNESS_UNKNOWN_NOTE,
  outdatedAgainst,
  translationPayload,
  translationState,
} from '../lib/editor/translate'
import { applyLocalization, normalizeLocalization, normalizeRelations } from '../lib/editor/concept-form'
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../adapters/jsonld-types'

/**
 * Real fixture: localizations of vim-2012 concept 1.1 ("quantity"),
 * copied from the SPA's own static data shape (gl:-prefixed JSON-LD
 * wire format). The eng localization is the real vim-2012 record (same
 * fixture as editor-concept-form.test.ts); the fra localization is a
 * partial translation in the same shape — designations + definition
 * present, notes/examples absent.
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
      'gl:content': 'A reference can be a {{1.9,measurement unit}}, a {{2.6,measurement procedure}}.',
    },
  ],
  'gl:dates': [{ 'gl:dateType': 'accepted', 'gl:date': '2012-01-01T00:00:00+00:00' }],
  'gl:references': [
    { '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.9', 'gl:term': 'measurement unit' },
  ],
}

const VIM_1_1_FRA: JsonLdLocalizedConcept = {
  '@id': 'https://oimlsmart.github.io/vocab/vim-2012/concept/1.1/fra',
  '@type': 'gl:LocalizedConcept',
  'gl:languageCode': 'fra',
  'gl:designation': [
    { '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'grandeur' },
  ],
  'gl:definition': [
    {
      '@type': 'gl:DetailedDefinition',
      'gl:content':
        "propriété d'un phénomène, d'un corps ou d'une substance, que la propriété ait une amplitude qui peut être exprimée par un nombre et une référence",
    },
  ],
  'gl:dates': [{ 'gl:dateType': 'accepted', 'gl:date': '2012-01-01T00:00:00+00:00' }],
}

const VIM_1_1_CONCEPT: JsonLdConcept = {
  '@id': 'https://oimlsmart.github.io/vocab/vim-2012/concept/1.1',
  '@type': 'gl:Concept',
  'gl:identifier': '1.1',
  'gl:term': 'quantity',
  'gl:localizedConcept': { eng: VIM_1_1_ENG, fra: VIM_1_1_FRA },
}

describe('editor translate — translationState (#47 slice 4)', () => {
  it('reports the partial fra localization field by field', () => {
    expect(translationState(VIM_1_1_CONCEPT, 'fra')).toEqual({
      exists: true,
      completeness: [
        { field: 'designations', state: 'present' },
        { field: 'definitions', state: 'present' },
        { field: 'notes', state: 'missing' },
        { field: 'examples', state: 'missing' },
      ],
    })
  })

  it('reports the eng source, whose real record has no examples', () => {
    const state = translationState(VIM_1_1_CONCEPT, 'eng')
    expect(state.exists).toBe(true)
    expect(state.completeness.filter((c) => c.state === 'present').map((c) => c.field)).toEqual([
      'designations',
      'definitions',
      'notes',
    ])
    expect(state.completeness.find((c) => c.field === 'examples')?.state).toBe('missing')
  })

  it('reports a language absent from the wire concept as non-existent with everything missing', () => {
    expect(translationState(VIM_1_1_CONCEPT, 'deu')).toEqual({
      exists: false,
      completeness: [
        { field: 'designations', state: 'missing' },
        { field: 'definitions', state: 'missing' },
        { field: 'notes', state: 'missing' },
        { field: 'examples', state: 'missing' },
      ],
    })
  })

  it('treats an empty collection as missing and survives a null concept', () => {
    const empty: JsonLdConcept = { 'gl:localizedConcept': { deu: { 'gl:notes': [] } } }
    expect(translationState(empty, 'deu')).toEqual({
      exists: true,
      completeness: [
        { field: 'designations', state: 'missing' },
        { field: 'definitions', state: 'missing' },
        { field: 'notes', state: 'missing' },
        { field: 'examples', state: 'missing' },
      ],
    })
    expect(translationState(null, 'eng').exists).toBe(false)
  })
})

describe('editor translate — outdatedAgainst (#47 slice 4)', () => {
  it('flags all translatable fields outdated when the source was amended after the target', () => {
    const engAmended: JsonLdLocalizedConcept = {
      ...VIM_1_1_ENG,
      'gl:dates': [
        { 'gl:dateType': 'accepted', 'gl:date': '2012-01-01T00:00:00+00:00' },
        { 'gl:dateType': 'amended', 'gl:date': '2020-06-01T00:00:00+00:00' },
      ],
    }
    const flags = outdatedAgainst(engAmended, VIM_1_1_FRA)
    expect(flags.map((f) => f.field)).toEqual(['designations', 'definitions', 'notes', 'examples'])
    for (const flag of flags) {
      expect(flag.outdated).toBe(true)
      expect(flag.sourceUpdatedAt).toBe('2020-06-01T00:00:00+00:00')
      expect(flag.note).toBe(
        'source amended 2020-06-01T00:00:00+00:00; translation last updated 2012-01-01T00:00:00+00:00',
      )
    }
  })

  it('reports up to date when the target is not older than the source', () => {
    const flags = outdatedAgainst(VIM_1_1_ENG, VIM_1_1_FRA)
    expect(flags).toHaveLength(4)
    for (const flag of flags) {
      expect(flag.outdated).toBe(false)
      expect(flag.sourceUpdatedAt).toBe('2012-01-01T00:00:00+00:00')
      expect(flag.note).toBe(
        'translation up to date (translation last updated 2012-01-01T00:00:00+00:00; source last updated 2012-01-01T00:00:00+00:00)',
      )
    }
  })

  it('stays honest when only the target has dates (never flags from one-sided evidence)', () => {
    const undatedEng: JsonLdLocalizedConcept = { ...VIM_1_1_ENG, 'gl:dates': undefined }
    const flags = outdatedAgainst(undatedEng, VIM_1_1_FRA)
    for (const flag of flags) {
      expect(flag.outdated).toBe(false)
      expect(flag.sourceUpdatedAt).toBeUndefined()
      expect(flag.note).toBe(DATEDNESS_UNKNOWN_NOTE)
    }
  })

  it('stays honest when the target localization is absent entirely', () => {
    const flags = outdatedAgainst(VIM_1_1_ENG, undefined)
    for (const flag of flags) {
      expect(flag.outdated).toBe(false)
      expect(flag.sourceUpdatedAt).toBe('2012-01-01T00:00:00+00:00')
      expect(flag.note).toBe(DATEDNESS_UNKNOWN_NOTE)
    }
  })

  it('ignores date entries whose type is not accepted/amended', () => {
    const otherTyped: JsonLdLocalizedConcept = {
      ...VIM_1_1_ENG,
      'gl:dates': [{ 'gl:dateType': 'created', 'gl:date': '2030-01-01T00:00:00+00:00' }],
    }
    const flags = outdatedAgainst(otherTyped, VIM_1_1_FRA)
    for (const flag of flags) {
      expect(flag.outdated).toBe(false)
      expect(flag.note).toBe(DATEDNESS_UNKNOWN_NOTE)
    }
  })

  it('compares date-only and datetime strings correctly', () => {
    const engDateOnly: JsonLdLocalizedConcept = {
      ...VIM_1_1_ENG,
      'gl:dates': [{ 'gl:dateType': 'amended', 'gl:date': '2021-03-04' }],
    }
    const fraLater: JsonLdLocalizedConcept = {
      ...VIM_1_1_FRA,
      'gl:dates': [{ 'gl:dateType': 'accepted', 'gl:date': '2021-03-05T00:00:00+00:00' }],
    }
    expect(outdatedAgainst(engDateOnly, fraLater).every((f) => !f.outdated)).toBe(true)
    const fraEarlier: JsonLdLocalizedConcept = {
      ...VIM_1_1_FRA,
      'gl:dates': [{ 'gl:dateType': 'accepted', 'gl:date': '2020-12-31' }],
    }
    expect(outdatedAgainst(engDateOnly, fraEarlier).every((f) => f.outdated)).toBe(true)
  })
})

describe('editor translate — translationPayload (#47 slice 4)', () => {
  it('updates an existing fra localization in place, preserving unmanaged fields', () => {
    const edits = normalizeLocalization(VIM_1_1_FRA)
    edits.notes.push({ content: 'Les références sont données dans la série ISO 80000.' })
    edits.designations[0]!.term = 'grandeur mesurable'

    const change = translationPayload({
      uuid: '1.1',
      lang: 'fra',
      sourceLangWire: VIM_1_1_ENG,
      targetLangWire: VIM_1_1_FRA,
      edits,
    })

    expect(change.op).toBe('update')
    expect(change.uuid).toBe('1.1')
    const data = change.data as JsonLdLocalizedConcept
    expect(data).toEqual(applyLocalization(VIM_1_1_FRA, edits))
    expect(data['gl:languageCode']).toBe('fra')
    expect(data['@id']).toBe('https://oimlsmart.github.io/vocab/vim-2012/concept/1.1/fra')
    expect(data['gl:dates']).toEqual(VIM_1_1_FRA['gl:dates'])
    expect(data['gl:notes']).toEqual([
      { '@type': 'gl:DetailedDefinition', 'gl:content': 'Les références sont données dans la série ISO 80000.' },
    ])
  })

  it('seeds a NEW fra localization inside the whole concept doc when none exists', () => {
    const edits = normalizeLocalization(VIM_1_1_ENG)
    edits.designations[0]!.term = 'grandeur'
    edits.definitions[0]!.content = 'propriété … exprimée par un nombre et une référence'
    const engWithoutFra: JsonLdConcept = {
      ...VIM_1_1_CONCEPT,
      'gl:localizedConcept': { eng: VIM_1_1_ENG },
    }

    const change = translationPayload({
      uuid: '1.1',
      lang: 'fra',
      sourceLangWire: VIM_1_1_ENG,
      targetLangWire: null,
      edits,
      conceptWire: engWithoutFra,
    })

    expect(change.op).toBe('update')
    expect(change.uuid).toBe('1.1')
    const doc = change.data as JsonLdConcept
    // Whole concept doc — eng untouched, fra added under gl:localizedConcept.
    expect(doc['gl:localizedConcept']?.eng).toBe(VIM_1_1_ENG)
    const fra = doc['gl:localizedConcept']?.fra as JsonLdLocalizedConcept
    expect(fra['gl:languageCode']).toBe('fra')
    expect(fra['@id']).toBe('https://oimlsmart.github.io/vocab/vim-2012/concept/1.1/fra')
    // Edits applied through the preservation contract.
    expect(fra['gl:designation']).toEqual([
      { '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'grandeur' },
    ])
    expect(fra['gl:definition']?.[0]?.['gl:content']).toBe('propriété … exprimée par un nombre et une référence')
    // Unknown fields inherited from the eng seed.
    expect(fra['gl:entryStatus']).toBe('valid')
    expect(fra['gl:dates']).toEqual(VIM_1_1_ENG['gl:dates'])
    expect(fra['gl:references']).toEqual(VIM_1_1_ENG['gl:references'])
    // The input concept doc is never mutated.
    expect(engWithoutFra['gl:localizedConcept']?.fra).toBeUndefined()
  })

  it('carries the bare seeded localization when no concept doc is available', () => {
    const change = translationPayload({
      uuid: '1.1',
      lang: 'fra',
      sourceLangWire: VIM_1_1_ENG,
      targetLangWire: null,
      edits: normalizeLocalization(VIM_1_1_ENG),
    })
    const data = change.data as JsonLdLocalizedConcept
    expect(data['gl:languageCode']).toBe('fra')
    expect(data['@id']).toBe('https://oimlsmart.github.io/vocab/vim-2012/concept/1.1/fra')
  })

  it('rewrites @id from the source language code, or strips it when the scheme does not match', () => {
    const deuSource: JsonLdLocalizedConcept = {
      ...VIM_1_1_ENG,
      'gl:languageCode': 'deu',
      '@id': 'https://oimlsmart.github.io/vocab/vim-2012/concept/1.1/deu',
    }
    const change = translationPayload({
      uuid: '1.1',
      lang: 'fra',
      sourceLangWire: deuSource,
      targetLangWire: null,
      edits: normalizeLocalization(null),
    })
    expect((change.data as JsonLdLocalizedConcept)['@id']).toBe(
      'https://oimlsmart.github.io/vocab/vim-2012/concept/1.1/fra',
    )

    const oddSource: JsonLdLocalizedConcept = { ...VIM_1_1_ENG, '@id': 'https://example.com/quantity-eng' }
    const odd = translationPayload({
      uuid: '1.1',
      lang: 'fra',
      sourceLangWire: oddSource,
      targetLangWire: null,
      edits: normalizeLocalization(null),
    })
    expect('@id' in (odd.data as JsonLdLocalizedConcept)).toBe(false)
  })

  it('keeps the eng path byte-identical to the slice-2a behavior', () => {
    const edits = normalizeLocalization(VIM_1_1_ENG)
    edits.definitions[0]!.content = 'edited definition'
    const change = translationPayload({
      uuid: '1.1',
      lang: 'eng',
      sourceLangWire: VIM_1_1_ENG,
      targetLangWire: VIM_1_1_ENG,
      edits,
    })
    expect(change).toEqual({ op: 'update', uuid: '1.1', data: applyLocalization(VIM_1_1_ENG, edits) })
    expect(change.data).not.toBe(VIM_1_1_ENG)
  })

  it('escalates to the concept doc when relation edits ride along', () => {
    const edits = normalizeLocalization(VIM_1_1_ENG)
    edits.definitions[0]!.content = 'edited definition'
    const related = [
      { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'supersedes', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '1.1' } },
    ]
    const conceptWithRelated: JsonLdConcept = { ...VIM_1_1_CONCEPT, 'gl:related': structuredClone(related) }
    const editedRelations = [
      { type: 'deprecates', source: 'urn:oiml:pub:v:2:2007', id: '1.1', target: '' },
      { type: 'related_concept', source: 'urn:oiml:pub:v:2:2012', id: '1.19', target: '' },
    ]

    const change = translationPayload({
      uuid: '1.1',
      lang: 'eng',
      sourceLangWire: VIM_1_1_ENG,
      targetLangWire: VIM_1_1_ENG,
      edits,
      conceptWire: conceptWithRelated,
      relations: editedRelations,
    })

    expect(change.op).toBe('update')
    // Concept-doc payload: the fra localization is untouched (reference-equal).
    const doc = change.data as JsonLdConcept
    expect(doc['gl:localizedConcept']?.fra).toBe(VIM_1_1_FRA)
    expect((doc['gl:localizedConcept']?.eng as JsonLdLocalizedConcept)['gl:definition']?.[0]?.['gl:content']).toBe('edited definition')
    // gl:related replaced with the edited relations through the preservation contract.
    expect(doc['gl:related']).toEqual([
      { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'deprecates', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '1.1' } },
      { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'related_concept', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:id': '1.19' } },
    ])
    // The input concept doc is never mutated.
    expect(conceptWithRelated['gl:related']).toEqual(related)
  })

  it('keeps the localization-shaped payload when the relations are unchanged', () => {
    const edits = normalizeLocalization(VIM_1_1_ENG)
    const related = [
      { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'supersedes', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '1.1' } },
    ]
    const conceptWithRelated: JsonLdConcept = { ...VIM_1_1_CONCEPT, 'gl:related': structuredClone(related) }
    // The projection of the untouched wire relations — the view reloads these on load.
    const untouched = normalizeRelations(conceptWithRelated)
    const change = translationPayload({
      uuid: '1.1',
      lang: 'eng',
      sourceLangWire: VIM_1_1_ENG,
      targetLangWire: VIM_1_1_ENG,
      edits,
      conceptWire: conceptWithRelated,
      relations: untouched,
    })
    // No escalation: the historical localization shape (slice-2a) goes out.
    expect('gl:localizedConcept' in (change.data as JsonLdConcept)).toBe(false)
    expect(change.data).toEqual(applyLocalization(VIM_1_1_ENG, edits))
  })

  it('carries edited relations on the concept-doc seed for a NEW localization', () => {
    const edits = normalizeLocalization(VIM_1_1_ENG)
    edits.designations[0]!.term = 'grandeur'
    const conceptWithRelated: JsonLdConcept = {
      ...VIM_1_1_CONCEPT,
      'gl:localizedConcept': { eng: VIM_1_1_ENG },
      'gl:related': [
        { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'broader_generic', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:id': '1.26' } },
      ],
    }
    const editedRelations = [
      { type: 'broader_generic', source: 'urn:oiml:pub:v:2:2012', id: '1.4', target: '' },
    ]
    const change = translationPayload({
      uuid: '1.1',
      lang: 'fra',
      sourceLangWire: VIM_1_1_ENG,
      targetLangWire: null,
      edits,
      conceptWire: conceptWithRelated,
      relations: editedRelations,
    })
    const doc = change.data as JsonLdConcept
    expect(doc['gl:related']).toEqual([
      { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'broader_generic', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:id': '1.4' } },
    ])
    expect(doc['gl:localizedConcept']?.fra?.['gl:languageCode']).toBe('fra')
  })
})

describe('editor translate — availableTranslationLanguages (#47 slice 4)', () => {
  it('unions the wire keys with manifest-only declared languages', () => {
    expect(availableTranslationLanguages(VIM_1_1_CONCEPT, ['eng', 'fra', 'deu', 'rus'])).toEqual([
      'eng',
      'fra',
      'deu',
      'rus',
    ])
  })

  it('falls back to the wire keys alone without manifest languages', () => {
    expect(availableTranslationLanguages(VIM_1_1_CONCEPT, [])).toEqual(['eng', 'fra'])
    expect(availableTranslationLanguages(VIM_1_1_CONCEPT, null)).toEqual(['eng', 'fra'])
    expect(availableTranslationLanguages(VIM_1_1_CONCEPT)).toEqual(['eng', 'fra'])
    expect(availableTranslationLanguages(null, ['eng'])).toEqual(['eng'])
  })
})
