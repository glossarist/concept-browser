// Deployment origin is configuration, never a hardcoded hostname
// (CLAUDE.md: ABSOLUTE RULE — never hardcode deployment configuration).
// astro.config.mjs used to fall back to https://www.geolexica.org, so every
// consumer's sitemap and canonical URLs claimed a foreign origin (the live
// vocab.oimlsmart.org sitemap did). Now: the CLI derives SITE_URL from the
// consumer's site-config.yml `domain`, and astro throws without it.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { siteUrlFromConfig } from '../../cli/deployment-origin.mjs';

describe('siteUrlFromConfig', () => {
  it('takes the host from a host/path domain', () => {
    expect(siteUrlFromConfig({ domain: 'oimlsmart.github.io/vocab' })).toBe('https://oimlsmart.github.io');
  });
  it('keeps a scheme-qualified domain and drops a trailing path', () => {
    expect(siteUrlFromConfig({ domain: 'https://isotc211.geolexica.org/' })).toBe('https://isotc211.geolexica.org');
    expect(siteUrlFromConfig({ domain: 'www.glossarist.org/cie-eilv/' })).toBe('https://www.glossarist.org');
  });
  it('returns null when the config names no domain (so the caller can throw)', () => {
    expect(siteUrlFromConfig({})).toBeNull();
    expect(siteUrlFromConfig(undefined)).toBeNull();
    expect(siteUrlFromConfig({ domain: '   ' })).toBeNull();
    expect(siteUrlFromConfig({ domain: 42 })).toBeNull();
  });
});

describe('astro.config.mjs site resolution (real import in a child node)', () => {
  const configPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'astro.config.mjs');
  const run = (env: Record<string, string>) =>
    execFileSync('node', ['-e', `import(${JSON.stringify(pathToFileURL(configPath).href)}).then((m) => console.log('SITE=' + m.default.site))`], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  it('throws a descriptive error when SITE_URL is missing — no foreign-hostname default', () => {
    expect(() => run({})).toThrow(/SITE_URL is not set[\s\S]*never assumes a hostname/);
  });

  it('uses the configured origin verbatim', () => {
    expect(run({ SITE_URL: 'https://vocab.example.test' })).toContain('SITE=https://vocab.example.test');
  });

  it('the config source contains no hostname literal', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(configPath, 'utf8');
    expect(src).not.toMatch(/https?:\/\/(www\.)?[a-z0-9-]+\.(org|com|io|dev)\b/);
  });
});
