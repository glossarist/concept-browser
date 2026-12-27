/**
 * feed-link.ts — a register's Atom feed URL and its discovery tag (issue #340).
 *
 * One SSOT for both paths that publish the feed:
 *   - the SPA dataset view, which manages the head tag at runtime
 *   - the Astro dataset page, which renders the same href at build time
 *
 * The href is the deployment's base URL plus the register-relative path —
 * never a hardcoded hostname (CLAUDE.md: deployment configuration is not code).
 */

export const FEED_MEDIA_TYPE = 'application/atom+xml';
export const FEED_FILE = 'feed.xml';

/** Marks the managed tag so retraction can find it without touching other links. */
const FEED_LINK_ATTRIBUTE = 'data-feed-link';

/** Absolute-path URL of a register's feed, e.g. `/data/isotc211/feed.xml`. */
export function feedHref(registerId: string, baseUrl: string = import.meta.env.BASE_URL): string {
  return `${baseUrl}data/${registerId}/${FEED_FILE}`;
}

/**
 * Publish the feed discovery tag in `<head>`, or retract it with `null`.
 *
 * A page that stops having a feed must not leave a stale `<link>` behind —
 * aggregators would keep reading a feed the page no longer claims.
 */
export function setAlternateFeedLink(
  href: string | null,
  options: { title?: string; doc?: Document } = {},
): void {
  const doc = options.doc ?? document;
  const existing = doc.head.querySelector(`link[${FEED_LINK_ATTRIBUTE}]`) as HTMLLinkElement | null;

  if (href === null) {
    existing?.remove();
    return;
  }

  let link = existing;
  if (!link) {
    link = doc.createElement('link');
    link.setAttribute(FEED_LINK_ATTRIBUTE, '');
    doc.head.appendChild(link);
  }
  link.rel = 'alternate';
  link.type = FEED_MEDIA_TYPE;
  link.href = href;
  if (options.title) link.title = options.title;
}
