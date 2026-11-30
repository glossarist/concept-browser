/**
 * Revision-lineage reconstruction (#47 polish) — PURE, no Vue, no network.
 *
 * Two concerns over the proposal API's append-only records
 * (proposals-api.ts):
 *
 * 1. `proposalStateLineage` — one proposal's OWN revision line, read off
 *    its event log (proposal_events). Consecutive events repeating a
 *    state collapse to one step (the log is append-only; the lineage is
 *    the deduped walk).
 *
 * 2. `conceptHistory` — the per-concept change history ACROSS proposals
 *    of the same register: every proposal whose changes carry `uuid`
 *    becomes one lineage entry. Field-level detail comes from the
 *    proposal-diff engine applied between CHRONOLOGICALLY ADJACENT
 *    SAME-LANGUAGE payloads of the lineage itself: each revision's
 *    "before" is that language's previous payload — the only before-
 *    state the store carries without extra fetches (diffing against
 *    the CURRENT wire would fabricate changes for anything accepted and
 *    since modified, and older revisions have no wire at all). Honest
 *    degradation: entries whose payloads are not
 *    localization-shaped carry NO field list — the view renders them as
 *    payload-level rows. This covers the free-form changes the
 *    new-proposal form accepts (data null) and the whole-doc seeding
 *    payload of a NEW translation (concept-shaped).
 *
 * Ordering: entries sort ascending by the proposal's timestamp when the
 * store exposes one on BOTH sides of the comparison; entries without
 * timestamps keep the API's listing order (ES sort is stable). The view
 * renders an honest note when a lineage exposes no timestamps at all.
 */

import { GL } from '../../adapters/wire-keys';
import type { JsonLdLocalizedConcept } from '../../adapters/jsonld-types';
import { diffProposalChange, type RawChange } from './proposal-diff';
import type { Proposal, ProposalEvent } from './proposals-api';

/** One per-concept history row. `fields` absent = payload-level row. */
export interface ConceptHistoryEntry {
  proposalId: string;
  /** Proposal timestamp (createdAt ?? updatedAt) when the store exposes one. */
  at?: string;
  /** Proposal lifecycle state at fetch time (draft → submitted → under-review → accepted). */
  state: string;
  /** The matching change's op. */
  op: string;
  /** proposal-diff field names changed by this revision, when computable from adjacent payloads. */
  fields?: string[];
}

/** One deduped state of a proposal's own revision line. */
export interface ProposalStateStep {
  state: string;
  at?: string;
  actor?: string;
}

/** Wire keys whose presence marks a payload as a localization (not a whole concept doc). */
const LOCALIZATION_KEYS: readonly string[] = [
  GL.LANGUAGE_CODE,
  GL.ENTRY_STATUS,
  GL.CLASSIFICATION,
  GL.DOMAIN,
  GL.DESIGNATION,
  GL.DEFINITION,
  GL.NOTES,
  GL.EXAMPLES,
  GL.DATES,
  GL.REFERENCES,
  GL.SOURCE,
  GL.ANNOTATIONS,
];

/**
 * Localization-shaped payload check. A whole concept doc (the seeding
 * payload of a NEW translation carries `gl:localizedConcept`) and the
 * free-form rows of the new-proposal form (data null / {path, content})
 * are NOT localizations — their entries degrade to payload-level rows.
 */
function localizationShaped(data: unknown): data is JsonLdLocalizedConcept {
  if (data == null || typeof data !== 'object' || Array.isArray(data)) return false;
  const doc = data as Record<string, unknown>;
  if (GL.LOCALIZED_CONCEPT in doc) return false;
  return LOCALIZATION_KEYS.some((key) => key in doc);
}

/**
 * Field detail is only computed between SAME-LANGUAGE payloads: diffing
 * an eng payload against a fra payload would fabricate a full rewrite
 * that never happened. Baselines are tracked per language (the missing
 * code counts as its own unknown language), so a language's revision
 * deltas resume from that language's last payload even when revisions
 * in other languages sit in between.
 */
type Baselines = Map<string, JsonLdLocalizedConcept>;

function languageKey(data: JsonLdLocalizedConcept): string {
  return String(data[GL.LANGUAGE_CODE] ?? '');
}

/** Deduplicated proposal-diff field names, in the diff's own order. */
function changedFields(change: RawChange, baseline: JsonLdLocalizedConcept | null): string[] {
  const seen = new Set<string>();
  const fields: string[] = [];
  for (const entry of diffProposalChange(change, baseline).entries) {
    if (!seen.has(entry.field)) {
      seen.add(entry.field);
      fields.push(entry.field);
    }
  }
  return fields;
}

/** ISO-8601 compare: numeric when both parse, lexicographic otherwise. */
function compareIso(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return ta - tb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Per-concept change history across `proposals` (one register's worth,
 * list + details composed by the view): one entry per proposal change
 * whose uuid matches, ordered oldest-first by proposal timestamp.
 *
 * The module never fetches — field detail is computed purely from the
 * payloads the proposals already carry. Two passes: matching changes
 * are collected and sorted into chronological order FIRST (the API's
 * listing order is newest-first, so input order is not lineage order),
 * then each revision diffs against its language's previous payload in
 * that chronological sequence.
 */
export function conceptHistory(proposals: readonly Proposal[], uuid: string): ConceptHistoryEntry[] {
  const target = uuid.trim();
  const matched: { proposal: Proposal; op: string; data: unknown }[] = [];
  for (const proposal of proposals) {
    for (const change of proposal.changes) {
      if (String(change?.uuid ?? '').trim() !== target) continue;
      matched.push({ proposal, op: String(change?.op ?? ''), data: change?.data });
    }
  }
  // Stable ascending by timestamp: only compares when BOTH sides carry
  // one; timestamp-less entries keep the API's listing order.
  matched.sort((a, b) => {
    const aAt = a.proposal.createdAt ?? a.proposal.updatedAt;
    const bAt = b.proposal.createdAt ?? b.proposal.updatedAt;
    return aAt != null && bAt != null ? compareIso(aAt, bAt) : 0;
  });

  const entries: ConceptHistoryEntry[] = [];
  const baselines: Baselines = new Map();
  for (const { proposal, op, data } of matched) {
    const entry: ConceptHistoryEntry = {
      proposalId: proposal.id,
      at: proposal.createdAt ?? proposal.updatedAt,
      state: proposal.state,
      op,
    };
    if (localizationShaped(data)) {
      const lang = languageKey(data);
      const baseline = baselines.get(lang) ?? null;
      if (baseline) {
        entry.fields = changedFields({ op, uuid: target, data }, baseline);
      } else {
        // First computable revision for this language: no stored
        // before-state — everything the payload carries reads as added.
        entry.fields = changedFields({ op, uuid: target, data }, null);
      }
      baselines.set(lang, data);
    }
    // Non-localization payloads yield payload-level rows (honest
    // degradation); per-language baselines stay untouched.
    entries.push(entry);
  }
  return entries;
}

/**
 * One proposal's own revision line from its append-only event log:
 * consecutive events repeating a state collapse to one step, keeping
 * the FIRST event's timestamp and actor.
 */
export function proposalStateLineage(events: readonly ProposalEvent[]): ProposalStateStep[] {
  const steps: ProposalStateStep[] = [];
  for (const event of events) {
    const state = String(event?.state ?? '');
    const last = steps[steps.length - 1];
    if (last && last.state === state) continue;
    steps.push({ state, at: event?.at || undefined, actor: event?.actor || undefined });
  }
  return steps;
}
