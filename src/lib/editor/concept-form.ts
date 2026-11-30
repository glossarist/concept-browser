/**
 * Concept edit form machinery (#47 slices 2a and sources/relations) — PURE, no Vue.
 *
 * Converts the gl:-prefixed JSON-LD wire objects (what the SPA's static
 * data serves, `src/adapters/jsonld-types.ts`) into plain editable form
 * models and back.
 *
 * Two wire levels, two normalization pairs (MECE):
 *   - `normalizeLocalization` / `applyLocalization` operate on a
 *     JsonLdLocalizedConcept and manage five groups: designations,
 *     definitions, notes, examples, and sources (`gl:source` lives on the
 *     localization).
 *   - `normalizeRelations` / `applyRelations` operate on the whole
 *     JsonLdConcept doc and manage `gl:related` (relations are
 *     concept-level, shared by every localization).
 *
 * Preservation contract (identical for both pairs): apply* starts from
 * the ORIGINAL wire object and overwrites only the managed collections.
 * Every other field — `gl:dates`, `gl:references`, review fields, `@id`,
 * `@type`, and anything the form does not model — survives untouched by
 * construction. Within a managed collection, entries are paired by
 * position: an edited entry keeps its original siblings' fields (e.g.
 * `gl:id` on a source, `gl:citation` on a relation); new entries are
 * emitted fresh, and optional scalar fields that are empty AND absent in
 * the original are not invented (`gl:link`, `gl:modification`,
 * `gl:locality`, `gl:target`, `gl:sourceStatus`).
 *
 * Designation grammar fields (#47): each designation manages the three
 * string fields the wire's `gl:grammarInfo[0]` entry carries —
 * `gl:gender`, `gl:number`, `gl:partOfSpeech` (the taxonomies.json SSOT
 * holds the gender/number/partOfSpeech option groups). The form fields
 * are single-valued while the wire may shape a value as an array (the
 * harmonized datasets emit e.g. `gl:number: ["plural"]`), so the apply
 * side is value-aware: a field the form left untouched keeps its
 * original wire value VERBATIM (array shape included), an edit writes
 * the plain string, and a clear lands only when the original entry
 * carried the key. Siblings inside the managed grammar entry (the
 * `gl:noun`-style boolean POS flags), grammar entries beyond the first,
 * and the legacy top-level `gl:gender` on the designation all stay
 * preserved-only.
 *
 * The glossarist npm model classes are not used here: they round-trip
 * the native snake_case shape and would drop the gl:-prefixed fields
 * the preservation contract must keep.
 */

import { GL } from '../../adapters/wire-keys';
import type {
  JsonLdConcept,
  JsonLdContent,
  JsonLdDesignation,
  JsonLdLocalizedConcept,
  JsonLdRelated,
  JsonLdSource,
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

/** Select options for the source type field (from the taxonomy SSOT: authoritative | lineage). */
export const SOURCE_TYPES: { type: string; label: string }[] = Object.entries(
  taxonomies.sourceType?.concepts ?? {},
).map(([id, concept]) => ({ type: id, label: concept.prefLabel ?? id }));

/** Select options for the relation type field (from the taxonomy SSOT's 50+ relationship types). */
export const RELATIONSHIP_TYPES: { type: string; label: string }[] = Object.entries(
  taxonomies.relationshipType?.concepts ?? {},
).map(([id, concept]) => ({ type: id, label: concept.prefLabel ?? id }));

/** Select options for the source status field (from the taxonomy SSOT's 12 source statuses). */
export const SOURCE_STATUSES: { type: string; label: string }[] = Object.entries(
  taxonomies.sourceStatus?.concepts ?? {},
).map(([id, concept]) => ({ type: id, label: concept.prefLabel ?? id }));

/** Select options for a designation's grammatical gender (from the taxonomy SSOT: m | f | n | c). */
export const GRAMMAR_GENDERS: string[] = Object.keys(taxonomies.grammarGender?.concepts ?? {});

/** Select options for a designation's grammatical number (from the taxonomy SSOT: singular | dual | plural). */
export const GRAMMAR_NUMBERS: string[] = Object.keys(taxonomies.grammarNumber?.concepts ?? {});

/** Select options for a designation's part of speech (from the taxonomy SSOT's six ISO 12620 values). */
export const GRAMMAR_PARTS_OF_SPEECH: { type: string; label: string }[] = Object.entries(
  taxonomies.partOfSpeech?.concepts ?? {},
).map(([id, concept]) => ({ type: id, label: concept.prefLabel ?? id }));

/**
 * Whether `value` is one of a select's option values — string options
 * (NORMATIVE_STATUSES) or `{type}` options (the labeled taxonomy
 * lists). The empty string matches nothing by construction; the view's
 * fallback gate (needsFallback) decides that an unset optional field is
 * "absent", not "outside the taxonomy".
 */
export function inSelectOptions(
  options: readonly (string | { type: string })[],
  value: string,
): boolean {
  return options.some((option) => (typeof option === 'string' ? option : option.type) === value);
}

/**
 * The edit form's free-text fallback gate: a NON-EMPTY value outside its
 * taxonomy. An empty value is an unset optional field — the select
 * renders blank for it by design, and no fallback input is shown.
 */
export function needsFallback(
  options: readonly (string | { type: string })[],
  value: string,
): boolean {
  return value !== '' && !inSelectOptions(options, value);
}

export interface DesignationForm {
  term: string;
  normativeStatus: string;
  /** Wire `@type`, e.g. 'gl:Expression'. */
  type: string;
  /** Managed grammar fields (wire gl:grammarInfo[0]); '' = unset. */
  gender: string;
  number: string;
  partOfSpeech: string;
}

export interface ContentForm {
  content: string;
}

/** One editable source entry (wire gl:source item on the localization). */
export interface SourceForm {
  /** Wire gl:sourceType (taxonomy: authoritative | lineage). */
  type: string;
  /** Wire gl:sourceStatus (taxonomy: 12 source statuses; '' = unset). */
  status: string;
  /** Wire gl:origin.gl:ref.gl:source — the citation string, e.g. 'OIML V 2:1993'. */
  source: string;
  /** Wire gl:origin.gl:locality.gl:referenceFrom. */
  clause: string;
  /** Wire gl:origin.gl:link. */
  link: string;
  /** Wire gl:modification — the prose field (math-previewable). */
  modification: string;
}

/** One editable relation entry (wire gl:related item on the concept). */
export interface RelationForm {
  /** Wire gl:relationshipType (taxonomy: 50+ relationship types). */
  type: string;
  /** Wire gl:ref.gl:source. */
  source: string;
  /** Wire gl:ref.gl:id. */
  id: string;
  /** Wire gl:target — an author-provided explicit cross-dataset link URL. */
  target: string;
}

export interface LocalizationForm {
  designations: DesignationForm[];
  definitions: ContentForm[];
  notes: ContentForm[];
  examples: ContentForm[];
  sources: SourceForm[];
}

/** The full edit-form model: the localization groups plus concept-level relations. */
export interface ConceptForm extends LocalizationForm {
  relations: RelationForm[];
}

function asString(value: unknown): string {
  if (value == null) return '';
  return typeof value === 'string' ? value : String(value);
}

/** The wire entry as a plain record, when it is an object. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
}

function toContentForms(entries: JsonLdContent[] | undefined): ContentForm[] {
  return (entries ?? []).map((entry) => ({ content: asString(entry?.[GL.CONTENT]) }));
}

/** The source's gl:origin object (object-form only; string forms are unmodeled). */
function originOf(source: JsonLdSource | undefined): Record<string, unknown> | undefined {
  return asRecord(source?.[GL.ORIGIN]);
}

/**
 * The designation's managed grammar entry: wire `gl:grammarInfo[0]` —
 * the single-entry shape the harmonized datasets and the emitters
 * produce (the TBX writer also reads only [0]). Entries beyond the
 * first stay preserved-only.
 */
function grammarEntryOf(designation: JsonLdDesignation | undefined): Record<string, unknown> | undefined {
  const list = designation?.[GL.GRAMMAR_INFO];
  return Array.isArray(list) ? asRecord(list[0]) : undefined;
}

/**
 * A grammar field's single-string projection: the wire value may be a
 * string or an array (harmonized YAML `number: [plural]` emits
 * `gl:number: ["plural"]`) — the form shows the first array element.
 */
function grammarStringValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const first = value.find((v) => typeof v === 'string');
    return typeof first === 'string' ? first : '';
  }
  return '';
}

/** The citation source string: object refs carry gl:source; legacy string refs ARE the source. */
function refSourceOf(origin: Record<string, unknown> | undefined): string {
  const ref = origin?.[GL.REF];
  if (typeof ref === 'string') return ref;
  return asString(asRecord(ref)?.[GL.SOURCE]);
}

/** Wire localization → editable form model. Missing collections become empty arrays. */
export function normalizeLocalization(
  wire: JsonLdLocalizedConcept | null | undefined,
): LocalizationForm {
  return {
    designations: (wire?.[GL.DESIGNATION] ?? []).map((d) => {
      const grammar = grammarEntryOf(d);
      return {
        term: asString(d?.[GL.TERM]),
        normativeStatus: asString(d?.[GL.NORMATIVE_STATUS]),
        type: asString(d?.[GL.TYPE]) || 'gl:Expression',
        gender: grammarStringValue(grammar?.[GL.GENDER]),
        number: grammarStringValue(grammar?.[GL.NUMBER]),
        partOfSpeech: grammarStringValue(grammar?.[GL.PART_OF_SPEECH]),
      };
    }),
    definitions: toContentForms(wire?.[GL.DEFINITION]),
    notes: toContentForms(wire?.[GL.NOTES]),
    examples: toContentForms(wire?.[GL.EXAMPLES]),
    sources: (wire?.[GL.SOURCE] ?? []).map((s) => {
      const origin = originOf(s);
      return {
        type: asString(s?.[GL.SOURCE_TYPE]),
        status: asString(s?.[GL.SOURCE_STATUS]),
        source: refSourceOf(origin),
        clause: asString(asRecord(origin?.[GL.LOCALITY])?.[GL.REFERENCE_FROM]),
        link: asString(origin?.[GL.LINK]),
        modification: asString(s?.[GL.MODIFICATION]),
      };
    }),
  };
}

/** Wire concept doc → editable relation model. Missing gl:related becomes an empty array. */
export function normalizeRelations(wire: JsonLdConcept | null | undefined): RelationForm[] {
  return relationForms(wire?.[GL.RELATED]);
}

/** Relation form projection over a wire gl:related array (shared with the diff module). */
export function relationForms(entries: JsonLdRelated[] | null | undefined): RelationForm[] {
  return (entries ?? []).map((r) => {
    const ref = asRecord(r?.[GL.REF]);
    return {
      type: asString(r?.[GL.RELATIONSHIP_TYPE]),
      source: asString(ref?.[GL.SOURCE]),
      id: asString(ref?.[GL.LOCAL_ID]),
      target: asString(r?.[GL.TARGET]),
    };
  });
}

/** Wire content entry; the emitter tags every content entry with a JSON-LD @type. */
type ContentDoc = JsonLdContent & { '@type'?: string };

/**
 * Whether a payload is a WHOLE CONCEPT DOC (carries `gl:localizedConcept`)
 * rather than a bare localization — the two shapes proposal changes
 * carry (translate.ts's contract). Relations live only on the concept
 * shape, so relation-aware consumers gate on this.
 */
export function isConceptDoc(value: unknown): value is JsonLdConcept {
  if (value == null || typeof value !== 'object') return false;
  const localized = (value as Record<string, unknown>)[GL.LOCALIZED_CONCEPT];
  return localized != null && typeof localized === 'object';
}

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

/** The managed grammar field keys: wire key ↔ flat form field. */
const GRAMMAR_FIELDS = [
  { wire: GL.GENDER, form: 'gender' },
  { wire: GL.NUMBER, form: 'number' },
  { wire: GL.PART_OF_SPEECH, form: 'partOfSpeech' },
] as const;

/**
 * Manage the grammar fields on one designation (value-aware,
 * shape-preserving): a field whose form value equals its projection of
 * the original wire value is left VERBATIM — an untouched form never
 * rewrites `gl:number: ["plural"]` into a bare string, and a grammar-
 * less designation never invents `gl:grammarInfo`. An edit writes the
 * plain string; a clear lands only when the original entry carried the
 * key (setOptionalScalar's semantics). Siblings inside the managed
 * entry (the boolean POS flags) and entries beyond the first survive
 * through the entry/array copies.
 */
function mergeGrammarFields(
  doc: Record<string, unknown>,
  orig: JsonLdDesignation | undefined,
  form: DesignationForm,
): void {
  const origList = Array.isArray(orig?.[GL.GRAMMAR_INFO])
    ? [...(orig![GL.GRAMMAR_INFO] as unknown[])]
    : undefined;
  const origEntry = grammarEntryOf(orig);
  const touched = GRAMMAR_FIELDS.some(
    ({ wire, form: formKey }) => grammarStringValue(origEntry?.[wire]) !== form[formKey],
  );
  if (!touched) return;
  const entry: Record<string, unknown> = origEntry ? { ...origEntry } : {};
  for (const { wire, form: formKey } of GRAMMAR_FIELDS) {
    const value = form[formKey];
    if (value === grammarStringValue(origEntry?.[wire])) continue;
    if (value !== '') {
      entry[wire] = value;
    } else if (origEntry != null && wire in origEntry) {
      entry[wire] = '';
    }
  }
  const list = origList ?? [];
  list[0] = entry;
  doc[GL.GRAMMAR_INFO] = list;
}

function mergeDesignationForms(
  original: JsonLdDesignation[] | undefined,
  forms: DesignationForm[],
): JsonLdDesignation[] {
  return forms.map((form, i) => {
    const orig = original?.[i];
    const doc: Record<string, unknown> = orig ? { ...orig } : {};
    doc[GL.TYPE] = form.type || 'gl:Expression';
    doc[GL.NORMATIVE_STATUS] = form.normativeStatus;
    doc[GL.TERM] = form.term;
    mergeGrammarFields(doc, orig, form);
    return doc as JsonLdDesignation;
  });
}

/**
 * Optional scalar write: set when the form carries a value, or when the
 * original entry carried the key (an explicit clear must land); never
 * invents an empty key on a fresh entry.
 */
function setOptionalScalar(
  doc: Record<string, unknown>,
  key: string,
  original: object | undefined,
  value: string,
): void {
  if (value !== '' || (original != null && key in original)) doc[key] = value;
}

function mergeSourceForms(original: JsonLdSource[] | undefined, forms: SourceForm[]): JsonLdSource[] {
  return forms.map((form, i) => {
    const orig = original?.[i];
    const origOrigin = asRecord(orig?.[GL.ORIGIN]);
    const doc: Record<string, unknown> = orig ? { ...orig } : { [GL.TYPE]: 'gl:ConceptSource' };
    doc[GL.SOURCE_TYPE] = form.type;
    // The source status: managed but optional — setOptionalScalar keeps an
    // absent key absent on fresh/pristine entries and lands explicit clears.
    setOptionalScalar(doc, GL.SOURCE_STATUS, orig, form.status);
    // The origin citation: managed down to ref.gl:source / locality.gl:referenceFrom /
    // gl:link; every other origin field survives the positional pairing.
    const origin: Record<string, unknown> = origOrigin
      ? { ...origOrigin }
      : { [GL.TYPE]: 'gl:Citation' };
    const origRef = origin[GL.REF];
    const ref: Record<string, unknown> = asRecord(origRef)
      ? { ...(origRef as Record<string, unknown>) }
      : typeof origRef === 'string'
        ? { [GL.SOURCE]: origRef }
        : { [GL.TYPE]: 'gl:Ref' };
    ref[GL.SOURCE] = form.source;
    origin[GL.REF] = ref;
    // The locality appears when the original had one or the form names a clause;
    // a fresh locality defaults to the 'clause' locality type.
    const origLocality = asRecord(origin[GL.LOCALITY]);
    if (form.clause !== '' || origLocality) {
      const locality: Record<string, unknown> = origLocality ? { ...origLocality } : { [GL.LOCALITY_TYPE]: 'clause' };
      locality[GL.REFERENCE_FROM] = form.clause;
      origin[GL.LOCALITY] = locality;
    }
    setOptionalScalar(origin, GL.LINK, origOrigin, form.link);
    doc[GL.ORIGIN] = origin;
    setOptionalScalar(doc, GL.MODIFICATION, orig, form.modification);
    return doc as JsonLdSource;
  });
}

function mergeRelationForms(original: JsonLdRelated[] | undefined, forms: RelationForm[]): JsonLdRelated[] {
  return forms.map((form, i) => {
    const orig = original?.[i];
    const doc: Record<string, unknown> = orig ? { ...orig } : { [GL.TYPE]: 'gl:RelatedConcept' };
    doc[GL.RELATIONSHIP_TYPE] = form.type;
    // The ref: managed down to gl:source/gl:id; text/external/ellipsis siblings survive.
    const origRef = asRecord(orig?.[GL.REF]);
    const ref: Record<string, unknown> = origRef ? { ...origRef } : {};
    ref[GL.SOURCE] = form.source;
    ref[GL.LOCAL_ID] = form.id;
    doc[GL.REF] = ref;
    setOptionalScalar(doc, GL.TARGET, orig, form.target);
    return doc as JsonLdRelated;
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
 * (pre-edit) localization; only the five managed collections are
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
  const sources = mergeSourceForms(wire?.[GL.SOURCE], form.sources);
  setManagedArray(out, GL.DESIGNATION, wire?.[GL.DESIGNATION], designations);
  setManagedArray(out, GL.DEFINITION, wire?.[GL.DEFINITION], definitions);
  setManagedArray(out, GL.NOTES, wire?.[GL.NOTES], notes);
  setManagedArray(out, GL.EXAMPLES, wire?.[GL.EXAMPLES], examples);
  setManagedArray(out, GL.SOURCE, wire?.[GL.SOURCE], sources);
  return out as JsonLdLocalizedConcept;
}

/**
 * Editable relation model → wire concept doc. `wire` is the ORIGINAL
 * (pre-edit) concept; only `gl:related` is replaced, every other
 * top-level field (and every per-entry sibling) is carried over as-is.
 */
export function applyRelations(
  wire: JsonLdConcept | null | undefined,
  form: RelationForm[],
): JsonLdConcept {
  const out: Record<string, unknown> = wire ? { ...wire } : {};
  const relations = mergeRelationForms(wire?.[GL.RELATED], form);
  setManagedArray(out, GL.RELATED, wire?.[GL.RELATED], relations);
  return out as JsonLdConcept;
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

/** Structural equality of two form models (or wire fragments) — canonical-JSON based. */
export function formsEqual(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/**
 * Dirty detection for the edit form (#47 polish): compare the CURRENT
 * form model against the LAST-LOADED snapshot (a normalize* output).
 * Only the managed fields participate — the snapshot IS the
 * managed projection, so unmanaged wire fields are structurally
 * invisible. Key-order-insensitive, so re-building an equal form never
 * counts as an edit. The concept-level relations ride the same
 * comparison once the view composes them into the form model
 * (ConceptForm).
 */
export function isDirty(snapshot: LocalizationForm, current: LocalizationForm): boolean {
  return canonicalJson(snapshot) !== canonicalJson(current);
}
