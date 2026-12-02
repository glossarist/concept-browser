/**
 * Edition diff (ROADMAP 2.7 P1 — the third slice of concept-browser#261)
 * — PURE, no Vue, no network.
 *
 * Given two editions of the same vocabulary (register concept sets keyed
 * by concept id/uuid) and the supersession edges between them, produces
 * the paired-concept field-level diff plus the honestly-reported
 * unmatched remainder.
 *
 * Lineage shape: the camelCase `LineageEdge` row
 * `{ fromUuid, toUuid, kind, note }`, emitted by the static pipeline
 * (scripts/build-edges.ts) as `data/<register>/lineage.json` from the
 * register's own cross-register supersedes/equivalent edges — the same
 * projection glossarist-server's ingest runs into D1, so the browser
 * and the API read identical rows. Nothing here invents lineage: an
 * empty edge set is the honest "this dataset does not model
 * supersession" state.
 *
 * Orientation: the rows are written from the NEWER edition's point of
 * view — `fromUuid` is the superseding concept (the file owner),
 * `toUuid` is `<register>:<concept id>` naming the OLDER edition's
 * concept. The diff always reads older → newer, so `orientLineageEdges`
 * flips the rows into diff order (and inverts the predicate to match)
 * before `editionDiff` resolves them.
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

/** One supersession edge — a `lineage.json` row. */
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
 * (reported by the caller, never silently swallowed). Rows are the
 * camelCase `LineageEdge` shape; the snake_case endpoint names of the
 * server's D1 columns (`from_uuid`/`to_uuid`) are tolerated as a legacy
 * alias so a file written before the shape settled still parses.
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
  const fromUuid = String(rec.fromUuid ?? rec.from_uuid ?? '').trim();
  const toUuid = String(rec.toUuid ?? rec.to_uuid ?? '').trim();
  if (fromUuid === '' || toUuid === '') return null;
  return {
    fromUuid,
    toUuid,
    kind: String(rec.kind ?? '').trim(),
    note: String(rec.note ?? ''),
  };
}

/** Result of orienting server rows onto one edition pair. */
export interface OrientedLineage {
  /** Diff-oriented edges: `fromUuid` keys the from-edition, `toUuid` the to-edition. */
  edges: LineageEdge[];
  /**
   * Rows whose composite endpoint names a register outside this pair —
   * they belong to another edition pair and are reported, never paired.
   */
  excludedCount: number;
}

/** `<register>:<concept id>` — the composite `toUuid` form naming another edition's concept. */
const COMPOSITE_ENDPOINT = /^([A-Za-z0-9][A-Za-z0-9-]*):(.+)$/;

/**
 * Predicates that read inverted once their endpoints are swapped:
 * "new supersedes old" becomes "old supersededBy new". Symmetric and
 * unknown predicates stay verbatim — nothing is invented.
 */
const FLIPPED_KIND: Readonly<Record<string, string>> = {
  supersedes: 'supersededBy',
  superseded_by: 'supersedes',
};

/**
 * Turn `lineage.json` rows into edges `editionDiff` can resolve for the
 * pair `fromRegister` (older) → `toRegister` (newer). Pure; inputs are
 * never mutated.
 *
 * The emitter writes rows from the newer edition's point of view:
 * `fromUuid` is the file owner's concept id (plain), `toUuid` is
 * `<register>:<concept id>` naming the older edition's concept. The
 * composite endpoint's register is the explicit evidence of which
 * edition each side belongs to, so a row is classified by it:
 *
 *   - names `fromRegister` → the plain side is the to-edition's: flip
 *     endpoints (and invert the predicate), strip the prefix;
 *   - names `toRegister` → already older → newer: strip the prefix;
 *   - names neither → another edition pair's edge: excluded and counted
 *     (pairing it would resolve its plain id against the wrong edition —
 *     VIM editions share clause numbering, so ids collide by design).
 *
 * Rows with no composite endpoint are a diff-oriented shape with both
 * sides plain and pass through unchanged.
 */
export function orientLineageEdges(
  edges: readonly LineageEdge[],
  fromRegister: string,
  toRegister: string,
): OrientedLineage {
  const out: LineageEdge[] = [];
  let excludedCount = 0;
  for (const edge of edges) {
    const composite = COMPOSITE_ENDPOINT.exec(edge.toUuid);
    if (!composite) {
      // Legacy shape: both sides plain. A prefixed from-side (if any)
      // names this pair's from-edition and is stripped.
      const from = COMPOSITE_ENDPOINT.exec(edge.fromUuid);
      out.push(
        from && from[1] === fromRegister
          ? { ...edge, fromUuid: from[2]! }
          : { ...edge },
      );
      continue;
    }
    const [, register, conceptId] = composite;
    if (register === fromRegister) {
      // The plain fromUuid belongs to the file owner — the to-edition.
      out.push({
        fromUuid: conceptId!,
        toUuid: edge.fromUuid,
        kind: FLIPPED_KIND[edge.kind] ?? edge.kind,
        note: edge.note,
      });
    } else if (register === toRegister) {
      out.push({ ...edge, toUuid: conceptId! });
    } else {
      excludedCount += 1;
    }
  }
  return { edges: out, excludedCount };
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
