/**
 * Concept edit form machinery (#47 slice 2a) — PURE, no Vue.
 *
 * Converts the gl:-prefixed JSON-LD wire localization (what the SPA's
 * static data serves, `src/adapters/jsonld-types.ts`) into a plain
 * editable form model and back.
 *
 * Preservation contract: `applyLocalization` starts from the ORIGINAL
 * wire object and overwrites only the four form-managed collections
 * (designation / definition / notes / examples). Every other field —
 * `gl:dates`, `gl:references`, `gl:source`, review fields, `@id`,
 * `@type`, and anything the form does not model — survives untouched
 * by construction. Within a managed collection, entries are paired by
 * position: an edited entry keeps its original siblings' fields (e.g.
 * `gl:grammarInfo` on a designation); new entries are emitted fresh.
 *
 * The glossarist npm model classes are not used here: they round-trip
 * the native snake_case shape and would drop the gl:-prefixed fields
 * the preservation contract must keep.
 */

import { GL } from '../../adapters/wire-keys';
import type {
  JsonLdContent,
  JsonLdDesignation,
  JsonLdLocalizedConcept,
} from '../../adapters/jsonld-types';
import taxonomyData from '../../data/taxonomies.json';

interface TaxonomyScheme {
  concepts: Record<string, { prefLabel?: string }>;
}

const taxonomies = taxonomyData as unknown as Record<string, TaxonomyScheme>;

/** Wire `@type` for each designation kind — mirrors the emitter's termToDesignation map. */
const DESIGNATION_WIRE_TYPES: Record<string, string> = {
  expression: 'gl:Expression',
  abbreviation: 'gl:Abbreviation',
  symbol: 'gl:Symbol',
  letter_symbol: 'gl:LetterSymbol',
  graphical_symbol: 'gl:GraphicalSymbol',
};

/** Select options for the designation type field (labels from the taxonomy SSOT). */
export const DESIGNATION_TYPES: { type: string; label: string }[] = Object.entries(
  DESIGNATION_WIRE_TYPES,
).map(([id, type]) => ({ type, label: taxonomies.designationType?.concepts[id]?.prefLabel ?? id }));

/** Select options for the designation normative status (from the taxonomy SSOT). */
export const NORMATIVE_STATUSES: string[] = Object.keys(taxonomies.normativeStatus?.concepts ?? {});

export interface DesignationForm {
  term: string;
  normativeStatus: string;
  /** Wire `@type`, e.g. 'gl:Expression'. */
  type: string;
}

export interface ContentForm {
  content: string;
}

export interface LocalizationForm {
  designations: DesignationForm[];
  definitions: ContentForm[];
  notes: ContentForm[];
  examples: ContentForm[];
}

function asString(value: unknown): string {
  if (value == null) return '';
  return typeof value === 'string' ? value : String(value);
}

function toContentForms(entries: JsonLdContent[] | undefined): ContentForm[] {
  return (entries ?? []).map((entry) => ({ content: asString(entry?.[GL.CONTENT]) }));
}

/** Wire localization → editable form model. Missing collections become empty arrays. */
export function normalizeLocalization(
  wire: JsonLdLocalizedConcept | null | undefined,
): LocalizationForm {
  return {
    designations: (wire?.[GL.DESIGNATION] ?? []).map((d) => ({
      term: asString(d?.[GL.TERM]),
      normativeStatus: asString(d?.[GL.NORMATIVE_STATUS]),
      type: asString(d?.[GL.TYPE]) || 'gl:Expression',
    })),
    definitions: toContentForms(wire?.[GL.DEFINITION]),
    notes: toContentForms(wire?.[GL.NOTES]),
    examples: toContentForms(wire?.[GL.EXAMPLES]),
  };
}

/** Wire content entry; the emitter tags every content entry with a JSON-LD @type. */
type ContentDoc = JsonLdContent & { '@type'?: string };

function mergeContentForms(
  original: JsonLdContent[] | undefined,
  forms: ContentForm[],
): JsonLdContent[] {
  return forms.map((form, i) => {
    const orig = original?.[i];
    const doc: ContentDoc = orig ? { ...orig } : { [GL.TYPE]: 'gl:DetailedDefinition' };
    doc[GL.CONTENT] = form.content;
    return doc;
  });
}

function mergeDesignationForms(
  original: JsonLdDesignation[] | undefined,
  forms: DesignationForm[],
): JsonLdDesignation[] {
  return forms.map((form, i) => {
    const orig = original?.[i];
    const doc: JsonLdDesignation = orig ? { ...orig } : {};
    doc[GL.TYPE] = form.type || 'gl:Expression';
    doc[GL.NORMATIVE_STATUS] = form.normativeStatus;
    doc[GL.TERM] = form.term;
    return doc;
  });
}

function setManagedArray<T>(out: Record<string, unknown>, key: string, original: unknown, merged: T[]): void {
  if (merged.length > 0 || Array.isArray(original)) {
    out[key] = merged;
  } else {
    // Absent in the wire and nothing added — do not invent an empty key.
    delete out[key];
  }
}

/**
 * Editable form model → wire localization. `wire` is the ORIGINAL
 * (pre-edit) localization; only the four managed collections are
 * replaced, everything else is carried over as-is.
 */
export function applyLocalization(
  wire: JsonLdLocalizedConcept | null | undefined,
  form: LocalizationForm,
): JsonLdLocalizedConcept {
  const out: Record<string, unknown> = wire ? { ...wire } : {};
  const designations = mergeDesignationForms(wire?.[GL.DESIGNATION], form.designations);
  const definitions = mergeContentForms(wire?.[GL.DEFINITION], form.definitions);
  const notes = mergeContentForms(wire?.[GL.NOTES], form.notes);
  const examples = mergeContentForms(wire?.[GL.EXAMPLES], form.examples);
  setManagedArray(out, GL.DESIGNATION, wire?.[GL.DESIGNATION], designations);
  setManagedArray(out, GL.DEFINITION, wire?.[GL.DEFINITION], definitions);
  setManagedArray(out, GL.NOTES, wire?.[GL.NOTES], notes);
  setManagedArray(out, GL.EXAMPLES, wire?.[GL.EXAMPLES], examples);
  return out as JsonLdLocalizedConcept;
}

/** First designation term, for proposal titles and labels. */
export function primaryTerm(form: LocalizationForm): string {
  return form.designations.find((d) => d.term.trim() !== '')?.term.trim() ?? '';
}

/**
 * Canonical JSON: object keys sorted (and `undefined` values dropped) so
 * structurally-equal plain-data models stringify identically regardless
 * of construction order. The form model is pure data (strings, arrays,
 * flat objects), so this is a cheap deterministic deep-equality key.
 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Dirty detection for the edit form (#47 polish): compare the CURRENT
 * form model against the LAST-LOADED snapshot (a normalizeLocalization
 * output). Only the managed fields participate — the snapshot IS the
 * managed projection, so unmanaged wire fields are structurally
 * invisible. Key-order-insensitive, so re-building an equal form never
 * counts as an edit.
 */
export function isDirty(snapshot: LocalizationForm, current: LocalizationForm): boolean {
  return canonicalJson(snapshot) !== canonicalJson(current);
}
