import { describe, expect, it } from 'vitest'
import { diffProposalChange } from '../lib/editor/proposal-diff'
import {
  applyLocalization,
  applyRelations,
  normalizeLocalization,
  normalizeRelations,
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

const NOTE_1 = VIM_1_1_ENG['gl:notes']![0]!['gl:content']!
const DEFINITION_1 = VIM_1_1_ENG['gl:definition']![0]!['gl:content']!

describe('proposal review diff (#47 slice 3)', () => {
  it('reports a no-op change as an empty diff', () => {
    const data = applyLocalization(VIM_1_1_ENG, normalizeLocalization(VIM_1_1_ENG))
    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, VIM_1_1_ENG)
    expect(diff.isNew).toBe(false)
    expect(diff.entries).toEqual([])
  })

  it('reports changed, added and removed field entries', () => {
    const form = normalizeLocalization(VIM_1_1_ENG)
    form.designations[0]!.term = 'measurable property'
    form.designations[0]!.normativeStatus = 'admitted'
    form.definitions[0]!.content = 'edited definition'
    form.notes.splice(0, 1) // drop the first note
    form.notes.push({ content: 'a brand-new note' })
    form.examples.push({ content: 'e.g. length, l' })
    const data = applyLocalization(VIM_1_1_ENG, form)

    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, VIM_1_1_ENG)
    expect(diff.isNew).toBe(false)
    // In-place designation edit → changed sub-field entries (no remove/add noise).
    expect(diff.entries).toContainEqual({
      field: 'designations[0].term', before: 'quantity', after: 'measurable property', kind: 'changed',
    })
    expect(diff.entries).toContainEqual({
      field: 'designations[0].normativeStatus', before: 'preferred', after: 'admitted', kind: 'changed',
    })
    // Definition edited in place.
    expect(diff.entries).toContainEqual({
      field: 'definitions[0]', before: DEFINITION_1, after: 'edited definition', kind: 'changed',
    })
    // First note deleted, a new note appended (LCS keeps the surviving note equal).
    expect(diff.entries).toContainEqual({
      field: 'notes[0]', before: NOTE_1, after: '', kind: 'removed',
    })
    expect(diff.entries).toContainEqual({
      field: 'notes[1]', before: '', after: 'a brand-new note', kind: 'added',
    })
    // 1.1 has no examples in the wire — the added entry is the first one.
    expect(diff.entries).toContainEqual({
      field: 'examples[0]', before: '', after: 'e.g. length, l', kind: 'added',
    })
    // Unchanged localization scalars produce no entries.
    expect(diff.entries.filter((e) => e.field === 'entryStatus' || e.field === 'languageCode')).toEqual([])
  })

  it('reports an op:"add" change as everything added', () => {
    const data = applyLocalization(VIM_1_1_ENG, normalizeLocalization(VIM_1_1_ENG))
    const diff = diffProposalChange({ op: 'add', uuid: '9.9', data }, VIM_1_1_ENG)
    expect(diff.isNew).toBe(true)
    expect(diff.entries.length).toBeGreaterThan(0)
    expect(diff.entries.every((e) => e.kind === 'added')).toBe(true)
    expect(diff.entries).toContainEqual({
      field: 'designations[0]', before: '', after: 'quantity (preferred)', kind: 'added',
    })
    expect(diff.entries).toContainEqual({
      field: 'definitions[0]', before: '', after: DEFINITION_1, kind: 'added',
    })
    expect(diff.entries).toContainEqual({ field: 'entryStatus', before: '', after: 'valid', kind: 'added' })
    expect(diff.entries).toContainEqual({ field: 'languageCode', before: '', after: 'eng', kind: 'added' })
  })

  it('treats an absent current localization (404) as a new-concept diff', () => {
    const form = normalizeLocalization(VIM_1_1_ENG)
    form.designations[0]!.term = 'quantity'
    const data = applyLocalization(VIM_1_1_ENG, form)
    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, null)
    expect(diff.isNew).toBe(true)
    expect(diff.entries.length).toBeGreaterThan(0)
    expect(diff.entries.every((e) => e.kind === 'added')).toBe(true)
  })

  it('never surfaces unmanaged sibling fields as deletions (preservation projection)', () => {
    const before: JsonLdLocalizedConcept = {
      ...VIM_1_1_ENG,
      'gl:designation': [
        {
          ...VIM_1_1_ENG['gl:designation']![0]!,
          'gl:grammarInfo': [{ 'gl:gender': 'm' }],
        },
      ],
    }
    const form = normalizeLocalization(before)
    form.designations[0]!.term = 'measurable property'
    const data = applyLocalization(before, form)
    // The preservation contract kept the unmanaged sibling in the payload…
    expect(data['gl:designation']![0]!).toHaveProperty('gl:grammarInfo')
    expect(data['gl:dates']).toEqual(before['gl:dates'])
    expect(data['gl:references']).toEqual(before['gl:references'])

    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, before)
    // …and the managed-view diff shows only the aimed-at edit.
    expect(diff.entries).toEqual([
      { field: 'designations[0].term', before: 'quantity', after: 'measurable property', kind: 'changed' },
    ])
    expect(diff.entries.some((e) => e.kind === 'removed')).toBe(false)
  })

  it('distinguishes added/removed/changed kinds for localization scalars', () => {
    const base = applyLocalization(VIM_1_1_ENG, normalizeLocalization(VIM_1_1_ENG))
    const retired = { ...base, 'gl:entryStatus': 'retired' }
    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data: retired }, VIM_1_1_ENG)
    expect(diff.entries).toContainEqual({
      field: 'entryStatus', before: 'valid', after: 'retired', kind: 'changed',
    })

    const sparse = { ...VIM_1_1_ENG } as JsonLdLocalizedConcept
    delete sparse['gl:entryStatus']
    // A payload that introduces an entryStatus the current localization lacks.
    const filled = {
      ...applyLocalization(sparse, normalizeLocalization(sparse)),
      'gl:entryStatus': 'valid',
    }
    const added = diffProposalChange({ op: 'update', uuid: '1.1', data: filled }, sparse)
    expect(added.entries).toContainEqual({ field: 'entryStatus', before: '', after: 'valid', kind: 'added' })

    const emptied = { ...applyLocalization(VIM_1_1_ENG, normalizeLocalization(VIM_1_1_ENG)) } as JsonLdLocalizedConcept
    delete emptied['gl:entryStatus']
    const removed = diffProposalChange({ op: 'update', uuid: '1.1', data: emptied }, VIM_1_1_ENG)
    expect(removed.entries).toContainEqual({ field: 'entryStatus', before: 'valid', after: '', kind: 'removed' })
  })

  it('compares against the language the payload names, via the same projection the editor edits', () => {
    // A payload that renames the language stays diffable — the view passes the
    // localization the payload's gl:languageCode selects.
    const fra: JsonLdLocalizedConcept = {
      'gl:languageCode': 'fra',
      'gl:entryStatus': 'valid',
      'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'grandeur' }],
    }
    const form = normalizeLocalization(fra)
    form.designations[0]!.term = 'mesurable'
    const data = applyLocalization(fra, form)
    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, fra)
    expect(diff.entries).toEqual([
      { field: 'designations[0].term', before: 'grandeur', after: 'mesurable', kind: 'changed' },
    ])
  })
})

/**
 * Real fixtures (gl:-prefixed JSON-LD wire format): the source entry
 * mirrors viml-2000 concept 4.2; the relations mirror vim-2012 concept
 * 1.1's gl:related entries.
 */
const SOURCED_WIRE: JsonLdLocalizedConcept = {
  'gl:languageCode': 'eng',
  'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'measurement standard' }],
  'gl:source': [
    {
      '@type': 'gl:ConceptSource',
      'gl:sourceType': 'authoritative',
      'gl:origin': {
        '@type': 'gl:Citation',
        'gl:ref': { '@type': 'gl:Ref', 'gl:source': 'OIML V 2:1993' },
        'gl:locality': { 'gl:localityType': 'clause', 'gl:referenceFrom': '1.12' },
      },
    },
    {
      '@type': 'gl:ConceptSource',
      'gl:sourceType': 'lineage',
      'gl:modification': 'renumbered from VIML 1984',
      'gl:origin': { '@type': 'gl:Citation', 'gl:ref': { '@type': 'gl:Ref', 'gl:source': 'VIML 1:1984' } },
    },
  ],
}

const RELATED_CONCEPT: JsonLdConcept = {
  '@id': 'https://oimlsmart.github.io/vocab/dataset/vim-2012/concept/1.1',
  '@type': 'gl:Concept',
  'gl:identifier': '1.1',
  'gl:localizedConcept': { eng: VIM_1_1_ENG },
  'gl:related': [
    { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'supersedes', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2007', 'gl:id': '1.1' } },
    { '@type': 'gl:RelatedConcept', 'gl:relationshipType': 'broader_generic', 'gl:ref': { 'gl:source': 'urn:oiml:pub:v:2:2012', 'gl:id': '1.26' } },
  ],
}

describe('proposal review diff: sources and relations (#47 sources/relations slice)', () => {
  it('diffs source entries per sub-field, including added and removed entries', () => {
    // Three sources before: the first edited in place, the second
    // removed, the third kept as the LCS anchor, a fresh one appended.
    const seeded = normalizeLocalization(SOURCED_WIRE)
    seeded.sources.push({ type: 'authoritative', status: '', source: 'ISO 10241:2011', clause: '3.1', link: '', modification: '' })
    const before = applyLocalization(SOURCED_WIRE, seeded)
    const form = normalizeLocalization(before)
    form.sources[0]!.clause = '1.13'
    form.sources[0]!.modification = 'adapted to SI'
    form.sources.splice(1, 1) // drop the lineage source
    form.sources.push({ type: 'lineage', status: '', source: 'VIML 2:1993', clause: '', link: '', modification: '' })
    const data = applyLocalization(before, form)

    const diff = diffProposalChange({ op: 'update', uuid: '4.2', data }, before)
    expect(diff.isNew).toBe(false)
    // In-place edit → per-sub-field changed entries.
    expect(diff.entries).toContainEqual({
      field: 'sources[0].clause', before: '1.12', after: '1.13', kind: 'changed',
    })
    expect(diff.entries).toContainEqual({
      field: 'sources[0].modification', before: '', after: 'adapted to SI', kind: 'changed',
    })
    // Removed lineage source (render: [type] source — modification appended when present).
    expect(diff.entries).toContainEqual({
      field: 'sources[1]',
      before: '[lineage] VIML 1:1984 — renumbered from VIML 1984',
      after: '',
      kind: 'removed',
    })
    // Appended source lands after the surviving anchor.
    expect(diff.entries).toContainEqual({
      field: 'sources[2]',
      before: '',
      after: '[lineage] VIML 2:1993',
      kind: 'added',
    })
    // Untouched designation produces no noise.
    expect(diff.entries.filter((e) => e.field.startsWith('designations'))).toEqual([])
  })

  it('reports gl:sourceStatus edits as sources[i].status entries, rendered like the other badges', () => {
    const withStatus = normalizeLocalization(SOURCED_WIRE)
    withStatus.sources[0]!.status = 'identical'
    // An out-of-taxonomy value must survive into the render verbatim — never coerced.
    withStatus.sources[1]!.status = 'archived'
    const before = applyLocalization(SOURCED_WIRE, withStatus)
    const form = normalizeLocalization(before)
    form.sources[0]!.status = 'modified'
    const data = applyLocalization(before, form)

    const diff = diffProposalChange({ op: 'update', uuid: '4.2', data }, before)
    expect(diff.entries).toContainEqual({
      field: 'sources[0].status', before: 'identical', after: 'modified', kind: 'changed',
    })
    // The untouched out-of-taxonomy status produces no entry.
    expect(diff.entries.filter((e) => e.field.startsWith('sources'))).toEqual([
      { field: 'sources[0].status', before: 'identical', after: 'modified', kind: 'changed' },
    ])

    // Added sources render the status between the type badge and the citation.
    const added = normalizeLocalization(before)
    added.sources.push({ type: 'authoritative', status: 'adapted', source: 'ISO 10241:2011', clause: '', link: '', modification: '' })
    const addDiff = diffProposalChange({ op: 'update', uuid: '4.2', data: applyLocalization(before, added) }, before)
    expect(addDiff.entries).toContainEqual({
      field: 'sources[2]',
      before: '',
      after: '[authoritative] (adapted) ISO 10241:2011',
      kind: 'added',
    })
  })

  it('diffs relations through a concept-doc payload against the current concept', () => {
    // Pure relation edit: localizations unchanged, gl:related edited with
    // the second entry kept as the LCS anchor.
    const relations = normalizeRelations(RELATED_CONCEPT)
    relations[0]!.type = 'deprecates'
    relations.push({ type: 'related_concept', source: 'urn:oiml:pub:v:2:2012', id: '1.19', target: '' })
    relations.push({ type: 'supersedes', source: '', id: '', target: 'https://example.com/viml-2022/1.1' })
    const data = applyRelations(RELATED_CONCEPT, relations)

    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, VIM_1_1_ENG, RELATED_CONCEPT)
    expect(diff.isNew).toBe(false)
    expect(diff.entries).toContainEqual({
      field: 'relations[0].type', before: 'supersedes', after: 'deprecates', kind: 'changed',
    })
    expect(diff.entries).toContainEqual({
      field: 'relations[2]',
      before: '',
      after: '[related_concept] urn:oiml:pub:v:2:2012·1.19',
      kind: 'added',
    })
    expect(diff.entries).toContainEqual({
      field: 'relations[3]',
      before: '',
      after: '[supersedes] → https://example.com/viml-2022/1.1',
      kind: 'added',
    })
    // The unchanged eng localization produces no localization entries.
    expect(diff.entries.filter((e) => e.field.startsWith('designations') || e.field === 'entryStatus')).toEqual([])
  })

  it('resolves a concept-doc payload that edits both a localization and the relations', () => {
    const form = normalizeLocalization(VIM_1_1_ENG)
    form.designations[0]!.term = 'measurable property'
    const edited = applyLocalization(VIM_1_1_ENG, form)
    const relations = normalizeRelations(RELATED_CONCEPT)
    relations.splice(0, 1)
    const data: JsonLdConcept = {
      ...applyRelations(RELATED_CONCEPT, relations),
      'gl:localizedConcept': { ...RELATED_CONCEPT['gl:localizedConcept'], eng: edited },
    }
    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, VIM_1_1_ENG, RELATED_CONCEPT)
    expect(diff.entries).toEqual([
      { field: 'designations[0].term', before: 'quantity', after: 'measurable property', kind: 'changed' },
      { field: 'relations[0]', before: '[supersedes] urn:oiml:pub:v:2:2007·1.1', after: '', kind: 'removed' },
    ])
  })

  it('seeds a new localization through a concept-doc payload: localization all-added, relations diffed', () => {
    const fraForm = normalizeLocalization(VIM_1_1_ENG)
    fraForm.designations[0]!.term = 'grandeur'
    const seeded = applyLocalization(VIM_1_1_ENG, fraForm)
    seeded['gl:languageCode'] = 'fra'
    const relations = normalizeRelations(RELATED_CONCEPT)
    relations[1]!.type = 'generic'
    const doc: JsonLdConcept = {
      ...applyRelations(RELATED_CONCEPT, relations),
      'gl:localizedConcept': { ...RELATED_CONCEPT['gl:localizedConcept'], fra: seeded },
    }
    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data: doc }, VIM_1_1_ENG, RELATED_CONCEPT)
    // The edited fra localization is absent from the current doc — the
    // flag reads new, its fields all read as added…
    expect(diff.isNew).toBe(true)
    expect(diff.entries).toContainEqual({
      field: 'designations[0]', before: '', after: 'grandeur (preferred)', kind: 'added',
    })
    // …while the concept-level relations still diff in place against the
    // current doc's gl:related.
    expect(diff.entries).toContainEqual({
      field: 'relations[1].type', before: 'broader_generic', after: 'generic', kind: 'changed',
    })
  })

  it('degrades honestly without a current concept: localization fields diff, relations stay out', () => {
    const form = normalizeLocalization(VIM_1_1_ENG)
    form.designations[0]!.term = 'measurable property'
    const edited = applyLocalization(VIM_1_1_ENG, form)
    const relations = normalizeRelations(RELATED_CONCEPT)
    relations[0]!.type = 'deprecates'
    const data = applyRelations({ ...RELATED_CONCEPT, 'gl:localizedConcept': { eng: edited } }, relations)
    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, VIM_1_1_ENG)
    // The matched-language localization (eng) is still the before-side.
    expect(diff.isNew).toBe(false)
    expect(diff.entries).toContainEqual({
      field: 'designations[0].term', before: 'quantity', after: 'measurable property', kind: 'changed',
    })
    // Without a current concept the relation before-side is unknown — no invented additions.
    expect(diff.entries.filter((e) => e.field.startsWith('relations'))).toEqual([])
  })

  it('reports relation entries as added for op:"add" concept-doc payloads', () => {
    const diff = diffProposalChange({ op: 'add', uuid: '9.9', data: RELATED_CONCEPT }, null, null)
    expect(diff.isNew).toBe(true)
    expect(diff.entries.every((e) => e.kind === 'added')).toBe(true)
    expect(diff.entries).toContainEqual({
      field: 'relations[0]',
      before: '',
      after: '[supersedes] urn:oiml:pub:v:2:2007·1.1',
      kind: 'added',
    })
  })

  it('leaves localization-shaped payloads untouched by the relations collection', () => {
    // Regression guard for the edition-diff engine, which feeds plain
    // localization pairs through the same function.
    const data = applyLocalization(VIM_1_1_ENG, normalizeLocalization(VIM_1_1_ENG))
    const diff = diffProposalChange({ op: 'modify', uuid: '', data }, VIM_1_1_ENG, RELATED_CONCEPT)
    expect(diff.entries).toEqual([])
  })
})

describe('proposal review diff: designation grammar fields', () => {
  /**
   * Grammar-carrying wire (real shapes: gender/partOfSpeech strings as
   * in glossarist-server's editor-changes fixture, the array-form
   * number as in cie-2020's harmonized data).
   */
  const GRAMMAR_ENG: JsonLdLocalizedConcept = {
    ...VIM_1_1_ENG,
    'gl:designation': [
      {
        '@type': 'gl:Expression',
        'gl:normativeStatus': 'preferred',
        'gl:term': 'quantity',
        'gl:grammarInfo': [{ 'gl:gender': 'm', 'gl:number': ['singular'], 'gl:partOfSpeech': 'noun', 'gl:noun': true }],
      },
    ],
  }

  it('reports managed grammar edits as per-sub-field changed entries', () => {
    const form = normalizeLocalization(GRAMMAR_ENG)
    form.designations[0]!.gender = 'f'
    form.designations[0]!.number = 'plural'
    form.designations[0]!.partOfSpeech = 'verb'
    const data = applyLocalization(GRAMMAR_ENG, form)
    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, GRAMMAR_ENG)
    expect(diff.entries).toEqual([
      { field: 'designations[0].gender', before: 'm', after: 'f', kind: 'changed' },
      { field: 'designations[0].number', before: 'singular', after: 'plural', kind: 'changed' },
      { field: 'designations[0].partOfSpeech', before: 'noun', after: 'verb', kind: 'changed' },
    ])
  })

  it('produces no grammar entries for untouched grammar (array wire shape included)', () => {
    // A term edit only — the untouched grammar fields (and the preserved
    // boolean POS flag) stay invisible to the diff.
    const form = normalizeLocalization(GRAMMAR_ENG)
    form.designations[0]!.term = 'measurable property'
    const data = applyLocalization(GRAMMAR_ENG, form)
    const diff = diffProposalChange({ op: 'update', uuid: '1.1', data }, GRAMMAR_ENG)
    expect(diff.entries).toEqual([
      { field: 'designations[0].term', before: 'quantity', after: 'measurable property', kind: 'changed' },
    ])
  })

  it('reports grammar-only additions and clears', () => {
    // Grammar added on a designation that had none.
    const form = normalizeLocalization(VIM_1_1_ENG)
    form.designations[0]!.gender = 'n'
    const added = diffProposalChange(
      { op: 'update', uuid: '1.1', data: applyLocalization(VIM_1_1_ENG, form) },
      VIM_1_1_ENG,
    )
    expect(added.entries).toEqual([
      { field: 'designations[0].gender', before: '', after: 'n', kind: 'changed' },
    ])

    // A managed grammar field cleared to '' (the original carried the key).
    const cleared = normalizeLocalization(GRAMMAR_ENG)
    cleared.designations[0]!.partOfSpeech = ''
    const removed = diffProposalChange(
      { op: 'update', uuid: '1.1', data: applyLocalization(GRAMMAR_ENG, cleared) },
      GRAMMAR_ENG,
    )
    expect(removed.entries).toEqual([
      { field: 'designations[0].partOfSpeech', before: 'noun', after: '', kind: 'changed' },
    ])
  })

  it('renders grammar on added/removed designation entries', () => {
    // Added: a grammar-carrying designation appended after the anchor.
    const withNewcomer = normalizeLocalization(GRAMMAR_ENG)
    withNewcomer.designations.push({
      term: 'grandeur', normativeStatus: 'admitted', type: 'gl:Expression', gender: 'f', number: '', partOfSpeech: 'adj',
    })
    const added = diffProposalChange(
      { op: 'update', uuid: '1.1', data: applyLocalization(GRAMMAR_ENG, withNewcomer) },
      GRAMMAR_ENG,
    )
    expect(added.entries).toEqual([
      {
        field: 'designations[1]',
        before: '',
        after: 'grandeur (admitted) f·adj',
        kind: 'added',
      },
    ])

    // Removed: the grammar-carrying designation dropped.
    const withoutGrammar = normalizeLocalization(GRAMMAR_ENG)
    withoutGrammar.designations.splice(0, 1)
    const removed = diffProposalChange(
      { op: 'update', uuid: '1.1', data: applyLocalization(GRAMMAR_ENG, withoutGrammar) },
      GRAMMAR_ENG,
    )
    expect(removed.entries).toEqual([
      {
        field: 'designations[0]',
        before: 'quantity (preferred) m·singular·noun',
        after: '',
        kind: 'removed',
      },
    ])
  })
})
