import { noIndex, pageRedirect, pageSeo, renderSeoHtml, robotsTxt, seoConfig, sitemapXml, type SeoEnvironment } from '../shared/seo';

type Assets = Record<string, [string, string]>;
export function productionHttpsRedirect(request:Request,env:SeoEnvironment):Response|null {
  const url=new URL(request.url);
  if(env.APP_ENV!=='production'||url.protocol!=='http:')return null;
  url.protocol='https:';
  return Response.redirect(url.toString(),308);
}
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
};
export function crawlerResponse(request: Request, env: SeoEnvironment): Response | null {
  const url = new URL(request.url);
  if (!['/robots.txt', '/sitemap.xml'].includes(url.pathname)) return null;
  const config = seoConfig(env, url);
  const robots = url.pathname === '/robots.txt';
  return new Response(request.method === 'HEAD' ? null : robots ? robotsTxt(config) : sitemapXml(config), { headers: {
    ...securityHeaders, 'Content-Type': robots ? 'text/plain; charset=utf-8' : 'application/xml; charset=utf-8',
    'Cache-Control': 'no-cache', 'X-Robots-Tag': noIndex,
  } });
}
export function serveWeb(request: Request, env: SeoEnvironment, assets: Assets): Response {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD', 'X-Robots-Tag': noIndex } });
  const crawler = crawlerResponse(request, env);
  if (crawler) return crawler;
  const url = new URL(request.url);
  const config = seoConfig(env, url);
  const redirect = pageRedirect(url.pathname);
  if (redirect) return new Response(null, { status: 301, headers: { ...securityHeaders, Location: redirect + url.search, ...(!config.indexing ? { 'X-Robots-Tag': noIndex } : {}) } });
  const asset = Object.hasOwn(assets, url.pathname) ? assets[url.pathname] : null;
  if (asset && url.pathname !== '/index.html') {
    const body = Uint8Array.from(atob(asset[1]), char => char.charCodeAt(0));
    return new Response(request.method === 'HEAD' ? null : body, { headers: {
      ...securityHeaders, 'Content-Type': asset[0],
      'Cache-Control': url.pathname.startsWith('/assets/') ? 'public,max-age=31536000,immutable' : 'no-cache',
      ...(!config.indexing ? { 'X-Robots-Tag': noIndex } : {}),
    } });
  }
  const page = pageSeo(url.pathname, config);
  // Missing static files must not return an HTML SPA document with a 200 status.
  if (!assets['/index.html'] || (page.status === 404 && url.pathname.includes('.'))) return new Response('Not found', { status: 404, headers: { ...securityHeaders, 'X-Robots-Tag': noIndex } });
  const template = new TextDecoder().decode(Uint8Array.from(atob(assets['/index.html'][1]), char => char.charCodeAt(0)));
  return new Response(request.method === 'HEAD' ? null : renderSeoHtml(template, url.pathname, config), { status: page.status, headers: {
    ...securityHeaders, 'Content-Type': 'text/html; charset=utf-8', 'Content-Language': 'zh-CN',
    'Cache-Control': 'no-cache', 'X-Robots-Tag': page.robots,
  } });
}
