import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const origin = process.env.PREVIEW_ORIGIN || 'http://127.0.0.1:8085';
const build = fileURLToPath(new URL('../scripts/build.mjs', import.meta.url));

async function read(path) {
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, `${path} returned ${response.status}`);
  return response.text();
}

const sitemap = await read('/sitemap.xml');
const article = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]).pathname).find(path => path.startsWith('/posts/'));
assert.ok(article, 'Sitemap contains an article');
const dependencies = new Set();
for (const script of ['memos', 'comments']) {
  const module = await read(`/src/scripts/${script}.ts`);
  for (const match of module.matchAll(/["']([^"']+\/deps\/(?:micromark|micromark-extension-gfm|twikoo)\.js\?v=[^"']+)["']/g)) {
    dependencies.add(match[1]);
  }
}
assert.equal(dependencies.size, 3, 'Captured the actual dependency URLs served to a dev browser');

async function checkPreview() {
  assert.match(await read('/archives/'), /class="archive-row"/);
  assert.match(await read(article), /id="article-body"/);
  for (const path of dependencies) await read(path);
}

await checkPreview();
const output = await mkdtemp(join(tmpdir(), 'kukie-publish-'));
try {
  const child = spawn(process.execPath, [build, '--outDir', output], { stdio: 'inherit' });
  const [status] = await once(child, 'exit');
  assert.equal(status, 0, 'External output build succeeded');
  await checkPreview();
  console.log('PASS: the running dev server still renders content and serves the original browser modules after a release build');
} finally {
  await rm(output, { recursive: true, force: true });
}
