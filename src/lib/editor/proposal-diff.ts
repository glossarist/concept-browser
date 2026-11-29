/**
 * Proposal review diff (#47 slice 3) — PURE, no Vue, no network.
 *
 * Given one proposal change ({op, uuid, data}) and the CURRENT wire
 * localization served from the SPA's static data
 * (`/data/{register}/concepts/{uuid}.json` → the gl:-prefixed eng entry
 * of `gl:localizedConcept`), produces a normalized field-level review
 * diff: `{field, before, after, kind}` entries covering the four
 * form-managed collections (designations, definitions, notes, examples)
 * and the localization scalar fields (entryStatus, languageCode).
 *
 * Projection: BOTH sides go through `concept-form.ts`
 * `normalizeLocalization` first, so the diff operates on the SAME
 * managed view the editor edits (slice 2a). Unmanaged wire fields
 * (`gl:dates`, `gl:references`, per-entry siblings like
 * `gl:grammarInfo`, review fields) are invisible to the projection and
 * therefore never appear as diff entries — in particular never as
 * deletions. The known limit: if a payload DROPS an unmanaged field,
 * this managed-view diff cannot see the loss either (the preservation
 * contract in applyLocalization is what prevents that in practice).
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
import type { JsonLdLocalizedConcept } from '../../adapters/jsonld-types';
import { normalizeLocalization, type ContentForm, type DesignationForm } from './concept-form';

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
  /** True when the op is 'add' or the current localization is absent — everything reads as added. */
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

const DESIGNATION_SUBFIELDS = ['term', 'normativeStatus', 'type'] as const;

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
  return bits.join(' ');
}

function renderContent(value: unknown): string {
  return (value as ContentForm).content;
}

function wireString(value: unknown): string {
  return value == null ? '' : String(value);
}

/** Per-sub-field changed entries for one designation edit pair. */
function designationChangedEntries(oldValueUn: unknown, newValueUn: unknown, fieldBase: string): ProposalFieldDiff[] {
  const oldValue = oldValueUn as DesignationForm;
  const newValue = newValueUn as DesignationForm;
  const out: ProposalFieldDiff[] = [];
  for (const sub of DESIGNATION_SUBFIELDS) {
    const before = oldValue[sub];
    const after = newValue[sub];
    if (diffText(before, after).hasChanges) {
      out.push({ field: `${fieldBase}.${sub}`, before, after, kind: 'changed' });
    }
  }
  return out;
}

/** The four managed collections, projected to form items. */
interface CollectionSpec {
  label: string;
  before: unknown[];
  after: unknown[];
  render: (item: unknown) => string;
  changedEntries?: (oldValue: unknown, newValue: unknown, fieldBase: string) => ProposalFieldDiff[];
}

export function diffProposalChange(change: RawChange, currentWire: JsonLdLocalizedConcept | null | undefined): ProposalChangeDiff {
  const op = wireString(change?.op);
  const uuid = wireString(change?.uuid).trim();
  const data = (change?.data ?? null) as JsonLdLocalizedConcept | null;
  const isNew = op === 'add' || currentWire == null;
  const beforeWire = isNew ? null : currentWire;

  // Same projection the editor edits (concept-form.ts) on both sides.
  const beforeForm = normalizeLocalization(beforeWire);
  const afterForm = normalizeLocalization(data);

  const entries: ProposalFieldDiff[] = [];

  // Scalar localization fields.
  for (const { field, key } of SCALAR_FIELDS) {
    const before = wireString(beforeWire?.[key]);
    const after = wireString(data?.[key]);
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
  ];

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
