/**
 * Proposal review diff (#47 slice 3, sources/relations extension) — PURE, no Vue, no network.
 *
 * Given one proposal change ({op, uuid, data}) and the CURRENT wire
 * content served from the SPA's static data, produces a normalized
 * field-level review diff: `{field, before, after, kind}` entries
 * covering the form-managed collections (designations, definitions,
 * notes, examples, sources, relations) and the localization scalar
 * fields (entryStatus, languageCode).
 *
 * Payload shapes (both accepted, per translate.ts's contract):
 *   - a LOCALIZATION (the eng/single-language edit path): `currentWire`
 *     is the current localization; relation edits cannot ride this
 *     shape, so the relations collection stays out of the diff;
 *   - a WHOLE CONCEPT DOC (new-localization seeds and relation edits):
 *     pass the current concept as `currentConcept`; the diff resolves
 *     the language the payload actually edited (the first localization
 *     that differs from the current doc's same-language member) and
 *     diffs `gl:related` alongside the localization fields. Without a
 *     current concept, the relation before-side is unknown and the
 *     relations collection is honestly skipped (never rendered as
 *     wholesale additions).
 *
 * Projection: BOTH sides go through `concept-form.ts`
 * `normalizeLocalization` / `normalizeRelations` first, so the diff
 * operates on the SAME managed view the editor edits (slice 2a). The
 * designation grammar fields (gender/number/partOfSpeech — the managed
 * strings inside `gl:grammarInfo[0]`) are part of that projection and
 * appear as `designations[i].gender`-style sub-field entries; the
 * preserved-only grammar siblings (boolean POS flags, grammar entries
 * beyond the first, legacy top-level `gl:gender`) stay invisible, as
 * do the other unmanaged wire fields (`gl:dates`, `gl:references`,
 * review fields) — in particular never as deletions. The known limit:
 * if a payload DROPS an unmanaged field, this managed-view diff cannot
 * see the loss either (the preservation contract in
 * applyLocalization/applyRelations is what prevents that in practice).
 *
 * Diff engine: the `glossarist` npm package's diff functions are used
 * where their input shapes fit — `diffList` (LCS alignment) for the
 * managed collections and `diffText` for scalar/sub-field comparison.
 * `diffLocalizedConcepts` is NOT used wholesale because its
 * set-based designation comparison cannot express "changed in place"
 * (a term edit would surface as remove+add, losing the changed
 * highlight), and its metadata scope differs from the form-managed
 * view. Kind semantics mirror the library's change model
 * (added | removed | changed).
 */

import { diffList, diffText } from 'glossarist';
import { GL } from '../../adapters/wire-keys';
import type {
  JsonLdConcept,
  JsonLdLocalizedConcept,
  JsonLdRelated,
} from '../../adapters/jsonld-types';
import {
  formsEqual,
  isConceptDoc,
  normalizeLocalization,
  relationForms,
  type ContentForm,
  type DesignationForm,
  type RelationForm,
  type SourceForm,
} from './concept-form';

export type DiffKind = 'added' | 'removed' | 'changed';

/** One field-level review entry. `before`/`after` are display strings ('' = absent). */
export interface ProposalFieldDiff {
  field: string;
  before: string;
  after: string;
  kind: DiffKind;
}

export interface ProposalChangeDiff {
  op: string;
  uuid: string;
  /**
   * True when the op is 'add' or the payload's edited localization is
   * absent from the current content — its localization fields all read
   * as added. Concept-level relations are not implied by this flag:
   * they diff in place whenever a before-side is available.
   */
  isNew: boolean;
  entries: ProposalFieldDiff[];
}

/** One editor change as carried in the proposal payload ([{op, uuid, data}]). */
export interface RawChange {
  op?: unknown;
  uuid?: unknown;
  data?: unknown;
}

/** Localization scalars the review diff covers (read off the wire, not form-managed). */
const SCALAR_FIELDS = [
  { field: 'entryStatus', key: GL.ENTRY_STATUS },
  { field: 'languageCode', key: GL.LANGUAGE_CODE },
] as const;

const DESIGNATION_SUBFIELDS = [
  'term',
  'normativeStatus',
  'type',
  'gender',
  'number',
  'partOfSpeech',
] as const;
const SOURCE_SUBFIELDS = ['type', 'status', 'source', 'clause', 'link', 'modification'] as const;
const RELATION_SUBFIELDS = ['type', 'source', 'id', 'target'] as const;

/** Identity of a projected form item — the canonical whole-item JSON (fixed key order from normalizeLocalization). */
function itemKey(item: unknown): string {
  return JSON.stringify(item);
}

/**
 * Occurrence-based index resolver: finds this item's position in `list`,
 * consuming matches so duplicate items resolve to successive indices.
 * Field names stay anchored to real list positions.
 */
function occurrenceIndex<T>(list: readonly T[], keyOf: (item: T) => string): (item: T) => number {
  const used = new Set<number>();
  return (item) => {
    const key = keyOf(item);
    for (let i = 0; i < list.length; i++) {
      if (!used.has(i) && keyOf(list[i]!) === key) {
        used.add(i);
        return i;
      }
    }
    return list.length;
  };
}

function renderDesignation(value: unknown): string {
  const d = value as DesignationForm;
  const bits: string[] = [];
  bits.push(d.term || '(no term)');
  if (d.normativeStatus) bits.push(`(${d.normativeStatus})`);
  if (d.type && d.type !== 'gl:Expression') bits.push(`[${d.type.replace(/^gl:/, '')}]`);
  // Managed grammar fields (gender/number/partOfSpeech), when any is set.
  const grammar = [d.gender, d.number, d.partOfSpeech].filter((part) => part !== '');
  if (grammar.length > 0) bits.push(grammar.join('·'));
  return bits.join(' ');
}

function renderContent(value: unknown): string {
  return (value as ContentForm).content;
}

function renderSource(value: unknown): string {
  const s = value as SourceForm;
  const bits: string[] = [];
  if (s.type) bits.push(`[${s.type}]`);
  if (s.status) bits.push(`(${s.status})`);
  let ref = s.source || '(no source)';
  if (s.clause) ref += `, ${s.clause}`;
  bits.push(ref);
  if (s.link) bits.push(s.link);
  if (s.modification) bits.push(`— ${s.modification}`);
  return bits.join(' ');
}

function renderRelation(value: unknown): string {
  const r = value as RelationForm;
  const bits: string[] = [r.type ? `[${r.type}]` : '[no type]'];
  const ref = [r.source, r.id].filter((part) => part !== '').join('·');
  if (ref !== '') bits.push(ref);
  if (r.target) bits.push(`→ ${r.target}`);
  return bits.join(' ');
}

function wireString(value: unknown): string {
  return value == null ? '' : String(value);
}

/** Per-sub-field changed entries for one structured-item edit pair. */
function subfieldChangedEntries(subfields: readonly string[]) {
  return (oldValueUn: unknown, newValueUn: unknown, fieldBase: string): ProposalFieldDiff[] => {
    const oldValue = oldValueUn as Record<string, string>;
    const newValue = newValueUn as Record<string, string>;
    const out: ProposalFieldDiff[] = [];
    for (const sub of subfields) {
      const before = oldValue[sub] ?? '';
      const after = newValue[sub] ?? '';
      if (diffText(before, after).hasChanges) {
        out.push({ field: `${fieldBase}.${sub}`, before, after, kind: 'changed' });
      }
    }
    return out;
  };
}

const designationChangedEntries = subfieldChangedEntries(DESIGNATION_SUBFIELDS);
const sourceChangedEntries = subfieldChangedEntries(SOURCE_SUBFIELDS);
const relationChangedEntries = subfieldChangedEntries(RELATION_SUBFIELDS);

/** The managed collections, projected to form items. */
interface CollectionSpec {
  label: string;
  before: unknown[];
  after: unknown[];
  render: (item: unknown) => string;
  changedEntries?: (oldValue: unknown, newValue: unknown, fieldBase: string) => ProposalFieldDiff[];
}

// ---------------------------------------------------------------------------
// Payload-side resolution: localization-shaped vs concept-doc-shaped data
// ---------------------------------------------------------------------------

/**
 * The localization a concept-doc payload actually edited: the first
 * `gl:localizedConcept` entry that differs from the current concept's
 * same-language member (insertion order); with no current concept, the
 * entry matching the supplied localization's language code; else the
 * first entry.
 */
function pickEditedLanguage(
  dataLocs: Record<string, JsonLdLocalizedConcept>,
  currentLocs: Record<string, JsonLdLocalizedConcept> | undefined,
  currentWire: JsonLdLocalizedConcept | null | undefined,
): string {
  const langs = Object.keys(dataLocs);
  for (const lang of langs) {
    if (currentLocs && !formsEqual(dataLocs[lang], currentLocs[lang])) return lang;
  }
  if (currentLocs == null && currentWire != null) {
    const code = currentWire[GL.LANGUAGE_CODE];
    const match = langs.find((lang) => dataLocs[lang]?.[GL.LANGUAGE_CODE] === code);
    if (match != null) return match;
  }
  return langs[0] ?? '';
}

export function diffProposalChange(
  change: RawChange,
  currentWire: JsonLdLocalizedConcept | null | undefined,
  currentConcept?: JsonLdConcept | null,
): ProposalChangeDiff {
  const op = wireString(change?.op);
  const uuid = wireString(change?.uuid).trim();
  const data = change?.data ?? null;
  const dataIsConcept = isConceptDoc(data);

  // Same projection the editor edits (concept-form.ts) on both sides.
  let beforeWire: JsonLdLocalizedConcept | null;
  let afterWire: JsonLdLocalizedConcept | null;
  let isNew: boolean;
  // undefined = this payload shape carries no relation edits — skip the collection.
  let relationsBefore: JsonLdRelated[] | null | undefined;
  let relationsAfter: JsonLdRelated[] | null | undefined;

  if (dataIsConcept) {
    const doc = data as JsonLdConcept;
    const dataLocs = doc[GL.LOCALIZED_CONCEPT] ?? {};
    const currentLocs = currentConcept?.[GL.LOCALIZED_CONCEPT];
    const lang = pickEditedLanguage(dataLocs, currentLocs, currentWire);
    afterWire = dataLocs[lang] ?? null;
    beforeWire = currentLocs?.[lang] ?? null;
    if (beforeWire == null && currentWire != null && currentWire[GL.LANGUAGE_CODE] === (afterWire?.[GL.LANGUAGE_CODE] ?? lang)) {
      // Caller supplied only the localization — it is the before-side when it matches the language.
      beforeWire = currentWire;
    }
    isNew = op === 'add' || beforeWire == null;
    relationsAfter = doc[GL.RELATED] ?? [];
    relationsBefore =
      currentConcept != null
        ? op === 'add'
          ? [] // a new concept — its relations read as added even against a current doc
          : currentConcept[GL.RELATED] ?? []
        : isNew
          ? []
          : undefined;
  } else {
    afterWire = (data ?? null) as JsonLdLocalizedConcept | null;
    beforeWire = currentWire ?? null;
    isNew = op === 'add' || currentWire == null;
    // Localization-shaped payloads structurally cannot carry relation edits.
    relationsBefore = undefined;
    relationsAfter = undefined;
  }
  // "New" reads as added: the before-side is empty, so every managed
  // field diffs against nothing.
  if (isNew) beforeWire = null;

  const beforeForm = normalizeLocalization(beforeWire);
  const afterForm = normalizeLocalization(afterWire);

  const entries: ProposalFieldDiff[] = [];

  // Scalar localization fields.
  for (const { field, key } of SCALAR_FIELDS) {
    const before = wireString(beforeWire?.[key]);
    const after = wireString(afterWire?.[key]);
    if (!diffText(before, after).hasChanges) continue;
    entries.push({
      field,
      before,
      after,
      kind: before === '' ? 'added' : after === '' ? 'removed' : 'changed',
    });
  }

  const collections: CollectionSpec[] = [
    {
      label: 'designations',
      before: beforeForm.designations,
      after: afterForm.designations,
      render: renderDesignation,
      changedEntries: designationChangedEntries,
    },
    {
      label: 'definitions',
      before: beforeForm.definitions,
      after: afterForm.definitions,
      render: renderContent,
    },
    {
      label: 'notes',
      before: beforeForm.notes,
      after: afterForm.notes,
      render: renderContent,
    },
    {
      label: 'examples',
      before: beforeForm.examples,
      after: afterForm.examples,
      render: renderContent,
    },
    {
      label: 'sources',
      before: beforeForm.sources,
      after: afterForm.sources,
      render: renderSource,
      changedEntries: sourceChangedEntries,
    },
  ];
  // undefined relationsBefore = no knowable before-side for gl:related
  // (localization-shaped payload, or a concept-doc payload without a
  // current concept) — the collection is honestly skipped.
  if (relationsBefore !== undefined) {
    collections.push({
      label: 'relations',
      before: relationForms(relationsBefore),
      after: relationForms(relationsAfter),
      render: renderRelation,
      changedEntries: relationChangedEntries,
    });
  }

  for (const coll of collections) {
    const listDiff = diffList(coll.before, coll.after, { identityKey: itemKey });
    const oldIndexOf = occurrenceIndex(coll.before, itemKey);
    const newIndexOf = occurrenceIndex(coll.after, itemKey);
    for (const addedItem of listDiff.added) {
      const item = addedItem.value as ContentForm;
      entries.push({
        field: `${coll.label}[${newIndexOf(item)}]`,
        before: '',
        after: coll.render(item),
        kind: 'added',
      });
    }
    for (const removedItem of listDiff.removed) {
      const item = removedItem.value as ContentForm;
      entries.push({
        field: `${coll.label}[${oldIndexOf(item)}]`,
        before: coll.render(item),
        after: '',
        kind: 'removed',
      });
    }
    for (const changedPair of listDiff.changed) {
      const oldValue = changedPair.oldValue as ContentForm;
      const newValue = changedPair.newValue as ContentForm;
      const fieldBase = `${coll.label}[${oldIndexOf(oldValue)}]`;
      if (coll.changedEntries) {
        entries.push(...coll.changedEntries(oldValue, newValue, fieldBase));
      } else {
        entries.push({
          field: fieldBase,
          before: coll.render(oldValue),
          after: coll.render(newValue),
          kind: 'changed',
        });
      }
    }
  }

  return { op, uuid, isNew, entries };
}
