// The deployment origin for astro's `site`: the consumer's site-config.yml
// `domain` (a host, optionally host/path). Never a hardcoded hostname — when
// neither SITE_URL nor `domain` is available, astro.config.mjs throws.
export function siteUrlFromConfig(config) {
  const domain = config?.domain;
  if (typeof domain !== 'string' || !domain.trim()) return null;
  const host = domain.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split('/')[0];
  return host ? `https://${host}` : null;
}
