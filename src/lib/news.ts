import { existsSync, readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import yaml from 'js-yaml';
import { getSiteConfig } from './site-config';
import {
  DATED_NEWS_FILENAME_RE,
  formatNewsDate,
  parseNewsFrontmatter,
  renderNewsBody,
} from '../utils/news';

export interface DatedNewsPost {
  postId: string;
  slug: string;
  title: string;
  date: string;
  formattedDate: string;
  categories: string[];
  excerpt: string;
  bodyHtml: string;
  file: string;
}

export async function loadDatedNewsPosts(
  cwd: string = process.cwd(),
  siteConfigOverride?: Record<string, any>,
): Promise<DatedNewsPost[]> {
  let siteConfig = siteConfigOverride;
  if (!siteConfig) {
    if (process.env.SITE_CONFIG) {
      const envPath = resolve(process.env.SITE_CONFIG);
      if (existsSync(envPath)) {
        siteConfig = yaml.load(readFileSync(envPath, 'utf-8')) as Record<string, any>;
      }
    }
    if (!siteConfig) {
      siteConfig = await getSiteConfig();
    }
  }

  if (!siteConfig?.features?.news) {
    return [];
  }

  const rawNewsDir: string | undefined = siteConfig.news_dir ?? siteConfig.newsDir;
  if (!rawNewsDir) {
    return [];
  }

  const newsDir = resolve(cwd, rawNewsDir);
  if (!existsSync(newsDir)) {
    return [];
  }

  const postFiles = readdirSync(newsDir)
    .filter((f) => DATED_NEWS_FILENAME_RE.test(f))
    .sort()
    .reverse();

  const posts: DatedNewsPost[] = [];
  for (const filename of postFiles) {
    const match = filename.match(DATED_NEWS_FILENAME_RE);
    if (!match) continue;
    const [, datePrefix, slug, ext] = match;
    const postId = `${datePrefix}-${slug}`;
    const raw = readFileSync(join(newsDir, filename), 'utf8');
    const { frontmatter, body } = parseNewsFrontmatter(raw);
    const title = frontmatter.title || slug;
    const date = frontmatter.date || datePrefix;
    const categories = frontmatter.categories
      ? frontmatter.categories.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    const excerpt = body.split('\n').find((l) => l.trim())?.slice(0, 200) || '';
    const bodyHtml = renderNewsBody(body, filename);

    posts.push({
      postId,
      slug,
      title,
      date,
      formattedDate: formatNewsDate(date),
      categories,
      excerpt,
      bodyHtml,
      file: `/news/${slug}.${ext}`,
    });
  }

  return posts;
}
