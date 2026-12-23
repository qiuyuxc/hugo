import { getCollection, type CollectionEntry } from 'astro:content';

export type Post = CollectionEntry<'posts'>;

export async function getPosts() {
  return (await getCollection('posts', ({ data }) => !data.draft))
    .sort((first, second) => second.data.date.getTime() - first.data.date.getTime());
}

export const postUrl = (post: Post) => `/posts/${post.id}/`;
export const dateLabel = (date: Date) => new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai'
}).format(date).replaceAll('/', '.');

/** Count readable CJK characters and Latin/numeric words from Markdown body. */
export function countWords(markdown: string | undefined): number {
  if (!markdown) return 0;
  const cleaned = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#>*_~|=-]/g, ' ');
  const cjkCount = (cleaned.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) ?? []).length;
  const latinWords = (cleaned.match(/[A-Za-z0-9]+(?:['’.-][A-Za-z0-9]+)*/g) ?? []).length;
  return cjkCount + latinWords;
}

export const wordCount = (post: Post) => countWords(post.body);
export const wordCountLabel = (post: Post) => `${wordCount(post).toLocaleString('zh-CN')} 字`;
export const readTime = (post: Post) => Math.max(1, Math.ceil((post.body?.length ?? 0) / 600));
