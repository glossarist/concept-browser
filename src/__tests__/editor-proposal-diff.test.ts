import { describe, expect, it } from 'vitest'
import { diffProposalChange } from '../lib/editor/proposal-diff'
import { applyLocalization, normalizeLocalization } from '../lib/editor/concept-form'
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
