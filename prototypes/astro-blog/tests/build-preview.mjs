import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const origin = process.env.PREVIEW_ORIGIN || 'http://127.0.0.1:8085';
const build = fileURLToPath(new URL('../scripts/build.mjs', import.meta.url));

async function read(path) {
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, `${path} returned ${response.status}`);
  return response.text();
}

const sitemap = await read('/sitemap.xml');
const article = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map(match => new URL(match[1]).pathname)
  .find(path => path.startsWith('/posts/') && path !== '/posts/');
assert.ok(article, 'Sitemap contains an article');
const memos = await read('/src/scripts/memos.ts');
const dependencies = new Set([...memos.matchAll(/["']([^"']+\/deps\/(?:micromark|micromark-extension-gfm)\.js\?v=[^"']+)["']/g)].map(match => match[1]));
assert.equal(dependencies.size, 2, 'Captured the Markdown dependency URLs served to a dev browser');
const devComments = await read('/src/scripts/comments.ts');
const clientEntry = devComments.match(/\bimport\(["']([^"']*\/src\/scripts\/twikoo-client\.ts(?:\?[^"']*)?)["']\)/)?.[1];
assert.ok(clientEntry, 'Dev comments load the Twikoo module entry');

async function checkPreview() {
  assert.match(await read('/archives/'), /class="archive-row"/);
  assert.match(await read(article), /id="article-body"/);
  for (const path of dependencies) await read(path);
  await read(clientEntry);
}

await checkPreview();
const output = await mkdtemp(join(tmpdir(), 'kukie-publish-'));
try {
  const child = spawn(process.execPath, [build, '--outDir', output], { stdio: 'inherit' });
  const [status] = await once(child, 'exit');
  assert.equal(status, 0, 'External output build succeeded');
  const assets = join(output, '_astro');
  // Vite can bundle the comment loader together with other shared page features.
  let loader;
  for (const file of await readdir(assets)) {
    if (!file.endsWith('.js')) continue;
    const source = await readFile(join(assets, file), 'utf8');
    if (source.includes('[data-comment-mount]')) {
      loader = source;
      break;
    }
  }
  assert.ok(loader, 'The production build emitted the comment loader');
  const entry = loader.match(/\bimport\((["'`])\.\/(twikoo-client\.[\w-]+\.js)\1\)/)?.[2];
  assert.ok(entry, 'Production comments import the Twikoo module entry');
  const client = await readFile(join(assets, entry), 'utf8');
  assert.match(client, /initAliyunCaptcha/);
  const element = () => ({ style: {}, setAttribute() {}, appendChild() {} });
  globalThis.document = { head: element(), body: element(), createElement: element, createTextNode: String };
  globalThis.window = globalThis;
  try {
    const { init } = await import(pathToFileURL(join(assets, entry)));
    assert.equal(typeof init, 'function', 'The bundled Twikoo module initializes and exports init');
  } finally {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.twikoo;
  }
  await checkPreview();
  console.log('PASS: the running dev server still renders content and serves the original browser modules after a release build');
} finally {
  await rm(output, { recursive: true, force: true });
}
