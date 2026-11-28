import type { Plugin } from 'vite';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pageRedirect, pageSeo, renderSeoHtml, seoConfig, type SeoEnvironment } from '../shared/seo';
import { crawlerResponse } from '../server/web';

export function seoDevPlugin(env: SeoEnvironment): Plugin {
  const localEnv = { ...env, APP_ENV: 'development' };
  return {
    name: 'mollyprobe-seo',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://localhost:5173');
        if (['/robots.txt', '/sitemap.xml'].includes(url.pathname)) {
          if (!['GET', 'HEAD'].includes(request.method ?? 'GET')) {
            response.statusCode = 405;
            response.setHeader('Allow', 'GET, HEAD');
            response.end();
            return;
          }
          const result = crawlerResponse(new Request(url, { method: request.method }), localEnv)!;
          response.statusCode = result.status;
          result.headers.forEach((value, name) => response.setHeader(name, value));
          response.end(await result.text());
          return;
        }
        response.setHeader('X-Robots-Tag', 'noindex, nofollow');
        const redirect = pageRedirect(url.pathname);
        if (redirect) {
          response.statusCode = 301;
          response.setHeader('Location', redirect + url.search);
          response.end();
          return;
        }
        if (!url.pathname.startsWith('/api') && !url.pathname.startsWith('/@') && !url.pathname.startsWith('/src/') && !url.pathname.includes('.')) {
          if (pageSeo(url.pathname, seoConfig(localEnv, url)).status === 404) {
            try {
              const html = await server.transformIndexHtml(url.pathname, await readFile(resolve(server.config.root, 'index.html'), 'utf8'), url.pathname + url.search);
              response.statusCode = 404;
              response.setHeader('Content-Type', 'text/html; charset=utf-8');
              response.end(request.method === 'HEAD' ? undefined : html);
            } catch (error) { next(error); }
            return;
          }
        }
        next();
      });
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        // Production HTML is rendered by the Worker using its runtime settings.
        if (!context.server) return html;
        const url = new URL(context.originalUrl ?? context.path, 'http://localhost:5173');
        return renderSeoHtml(html, url.pathname, seoConfig(localEnv, url));
      },
    },
  };
}
