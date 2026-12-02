/**
 * Static lineage emitter tests — `data/<register>/lineage.json`.
 *
 * The emitter mirrors glossarist-server `scripts/ingest.mjs` exactly:
 * cross-register supersedes/equivalent/superseded_by edges project into
 * `{ from_uuid, to_uuid, kind, note }` rows where `from_uuid` is the
 * source concept's plain id and `to_uuid` is `<register>:<concept id>`
 * naming the concept in the other edition. The owner ruling on #39:
 * "it's all encoded inside the datasets already" — nothing is derived
 * or staged, the modeled edges ARE the lineage.
 *
 * Covered: cross-register supersedes + equivalent collected, intra-
 * register edges excluded, section/domain edges excluded, other
 * predicate types excluded, server-identical row shape, dedupe,
 * defensive `{id}`-shaped endpoints, and foreign-source exclusion.
 */
import { describe, it, expect } from 'vitest';
import { extractLineageEdges } from '../build-edges';

const U = (reg: string, id: string) => `https://oimlsmart.github.io/vocab/dataset/${reg}/concept/${id}`;

/** Real vim-2012 edge shape (build-edges extractRelated output). */
function edge(type: string, source: string, target: string, extra: Record<string, unknown> = {}) {
  return { source, target, type, ...extra };
}

describe('extractLineageEdges — collection', () => {
  it('collects cross-register supersedes edges with the server row shape', () => {
    const rows = extractLineageEdges('vim-2012', [
      edge('supersedes', U('vim-2012', '1.1'), U('vim-2007', '1.1'), { register: 'vim-2007' }),
    ]);
    expect(rows).toEqual([
      { fromUuid: '1.1', toUuid: 'vim-2007:1.1', kind: 'supersedes', note: 'modeled in dataset' },
    ]);
  });

  it('collects cross-register equivalent edges alongside supersedes (vim-1984-cor-1987 shape)', () => {
    const rows = extractLineageEdges('vim-1984-cor-1987', [
      edge('supersedes', U('vim-1984-cor-1987', 'P1'), U('vim-1984', 'P1')),
      edge('equivalent', U('vim-1984-cor-1987', '1.1'), U('vim-1984', '1.01'), { label: 'quantity' }),
      edge('equivalent', U('vim-1984-cor-1987', '1.2'), U('vim-1984', '1.02')),
    ]);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({ fromUuid: 'P1', toUuid: 'vim-1984:P1', kind: 'supersedes', note: 'modeled in dataset' });
    expect(rows[1]).toEqual({ fromUuid: '1.1', toUuid: 'vim-1984:1.01', kind: 'equivalent', note: 'modeled in dataset' });
  });

  it('accepts superseded_by — the third predicate the server projects', () => {
    const rows = extractLineageEdges('vim-2012', [
      edge('superseded_by', U('vim-2012', '2.1'), U('vim-2007', '2.1')),
    ]);
    expect(rows).toEqual([
      { fromUuid: '2.1', toUuid: 'vim-2007:2.1', kind: 'superseded_by', note: 'modeled in dataset' },
    ]);
  });
});

describe('extractLineageEdges — exclusion', () => {
  it('excludes intra-register edges (same register on both endpoints)', () => {
    const rows = extractLineageEdges('vim-2012', [
      edge('supersedes', U('vim-2012', '1.1'), U('vim-2012', '1.9')),
      edge('equivalent', U('vim-2012', '2.1'), U('vim-2012', '2.2')),
    ]);
    expect(rows).toEqual([]);
  });

  it('excludes section and domain edges even though they cross register namespaces', () => {
    const rows = extractLineageEdges('vim-2012', [
      {
        source: U('vim-2012', '1.1'),
        target: 'https://oimlsmart.github.io/vocab/vim-2012/domain/section-1',
        type: 'section',
        label: 'section-1',
        register: 'vim-2012',
      },
      {
        source: U('vim-2012', '1.1'),
        target: 'https://oimlsmart.github.io/vocab/vim-2012/domain/measurement',
        type: 'domain',
        label: 'measurement',
        register: 'vim-2012',
      },
    ]);
    expect(rows).toEqual([]);
  });

  it('excludes other predicate types (references, related_concept, compare)', () => {
    const rows = extractLineageEdges('vim-2012', [
      edge('references', U('vim-2012', '1.1'), U('vim-2012', '1.9'), { label: 'measurement unit', lang: 'eng' }),
      edge('related_concept', U('vim-2012', '1.1'), U('viml-2022', '5.1')),
      edge('compare', U('vim-2012', '1.1'), U('viml-2022', '2.1'), { register: 'viml-2022' }),
    ]);
    expect(rows).toEqual([]);
  });

  it('excludes edges whose source belongs to a foreign register', () => {
    // The file lives in vim-2012's data dir; edges sourced from another
    // register's concepts belong to that register's file.
    const rows = extractLineageEdges('vim-2012', [
      edge('supersedes', U('vim-2007', '1.1'), U('vim-1993', '1.1')),
    ]);
    expect(rows).toEqual([]);
  });

  it('excludes endpoints that are not dataset concept IRIs', () => {
    const rows = extractLineageEdges('vim-2012', [
      edge('supersedes', 'urn:vim:1.1', U('vim-2007', '1.1')),
      edge('supersedes', U('vim-2012', '1.1'), 'https://example.org/other'),
      edge('supersedes', U('vim-2012', '1.1'), 'https://oimlsmart.github.io/vocab/vim-2012/domain/x'),
    ]);
    expect(rows).toEqual([]);
  });
});

describe('extractLineageEdges — robustness', () => {
  it('deduplicates identical rows (the server INSERT OR REPLACEs them away)', () => {
    const rows = extractLineageEdges('vim-2012', [
      edge('supersedes', U('vim-2012', '1.1'), U('vim-2007', '1.1')),
      edge('supersedes', U('vim-2012', '1.1'), U('vim-2007', '1.1')),
    ]);
    expect(rows).toHaveLength(1);
  });

  it('unwraps {id}-shaped endpoints like the server defensive walk', () => {
    const rows = extractLineageEdges('vim-2012', [
      { source: { id: U('vim-2012', '3.1') }, target: { id: U('vim-2007', '3.1') }, type: 'supersedes' },
    ]);
    expect(rows).toEqual([
      { fromUuid: '3.1', toUuid: 'vim-2007:3.1', kind: 'supersedes', note: 'modeled in dataset' },
    ]);
  });

  it('skips rows missing an endpoint or predicate instead of failing', () => {
    const rows = extractLineageEdges('vim-2012', [
      { source: U('vim-2012', '1.1'), type: 'supersedes' },
      { target: U('vim-2007', '1.1'), type: 'supersedes' },
      { source: U('vim-2012', '1.1'), target: U('vim-2007', '1.1') },
      edge('supersedes', U('vim-2012', '1.2'), U('vim-2007', '1.2')),
    ]);
    expect(rows).toEqual([
      { fromUuid: '1.2', toUuid: 'vim-2007:1.2', kind: 'supersedes', note: 'modeled in dataset' },
    ]);
  });

  it('preserves concept ids containing special characters verbatim', () => {
    const rows = extractLineageEdges('vim-2012', [
      edge('supersedes', U('vim-2012', 'A.1'), U('vim-2007', 'A.1')),
    ]);
    expect(rows[0]).toEqual({ fromUuid: 'A.1', toUuid: 'vim-2007:A.1', kind: 'supersedes', note: 'modeled in dataset' });
  });
});
