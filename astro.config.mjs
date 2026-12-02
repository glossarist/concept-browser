import { defineConfig } from 'astro/config';
import vue from '@astrojs/vue';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import yaml from 'js-yaml';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { resolve, dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf-8'));
const pkgVersion = pkg.version;

// Deployment configuration is the CONSUMER's (CLAUDE.md: never hardcode it).
// `concept-browser build` sets SITE_URL from site-config.yml `domain`; outside
// the CLI, export it. Missing → throw, never a foreign-hostname default.
const site = process.env.SITE_URL;
if (!site) {
  throw new Error(
    'SITE_URL is not set: astro needs the deployment origin (scheme + host of the public site). ' +
    'Run through `concept-browser build` (sets it from site-config.yml `domain`) or export SITE_URL. ' +
    'This package never assumes a hostname.',
  );
}
const base = process.env.BASE_PATH || '/';

export default defineConfig({
  root: __dirname,
  site,
  base,
  output: 'static',
  publicDir: resolve(process.cwd(), 'public'),
  outDir: resolve(process.cwd(), 'dist'),
  integrations: [
    vue({ appEntrypoint: '/src/islands/app-entry' }),
    sitemap(),
  ],
  i18n: {
    defaultLocale: 'eng',
    locales: ['eng', 'fra', 'deu', 'jpn', 'ara', 'zho', 'rus', 'spa', 'kor', 'swe', 'pol', 'fin', 'dan', 'nld', 'msa'],
    routing: {
      prefixDefaultLocale: false,
    },
  },
  prefetch: {
    prefetchAll: true,
    defaultStrategy: 'viewport',
  },
  vite: {
    plugins: [
      tailwindcss(),
      {
        name: 'yaml-transform',
        enforce: 'pre',
        transform(code, id) {
          if (!id.endsWith('.yml') && !id.endsWith('.yaml')) return;
          const data = yaml.load(code);
          return { code: `export default ${JSON.stringify(data)}`, map: null };
        },
      },
    ],
    define: {
      __CONCEPT_BROWSER_VERSION__: JSON.stringify(pkgVersion),
    },
  },
});
