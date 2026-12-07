import { defineConfig } from 'astro/config';
import pwaIntegration from './scripts/pwa-integration.mjs';
import { onRequest as statusRequest } from '../../functions/api/status.js';

function localStatusApi() {
  async function handle(request, response, next) {
    if (request.method !== 'GET' || !/^\/api\/status\/?(?:\?.*)?$/.test(request.url || '')) {
      next();
      return;
    }

    const host = request.headers.host || 'localhost:8085';
    const url = new URL(request.url || '/api/status', `http://${host}`);
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }

    try {
      const upstream = await statusRequest({
        request: new Request(url, { method: 'GET', headers }),
        env: { UPTIME_KUMA_STATUS_PAGE_URL: process.env.UPTIME_KUMA_STATUS_PAGE_URL },
        waitUntil() {},
      });
      response.statusCode = upstream.status;
      upstream.headers.forEach((value, name) => response.setHeader(name, value));
      response.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      next(error);
    }
  }

  return {
    name: 'local-status-api',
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
      name: 'legacy-url-redirects',
      hooks: {
        'astro:config:setup': ({ injectRoute }) => injectRoute({
          pattern: '/_redirects', entrypoint: './src/endpoints/redirects.ts', prerender: true
        })
      }
    },
    pwaIntegration()
  ],
  publicDir: '../../static',
  trailingSlash: 'always',
  image: { service: { entrypoint: 'astro/assets/services/noop' } },
  devToolbar: { enabled: false },
  server: { port: 8085 },
  vite: { plugins: [localStatusApi()], server: { strictPort: true }, preview: { strictPort: true } },
  markdown: {
    shikiConfig: { themes: { light: 'github-light', dark: 'github-dark' }, wrap: true }
  }
});
