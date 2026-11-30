/**
 * Edition diff (ROADMAP 2.7 P1 — the third slice of concept-browser#261)
 * — PURE, no Vue, no network.
 *
 * Given two editions of the same vocabulary (register concept sets keyed
 * by concept id/uuid) and the supersession edges between them, produces
 * the paired-concept field-level diff plus the honestly-reported
 * unmatched remainder.
 *
 * Lineage shape: the server's D1 lineage table row
 * `{ from_uuid, to_uuid, kind, note }`, emitted by the static pipeline
 * as `data/<register>/lineage.json` when the dataset models edition
 * supersession. Nothing here invents lineage: an empty edge set is the
 * honest "this dataset does not model supersession" state (the current
 * OIML reality until glossarist-server#39 lands).
 *
 * Diff engine: the SAME managed projection the proposal review uses —
 * `lib/editor/proposal-diff.ts` (glossarist npm `diffList`/`diffText`
 * over `concept-form.ts` `normalizeLocalization`). One engine, two
 * callers: an edition pair's language diff is expressed as a proposal
 * change `{op: 'modify', data: to-localization}` diffed against the
 * from-localization, so the managed-view rules (unmanaged wire fields
 * invisible, position-anchored list entries) stay identical across the
 * proposal review and this view. Unmatched concepts are reported per
 * side because staged coverage is partial until #39 lands.
 */

import { GL } from '../adapters/wire-keys';
import type { JsonLdConcept } from '../adapters/jsonld-types';
import { diffProposalChange, type ProposalFieldDiff } from './editor/proposal-diff';

/** One supersession edge — the server's D1 lineage row, stringified. */
export interface LineageEdge {
  fromUuid: string;
  toUuid: string;
  /** e.g. `supersededBy`. Empty when the row omits kind. */
  kind: string;
  /** Provenance note. Empty when the row omits note. */
  note: string;
}

export type PairStatus = 'diffed' | 'missing-from' | 'missing-to';

/** Field-level diff of one language's localization across the pair. */
export interface PairLanguageDiff {
  language: string;
  /** From-side has no localization in this language — everything reads as added. */
  isNewLanguage: boolean;
  entries: ProposalFieldDiff[];
}

/** One lineage edge resolved against the two concept sets. */
export interface EditionConceptPair {
  fromUuid: string;
  toUuid: string;
  kind: string;
  note: string;
  status: PairStatus;
  /** `gl:identifier` of each resolved side ('' while unresolved). */
  fromIdentifier: string;
  toIdentifier: string;
  /** One row per language present on either side; only for `diffed` pairs. */
  languages: PairLanguageDiff[];
}

export interface EditionDiffResult {
  fromRegister: string;
  toRegister: string;
  pairs: EditionConceptPair[];
  /** Concepts with no lineage edge on their side, sorted id-order. */
  unmatchedFrom: string[];
  unmatchedTo: string[];
  /**
   * Edges excluded because NEITHER endpoint resolves in this pair's
   * concept sets — they belong to other edition pairs (or carry ids the
   * static data does not use). Reported, never silently dropped.
   */
  unrelatedEdgeCount: number;
  /**
   * True when at least one lineage edge was supplied. False is the
   * honest "this dataset does not model edition supersession" state.
   */
  hasLineage: boolean;
}

/**
 * Parse `data/<register>/lineage.json`. Accepts `{ edges: [...] }` or a
 * bare edge array; rows missing either endpoint are counted as dropped
 * (reported by the caller, never silently swallowed).
 */
export function parseLineageFile(json: unknown): { edges: LineageEdge[]; dropped: number } {
  let rows: unknown[] | null = null;
  if (Array.isArray(json)) {
    rows = json;
  } else if (json != null && typeof json === 'object' && Array.isArray((json as Record<string, unknown>).edges)) {
    rows = (json as Record<string, unknown>).edges as unknown[];
  }
  if (!rows) return { edges: [], dropped: 0 };
  const edges: LineageEdge[] = [];
  let dropped = 0;
  for (const row of rows) {
    const edge = readEdge(row);
    if (edge) edges.push(edge);
    else dropped += 1;
  }
  return { edges, dropped };
}

function readEdge(row: unknown): LineageEdge | null {
  if (row == null || typeof row !== 'object' || Array.isArray(row)) return null;
  const rec = row as Record<string, unknown>;
  const fromUuid = String(rec.from_uuid ?? '').trim();
  const toUuid = String(rec.to_uuid ?? '').trim();
  if (fromUuid === '' || toUuid === '') return null;
  return {
    fromUuid,
    toUuid,
    kind: String(rec.kind ?? '').trim(),
    note: String(rec.note ?? ''),
  };
}

/** Human-readable identity of a wire concept: identifier + primary term. */
export function conceptLabel(concept: JsonLdConcept | undefined, fallbackId: string): string {
  if (!concept) return fallbackId;
  const identifier = String(concept[GL.IDENTIFIER] ?? '').trim();
  const localized = concept[GL.LOCALIZED_CONCEPT] ?? {};
  for (const lang of Object.keys(localized)) {
    const designations = localized[lang]?.[GL.DESIGNATION] ?? [];
    for (const d of designations) {
      const term = String(d?.[GL.TERM] ?? '').trim();
      if (term !== '') return identifier !== '' ? `${identifier} ${term}` : term;
    }
  }
  return identifier !== '' ? identifier : fallbackId;
}

/** Numeric-aware id order so `1.2` sorts before `1.10`. */
function compareIds(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Concepts present in `concepts` with no lineage edge touching their
 * side — honestly reported, since staged coverage is partial until the
 * server's 300 proposed edges land in the static data.
 */
export function unmatchedConcepts(
  concepts: ReadonlyMap<string, JsonLdConcept>,
  edges: readonly LineageEdge[],
  side: 'from' | 'to',
): string[] {
  const referenced = new Set<string>();
  for (const edge of edges) {
    referenced.add(side === 'from' ? edge.fromUuid : edge.toUuid);
  }
  const out: string[] = [];
  for (const key of concepts.keys()) {
    if (!referenced.has(key)) out.push(key);
  }
  out.sort(compareIds);
  return out;
}

function localizationLanguages(concept: JsonLdConcept | null | undefined): string[] {
  const localized = concept?.[GL.LOCALIZED_CONCEPT];
  if (!localized) return [];
  return Object.keys(localized).sort();
}

function pairDiffLanguages(fromConcept: JsonLdConcept | undefined, toConcept: JsonLdConcept | undefined): PairLanguageDiff[] {
  const langs = [...new Set([...localizationLanguages(fromConcept), ...localizationLanguages(toConcept)])].sort();
  const out: PairLanguageDiff[] = [];
  for (const language of langs) {
    const fromLoc = fromConcept?.[GL.LOCALIZED_CONCEPT]?.[language] ?? null;
    const toLoc = toConcept?.[GL.LOCALIZED_CONCEPT]?.[language] ?? null;
    // Same engine the proposal review runs: the to-side payload diffed
    // against the from-side current state on the managed projection.
    const { entries } = diffProposalChange({ op: 'modify', uuid: '', data: toLoc }, fromLoc);
    out.push({ language, isNewLanguage: fromLoc == null, entries });
  }
  return out;
}

/**
 * Pair every lineage edge with its two concepts and the field-level
 * diff between them. Inputs are never mutated.
 *
 * Edge resolution policy: an edge whose endpoints BOTH fall outside the
 * two concept sets relates to another edition pair — it is counted in
 * `unrelatedEdgeCount` and excluded. An edge resolving on exactly one
 * side stays, as a `missing-from`/`missing-to` pair: the honest
 * "edge known, endpoint data absent" state.
 */
export function editionDiff(
  fromRegister: string,
  toRegister: string,
  edges: readonly LineageEdge[],
  conceptsFrom: ReadonlyMap<string, JsonLdConcept>,
  conceptsTo: ReadonlyMap<string, JsonLdConcept>,
): EditionDiffResult {
  const pairs: EditionConceptPair[] = [];
  let unrelatedEdgeCount = 0;

  for (const edge of edges) {
    const fromConcept = conceptsFrom.get(edge.fromUuid);
    const toConcept = conceptsTo.get(edge.toUuid);
    if (fromConcept == null && toConcept == null) {
      unrelatedEdgeCount += 1;
      continue;
    }
    const status: PairStatus = fromConcept == null ? 'missing-from' : toConcept == null ? 'missing-to' : 'diffed';
    pairs.push({
      fromUuid: edge.fromUuid,
      toUuid: edge.toUuid,
      kind: edge.kind,
      note: edge.note,
      status,
      fromIdentifier: fromConcept ? String(fromConcept[GL.IDENTIFIER] ?? '').trim() : '',
      toIdentifier: toConcept ? String(toConcept[GL.IDENTIFIER] ?? '').trim() : '',
      languages: status === 'diffed' ? pairDiffLanguages(fromConcept, toConcept) : [],
    });
  }

  pairs.sort((a, b) => compareIds(a.fromUuid, b.fromUuid) || compareIds(a.toUuid, b.toUuid));

  return {
    fromRegister,
    toRegister,
    pairs,
    unmatchedFrom: unmatchedConcepts(conceptsFrom, edges, 'from'),
    unmatchedTo: unmatchedConcepts(conceptsTo, edges, 'to'),
    unrelatedEdgeCount,
    hasLineage: edges.length > 0,
  };
}
