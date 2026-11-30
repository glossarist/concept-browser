/**
 * Revision-lineage + dirty-guard tests (#47 polish).
 *
 * Pure part: `conceptHistory` over fixture proposals (ordering across a
 * multi-proposal, multi-concept store; field detail through the
 * proposal-diff engine against ADJACENT payloads; honest payload-level
 * degradation; timestamp honesty) and `isDirty` on the normalized form
 * model.
 *
 * Mounted part: ConceptEditView's inline discard/stay guard — no
 * network, fetch is stubbed to the SPA's static-data shape.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type RouteRecordRaw } from 'vue-router'
import { conceptHistory, proposalStateLineage } from '../lib/editor/lineage'
import { isDirty, normalizeLocalization } from '../lib/editor/concept-form'
import type { Proposal, ProposalChange } from '../lib/editor/proposals-api'
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../adapters/jsonld-types'
import ConceptEditView from '../views/editor/ConceptEditView.vue'

// ---------------------------------------------------------------------------
// Fixtures — the SPA's gl:-prefixed JSON-LD wire shape (vim-2012 concept 1.1).
// ---------------------------------------------------------------------------

const ENG_V1: JsonLdLocalizedConcept = {
  '@id': 'https://example.invalid/vim-2012/concept/1.1/eng',
  '@type': 'gl:LocalizedConcept',
  'gl:languageCode': 'eng',
  'gl:entryStatus': 'valid',
  'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'quantity' }],
  'gl:definition': [
    {
      '@type': 'gl:DetailedDefinition',
      'gl:content': 'property of a phenomenon, body, or substance, where the property has a magnitude that can be expressed as a number and a reference',
    },
  ],
}

function editedLocalization(
  base: JsonLdLocalizedConcept,
  mutate: (form: ReturnType<typeof normalizeLocalization>) => void,
): JsonLdLocalizedConcept {
  const form = normalizeLocalization(base)
  mutate(form)
  // applyLocalization would carry unmanaged fields; the lineage only
  // needs a localization-shaped payload, so a straight projection with
  // the language code preserved is enough.
  return {
    ...base,
    'gl:designation': form.designations.map((d) => ({
      '@type': d.type,
      'gl:normativeStatus': d.normativeStatus,
      'gl:term': d.term,
    })),
    'gl:definition': form.definitions.map((c) => ({ '@type': 'gl:DetailedDefinition', 'gl:content': c.content })),
    'gl:notes': form.notes.map((c) => ({ '@type': 'gl:DetailedDefinition', 'gl:content': c.content })),
    'gl:examples': form.examples.map((c) => ({ '@type': 'gl:DetailedDefinition', 'gl:content': c.content })),
  }
}

const ENG_V2 = editedLocalization(ENG_V1, (form) => {
  form.designations[0]!.term = 'measurable property'
  form.definitions[0]!.content = 'edited definition'
})
const ENG_V3 = editedLocalization(ENG_V2, (form) => {
  form.notes.push({ content: 'a new note' })
})
// Term edited and then edited BACK — the adjacent-payload baseline must
// still report the change; a current-wire baseline would report nothing.
const ENG_V4 = editedLocalization(ENG_V3, (form) => {
  form.designations[0]!.term = 'quantity'
})

const FRA_V1: JsonLdLocalizedConcept = {
  '@id': 'https://example.invalid/vim-2012/concept/1.1/fra',
  '@type': 'gl:LocalizedConcept',
  'gl:languageCode': 'fra',
  'gl:designation': [{ '@type': 'gl:Expression', 'gl:normativeStatus': 'preferred', 'gl:term': 'grandeur' }],
}

/** A NEW-translation seed payload: whole concept doc, not a localization. */
const CONCEPT_DOC: JsonLdConcept = {
  '@id': 'https://example.invalid/vim-2012/concept/1.1',
  '@type': 'gl:Concept',
  'gl:localizedConcept': { eng: ENG_V1, fra: FRA_V1 },
}

function change(uuid: string, op: string, data: unknown): ProposalChange {
  return { uuid, op, data }
}

function proposal(
  id: string,
  state: string,
  at: string | undefined,
  changes: ProposalChange[],
): Proposal {
  return {
    id,
    register: 'vim-2012',
    state,
    title: `${id}: fixture proposal`,
    createdAt: at,
    updatedAt: at,
    changes,
  }
}

// ---------------------------------------------------------------------------
// conceptHistory — pure lineage over fixture proposals
// ---------------------------------------------------------------------------

describe('conceptHistory (#47 polish lineage)', () => {
  // Out of chronological order on purpose: ordering is the function's job.
  const STORE: Proposal[] = [
    proposal('p3', 'under-review', '2026-03-03T10:00:00Z', [change('1.1', 'update', ENG_V3), change('2.2', 'update', FRA_V1)]),
    proposal('p1', 'accepted', '2026-01-01T10:00:00Z', [change('1.1', 'add', ENG_V1)]),
    proposal('p2', 'accepted', '2026-02-02T10:00:00Z', [change('1.1', 'update', ENG_V2), change('2.2', 'add', CONCEPT_DOC)]),
    proposal('p4', 'draft', '2026-04-04T10:00:00Z', [change('1.1', 'update', ENG_V4)]),
  ]

  it('orders a multi-proposal, multi-concept lineage oldest-first and keeps only the requested uuid', () => {
    const history = conceptHistory(STORE, '1.1')
    expect(history.map((e) => e.proposalId)).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect(history.map((e) => e.at)).toEqual([
      '2026-01-01T10:00:00Z', '2026-02-02T10:00:00Z', '2026-03-03T10:00:00Z', '2026-04-04T10:00:00Z',
    ])
    expect(history.map((e) => e.op)).toEqual(['add', 'update', 'update', 'update'])
    expect(history.map((e) => e.state)).toEqual(['accepted', 'accepted', 'under-review', 'draft'])
    // The sibling concept's history is independent.
    expect(conceptHistory(STORE, '2.2').map((e) => e.proposalId)).toEqual(['p2', 'p3'])
  })

  it('computes field detail through the proposal-diff engine', () => {
    const history = conceptHistory(STORE, '1.1')
    // First computable revision: no stored before-state — everything reads as added.
    expect(history[0]!.fields).toContain('designations[0]')
    expect(history[0]!.fields).toContain('definitions[0]')
    expect(history[0]!.fields).toContain('entryStatus')
    // p2 → p3 delta: the new note (definition and term are identical between the payloads).
    expect(history[2]!.fields).toEqual(['notes[0]'])
    // p1 → p2 delta: term and definition changed in place.
    expect(history[1]!.fields).toEqual(['designations[0].term', 'definitions[0]'])
  })

  it('diffs against the ADJACENT payload — an edit reverted later still shows its row', () => {
    const history = conceptHistory(STORE, '1.1')
    // p4 changed the term back to "quantity". Against the CURRENT wire
    // (= p4's own payload) this row would read as empty; against the
    // adjacent p3 payload the term change is honestly reported.
    expect(history[3]!.fields).toEqual(['designations[0].term'])
  })

  it('degrades honestly: free-form data null yields a payload-level row', () => {
    const store = [
      proposal('p1', 'submitted', '2026-01-01T10:00:00Z', [change('1.1', 'update', null)]),
    ]
    const [entry] = conceptHistory(store, '1.1')
    expect(entry).toMatchObject({ proposalId: 'p1', op: 'update', state: 'submitted' })
    expect(entry!.fields).toBeUndefined()
  })

  it('degrades honestly: whole-concept-doc payloads are not field-diffable', () => {
    const store = [
      proposal('p2', 'submitted', '2026-02-02T10:00:00Z', [change('2.2', 'add', CONCEPT_DOC)]),
      proposal('p3', 'draft', '2026-03-03T10:00:00Z', [change('2.2', 'update', FRA_V1)]),
    ]
    const history = conceptHistory(store, '2.2')
    expect(history[0]!.fields).toBeUndefined()
    // The doc-shaped payload is not a usable baseline; the following
    // localization diffs against the LAST SHAPED baseline (none here) —
    // so it reports everything-added rather than diffing against a doc.
    expect(history[1]!.fields).toContain('designations[0]')
  })

  it('degrades honestly: a cross-language payload sequence never fabricates a cross-language diff', () => {
    const store = [
      proposal('p1', 'accepted', '2026-01-01T10:00:00Z', [change('1.1', 'update', ENG_V1)]),
      proposal('p2', 'accepted', '2026-02-02T10:00:00Z', [change('1.1', 'update', FRA_V1)]),
      proposal('p3', 'draft', '2026-03-03T10:00:00Z', [change('1.1', 'update', ENG_V2)]),
    ]
    const history = conceptHistory(store, '1.1')
    expect(history[0]!.fields).toBeDefined()
    // eng → fra: no stored fra before-state, so the first fra revision
    // reads as everything-added — never as a diff against the eng payload.
    expect(history[1]!.fields).toEqual(['languageCode', 'designations[0]'])
    // …and the eng sequence recovers: p3 diffs against the last eng payload (p1).
    expect(history[2]!.fields).toEqual(['designations[0].term', 'definitions[0]'])
  })

  it('keeps API listing order when the store exposes no timestamps (honest missing-at rows)', () => {
    const store = [
      proposal('p9', 'under-review', undefined, [change('1.1', 'update', ENG_V3)]),
      proposal('p7', 'submitted', undefined, [change('1.1', 'add', ENG_V1)]),
    ]
    const history = conceptHistory(store, '1.1')
    expect(history.map((e) => e.proposalId)).toEqual(['p9', 'p7'])
    expect(history.every((e) => e.at === undefined)).toBe(true)
  })

  it('does not mutate the input proposals', () => {
    const store = [
      proposal('p1', 'accepted', '2026-01-01T10:00:00Z', [change('1.1', 'add', ENG_V1)]),
      proposal('p2', 'accepted', '2026-02-02T10:00:00Z', [change('1.1', 'update', ENG_V2)]),
    ]
    const snapshot = JSON.stringify(store)
    conceptHistory(store, '1.1')
    expect(JSON.stringify(store)).toBe(snapshot)
  })
})

// ---------------------------------------------------------------------------
// proposalStateLineage — one proposal's own revision line
// ---------------------------------------------------------------------------

describe('proposalStateLineage', () => {
  it('dedupes consecutive equal states and keeps the first event at/actor', () => {
    const steps = proposalStateLineage([
      { at: '2026-01-01T10:00:00Z', state: 'draft', actor: 'alice' },
      { at: '2026-01-02T10:00:00Z', state: 'submitted', actor: 'alice' },
      { at: '2026-01-03T10:00:00Z', state: 'submitted', actor: 'bob' },
      { at: '2026-01-04T10:00:00Z', state: 'under-review', actor: 'body' },
    ])
    expect(steps).toEqual([
      { state: 'draft', at: '2026-01-01T10:00:00Z', actor: 'alice' },
      { state: 'submitted', at: '2026-01-02T10:00:00Z', actor: 'alice' },
      { state: 'under-review', at: '2026-01-04T10:00:00Z', actor: 'body' },
    ])
  })

  it('returns an empty lineage for an empty event log', () => {
    expect(proposalStateLineage([])).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// isDirty — the dirty-guard comparison helper on the normalized form model
// ---------------------------------------------------------------------------

describe('isDirty (concept-form)', () => {
  it('is false for a pristine form vs its own snapshot', () => {
    const snapshot = normalizeLocalization(ENG_V1)
    expect(isDirty(snapshot, normalizeLocalization(ENG_V1))).toBe(false)
  })

  it('is true when any managed field is edited, added, removed or reordered', () => {
    const snapshot = normalizeLocalization(ENG_V1)
    const termEdit = normalizeLocalization(ENG_V1)
    termEdit.designations[0]!.term = 'edited'
    expect(isDirty(snapshot, termEdit)).toBe(true)

    const added = normalizeLocalization(ENG_V1)
    added.notes.push({ content: 'new' })
    expect(isDirty(snapshot, added)).toBe(true)

    const removed = normalizeLocalization(ENG_V1)
    removed.definitions.pop()
    expect(isDirty(snapshot, removed)).toBe(true)

    const reordered = normalizeLocalization(ENG_V1)
    reordered.examples = [{ content: 'a' }, { content: 'b' }]
    const reorderedSnapshot = { ...reordered, examples: [{ content: 'b' }, { content: 'a' }] }
    expect(isDirty(reorderedSnapshot, reordered)).toBe(true)
  })

  it('is key-order-insensitive: rebuilding an equal form never counts as an edit', () => {
    const a = { designations: [{ term: 'x', normativeStatus: 'preferred', type: 'gl:Expression' }], definitions: [], notes: [], examples: [] }
    const b = { examples: [], notes: [], definitions: [], designations: [{ type: 'gl:Expression', normativeStatus: 'preferred', term: 'x' }] }
    expect(isDirty(a, b)).toBe(false)
  })

  it('is false for an empty form vs an empty snapshot (guard must not trigger on pristine views)', () => {
    expect(isDirty(
      { designations: [], definitions: [], notes: [], examples: [] },
      { designations: [], definitions: [], notes: [], examples: [] },
    )).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// ConceptEditView — the inline dirty guard (stubbed fetch, no network)
// ---------------------------------------------------------------------------

describe('ConceptEditView dirty guard (#47 polish)', () => {
  const mockFetch = vi.fn()

  const routes: RouteRecordRaw[] = [
    { path: '/', name: 'home', component: { template: '<div />' } },
    { path: '/edit/:registerId/:conceptId', name: 'edit', component: ConceptEditView, props: true },
    { path: '/elsewhere', name: 'elsewhere', component: { template: '<div />' } },
  ]

  /** Mount through a RouterView so onBeforeRouteLeave attaches. */
  async function mountEdit() {
    const router = createRouter({ history: createMemoryHistory(), routes })
    router.push('/edit/vim-2012/1.1')
    await router.isReady()
    const wrapper = mount(
      { template: '<RouterView />' },
      { global: { plugins: [router] } },
    )
    await flushPromises()
    return { wrapper, router }
  }

  function jsonOk(body: unknown): Response {
    return { ok: true, status: 200, json: async () => body } as unknown as Response
  }

  beforeEach(() => {
    mockFetch.mockReset()
    mockFetch.mockImplementation(async (url: string | URL | Request) => {
      const target = String(url instanceof Request ? url.url : url)
      if (target.includes('/concepts/1.1.json')) return jsonOk(CONCEPT_DOC)
      return { ok: false, status: 404 } as Response // manifest.json is optional
    })
    vi.stubGlobal('fetch', mockFetch)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function termInput(wrapper: ReturnType<typeof mount>) {
    return wrapper.find('input[type="text"]')
  }

  it('lets a pristine language switch pass straight through (no confirm row)', async () => {
    const { wrapper } = await mountEdit()
    expect((termInput(wrapper).element as HTMLInputElement).value).toBe('quantity')

    await wrapper.find('select').setValue('fra')
    await flushPromises()

    expect(wrapper.find('.dirty-confirm').exists()).toBe(false)
    expect((termInput(wrapper).element as HTMLInputElement).value).toBe('grandeur')
  })

  it('vetoed language switch shows the inline confirm row and keeps the edits on Stay', async () => {
    const { wrapper } = await mountEdit()
    await termInput(wrapper).setValue('edited quantity')

    await wrapper.find('select').setValue('fra')
    await flushPromises()

    // The switch is held: select stays on eng, edits survive, banner asks.
    expect(wrapper.find('.dirty-confirm').exists()).toBe(true)
    expect(wrapper.find('.dirty-confirm').text()).toContain('switch to fra')
    expect((wrapper.find('select').element as HTMLSelectElement).value).toBe('eng')
    expect((termInput(wrapper).element as HTMLInputElement).value).toBe('edited quantity')

    await wrapper.find('.dirty-confirm').findAll('button')[1]!.trigger('click') // Stay
    await flushPromises()
    expect(wrapper.find('.dirty-confirm').exists()).toBe(false)
    expect((wrapper.find('select').element as HTMLSelectElement).value).toBe('eng')
    expect((termInput(wrapper).element as HTMLInputElement).value).toBe('edited quantity')
  })

  it('Discard abandons the edits, switches language, and rebaselines the snapshot', async () => {
    const { wrapper } = await mountEdit()
    await termInput(wrapper).setValue('edited quantity')
    await wrapper.find('select').setValue('fra')
    await flushPromises()

    await wrapper.find('.dirty-confirm').findAll('button')[0]!.trigger('click') // Discard
    await flushPromises()

    expect(wrapper.find('.dirty-confirm').exists()).toBe(false)
    expect((wrapper.find('select').element as HTMLSelectElement).value).toBe('fra')
    expect((termInput(wrapper).element as HTMLInputElement).value).toBe('grandeur')

    // Rebaselined: a further switch is pristine again — no confirm row.
    await wrapper.find('select').setValue('eng')
    await flushPromises()
    expect(wrapper.find('.dirty-confirm').exists()).toBe(false)
    expect((termInput(wrapper).element as HTMLInputElement).value).toBe('quantity')
  })

  it('blocks in-app route leave while dirty and navigates on Discard', async () => {
    const { wrapper, router } = await mountEdit()
    await termInput(wrapper).setValue('edited quantity')

    await router.push('/elsewhere')
    await flushPromises()

    // Navigation was held: still on the edit route, leave-confirm shown.
    expect(router.currentRoute.value.fullPath).toBe('/edit/vim-2012/1.1')
    expect(wrapper.find('.dirty-confirm').text()).toContain('leave this page')

    // Stay keeps the user on the form.
    await wrapper.find('.dirty-confirm').findAll('button')[1]!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.dirty-confirm').exists()).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/edit/vim-2012/1.1')

    // Discard lets the navigation through.
    await router.push('/elsewhere')
    await flushPromises()
    await wrapper.find('.dirty-confirm').findAll('button')[0]!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/elsewhere')
  })

  it('does not block route leave on a pristine form', async () => {
    const { wrapper, router } = await mountEdit()
    await router.push('/elsewhere')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/elsewhere')
    expect(wrapper.find('.dirty-confirm').exists()).toBe(false)
  })
})
