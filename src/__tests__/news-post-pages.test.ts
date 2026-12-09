import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from 'fs';
import { execFileSync } from 'child_process';
import { join, resolve } from 'path';
import { tmpdir } from 'os';
import { loadDatedNewsPosts } from '../lib/news';

const REPO_ROOT = resolve(__dirname, '../..');
const CLI_ENTRY = resolve(REPO_ROOT, 'cli/index.mjs');

describe('dated news post static pages', () => {
  const tempDirs: string[] = [];

  function makeTempSite(opts: { newsEnabled: boolean; withNewsDir?: boolean }) {
    const dir = mkdtempSync(join(tmpdir(), 'cb-news-site-'));
    tempDirs.push(dir);
    symlinkSync(resolve(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'));

    if (opts.withNewsDir !== false) {
      const postsDir = join(dir, '_posts');
      mkdirSync(postsDir, { recursive: true });
      writeFileSync(
        join(postsDir, '2025-01-15-first-release.adoc'),
        [
          '---',
          'title: "First Release Announcement"',
          'date: 2025-01-15',
          'categories: release, announcement',
          '---',
          '',
          '== Highlights',
          '',
          'We shipped *Glossarist* support for per-post pages.',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(postsDir, '2025-02-20-second-update.md'),
        [
          '---',
          'title: "Second Update"',
          'date: 2025-02-20',
          'categories: update',
          '---',
          '',
          'This update adds **static** canonical pages.',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(postsDir, 'undated-note.adoc'),
        '---\ntitle: "Undated Note"\n---\n\nShould not get a dated URL.\n',
      );
    }

    writeFileSync(
      join(dir, 'site-config.yml'),
      [
        'id: test-news-site',
        'domain: news.example.test',
        'uri_base: https://news.example.test',
        'base_path: /',
        'title: Test News Site',
        'datasets: []',
        ...(opts.withNewsDir !== false ? ['news_dir: _posts'] : []),
        'features:',
        `  news: ${opts.newsEnabled}`,
        '  stats: false',
        '  graph: false',
        '  about: false',
        '  search: false',
        'branding:',
        '  favicon:',
        '    skip_default_links: true',
        '',
      ].join('\n'),
    );

    return dir;
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads dated posts only when features.news is true and news_dir exists', async () => {
    const enabledSite = makeTempSite({ newsEnabled: true });
    const posts = await loadDatedNewsPosts(enabledSite, {
      features: { news: true },
      news_dir: '_posts',
    });
    expect(posts.map((p) => p.postId)).toEqual([
      '2025-02-20-second-update',
      '2025-01-15-first-release',
    ]);
    expect(posts[1].title).toBe('First Release Announcement');
    expect(posts[1].bodyHtml).toContain('<h3>Highlights</h3>');
    expect(posts[1].bodyHtml).toContain('<strong>Glossarist</strong>');

    const disabledPosts = await loadDatedNewsPosts(enabledSite, {
      features: { news: false },
      news_dir: '_posts',
    });
    expect(disabledPosts).toEqual([]);

    const missingDirPosts = await loadDatedNewsPosts(enabledSite, {
      features: { news: true },
      news_dir: '_missing',
    });
    expect(missingDirPosts).toEqual([]);
  });

  it('builds static pages at /news/<date>-<slug>/ with title and body rendered', () => {
    const siteDir = makeTempSite({ newsEnabled: true });
    execFileSync(process.execPath, [CLI_ENTRY, 'build'], {
      cwd: siteDir,
      env: { ...process.env, SITE_CONFIG: join(siteDir, 'site-config.yml') },
      stdio: 'pipe',
    });

    const firstPage = join(siteDir, 'dist', 'news', '2025-01-15-first-release', 'index.html');
    const secondPage = join(siteDir, 'dist', 'news', '2025-02-20-second-update', 'index.html');
    const undatedPage = join(siteDir, 'dist', 'news', 'undated-note', 'index.html');

    expect(existsSync(firstPage)).toBe(true);
    expect(existsSync(secondPage)).toBe(true);
    expect(existsSync(undatedPage)).toBe(false);

    const firstHtml = readFileSync(firstPage, 'utf-8');
    expect(firstHtml).toContain('First Release Announcement');
    expect(firstHtml).toContain('January 15, 2025');
    expect(firstHtml).toContain('<h3>Highlights</h3>');
    expect(firstHtml).toContain('<strong>Glossarist</strong>');

    const secondHtml = readFileSync(secondPage, 'utf-8');
    expect(secondHtml).toContain('Second Update');
    expect(secondHtml).toContain('February 20, 2025');
    expect(secondHtml).toContain('<strong>static</strong>');

    // news.json contract is preserved
    const newsJson = JSON.parse(readFileSync(join(siteDir, 'dist', 'news.json'), 'utf-8'));
    const secondEntry = newsJson.find((p: { slug: string }) => p.slug === 'second-update');
    expect(secondEntry).toMatchObject({
      slug: 'second-update',
      title: 'Second Update',
      date: '2025-02-20',
      file: '/news/second-update.md',
    });
  }, 60000);

  it('does not generate news.json or per-post pages when features.news is disabled', () => {
    const siteDir = makeTempSite({ newsEnabled: false });
    execFileSync(process.execPath, [CLI_ENTRY, 'build'], {
      cwd: siteDir,
      env: { ...process.env, SITE_CONFIG: join(siteDir, 'site-config.yml') },
      stdio: 'pipe',
    });

    expect(existsSync(join(siteDir, 'dist', 'news.json'))).toBe(false);
    expect(existsSync(join(siteDir, 'dist', 'news', '2025-01-15-first-release', 'index.html'))).toBe(false);
    expect(existsSync(join(siteDir, 'dist', 'news', '2025-02-20-second-update', 'index.html'))).toBe(false);
  }, 60000);
});
