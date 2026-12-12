// `concept-browser init` — scaffold a working browser project: package.json,
// site-config.yml, a dataset with a valid register and one sample concept,
// .gitignore and a README, so `npm install && npx concept-browser build`
// succeeds immediately and the user replaces the sample with their data.
// Existing files are never overwritten unless `force` is set.
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const GITIGNORE = `node_modules/
dist/
public/
.datasets/
`;

function readme(id, datasetId) {
  return `# ${id}

A terminology browser project built with [@glossarist/concept-browser](https://github.com/glossarist/concept-browser).

## Build

    npm install
    npx concept-browser build

The static site lands in \`dist/\` — upload it to any static host.

## Serve it dynamically

The same project feeds [glossarist-server](https://github.com/glossarist/glossarist-server)
for the REST API, SPARQL, MCP, cited answers and verifiable credentials:
one ingest command loads \`dist/\` and switches the serving build
(docs/end-to-end.md in that repository).

## Your data

- \`site-config.yml\` — the site: identity, brand, features, datasets.
- \`datasets/${datasetId}/register.yaml\` — the register's metadata.
- \`datasets/${datasetId}/concepts/*.yaml\` — the concepts (one sample
  included; replace it with yours).
`;
}

/**
 * Scaffold a project. Returns the files written and the existing files kept.
 */
export function scaffoldProject(opts) {
  const dir = resolve(opts.dir);
  const id = (opts.id ?? dirname(dir === '/' ? dir : dir).split('/').pop() ?? 'my-vocabulary')
    .toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'my-vocabulary';
  const title = opts.title ?? id;
  const uriBase = (opts.uriBase ?? `https://example.org/${id}`).replace(/\/+$/, '');
  const datasetId = (opts.datasetId ?? id).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || id;
  const datasetTitle = opts.datasetTitle ?? title;
  const year = new Date().getFullYear();
  const today = new Date().toISOString().slice(0, 10);
  const conceptUuid = randomUUID();
  const localizedUuid = randomUUID();

  const pkgVersion = JSON.parse(
    readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'),
  ).version;

  const rawBase = opts.basePath ?? '/';
  const basePath = (rawBase.startsWith('/') ? rawBase : `/${rawBase}`).replace(/\/?$/, '/');
  const files = [
    ['package.json', `${JSON.stringify({
      name: id,
      private: true,
      version: '0.1.0',
      scripts: {
        generate: 'concept-browser generate',
        build: 'concept-browser build',
        dev: 'concept-browser generate && vite',
        preview: 'vite preview',
      },
      devDependencies: { '@glossarist/concept-browser': `^${pkgVersion}` },
    }, null, 2)}\n`],
    ['site-config.yml', `id: ${id}
title: ${title}
uri_base: ${uriBase}
base_path: ${basePath}
datasets:
  - id: ${datasetId}
    title: ${datasetTitle}
    local_path: datasets/${datasetId}
`],
    ['.gitignore', GITIGNORE],
    ['README.md', readme(id, datasetId)],
    [`datasets/${datasetId}/register.yaml`, `---
schema_type: glossarist
schema_version: '3'

id: ${datasetId}
ref: "${datasetTitle}"
year: ${year}
urn: "urn:glossarist:dataset:${datasetId}"
status: current

owner: ${title}
languages:
  - eng
language_order:
  - eng

ordering: systematic

description:
  eng: "Replace this description with the register's own."
`],
    [`datasets/${datasetId}/concepts/1.1.yaml`, `---
data:
  identifier: '1.1'
  localized_concepts:
    eng: ${localizedUuid}
status: valid
id: ${conceptUuid}
schema_version: '3'
---
data:
  dates:
  - date: '${today}'
    type: accepted
  definition:
  - content: Replace this sample concept with the register's own entries.
  examples: []
  id: 1.1-eng
  notes: []
  sources: []
  terms:
  - type: expression
    normative_status: preferred
    designation: sample concept
  language_code: eng
  entry_status: valid
date_accepted: '${today}'
id: ${localizedUuid}
`],
  ];

  const written = [];
  const skipped = [];
  for (const [rel, content] of files) {
    const path = join(dir, rel);
    if (existsSync(path) && !opts.force) { skipped.push(rel); continue; }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    written.push(rel);
  }
  return { written, skipped, dir, datasetId };
}
