/**
 * conformance-url.ts — where the register server's conformance report lives.
 *
 * glossarist-server publishes `/conformance`. A static deployment has one
 * only when `site-config.yml` names the register API origin
 * (`features.api_base`); with no origin configured there is nothing to
 * link, so this returns `null` and the caller renders no link at all —
 * never a guessed hostname (CLAUDE.md: deployment configuration is not code).
 */

export function conformanceUrl(apiBase: string | null | undefined): string | null {
  const base = typeof apiBase === 'string' ? apiBase.trim().replace(/\/+$/, '') : '';
  if (!base) return null;
  return `${base}/conformance`;
}
