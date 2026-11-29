import { describe, expect, it } from 'vitest'
import { normalizeChanges, normalizeProposal, normalizeProposalList, parseProblem, ProblemError } from '../lib/editor/proposals-api'

describe('editor proposals API adapter (#47 CR skeleton)', () => {
  it('normalizes one API row', () => {
    const p = normalizeProposal({
      id: 'prop-1', register: 'vim-2012', state: 'under-review', title: 'Fix quantity',
      created_at: '2026-11-28T00:00:00Z', updated_at: '2026-11-29T00:00:00Z',
      pr_url: 'https://github.com/x/y/pull/1', published_sha: null,
    })
    expect(p.id).toBe('prop-1')
    expect(p.state).toBe('under-review')
    expect(p.prUrl).toContain('/pull/1')
    expect(p.publishedSha).toBeNull()
  })

  it('normalizes both list envelopes', () => {
    const row = { id: 'a', register: 'r', state: 'draft', title: 't' }
    expect(normalizeProposalList([row])).toHaveLength(1)
    expect(normalizeProposalList({ proposals: [row] })).toHaveLength(1)
    expect(normalizeProposalList({})).toEqual([])
  })

  it('surfaces the detail payload as changes (#47 slice 3)', () => {
    const payload = [{ op: 'update', uuid: '1.1', data: { 'gl:languageCode': 'eng' } }]
    const p = normalizeProposal({
      id: 'prop-2', register: 'vim-2012', state: 'draft', title: 't', payload,
    })
    expect(p.changes).toEqual(payload)
    // List rows carry no payload — no changes.
    expect(normalizeProposal({ id: 'p', register: 'r', state: 'draft', title: 't' }).changes).toEqual([])
    // Malformed payloads degrade to empty, never throw.
    expect(normalizeChanges(undefined)).toEqual([])
    expect(normalizeChanges([null, {}])).toEqual([
      { op: '', uuid: '', data: null },
      { op: '', uuid: '', data: null },
    ])
  })

  it('parses Problem-Details bodies into typed errors', () => {
    const e = parseProblem(409, JSON.stringify({
      type: 'https://glossarist.org/problems/workflow_not_configured',
      title: 'This register has no editorial workflow configured',
      detail: 'the registerOwner must PUT a workflow first',
      status: 409,
    }))
    expect(e).toBeInstanceOf(ProblemError)
    expect(e.status).toBe(409)
    expect(e.code).toBe('workflow_not_configured')
    expect(e.message).toContain('no editorial workflow')
  })

  it('parses non-JSON bodies honestly', () => {
    const e = parseProblem(500, '<html>boom</html>')
    expect(e.code).toBe('unknown')
    expect(e.message).toContain('500')
  })
})
