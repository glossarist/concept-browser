/**
 * Atom feed emitter tests — `data/{register}/feed.xml` (issue #340).
 *
 * The emitter is a pure serializer over plain data. These tests pin the
 * Atom 1.0 structure (well-formed XML, feed id/title/updated, self +
 * alternate links, one entry per edition with alternate link + bulk
 * enclosures), XML escaping, the validation errors, and the lineage helpers
 * (a register with an edition lineage and one without).
 */
import { describe, it, expect } from 'vitest';
import {
  ATOM_MEDIA_TYPE,
  ATOM_XMLNS,
  atomDate,
  buildAtomFeed,
  bulkFormatMediaType,
  escapeXml,
  findLineageGroup,
  isUri,
  orderLineageEditions,
  type AtomFeedInput,
} from '../lib/atom-feed';

const BASE = {
  id: 'https://example.org/data/vim/feed.xml',
  title: 'International Vocabulary of Metrology',
  subtitle: 'Edition series',
  updated: '2026-12-27T10:00:00.000Z',
  selfUrl: 'https://example.org/data/vim/feed.xml',
  alternateUrl: 'https://example.org/dataset/vim',
  author: 'JCGM',
};

/** Two editions — a register whose deployment models edition lineage. */
function lineageFeedInput(): AtomFeedInput {
  return {
    ...BASE,
    entries: [
      {
        id: 'https://example.org/vim-2022/',
        title: 'International Vocabulary of Metrology (2022)',
        updated: '2026-12-01T00:00:00Z',
        link: 'https://example.org/dataset/vim-2022',
        summary: '120 concepts · languages: eng, fra',
        enclosures: [
          { href: 'https://example.org/data/vim-2022/vim-2022.csv', type: 'text/csv', length: 4096 },
          { href: 'https://example.org/data/vim-2022/vim-2022.ttl', type: 'text/turtle', length: 1024 },
        ],
      },
      {
        id: 'https://example.org/vim-2012/',
        title: 'International Vocabulary of Metrology (2012)',
        updated: '2026-04-15T00:00:00Z',
        link: 'https://example.org/dataset/vim-2012',
        summary: '100 concepts · languages: eng',
      },
    ],
  };
}

/** One edition — a register with no lineage modeled. */
function singleEditionInput(): AtomFeedInput {
  return {
    ...BASE,
    entries: [{
      id: 'https://example.org/vim/',
      title: 'International Vocabulary of Metrology (2012)',
      updated: '2026-04-15T00:00:00Z',
      link: 'https://example.org/dataset/vim',
      summary: '100 concepts',
    }],
  };
}

function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return doc;
}

describe('buildAtomFeed — structure', () => {
  it('emits an Atom 1.0 document with the feed-level fields', () => {
    const xml = buildAtomFeed(lineageFeedInput());
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>')).toBe(true);
    expect(xml).toContain(`<feed xmlns="${ATOM_XMLNS}">`);
    expect(xml).toContain(`<id>${BASE.id}</id>`);
    expect(xml).toContain(`<title>${BASE.title}</title>`);
    expect(xml).toContain(`<updated>${BASE.updated}</updated>`);
    expect(xml).toContain(`<link rel="self" type="${ATOM_MEDIA_TYPE}" href="${BASE.selfUrl}"/>`);
    expect(xml).toContain(`<link rel="alternate" type="text/html" href="${BASE.alternateUrl}"/>`);
    expect(xml).toContain('<author>');
    expect(xml).toContain('<name>JCGM</name>');
    expect(xml).toContain('</feed>');
  });

  it('parses as well-formed XML with the Atom namespace', () => {
    const doc = parseXml(buildAtomFeed(lineageFeedInput()));
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    const root = doc.documentElement;
    expect(root.localName).toBe('feed');
    expect(root.namespaceURI).toBe(ATOM_XMLNS);
  });

  it('emits one entry per edition, in the order given', () => {
    const doc = parseXml(buildAtomFeed(lineageFeedInput()));
    const entries = doc.getElementsByTagName('entry');
    expect(entries).toHaveLength(2);
    expect(entries[0].getElementsByTagName('title')[0].textContent)
      .toBe('International Vocabulary of Metrology (2022)');
    expect(entries[1].getElementsByTagName('title')[0].textContent)
      .toBe('International Vocabulary of Metrology (2012)');
    expect(entries[0].getElementsByTagName('id')[0].textContent).toBe('https://example.org/vim-2022/');
    expect(entries[0].getElementsByTagName('updated')[0].textContent).toBe('2026-12-01T00:00:00Z');
  });

  it('links each edition to its dataset page and lists its bulk formats as enclosures', () => {
    const doc = parseXml(buildAtomFeed(lineageFeedInput()));
    const first = doc.getElementsByTagName('entry')[0];
    const links = Array.from(first.getElementsByTagName('link'));
    const alternate = links.find(l => l.getAttribute('rel') === 'alternate');
    expect(alternate?.getAttribute('href')).toBe('https://example.org/dataset/vim-2022');

    const enclosures = links.filter(l => l.getAttribute('rel') === 'enclosure');
    expect(enclosures).toHaveLength(2);
    expect(enclosures[0].getAttribute('type')).toBe('text/csv');
    expect(enclosures[0].getAttribute('length')).toBe('4096');
    expect(enclosures[0].getAttribute('href')).toBe('https://example.org/data/vim-2022/vim-2022.csv');
    expect(enclosures[1].getAttribute('href')).toBe('https://example.org/data/vim-2022/vim-2022.ttl');
  });

  it('emits a single honest entry when the register has no lineage', () => {
    const xml = buildAtomFeed(singleEditionInput());
    const doc = parseXml(xml);
    const entries = doc.getElementsByTagName('entry');
    expect(entries).toHaveLength(1);
    expect(entries[0].getElementsByTagName('id')[0].textContent).toBe('https://example.org/vim/');
    expect(entries[0].getElementsByTagName('link')[0].getAttribute('href')).toBe('https://example.org/dataset/vim');
    // No enclosures were supplied → none invented
    expect(Array.from(entries[0].getElementsByTagName('link')).filter(l => l.getAttribute('rel') === 'enclosure')).toHaveLength(0);
  });

  it('is deterministic: equal input serializes to identical bytes', () => {
    expect(buildAtomFeed(lineageFeedInput())).toBe(buildAtomFeed(lineageFeedInput()));
  });
});

describe('buildAtomFeed — escaping', () => {
  it('escapes markup in titles, summaries and links', () => {
    const xml = buildAtomFeed({
      ...BASE,
      title: 'Terms & <definitions>',
      entries: [{
        id: 'https://example.org/vim/',
        title: 'A "quoted" & <b>term</b>',
        updated: '2026-04-15T00:00:00Z',
        link: 'https://example.org/dataset/vim?x=1&y=2',
        summary: 'Cats & dogs',
      }],
    });
    expect(xml).toContain('<title>Terms &amp; &lt;definitions&gt;</title>');
    expect(xml).toContain('A &quot;quoted&quot; &amp; &lt;b&gt;term&lt;/b&gt;');
    expect(xml).toContain('href="https://example.org/dataset/vim?x=1&amp;y=2"');
    expect(parseXml(xml).getElementsByTagName('parsererror')).toHaveLength(0);
  });

  it('escapeXml covers every XML metacharacter', () => {
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;');
  });
});

describe('buildAtomFeed — validation (ids must be URIs)', () => {
  it('throws when the feed id is not a URI', () => {
    expect(() => buildAtomFeed({ ...BASE, id: 'vim-feed' })).toThrow(/feed id must be a URI/);
    expect(() => buildAtomFeed({ ...BASE, id: '' })).toThrow(/feed id must be a URI/);
  });

  it('throws when the feed has no title, updated timestamp or entries', () => {
    expect(() => buildAtomFeed({ ...BASE, title: '' })).toThrow(/feed title is required/);
    expect(() => buildAtomFeed({ ...BASE, updated: 'yesterday' })).toThrow(/RFC 3339/);
    expect(() => buildAtomFeed({ ...BASE, entries: [] })).toThrow(/at least one entry/);
  });

  it('throws when an entry id, link or updated is missing or not a URI', () => {
    const entry = singleEditionInput().entries[0];
    expect(() => buildAtomFeed({ ...BASE, entries: [{ ...entry, id: 'vim' }] })).toThrow(/entry id must be a URI/);
    expect(() => buildAtomFeed({ ...BASE, entries: [{ ...entry, link: '/dataset/vim' }] })).toThrow(/absolute URL/);
    expect(() => buildAtomFeed({ ...BASE, entries: [{ ...entry, updated: 'soon' }] })).toThrow(/RFC 3339/);
  });

  it('throws when an enclosure href is not an absolute URL', () => {
    const entry = singleEditionInput().entries[0];
    expect(() => buildAtomFeed({
      ...BASE,
      entries: [{ ...entry, enclosures: [{ href: 'x.csv', type: 'text/csv' }] }],
    })).toThrow(/enclosure href must be an absolute URL/);
  });

  it('isUri recognizes scheme-bearing strings only', () => {
    expect(isUri('https://example.org/x')).toBe(true);
    expect(isUri('urn:glossarist:vim')).toBe(true);
    expect(isUri('/dataset/vim')).toBe(false);
    expect(isUri('vim-2012')).toBe(false);
    expect(isUri(undefined)).toBe(false);
  });
});

describe('atomDate', () => {
  it('normalizes bare dates to RFC 3339 midnight UTC', () => {
    expect(atomDate('2026-04-15')).toBe('2026-04-15T00:00:00Z');
  });

  it('passes full timestamps through and appends Z when the zone is missing', () => {
    expect(atomDate('2026-04-15T12:30:45Z')).toBe('2026-04-15T12:30:45Z');
    expect(atomDate('2026-04-15T12:30:45+02:00')).toBe('2026-04-15T12:30:45+02:00');
    expect(atomDate('2026-04-15T12:30:45')).toBe('2026-04-15T12:30:45Z');
  });

  it('returns null for absent or unparseable values', () => {
    expect(atomDate(null)).toBeNull();
    expect(atomDate(undefined)).toBeNull();
    expect(atomDate('')).toBeNull();
    expect(atomDate('last Tuesday')).toBeNull();
  });
});

describe('edition lineage helpers', () => {
  it('finds the lineage group containing a register', () => {
    const groups = [
      { id: 'metrology', kind: 'topic', datasets: ['vim'] },
      { id: 'viml', kind: 'lineage', datasets: ['vim-2012', 'vim-2022'] },
    ];
    expect(findLineageGroup('vim-2022', groups)?.id).toBe('viml');
    expect(findLineageGroup('nim', groups)).toBeNull();
  });

  it('honors the legacy series: true flag and ignores non-lineage groups', () => {
    const groups = [
      { id: 'topic', kind: 'topic', datasets: ['vim-2022'] },
      { id: 'legacy', series: true, datasets: ['vim-2012', 'vim-2022'] },
    ];
    expect(findLineageGroup('vim-2012', groups)?.id).toBe('legacy');
  });

  it('returns null when no groups are configured', () => {
    expect(findLineageGroup('vim-2022', undefined)).toBeNull();
    expect(findLineageGroup('vim-2022', [])).toBeNull();
  });

  it('orders editions by year ascending, ties and yearless editions keeping configured order', () => {
    const years: Record<string, number | undefined> = { a: 2012, b: 2022, c: 2012, d: undefined };
    // d has no year and follows a (2012) in the configuration → anchored there
    expect(orderLineageEditions(['b', 'a', 'd', 'c'], id => years[id])).toEqual(['a', 'd', 'c', 'b']);
    // yearless editions before any known year sort first (oldest); one that
    // follows a known edition inherits that year and keeps its configured slot
    expect(orderLineageEditions(['x', 'y'], id => years[id])).toEqual(['x', 'y']);
    expect(orderLineageEditions(['b', 'x'], id => years[id])).toEqual(['b', 'x']);
  });
});

describe('bulkFormatMediaType', () => {
  it('maps manifest format ids to media types', () => {
    expect(bulkFormatMediaType('csv')).toBe('text/csv');
    expect(bulkFormatMediaType('jsonld')).toBe('application/ld+json');
    expect(bulkFormatMediaType('turtle')).toBe('text/turtle');
    expect(bulkFormatMediaType('tbx')).toBe('application/xml');
  });

  it('falls back to application/octet-stream for unknown formats', () => {
    expect(bulkFormatMediaType('zip')).toBe('application/octet-stream');
  });
});
