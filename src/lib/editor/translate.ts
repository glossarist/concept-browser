/**
 * Translate module (#47 slice 4) — PURE, no Vue, no network.
 *
 * Outdated-detection + payload assembly for the web editor's translate
 * workflow (desktop parity: glossarist-desktop's translate module).
 *
 * Three concerns, all operating on the gl:-prefixed JSON-LD wire format
 * the SPA's static data serves (`/data/{register}/concepts/{uuid}.json`):
 *
 * 1. `translationState` — for a target language, which editor-managed
 *    collections (designations, definitions, notes, examples — the same
 *    four groups concept-form.ts manages) exist vs missing.
 *
 * 2. `outdatedAgainst` — datedness detection: compare the two
 *    localizations' `gl:dates` entries of type accepted/amended. Where
 *    the SOURCE localization was amended after the target's latest date,
 *    the translatable fields are flagged `outdated` with an honest note.
 *    Honest-unknown policy: dates are the only datedness evidence the
 *    wire carries, so ANY missing side (no accepted/amended dates, or no
 *    localization at all) yields `outdated: false` with the note
 *    "no dates recorded — cannot determine datedness" — never a
 *    fabricated flag. (The spec's note template allows "translation
 *    last updated never"; that wording can only appear when both sides
 *    have dates, so the honest-unknown rule wins for the undated case.)
 *
 * 3. `translationPayload` — build the proposal change ({op, uuid, data})
 *    for a target-language update, through the SAME preservation
 *    contract as concept-form.ts (`applyLocalization`):
 *      - existing target localization → `data` is the updated
 *        localization (the same shape the eng edit path has always sent);
 *      - NEW target localization → seed from the source localization,
 *        rewrite `gl:languageCode` to the target language, and carry the
 *        WHOLE concept doc in `data` with the seed placed under
 *        `gl:localizedConcept[lang]` — adding a member to the
 *        localization map is a concept-level change, so the concept doc
 *        is what the proposal carries. `op` stays "update" either way
 *        (the server renders what it can and stores raw changes when it
 *        cannot — graceful degradation is its documented behavior).
 *    When the form carries relation edits, the payload escalates to the
 *    whole concept doc in BOTH cases (`gl:related` lives on the concept,
 *    so a localization-shaped payload could not carry them); unchanged
 *    relations keep the historical payload shapes byte-identical.
 *
 * Seeding caveat (by design, not a bug): the seed inherits the source's
 * unmanaged fields — `gl:dates`, `gl:references`, `gl:entryStatus`,
 * sources — because "seed from the source" means the seed starts as a
 * faithful copy of the source content with identity rewritten. The
 * inherited `gl:dates` are what `outdatedAgainst` will then report on.
 */

import { GL } from '../../adapters/wire-keys';
import type {
  JsonLdConcept,
  JsonLdDate,
  JsonLdLocalizedConcept,
} from '../../adapters/jsonld-types';
import {
  applyLocalization,
  applyRelations,
  formsEqual,
  normalizeRelations,
  type LocalizationForm,
  type RelationForm,
} from './concept-form';

/** The editor-managed, translatable collections — concept-form.ts's four groups. */
export const TRANSLATABLE_FIELDS = ['designations', 'definitions', 'notes', 'examples'] as const;
export type TranslatableField = (typeof TRANSLATABLE_FIELDS)[number];

/** Wire key carrying each translatable collection. */
const FIELD_WIRE_KEYS = {
  designations: GL.DESIGNATION,
  definitions: GL.DEFINITION,
  notes: GL.NOTES,
  examples: GL.EXAMPLES,
} as const;

/** Date types that carry datedness evidence; other types are ignored. */
const DATED_DATE_TYPES = new Set(['accepted', 'amended']);

/** Honest-unknown note — used verbatim whenever a side has no usable dates. */
export const DATEDNESS_UNKNOWN_NOTE = 'no dates recorded — cannot determine datedness';

// ---------------------------------------------------------------------------
// translationState
// ---------------------------------------------------------------------------

export interface FieldCompleteness {
  field: TranslatableField;
  state: 'present' | 'missing';
}

export interface TranslationState {
  /** Whether the target language has a localization at all. */
  exists: boolean;
  completeness: FieldCompleteness[];
}

/**
 * For `lang`, report which editor-managed collections exist vs missing.
 * A collection counts as present when the localization carries a
 * non-empty array for it; an absent localization reports everything
 * missing with `exists: false`.
 */
export function translationState(
  wireConcept: JsonLdConcept | null | undefined,
  lang: string,
): TranslationState {
  const target = wireConcept?.[GL.LOCALIZED_CONCEPT]?.[lang];
  return {
    exists: target != null,
    completeness: TRANSLATABLE_FIELDS.map((field) => ({
      field,
      state: (target?.[FIELD_WIRE_KEYS[field]]?.length ?? 0) > 0 ? 'present' : 'missing',
    })),
  };
}

// ---------------------------------------------------------------------------
// outdatedAgainst
// ---------------------------------------------------------------------------

export interface OutdatedFlag {
  field: TranslatableField;
  /** Source's latest accepted/amended date, when any usable date exists. */
  sourceUpdatedAt?: string;
  outdated: boolean;
  note: string;
}

/** Accepted/amended date strings from a localization's `gl:dates`. */
function datedDates(wire: JsonLdLocalizedConcept | null | undefined): string[] {
  return (wire?.[GL.DATES] ?? [])
    .map((entry) => entry as JsonLdDate | undefined)
    .filter(
      (entry): entry is JsonLdDate =>
        entry != null &&
        typeof entry[GL.DATE] === 'string' &&
        entry[GL.DATE] !== '' &&
        DATED_DATE_TYPES.has(String(entry[GL.DATE_TYPE] ?? '')),
    )
    .map((entry) => entry[GL.DATE] as string);
}

/**
 * ISO-8601 comparison: numeric when both parse (handles date-only vs
 * datetime mix), lexicographic fallback otherwise (ISO strings order
 * correctly as strings).
 */
function compareIso(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return ta - tb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Latest accepted/amended date, or undefined when none is recorded. */
function latestDatedDate(wire: JsonLdLocalizedConcept | null | undefined): string | undefined {
  const dates = datedDates(wire);
  if (dates.length === 0) return undefined;
  return dates.reduce((latest, d) => (compareIso(d, latest) > 0 ? d : latest));
}

/**
 * Datedness detection: one flag per translatable field comparing the
 * source (usually eng) against the target localization. Honest-unknown
 * when either side lacks accepted/amended dates — see module docstring.
 */
export function outdatedAgainst(
  sourceLangWire: JsonLdLocalizedConcept | null | undefined,
  targetLangWire: JsonLdLocalizedConcept | null | undefined,
): OutdatedFlag[] {
  const sourceLatest = latestDatedDate(sourceLangWire);
  const targetLatest = latestDatedDate(targetLangWire);
  return TRANSLATABLE_FIELDS.map((field) => {
    if (sourceLatest == null || targetLatest == null) {
      return { field, sourceUpdatedAt: sourceLatest, outdated: false, note: DATEDNESS_UNKNOWN_NOTE };
    }
    if (compareIso(sourceLatest, targetLatest) > 0) {
      return {
        field,
        sourceUpdatedAt: sourceLatest,
        outdated: true,
        note: `source amended ${sourceLatest}; translation last updated ${targetLatest}`,
      };
    }
    return {
      field,
      sourceUpdatedAt: sourceLatest,
      outdated: false,
      note: `translation up to date (translation last updated ${targetLatest}; source last updated ${sourceLatest})`,
    };
  });
}

// ---------------------------------------------------------------------------
// translationPayload
// ---------------------------------------------------------------------------

export interface TranslationPayloadInput {
  /** Concept identifier the proposal change targets. */
  uuid: string;
  /** Target language code, e.g. 'fra'. */
  lang: string;
  /** Source (usually eng) localization — the seed for a new localization. */
  sourceLangWire: JsonLdLocalizedConcept | null | undefined;
  /** Existing target localization; null/undefined when none exists yet. */
  targetLangWire: JsonLdLocalizedConcept | null | undefined;
  /** The form-model edits (concept-form.ts LocalizationForm). */
  edits: LocalizationForm;
  /**
   * Whole concept wire doc. Required when the target localization is NEW
   * so the payload can carry the whole doc with the seed placed under
   * `gl:localizedConcept[lang]`; unused when the target already exists.
   * Never mutated.
   */
  conceptWire?: JsonLdConcept | null;
  /**
   * The concept-level relation edits (concept-form.ts RelationForm[]).
   * `gl:related` lives on the CONCEPT, not on a localization: when the
   * relations differ from `conceptWire`'s, a localization-shaped payload
   * could not carry them, so the payload escalates to the whole concept
   * doc with both the localization and `gl:related` applied. Unchanged
   * relations keep the historical payload shapes byte-identical.
   */
  relations?: RelationForm[];
}

/**
 * Seed a NEW localization from the source: apply the edits through
 * applyLocalization (preservation contract), rewrite `gl:languageCode`,
 * and rewrite `@id` to the target-language counterpart when the source
 * id follows the `…/{sourceLang}` scheme — otherwise drop it rather
 * than mis-identify the new doc with the source's id.
 */
function seedLocalization(
  sourceLangWire: JsonLdLocalizedConcept | null | undefined,
  sourceLang: string,
  lang: string,
  edits: LocalizationForm,
): JsonLdLocalizedConcept {
  const out: Record<string, unknown> = { ...applyLocalization(sourceLangWire, edits) };
  out[GL.LANGUAGE_CODE] = lang;
  const sourceId = out[GL.ID];
  const suffix = `/${sourceLang}`;
  if (typeof sourceId === 'string' && sourceId.endsWith(suffix)) {
    out[GL.ID] = sourceId.slice(0, sourceId.length - suffix.length) + `/${lang}`;
  } else {
    delete out[GL.ID];
  }
  return out as JsonLdLocalizedConcept;
}

/**
 * Build the proposal change for a target-language update. See the
 * module docstring for the two `data` shapes (existing → localization;
 * new → whole concept doc). `op` is always "update". Relation edits
 * escalate to the concept-doc shape whenever they differ from the
 * current doc (see TranslationPayloadInput.relations).
 */
export function translationPayload(input: TranslationPayloadInput): { op: string; uuid: string; data: unknown } {
  const { uuid, lang, sourceLangWire, targetLangWire, edits, conceptWire, relations } = input;
  const relationsDirty =
    relations != null && conceptWire != null && !formsEqual(normalizeRelations(conceptWire), relations);
  const applied = targetLangWire != null ? applyLocalization(targetLangWire, edits) : null;
  if (targetLangWire != null && !relationsDirty) {
    // Existing localization, no relation edits — same shape the eng edit path has always sent.
    return { op: 'update', uuid, data: applied };
  }
  if (targetLangWire != null && conceptWire == null) {
    // Relation edits but no concept doc to carry them: the localization
    // payload goes out as-is; the relation edits are honestly dropped.
    return { op: 'update', uuid, data: applied };
  }
  const sourceLang = String(sourceLangWire?.[GL.LANGUAGE_CODE] ?? '') || 'eng';
  const seeded = seedLocalization(sourceLangWire, sourceLang, lang, edits);
  if (conceptWire == null) {
    // No concept doc to attach the seed to — carry the bare seeded
    // localization; the server can place it once a doc is available.
    return { op: 'update', uuid, data: seeded };
  }
  const localized = conceptWire[GL.LOCALIZED_CONCEPT] ?? {};
  const data: JsonLdConcept = {
    ...conceptWire,
    [GL.LOCALIZED_CONCEPT]: { ...localized, [lang]: applied ?? seeded },
  };
  return { op: 'update', uuid, data: relationsDirty ? applyRelations(data, relations ?? []) : data };
}

// ---------------------------------------------------------------------------
// Language options
// ---------------------------------------------------------------------------

/**
 * Language selector options: the wire concept's `gl:localizedConcept`
 * keys first, then the register manifest's declared languages that the
 * concept does not already carry (declaring a language invites seeding
 * it). With no manifest languages, falls back to the wire keys alone.
 */
export function availableTranslationLanguages(
  wireConcept: JsonLdConcept | null | undefined,
  manifestLanguages?: readonly string[] | null,
): string[] {
  const languages = Object.keys(wireConcept?.[GL.LOCALIZED_CONCEPT] ?? {});
  for (const lang of manifestLanguages ?? []) {
    if (!languages.includes(lang)) languages.push(lang);
  }
  return languages;
}
