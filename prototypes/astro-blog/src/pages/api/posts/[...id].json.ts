import type { Post } from '../../../lib/posts';
import { getPosts, postUrl } from '../../../lib/posts';

export async function getStaticPaths() {
  return (await getPosts()).map(post => ({ params: { id: post.id }, props: { post } }));
}

export function GET({ props: { post } }: { props: { post: Post } }) {
  return Response.json({ path: postUrl(post), body: post.body ?? '' });
}
