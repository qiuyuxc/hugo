import { defineConfig } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';
import { parse } from 'smol-toml';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import pwaIntegration from './scripts/pwa-integration.mjs';
import { onRequest as statusRequest } from '../../functions/api/status.js';
import { handleFeedback } from '../../functions/api/feedback.js';
import { handleFriendApply } from '../../functions/api/friend-apply.js';
import { onRequest as linkPreviewRequest } from '../../functions/api/link-preview.js';
import { rewriteExternalHtml } from './src/lib/external-links.ts';

const externalScriptTag = /<script\b(?![^>]*\b(?:async|defer)\b)(?=[^>]*\bsrc=)/gi;
const imgTag = /<img\b[^>]*>/gi;

function ensureImgAlt(tag, pageTitle = '') {
  if (/\balt="[^"]+"/i.test(tag) || /\balt='[^']+'/i.test(tag)) return tag;
  const label = pageTitle ? `${pageTitle}示意图` : '文章配图';
  if (/\balt=(?:""|'')/i.test(tag)) return tag.replace(/\balt=(?:""|'')/i, `alt="${label}"`);
  if (/\balt(?=\s|>|\/)/i.test(tag)) return tag.replace(/\balt(?=\s|>|\/)/i, `alt="${label}"`);
  return tag.replace(/^<img\b/i, `<img alt="${label}"`);
}

function deferExternalScripts() {
  return {
    name: 'defer-external-scripts',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const output = fileURLToPath(dir);
        async function walk(directory) {
          for (const entry of await readdir(directory, { withFileTypes: true })) {
            if (['_astro', 'fonts', 'vendor', 'mouse', 'katex'].includes(entry.name)) continue;
            const full = join(directory, entry.name);
            if (entry.isDirectory()) await walk(full);
            else if (entry.name.endsWith('.html')) {
              const html = await readFile(full, 'utf8');
              const pageTitle = html.match(/<meta property="og:title" content="([^"]*)"/)?.[1]?.replace(/\s*·\s*Kukie 的个人笔记$/, '') ?? '';
              const updated = rewriteExternalHtml(html
                .replace(externalScriptTag, '<script defer')
                .replace(imgTag, tag => ensureImgAlt(tag, pageTitle)));
              if (updated !== html) await writeFile(full, updated);
            }
          }
        }
        await walk(output);
      }
    }
  };
}

const lazyRemoteMarkdownImages = {
  name: 'lazy-remote-markdown-images',
  element: {
    filter: ['img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    visit(node, ctx) {
      // Walked in document order, so each image can borrow the heading above it.
      if (node.tagName !== 'img') {
        ctx.data.imageHeading = ctx.textContent(node).trim();
        return;
      }
      const { src, loading, alt } = node.properties ?? {};
      if (loading == null && typeof src === 'string' && /^(?:https?:)?\/\//i.test(src)) {
        // A slow external image must not hold the load event that initializes the reading controls.
        ctx.setProperty(node, 'loading', 'lazy');
      }
      if (alt == null || String(alt).trim() === '') {
        // Build a description from the article title and the nearest heading instead of
        // repeating a generic "article image" label on every image.
        const heading = String(ctx.data.imageHeading || '');
        const title = String(ctx.data.astro?.frontmatter?.title || '');
        const subject = heading && heading !== title ? `${title}：${heading}` : title;
        ctx.setProperty(node, 'alt', subject ? `${subject}示意图` : '文章配图');
      }
    }
  }
};

const codeCopyControls = {
  name: 'code-copy-controls',
  element: {
    filter: ['pre'],
    visit(node, ctx) {
      if (!node.children?.some(child => child.type === 'element' && child.tagName === 'code')) return;
      ctx.wrapNode(node, { raw: `<div class="code-block">
        <button type="button" class="outline-button code-copy" data-copy-code hidden>复制</button>
        <span class="sr-only" data-copy-code-status role="status"></span>
      </div>` });
    }
  }
};

function localPagesApis() {
  async function handle(request, response, next) {
    const route = /^\/api\/(status|feedback(?:\/lookup)?|friend-apply|link-preview)\/?(?:\?.*)?$/.exec(request.url ?? '')?.[1];
    if (!route || (route === 'status' && request.method !== 'GET')) {
      next();
      return;
    }

    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }

    try {
      const url = new URL(request.url, `http://${request.headers.host ?? 'localhost:8085'}`);
      const init = { method: request.method, headers };
      if (!['GET', 'HEAD'].includes(request.method)) Object.assign(init, { body: request, duplex: 'half' });
      const context = { request: new Request(url, init), env: process.env, waitUntil() {} };
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
      const upstream = route === 'status' ? await statusRequest(context)
        : route === 'link-preview' ? await linkPreviewRequest(context)
        : route === 'friend-apply' ? await handleFriendApply(context, { local })
        : await handleFeedback(context, { local, lookup: route === 'feedback/lookup' });
      response.statusCode = upstream.status;
      upstream.headers.forEach((value, name) => response.setHeader(name, value));
      if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), response);
      else response.end();
    } catch (error) {
      if (!response.destroyed) next(error);
    }
  }

  return {
    name: 'local-pages-apis',
    configureServer(server) {
      // Astro prepends its trailing-slash check after Vite configures plugins.
      // Register last so the Pages API's slashless path reaches its handler.
      return () => server.middlewares.stack.unshift({ route: '', handle });
    },
  };
}

export default defineConfig({
  site: 'https://www.kukie.cn',
  integrations: [
    {
      name: 'dev-dependency-cache',
      hooks: {
        'astro:config:setup': ({ command, config, updateConfig }) => {
          if (command !== 'dev') return;
          updateConfig({
            vite: {
              // Build and sync also start Vite. Open tabs need a stable set of dependency URLs.
              cacheDir: fileURLToPath(new URL('.astro/vite-dev/', config.root)),
              optimizeDeps: { include: ['micromark', 'micromark-extension-gfm'] },
            },
          });
        },
      },
    },
    {
      name: 'legacy-url-redirects',
      hooks: {
        'astro:config:setup': ({ injectRoute }) => injectRoute({
          pattern: '/_redirects', entrypoint: './src/endpoints/redirects.ts', prerender: true
        })
      }
    },
    {
      name: 'privacy-settings',
      hooks: {
        'astro:config:setup': async ({ addWatchFile, injectRoute, updateConfig }) => {
          const configFile = new URL('../../hugo.toml', import.meta.url);
          addWatchFile(configFile);
          const { params } = parse(await readFile(configFile, 'utf8'));
          const enabled = params?.privacy?.enable === true;
          // Expose just the boolean to client code so the TOML stays on the build host.
          updateConfig({ vite: { define: { 'import.meta.env.KUKIE_PRIVACY_ENABLED': enabled } } });
          if (enabled) {
            for (const page of ['privacy', 'cookies']) {
              injectRoute({ pattern: `/${page}`, entrypoint: `./src/endpoints/${page}.astro`, prerender: true });
            }
          }
        },
      },
    },
    deferExternalScripts(),
    pwaIntegration()
  ],
  publicDir: '../../static',
  trailingSlash: 'always',
  compressHTML: true,
  image: { service: { entrypoint: 'astro/assets/services/noop' } },
  devToolbar: { enabled: false },
  server: { port: 8085 },
  vite: { plugins: [localPagesApis()], server: { strictPort: true }, preview: { strictPort: true } },
  markdown: {
    processor: satteri({
      features: { rawHtml: true },
      hastPlugins: [lazyRemoteMarkdownImages, codeCopyControls]
    }),
    shikiConfig: { themes: { light: 'github-light', dark: 'github-dark' }, wrap: true }
  }
});
