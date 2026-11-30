/**
 * Editor collections + batch operations (#47 slice 5) — PURE, no Vue, no network.
 *
 * A collection is a named, ordered set of concept refs ({uuid, register})
 * with a display label and an optional filter expression. Collections are
 * a LOCAL WORKSPACE, not register data: they never touch `/data/**` and
 * are persisted client-side ONLY — in localStorage, under a key derived
 * from BASE_URL (the same derivation the adapters use for the static data
 * root, minus the host) so co-deployments on one origin do not share
 * workspaces. Clearing browser storage clears collections; nothing on the
 * server knows about them.
 *
 * What a batch IS: `batchChanges` turns a collection (scoped to one
 * register — a proposal targets exactly one register) plus one transform
 * into proposal changes [{op: "update", uuid, data}], one change per
 * touched concept. Each `data` is built through the SAME preservation
 * contract as concept-form.ts: the concept's localization goes through
 * `normalizeLocalization` → the transform edits the managed view →
 * `applyLocalization` re-emits the localization from the ORIGINAL wire
 * object, so every unmanaged field (`gl:dates`, `gl:references`,
 * `gl:source`, per-entry siblings like `gl:grammarInfo`, review fields)
 * survives untouched by construction. Batch output is a proposal DRAFT —
 * never a direct write.
 *
 * Filter grammar (the security boundary): a single predicate
 * `field <op> value` with op ∈ {==, !=, startsWith}, parsed with plain
 * string handling — no eval, no Function constructor, no expression
 * language. Fields resolve to dotted paths over the concept's gl:-
 * prefixed JSON-LD wire doc; a small set of friendly aliases covers the
 * fields users actually filter on (entryStatus, term, …), and any
 * literal wire path (`gl:localizedConcept.eng.gl:entryStatus`,
 * numeric array indices) works as a fallback. Values are strings,
 * compared against the field's string view (missing → '').
 */

import { GL } from '../../adapters/wire-keys';
import type {
  JsonLdConcept,
  JsonLdLocalizedConcept,
} from '../../adapters/jsonld-types';
import {
  applyLocalization,
  applyRelations,
  isConceptDoc,
  normalizeLocalization,
  normalizeRelations,
} from './concept-form';
import type { RelationForm } from './concept-form';
import type { ProposalChange } from './proposals-api';

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/** One concept in a collection — uuid within a register. */
export interface ConceptRef {
  uuid: string;
  register: string;
}

export interface Collection {
  /** Route name (/collections/:name): trimmed, non-empty, no '/'. Unique. */
  name: string;
  /** Display label; may be empty (the name is shown instead). */
  label: string;
  /** Ordered concept refs; duplicates (register + uuid) are rejected. */
  refs: ConceptRef[];
  /** Optional filter expression narrowing the batch (see evaluateFilter). */
  filter?: string;
}

/** Route-safe collection names: names double as /collections/:name segments. */
export function normalizeCollectionName(name: string): string {
  const trimmed = String(name ?? '').trim();
  if (trimmed === '') {
    throw new Error('collection name must not be empty');
  }
  if (trimmed.includes('/')) {
    throw new Error(
      `collection name "${trimmed}" must not contain "/" — it is used as the /collections/:name route segment`,
    );
  }
  return trimmed;
}

function requireCollection(collections: readonly Collection[], name: string): Collection {
  const found = collections.find((c) => c.name === name);
  if (!found) throw new Error(`no collection named "${name}"`);
  return found;
}

function asRef(ref: ConceptRef): ConceptRef {
  const uuid = String(ref?.uuid ?? '').trim();
  const register = String(ref?.register ?? '').trim();
  if (uuid === '' || register === '') {
    throw new Error(`concept ref needs a non-empty uuid and register (got uuid="${uuid}", register="${register}")`);
  }
  return { uuid, register };
}

export function conceptRefKey(ref: ConceptRef): string {
  return `${ref.register}/${ref.uuid}`;
}

/** Create a collection; throws on duplicate or invalid names. */
export function createCollection(
  collections: readonly Collection[],
  name: string,
  opts?: { label?: string; filter?: string },
): Collection[] {
  const normalized = normalizeCollectionName(name);
  if (collections.some((c) => c.name === normalized)) {
    throw new Error(`a collection named "${normalized}" already exists`);
  }
  return [
    ...collections,
    {
      name: normalized,
      label: String(opts?.label ?? '').trim(),
      refs: [],
      filter: opts?.filter,
    },
  ];
}

/** Rename a collection (refs, label, filter carried over). */
export function renameCollection(collections: readonly Collection[], oldName: string, newName: string): Collection[] {
  requireCollection(collections, oldName);
  const normalized = normalizeCollectionName(newName);
  if (normalized !== oldName && collections.some((c) => c.name === normalized)) {
    throw new Error(`a collection named "${normalized}" already exists`);
  }
  return collections.map((c) => (c.name === oldName ? { ...c, name: normalized } : c));
}

export function deleteCollection(collections: readonly Collection[], name: string): Collection[] {
  requireCollection(collections, name);
  return collections.filter((c) => c.name !== name);
}

/** Append a ref; duplicates (register + uuid) keep the existing position. */
export function addConceptRef(collections: readonly Collection[], name: string, ref: ConceptRef): Collection[] {
  requireCollection(collections, name);
  const clean = asRef(ref);
  const target = requireCollection(collections, name);
  if (target.refs.some((r) => r.uuid === clean.uuid && r.register === clean.register)) {
    return [...collections];
  }
  return collections.map((c) => (c.name === name ? { ...c, refs: [...c.refs, clean] } : c));
}

export function removeConceptRef(collections: readonly Collection[], name: string, ref: ConceptRef): Collection[] {
  requireCollection(collections, name);
  const clean = asRef(ref);
  return collections.map((c) =>
    c.name === name
      ? { ...c, refs: c.refs.filter((r) => !(r.uuid === clean.uuid && r.register === clean.register)) }
      : c,
  );
}

export function setCollectionFilter(collections: readonly Collection[], name: string, filter: string | undefined): Collection[] {
  requireCollection(collections, name);
  const trimmed = String(filter ?? '').trim();
  return collections.map((c) => (c.name === name ? { ...c, filter: trimmed === '' ? undefined : trimmed } : c));
}

// ---------------------------------------------------------------------------
// localStorage persistence — collections are a local workspace only
// ---------------------------------------------------------------------------

const STORAGE_KEY_PREFIX = 'gcb:collections:v1';

/**
 * Storage key derived from BASE_URL (the adapter derivation, minus the
 * host) — never a hardcoded hostname. Different deployments served from
 * one origin get separate workspaces.
 */
export function collectionsStorageKey(base?: string): string {
  return `${STORAGE_KEY_PREFIX}:${base ?? import.meta.env.BASE_URL}`;
}

function coerceConceptRef(value: unknown): ConceptRef | null {
  if (value == null || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const uuid = String(row.uuid ?? '').trim();
  const register = String(row.register ?? '').trim();
  if (uuid === '' || register === '') return null;
  return { uuid, register };
}

function coerceCollection(row: unknown): Collection | null {
  if (row == null || typeof row !== 'object') return null;
  const rec = row as Record<string, unknown>;
  let name: string;
  try {
    name = normalizeCollectionName(String(rec.name ?? ''));
  } catch {
    return null;
  }
  const refs = Array.isArray(rec.refs) ? rec.refs.map(coerceConceptRef).filter((r): r is ConceptRef => r != null) : [];
  const label = String(rec.label ?? '');
  const filter = typeof rec.filter === 'string' && rec.filter.trim() !== '' ? rec.filter.trim() : undefined;
  return { name, label, refs, filter };
}

/**
 * Read collections from localStorage. Missing key → []. Rows that do not
 * validate (bad name, malformed refs) are dropped; duplicate names keep
 * the first occurrence. A corrupt top-level payload THROWS — silently
 * returning [] would destroy the user's workspace without a word.
 */
export function loadCollections(base?: string): Collection[] {
  const key = collectionsStorageKey(base);
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch (e) {
    throw new Error(`cannot read saved collections (localStorage key ${key}): ${(e as Error).message}`);
  }
  if (raw == null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(
      `saved collections are corrupt (localStorage key ${key}): ${(e as Error).message} — fix or clear the key to recover`,
    );
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`saved collections are corrupt (localStorage key ${key}): expected a JSON array`);
  }
  const out: Collection[] = [];
  const seen = new Set<string>();
  for (const row of parsed) {
    const collection = coerceCollection(row);
    if (!collection || seen.has(collection.name)) continue;
    seen.add(collection.name);
    out.push(collection);
  }
  return out;
}

export function saveCollections(collections: readonly Collection[], base?: string): void {
  const key = collectionsStorageKey(base);
  try {
    localStorage.setItem(key, JSON.stringify(collections));
  } catch (e) {
    throw new Error(`cannot save collections (localStorage key ${key}): ${(e as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// Filter grammar — plain string parsing, no eval / Function constructor
// ---------------------------------------------------------------------------

export type FilterOperator = '==' | '!=' | 'startsWith';

export interface ParsedFilter {
  field: string;
  op: FilterOperator;
  value: string;
}

/**
 * Parse `field <op> value`. Plain string handling only: one predicate,
 * first operator occurrence wins, the value runs to end of line (quoted
 * values keep inner spaces). Limitations by design: no AND/OR, no
 * parentheses, a literal '==' / 'startsWith' inside a value is not
 * supported. Invalid input throws with the grammar in the message.
 */
export function parseFilterExpression(expr: string): ParsedFilter {
  const trimmed = String(expr ?? '').trim();
  if (trimmed === '') {
    throw new Error('filter expression is empty — grammar: field <op> value with op one of ==, !=, startsWith');
  }
  let opIndex = -1;
  let op: FilterOperator | '' = '';
  for (const candidate of ['==', '!='] as const) {
    const idx = trimmed.indexOf(candidate);
    if (idx !== -1 && (opIndex === -1 || idx < opIndex)) {
      opIndex = idx;
      op = candidate;
    }
  }
  if (opIndex === -1) {
    const idx = trimmed.indexOf('startsWith');
    if (idx !== -1) {
      opIndex = idx;
      op = 'startsWith';
    }
  }
  if (opIndex === -1 || op === '') {
    throw new Error(`filter expression "${trimmed}" has no operator — grammar: field <op> value with op one of ==, !=, startsWith`);
  }
  const field = trimmed.slice(0, opIndex).trim();
  let value = trimmed.slice(opIndex + op.length).trim();
  if (field === '') {
    throw new Error(`filter expression "${trimmed}" has an empty field — grammar: field <op> value`);
  }
  if (value === '') {
    throw new Error(`filter expression "${trimmed}" has an empty value — grammar: field <op> value`);
  }
  const quoted =
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2);
  if (quoted) value = value.slice(1, -1);
  return { field, op, value };
}

export interface FilterOptions {
  /** Localization the friendly aliases read from. Default 'eng' (the editor's source language). */
  lang?: string;
}

/** A field's resolution: primary dotted path, with an optional fallback when the primary reads blank. */
interface FieldResolution {
  segments: string[];
  fallbackSegments?: string[];
}

/**
 * Friendly field aliases → dotted paths from the concept doc root.
 * Localization aliases read the `lang` localization (default eng — the
 * editor's source language). `term` is the primary (first) designation
 * term of that localization, falling back to the concept-level
 * `gl:term` some datasets carry.
 */
function filterFieldResolution(field: string, lang: string): FieldResolution | null {
  switch (field) {
    case 'identifier':
      return { segments: [GL.IDENTIFIER] };
    case 'term':
      return {
        segments: [GL.LOCALIZED_CONCEPT, lang, GL.DESIGNATION, '0', GL.TERM],
        fallbackSegments: [GL.TERM],
      };
    case 'type':
      return { segments: [GL.TYPE] };
    case 'entryStatus':
      return { segments: [GL.LOCALIZED_CONCEPT, lang, GL.ENTRY_STATUS] };
    case 'languageCode':
      return { segments: [GL.LOCALIZED_CONCEPT, lang, GL.LANGUAGE_CODE] };
    case 'classification':
      return { segments: [GL.LOCALIZED_CONCEPT, lang, GL.CLASSIFICATION] };
    case 'domain':
      return { segments: [GL.LOCALIZED_CONCEPT, lang, GL.DOMAIN] };
    case 'reviewStatus':
      return { segments: [GL.LOCALIZED_CONCEPT, lang, GL.REVIEW_STATUS] };
    default:
      return null;
  }
}

function resolvePath(doc: unknown, segments: string[]): unknown {
  let current: unknown = doc;
  for (const segment of segments) {
    if (current == null) return undefined;
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0) return undefined;
      current = current[index];
    } else if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

/**
 * Evaluate one filter predicate against a concept wire doc. Missing
 * fields read as '' (so `entryStatus == retired` never matches a
 * concept without an entryStatus, while `!=` does). Values compare as
 * strings; objects/arrays compare via their JSON form.
 */
export function evaluateFilter(
  conceptWire: JsonLdConcept | null | undefined,
  expr: string,
  opts?: FilterOptions,
): boolean {
  const { field, op, value } = parseFilterExpression(expr);
  const lang = opts?.lang ?? 'eng';
  const resolution = filterFieldResolution(field, lang);
  const segments = resolution?.segments ?? field.split('.').filter((s) => s !== '');
  if (segments.length === 0) {
    throw new Error(`filter field "${field}" resolves to no path — grammar: field <op> value`);
  }
  let raw = resolvePath(conceptWire, segments);
  if (resolution?.fallbackSegments && (raw == null || raw === '')) {
    raw = resolvePath(conceptWire, resolution.fallbackSegments);
  }
  const coerced =
    raw == null ? '' : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
  if (op === '==') return coerced === value;
  if (op === '!=') return coerced !== value;
  return coerced.startsWith(value);
}

// ---------------------------------------------------------------------------
// Batch transforms
// ---------------------------------------------------------------------------

/**
 * Editor-managed scalar fields setField may touch — the same scalars the
 * proposal review diff (proposal-diff.ts) covers. The managed collections
 * are edited through their dedicated transforms (addNote), not setField.
 */
export const BATCH_FIELD_PATHS = ['entryStatus', 'languageCode'] as const;
export type BatchFieldPath = (typeof BATCH_FIELD_PATHS)[number];

const BATCH_FIELD_WIRE_KEYS: Record<BatchFieldPath, string> = {
  entryStatus: GL.ENTRY_STATUS,
  languageCode: GL.LANGUAGE_CODE,
};

export type BatchTransform =
  | { kind: 'setEntryStatus'; value: string }
  | { kind: 'addNote'; content: string }
  | { kind: 'setField'; path: BatchFieldPath | string; value: string }
  | { kind: 'setSourceStatus'; value: string }
  | { kind: 'setRelationType'; value: string };

/** Human summary of one transform — used in proposal titles ("<collection> batch: <summary>"). */
export function transformSummary(transform: BatchTransform): string {
  switch (transform.kind) {
    case 'setEntryStatus':
      return `set entryStatus = ${transform.value}`;
    case 'addNote':
      return 'add note';
    case 'setField':
      return `set ${transform.path} = ${transform.value}`;
    case 'setSourceStatus':
      return `set sourceStatus = ${transform.value}`;
    case 'setRelationType':
      return `set relationType = ${transform.value}`;
  }
}

function wireKeyForFieldPath(path: string): string {
  if ((BATCH_FIELD_PATHS as readonly string[]).includes(path)) {
    return BATCH_FIELD_WIRE_KEYS[path as BatchFieldPath];
  }
  throw new Error(
    `setField path "${path}" is not editor-managed — allowed paths: ${BATCH_FIELD_PATHS.join(', ')} (notes go through addNote)`,
  );
}

function validateTransform(transform: BatchTransform): void {
  switch (transform.kind) {
    case 'setEntryStatus':
      if (String(transform.value ?? '').trim() === '') {
        throw new Error('setEntryStatus requires a non-empty value');
      }
      return;
    case 'addNote':
      if (String(transform.content ?? '').trim() === '') {
        throw new Error('addNote requires non-empty content');
      }
      return;
    case 'setField':
      wireKeyForFieldPath(String(transform.path ?? ''));
      if (String(transform.value ?? '').trim() === '') {
        throw new Error('setField requires a non-empty value');
      }
      return;
    case 'setSourceStatus':
      if (String(transform.value ?? '').trim() === '') {
        throw new Error('setSourceStatus requires a non-empty value');
      }
      return;
    case 'setRelationType':
      if (String(transform.value ?? '').trim() === '') {
        throw new Error('setRelationType requires a non-empty value');
      }
      return;
  }
}

/**
 * Apply one transform to a localization through the preservation
 * contract: normalize → edit the managed view → applyLocalization from
 * the ORIGINAL wire object. Scalars are set on the preserved copy (the
 * form model does not manage them), so unmanaged fields survive either way.
 */
function applyTransformToLocalization(
  loc: JsonLdLocalizedConcept,
  transform: BatchTransform,
): JsonLdLocalizedConcept {
  if (transform.kind === 'addNote') {
    const form = normalizeLocalization(loc);
    form.notes.push({ content: transform.content });
    return applyLocalization(loc, form);
  }
  if (transform.kind === 'setSourceStatus') {
    const form = normalizeLocalization(loc);
    for (const source of form.sources) source.status = transform.value;
    return applyLocalization(loc, form);
  }
  if (transform.kind === 'setEntryStatus') {
    const data: Record<string, unknown> = { ...applyLocalization(loc, normalizeLocalization(loc)) };
    data[GL.ENTRY_STATUS] = transform.value;
    return data as JsonLdLocalizedConcept;
  }
  if (transform.kind !== 'setField') {
    // setRelationType is concept-level — applyTransform routes it there
    // before this function is ever reached.
    throw new Error(`transform ${transform.kind} does not apply at the localization level`);
  }
  const key = wireKeyForFieldPath(String(transform.path));
  const data: Record<string, unknown> = { ...applyLocalization(loc, normalizeLocalization(loc)) };
  data[key] = transform.value;
  return data as JsonLdLocalizedConcept;
}

/**
 * Apply one transform to a whole concept doc. `gl:related` lives on the
 * CONCEPT, not on a localization, so setRelationType rides the
 * relations contract (normalizeRelations → edit → applyRelations) and
 * its change payload is the WHOLE concept doc — the same shape
 * translate.ts escalates to for relation edits. Everything else is
 * localization-scoped.
 */
function applyTransform(
  doc: JsonLdConcept,
  lang: string,
  transform: BatchTransform,
): JsonLdConcept | JsonLdLocalizedConcept {
  if (transform.kind === 'setRelationType') {
    const forms = normalizeRelations(doc);
    for (const relation of forms) relation.type = transform.value;
    return applyRelations(doc, forms);
  }
  return applyTransformToLocalization(doc[GL.LOCALIZED_CONCEPT]![lang]!, transform);
}

// ---------------------------------------------------------------------------
// batchChanges
// ---------------------------------------------------------------------------

export interface BatchOptions {
  /**
   * Wire concept docs for the collection's refs — keyed map
   * (conceptRefKey: "<register>/<uuid>") or a lookup callback. The
   * module is pure: fetching is the caller's (view's) job.
   */
  docs: ReadonlyMap<string, JsonLdConcept> | ((ref: ConceptRef) => JsonLdConcept | null | undefined);
  /** Localization transforms apply to. Default 'eng' (the editor's source language). */
  lang?: string;
  /** Scope the batch to one register (a proposal targets exactly one). Default: all refs. */
  register?: string;
}

export interface BatchSkipped {
  uuid: string;
  register: string;
  reason: string;
}

export interface BatchResult {
  /** One {op: "update", uuid, data} per touched concept — POSTable as-is. */
  changes: ProposalChange[];
  /** Refs not touched, with the honest reason (no doc / filtered out / no localization / nothing to transform). */
  skipped: BatchSkipped[];
  /** Transform summary, e.g. "set entryStatus = retired". */
  summary: string;
}

function lookupDoc(docs: BatchOptions['docs'], ref: ConceptRef): JsonLdConcept | null | undefined {
  if (typeof docs === 'function') return docs(ref);
  return docs.get(conceptRefKey(ref));
}

/**
 * Build batch proposal changes across a collection. Refs without a doc,
 * excluded by the collection's filter, or lacking the fields a
 * transform needs are reported in `skipped` — never silently dropped.
 * Change payloads are localization-shaped for the localization-scoped
 * transforms and whole-concept-doc-shaped for setRelationType
 * (gl:related is concept-level). Input docs are never mutated.
 */
export function batchChanges(collection: Collection, transform: BatchTransform, opts: BatchOptions): BatchResult {
  validateTransform(transform);
  const lang = opts.lang ?? 'eng';
  const refs = opts.register ? collection.refs.filter((r) => r.register === opts.register) : collection.refs;
  const changes: ProposalChange[] = [];
  const skipped: BatchSkipped[] = [];
  for (const ref of refs) {
    const doc = lookupDoc(opts.docs, ref);
    if (doc == null) {
      skipped.push({ uuid: ref.uuid, register: ref.register, reason: 'concept doc not provided' });
      continue;
    }
    if (collection.filter && !evaluateFilter(doc, collection.filter, { lang })) {
      skipped.push({ uuid: ref.uuid, register: ref.register, reason: `excluded by filter (${collection.filter})` });
      continue;
    }
    if (transform.kind === 'setRelationType') {
      // gl:related is concept-level — no localization involvement.
      if (normalizeRelations(doc).length === 0) {
        skipped.push({ uuid: ref.uuid, register: ref.register, reason: 'no relations to set the type on' });
        continue;
      }
    } else {
      const loc = doc[GL.LOCALIZED_CONCEPT]?.[lang];
      if (loc == null) {
        skipped.push({ uuid: ref.uuid, register: ref.register, reason: `no ${lang} localization` });
        continue;
      }
      if (transform.kind === 'setSourceStatus' && normalizeLocalization(loc).sources.length === 0) {
        skipped.push({ uuid: ref.uuid, register: ref.register, reason: 'no sources to set the status on' });
        continue;
      }
    }
    changes.push({ op: 'update', uuid: ref.uuid, data: applyTransform(doc, lang, transform) });
  }
  return { changes, skipped, summary: transformSummary(transform) };
}

// ---------------------------------------------------------------------------
// summarizeChanges
// ---------------------------------------------------------------------------

export interface ChangeFieldCount {
  field: string;
  count: number;
}

export interface ChangeSummary {
  /** Number of changes (one per touched concept). */
  total: number;
  /** Distinct concepts touched. */
  concepts: number;
  /** Per-field counts, sorted by count desc then field name. */
  perField: ChangeFieldCount[];
}

export interface SummarizeOptions {
  /**
   * Before-state wire docs keyed by uuid (concept or localization docs)
   * for TRUE per-field deltas. Without it, counts report the fields each
   * payload carries non-empty — an upper bound, since the preservation
   * contract rides untouched fields along. Concept-level relations
   * (gl:related) delta only when BOTH sides are concept docs; a
   * localization-shaped before-side leaves the relation before-state
   * unknown, so the field is honestly skipped rather than guessed.
   */
  before?: ReadonlyMap<string, JsonLdConcept | JsonLdLocalizedConcept | null | undefined>;
  lang?: string;
}

const SUMMARY_COLLECTIONS = ['designations', 'definitions', 'notes', 'examples', 'sources'] as const;
const SUMMARY_SCALARS = [
  { field: 'entryStatus', key: GL.ENTRY_STATUS },
  { field: 'languageCode', key: GL.LANGUAGE_CODE },
] as const;

/** Localization-level view of a change's data (concept docs unwrap to their [lang] member). */
function asLocalization(
  doc: JsonLdConcept | JsonLdLocalizedConcept | null | undefined,
  lang: string,
): JsonLdLocalizedConcept | null {
  if (doc == null || typeof doc !== 'object') return null;
  const maybeConcept = doc as JsonLdConcept;
  const localized = maybeConcept[GL.LOCALIZED_CONCEPT];
  if (localized != null && typeof localized === 'object') return localized[lang] ?? null;
  return doc as JsonLdLocalizedConcept;
}

/** Managed-view fields where before differs from after (empty before = everything set). */
function changedManagedFields(
  before: JsonLdLocalizedConcept | null,
  after: JsonLdLocalizedConcept | null,
): string[] {
  const beforeForm = normalizeLocalization(before);
  const afterForm = normalizeLocalization(after);
  const out: string[] = [];
  for (const field of SUMMARY_COLLECTIONS) {
    if (JSON.stringify(beforeForm[field]) !== JSON.stringify(afterForm[field])) out.push(field);
  }
  for (const { field, key } of SUMMARY_SCALARS) {
    if (String(before?.[key] ?? '') !== String(after?.[key] ?? '')) out.push(field);
  }
  return out;
}

/** Fields carried non-empty by a payload alone (the no-before-state fallback). */
function carriedFields(loc: JsonLdLocalizedConcept | null): string[] {
  const form = normalizeLocalization(loc);
  const out: string[] = [];
  for (const field of SUMMARY_COLLECTIONS) {
    if (form[field].length > 0) out.push(field);
  }
  for (const { field, key } of SUMMARY_SCALARS) {
    if (String(loc?.[key] ?? '') !== '') out.push(field);
  }
  return out;
}

/**
 * Concept-level relation delta between a change and its before-side.
 * Both sides must be concept docs for a true comparison; an explicit
 * null before (a brand-new doc) counts its relations as set; a
 * localization-shaped before-side carries no relation state, so the
 * field is skipped. Without any before-side at all this reports the
 * upper bound (relations the payload carries non-empty).
 */
function relationsDelta(
  afterData: unknown,
  beforeDoc: JsonLdConcept | JsonLdLocalizedConcept | null | undefined,
  hasBefore: boolean,
): boolean {
  if (!isConceptDoc(afterData)) return false;
  const afterRelations: RelationForm[] = normalizeRelations(afterData);
  if (!hasBefore) return afterRelations.length > 0;
  if (beforeDoc == null) return afterRelations.length > 0;
  if (!isConceptDoc(beforeDoc)) return false;
  return JSON.stringify(normalizeRelations(beforeDoc)) !== JSON.stringify(afterRelations);
}

/**
 * Per-field counts across a batch's changes, for the confirmation
 * panel. With `before` docs the counts are true deltas (fields that
 * actually change); without, they are the documented upper bound.
 * Changes whose data is not a recognizable concept/localization doc are
 * counted under "unrecognized payload" — nothing silently vanishes.
 */
export function summarizeChanges(changes: readonly ProposalChange[], opts?: SummarizeOptions): ChangeSummary {
  const lang = opts?.lang ?? 'eng';
  const counts = new Map<string, number>();
  const bump = (field: string): void => {
    counts.set(field, (counts.get(field) ?? 0) + 1);
  };
  const uuids = new Set<string>();
  for (const change of changes) {
    uuids.add(change.uuid);
    const after = asLocalization(change.data as JsonLdConcept | JsonLdLocalizedConcept | null, lang);
    if (after == null) {
      bump('unrecognized payload');
      continue;
    }
    let fields: string[];
    if (opts?.before && opts.before.has(change.uuid)) {
      const before = asLocalization(opts.before.get(change.uuid), lang);
      fields = changedManagedFields(before, after);
    } else {
      fields = carriedFields(after);
    }
    for (const field of fields) bump(field);
    if (relationsDelta(change.data, opts?.before?.get(change.uuid), Boolean(opts?.before?.has(change.uuid)))) {
      bump('relations');
    }
  }
  const perField = [...counts.entries()]
    .map(([field, count]) => ({ field, count }))
    .sort((a, b) => b.count - a.count || a.field.localeCompare(b.field));
  return { total: changes.length, concepts: uuids.size, perField };
}
