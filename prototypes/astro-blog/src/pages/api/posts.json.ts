import { getEntry } from 'astro:content';
import { createHash } from 'node:crypto';
import { commentEndpoint } from '../../config/comments';
import { privacyEnabled } from '../../config/consent';
import { dateLabel, getPosts, postUrl, readTime, wordCount } from '../../lib/posts';

export async function GET() {
  const [posts, about] = await Promise.all([getPosts(), getEntry('pages', 'about')]);
  return Response.json({
    version: 1,
    comments: { endpoint: commentEndpoint, requireConsent: privacyEnabled },
    about: about?.body ?? '',
    posts: posts.map(post => ({
      path: postUrl(post),
      title: post.data.title,
      date: dateLabel(post.data.date),
      categories: post.data.categories,
      tags: post.data.tags,
      description: post.data.description,
      featured: post.data.featured,
      cover: post.data.cover ?? '',
      minutes: readTime(post),
      words: wordCount(post),
      detail: `/api/posts/${post.id}.json`,
      revision: createHash('sha256').update(post.body ?? '').digest('hex'),
    })),
  });
}
