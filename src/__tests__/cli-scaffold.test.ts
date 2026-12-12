// `concept-browser init` — the scaffold contract: a fresh directory becomes
// a working project (package.json, site-config.yml, a dataset with a valid
// register and one sample concept, .gitignore, README); ids are sanitized;
// existing files are kept unless --force.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
// @ts-expect-error — the scaffold is the CLI's plain-ESM runtime module
import { scaffoldProject } from '../../cli/scaffold.mjs';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cb-init-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('init scaffold', () => {
  it('writes a complete project that builds without hand edits', () => {
    const result = scaffoldProject({ dir, id: 'demo-vocab', title: 'Demo Vocabulary' });
    expect(result.written).toEqual([
      'package.json', 'site-config.yml', '.gitignore', 'README.md',
      'datasets/demo-vocab/register.yaml', 'datasets/demo-vocab/concepts/1.1.yaml',
    ]);
    // The package pins the running version, and the scripts match the README flow.
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    expect(pkg.scripts.build).toBe('concept-browser build');
    expect(pkg.devDependencies['@glossarist/concept-browser']).toMatch(/^\^\d+\.\d+\.\d+$/);
    // The register and the concept are Glossarist v3 documents.
    const register = readFileSync(join(dir, 'datasets/demo-vocab/register.yaml'), 'utf8');
    expect(register).toContain("schema_type: glossarist");
    expect(register).toContain('schema_version: \'3\'');
    expect(register).toContain('id: demo-vocab');
    const concept = readFileSync(join(dir, 'datasets/demo-vocab/concepts/1.1.yaml'), 'utf8');
    expect(concept).toContain("identifier: '1.1'");
    expect(concept).toContain('language_code: eng');
    // The localized concept's id is the one the concept references.
    const localizedId = concept.match(/localized_concepts:\s*\n\s*eng: ([0-9a-f-]{36})/)?.[1];
    expect(concept).toMatch(new RegExp(`id: ${localizedId}\\s*$`, 'm'));
  });

  it('writes the base path it is told to serve under', () => {
    scaffoldProject({ dir, id: 'demo', basePath: '/vocab' });
    expect(readFileSync(join(dir, 'site-config.yml'), 'utf8')).toContain('base_path: /vocab/');
  });

  it('sanitizes ids and defaults the dataset to the site id', () => {
    const result = scaffoldProject({ dir, id: 'My Vocabulary!!' });
    expect(result.datasetId).toBe('my-vocabulary');
    expect(existsSync(join(dir, 'datasets/my-vocabulary/register.yaml'))).toBe(true);
    const config = readFileSync(join(dir, 'site-config.yml'), 'utf8');
    expect(config).toContain('uri_base: https://example.org/my-vocabulary');
  });

  it('keeps existing files and overwrites them only with force', () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'site-config.yml'), 'id: precious\n');
    const kept = scaffoldProject({ dir, id: 'demo' });
    expect(kept.skipped).toContain('site-config.yml');
    expect(readFileSync(join(dir, 'site-config.yml'), 'utf8')).toBe('id: precious\n');
    const forced = scaffoldProject({ dir, id: 'demo', force: true });
    expect(forced.written).toContain('site-config.yml');
    expect(readFileSync(join(dir, 'site-config.yml'), 'utf8')).toContain('id: demo');
  });

  it('normalizes a base path without a leading slash', () => {
    scaffoldProject({ dir, id: 'demo', basePath: 'vocab' });
    expect(readFileSync(join(dir, 'site-config.yml'), 'utf8')).toContain('base_path: /vocab/');
  });

  it('CLI init writes into the positional target directory and honours --force', () => {
    const cli = resolve(fileURLToPath(import.meta.url), '../../../cli/index.mjs');
    const target = join(dir, 'my-vocab');
    execFileSync(process.execPath, [cli, 'init', '--id', 'my-vocab', '--title', 'My Vocabulary', '--base-path', 'vocab', target], { cwd: dir });
    expect(existsSync(join(dir, 'init'))).toBe(false);
    expect(readFileSync(join(target, 'site-config.yml'), 'utf8')).toContain('base_path: /vocab/');
    writeFileSync(join(target, 'site-config.yml'), 'id: old\n');
    execFileSync(process.execPath, [cli, 'init', '--id', 'my-vocab', target, '--force'], { cwd: dir });
    expect(readFileSync(join(target, 'site-config.yml'), 'utf8')).toContain('id: my-vocab');
  });
});
