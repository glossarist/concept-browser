import { renderAsciiDocLite } from './asciidoc-lite';
import { renderMarkdown } from './markdown-lite';

export interface NewsPost {
  slug: string;
  title: string;
  date: string;
  categories: string[];
  file: string;
  excerpt: string;
}

export const DATED_NEWS_FILENAME_RE = /^(\d{4}-\d{2}-\d{2})-(.+)\.(adoc|md)$/;

export function stripFrontmatter(text: string): string {
  const lines = text.split('\n');
  if (lines[0]?.trimEnd() !== '---') return text;
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trimEnd() === '---') {
      end = i;
      break;
    }
  }
  if (end < 0) return text;
  return lines.slice(end + 1).join('\n').trim();
}

export function parseNewsFrontmatter(text: string): { frontmatter: Record<string, string>; body: string } {
  const lines = text.split('\n');
  const frontmatter: Record<string, string> = {};
  if (lines[0]?.trimEnd() !== '---') {
    return { frontmatter, body: text.trim() };
  }
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trimEnd() === '---') {
      end = i;
      break;
    }
    const m = lines[i].match(/^(\w[\w\s]*):\s*(.*)/);
    if (m) {
      frontmatter[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
  if (end < 0) {
    return { frontmatter: {}, body: text.trim() };
  }
  return {
    frontmatter,
    body: lines.slice(end + 1).join('\n').trim(),
  };
}

export function formatNewsDate(dateStr: string): string {
  if (!dateStr) return '';
  try {
    // Handle Jekyll-style dates: "2024-06-19 00:00:00 +0800"
    const normalized = dateStr
      .replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s+([+-]\d{2})(\d{2})$/, '$1T$2$3:$4')
      .replace(/^(\d{4}-\d{2}-\d{2})\s+([+-]\d{2})(\d{2})$/, '$1T00:00:00$2:$3');
    return new Date(normalized).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export function renderNewsBody(body: string, file?: string): string {
  if (file?.endsWith('.md')) {
    return renderMarkdown(body);
  }
  return renderAsciiDocLite(body);
}

export function newsPostSlugWithDate(post: { date?: string; slug: string }): string | null {
  const match = post.date?.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? `${match[1]}-${post.slug}` : null;
}

export function newsPostUrl(post: { date?: string; slug: string }): string | null {
  const fullSlug = newsPostSlugWithDate(post);
  return fullSlug ? `/news/${fullSlug}/` : null;
}
