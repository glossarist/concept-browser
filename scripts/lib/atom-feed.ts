/**
 * atom-feed.ts — per-register Atom 1.0 change feed (issue #340).
 *
 * Translators, editors and agents need to know when a vocabulary changes.
 * The build already records edition lineage (site-config `datasetGroups`
 * kind `lineage`) and each register's manifest; this module serializes that
 * as `data/{register}/feed.xml` — the one "watch this vocabulary" surface
 * every aggregator already understands.
 *
 * Rules:
 *   - Pure function over plain data: `buildAtomFeed(input)` returns the XML
 *     string; the caller supplies every URL and timestamp.
 *   - Every `atom:id` is a URI, derived from the deployment's configured
 *     `uriBase` (never a hardcoded hostname — CLAUDE.md).
 *   - No lineage data → a single honest entry for the current edition.
 *     Earlier editions are never invented.
 */

export const ATOM_XMLNS = 'http://www.w3.org/2005/Atom';
export const ATOM_MEDIA_TYPE = 'application/atom+xml';

/** Atom 1.0 enclosure (RFC 4287 §4.2.3 `rel="enclosure"`). */
export interface AtomEnclosure {
  /** Absolute URL of the bulk distribution. */
  href: string;
  /** MIME type of the distribution. */
  type: string;
  /** Byte length, when the manifest recorded one. */
  length?: number;
}

export interface AtomEntry {
  /** Stable URI identity of this entry (the edition's dataset IRI). */
  id: string;
  title: string;
  /** RFC 3339 timestamp — last time this edition changed. */
  updated: string;
  /** Absolute URL of the edition's dataset page. */
  link: string;
  summary?: string;
  enclosures?: AtomEnclosure[];
}

export interface AtomFeedInput {
  /** URI identity of the feed document itself. */
  id: string;
  title: string;
  subtitle?: string;
  /** RFC 3339 timestamp — the build time this feed was produced. */
  updated: string;
  /** Absolute URL where this feed is served (`rel="self"`). */
  selfUrl: string;
  /** Absolute URL of the register's dataset page (`rel="alternate"`). */
  alternateUrl: string;
  /** Feed author (the register's owner). */
  author?: string;
  entries: AtomEntry[];
}

/** Media type for a bulk-export format id (as used in `manifest.bulkFormats`). */
export const BULK_FORMAT_MEDIA_TYPES: Record<string, string> = {
  turtle: 'text/turtle',
  jsonld: 'application/ld+json',
  tbx: 'application/xml',
  jsonl: 'application/x-ndjson',
  yaml: 'application/yaml',
  csv: 'text/csv',
};

export function bulkFormatMediaType(format: string): string {
  return BULK_FORMAT_MEDIA_TYPES[format] ?? 'application/octet-stream';
}

/** Escape text for XML element content and attribute values. */
export function escapeXml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const URI_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export function isUri(value: unknown): value is string {
  return typeof value === 'string' && URI_SCHEME.test(value.trim());
}

/**
 * Normalize a date to the RFC 3339 date-time Atom requires.
 * Accepts a full ISO timestamp or a bare `YYYY-MM-DD` date.
 */
export function atomDate(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return `${trimmed}T00:00:00Z`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed) ? trimmed : `${trimmed}Z`;
  }
  return null;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`buildAtomFeed: ${message}`);
}

/** Serialize an Atom 1.0 feed. Deterministic: equal input → equal bytes. */
export function buildAtomFeed(input: AtomFeedInput): string {
  const { id, title, subtitle, updated, selfUrl, alternateUrl, author, entries } = input;

  assert(isUri(id), `feed id must be a URI (got ${JSON.stringify(id)}) — derive it from uriBase/datasetUri`);
  assert(typeof title === 'string' && title.trim() !== '', 'feed title is required');
  assert(atomDate(updated) !== null, `feed updated must be an RFC 3339 timestamp (got ${JSON.stringify(updated)})`);
  assert(isUri(selfUrl), 'feed selfUrl must be an absolute URL');
  assert(isUri(alternateUrl), 'feed alternateUrl must be an absolute URL');
  assert(Array.isArray(entries) && entries.length > 0, 'at least one entry is required');

  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="utf-8"?>');
  lines.push(`<feed xmlns="${ATOM_XMLNS}">`);
  lines.push(`  <id>${escapeXml(id)}</id>`);
  lines.push(`  <title>${escapeXml(title)}</title>`);
  if (subtitle) lines.push(`  <subtitle>${escapeXml(subtitle)}</subtitle>`);
  lines.push(`  <updated>${escapeXml(updated)}</updated>`);
  lines.push(`  <link rel="self" type="${ATOM_MEDIA_TYPE}" href="${escapeXml(selfUrl)}"/>`);
  lines.push(`  <link rel="alternate" type="text/html" href="${escapeXml(alternateUrl)}"/>`);
  if (author) {
    lines.push('  <author>');
    lines.push(`    <name>${escapeXml(author)}</name>`);
    lines.push('  </author>');
  }

  for (const entry of entries) {
    assert(isUri(entry.id), `entry id must be a URI (got ${JSON.stringify(entry.id)})`);
    assert(typeof entry.title === 'string' && entry.title.trim() !== '', `entry ${entry.id} needs a title`);
    const entryUpdated = atomDate(entry.updated);
    assert(entryUpdated !== null, `entry ${entry.id} updated must be an RFC 3339 timestamp`);
    assert(isUri(entry.link), `entry ${entry.id} link must be an absolute URL`);

    lines.push('  <entry>');
    lines.push(`    <id>${escapeXml(entry.id)}</id>`);
    lines.push(`    <title>${escapeXml(entry.title)}</title>`);
    lines.push(`    <updated>${escapeXml(entryUpdated)}</updated>`);
    lines.push(`    <link rel="alternate" type="text/html" href="${escapeXml(entry.link)}"/>`);
    if (entry.summary) lines.push(`    <summary>${escapeXml(entry.summary)}</summary>`);
    for (const enc of entry.enclosures ?? []) {
      assert(isUri(enc.href), `enclosure href must be an absolute URL (got ${JSON.stringify(enc.href)})`);
      const length = typeof enc.length === 'number' && Number.isFinite(enc.length) ? ` length="${enc.length}"` : '';
      lines.push(`    <link rel="enclosure" type="${escapeXml(enc.type)}"${length} href="${escapeXml(enc.href)}"/>`);
    }
    lines.push('  </entry>');
  }

  lines.push('</feed>');
  return `${lines.join('\n')}\n`;
}

// ── Edition lineage ────────────────────────────────────────────────────────

/** The slice of a site-config `datasetGroup` the feed cares about. */
export interface LineageGroupLike {
  kind?: string;
  series?: boolean;
  datasets?: string[];
  current?: string;
}

/**
 * The lineage group `registerId` belongs to, or null when the deployment
 * models no edition lineage for it. Honors the legacy `series: true` flag
 * the same way `resolveGroupKind` does.
 */
export function findLineageGroup(
  registerId: string,
  groups: LineageGroupLike[] | undefined | null,
): LineageGroupLike | null {
  for (const group of groups ?? []) {
    const kind = group.kind ?? (group.series ? 'lineage' : 'default');
    if (kind !== 'lineage') continue;
    if (Array.isArray(group.datasets) && group.datasets.includes(registerId)) return group;
  }
  return null;
}

/**
 * Order edition ids chronologically: by year ascending, ties broken by the
 * configured order. An edition with no recorded year inherits the year of
 * the nearest earlier edition in the configuration (the configuration lists
 * a lineage chronologically), so it stays anchored where it was declared
 * instead of being sorted as if it were the newest. Deterministic.
 */
export function orderLineageEditions(
  ids: string[],
  yearOf: (id: string) => number | null | undefined,
): string[] {
  let lastKnownYear: number | null = null;
  const anchoredYears = ids.map(id => {
    const year = yearOf(id) ?? null;
    if (year != null) {
      lastKnownYear = year;
      return year;
    }
    return lastKnownYear ?? Number.NEGATIVE_INFINITY;
  });

  return ids
    .map((id, index) => ({ id, index, year: anchoredYears[index] }))
    .sort((a, b) => (a.year - b.year) || (a.index - b.index))
    .map(e => e.id);
}
