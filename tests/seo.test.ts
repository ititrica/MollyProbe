import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { noIndex, pageSeo, publicSiteUrl, seoConfig, sitemapPaths, type SeoEnvironment } from '../shared/seo';
import { serveWeb } from '../server/web';

const origin = 'https://mollyprobe.example';
const live: SeoEnvironment = { APP_ENV: 'production', PUBLIC_SITE_URL: origin, SEO_INDEXING: 'true', GOOGLE_SITE_VERIFICATION: 'google_test_token', BING_SITE_VERIFICATION: 'ABCDEF0123456789' };
const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const assets: Record<string, [string, string]> = {
  '/index.html': ['text/html; charset=utf-8', Buffer.from(template).toString('base64')],
  '/assets/app.js': ['application/javascript', Buffer.from('export {};').toString('base64')],
};
const get = (path: string, env = live, method = 'GET') => serveWeb(new Request(origin + path, { method }), env, assets);

describe('search metadata and crawl responses', () => {
  it('returns complete page metadata and verification in the initial HTML without JavaScript', async () => {
    const response = get('/rank?utm_source=qa');
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get('X-Robots-Tag')).toContain('index, follow');
    expect(html).toContain('<title data-mp-seo>AI 中转站排行榜 - MollyProbe</title>');
    expect(html).toContain(`rel="canonical" href="${origin}/rank"`);
    expect(html).toContain('name="google-site-verification" content="google_test_token"');
    expect(html).toContain('name="msvalidate.01" content="ABCDEF0123456789"');
    expect(html).toContain('property="og:image"');
    expect(html).toContain('模型指纹通过率');
    expect(html).toContain('智力通过率');
    expect(html).not.toContain('请求成功率');
    expect(html.match(/name="keywords"/g)).toHaveLength(1);
    expect(html).toContain('<h1>排行榜</h1>');
    expect(html).not.toContain('utm_source');
    expect(html).not.toContain('name="robots" content="noindex');
    expect(html.match(/<title\b/g)).toHaveLength(1);
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html.indexOf('name="google-site-verification"')).toBeLessThan(html.indexOf('</head>'));
    const data = JSON.parse(html.match(/type="application\/ld\+json">([^<]+)<\/script>/)![1]);
    expect(data['@graph'][0]).toMatchObject({ '@type': 'WebPage', url: origin + '/rank' });
  });
  it('provides a home-page site name and canonical URLs for existing aliases', async () => {
    for (const path of ['/', '/probe', '/full']) {
      const html = await get(path).text();
      expect(html).toContain(`rel="canonical" href="${origin}/"`);
      expect(html).toContain('"@type":"WebSite"');
      expect(html).toContain('"name":"MollyProbe"');
      expect(html).toContain('<h1>模型一致性检测</h1>');
      expect(html).toContain('AI 中转站检测：模型指纹与降智检测 - MollyProbe');
      for (const phrase of ['中转站检测','模型指纹检测','模型降智检测','快速、高级、完整三种模式']) expect(html).toContain(phrase);
      expect(html.match(/name="keywords"/g)).toHaveLength(1);
    }
    for (const [path, target] of [['/index.html', '/'], ['/leaderboard', '/rank'], ['/full/', '/full'], ['/admin/', '/admin']]) {
      expect(get(path).status).toBe(301);
      expect(get(path).headers.get('Location')).toBe(target);
    }
  });
  it.each(['/admin', '/reports/private-report-id'])('excludes %s before rendering', async path => {
    const response = get(path);
    const html = await response.text();
    expect(response.headers.get('X-Robots-Tag')).toBe(noIndex);
    expect(html).toContain(`name="robots" content="${noIndex}"`);
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('application/ld+json');
    expect(html).not.toContain('name="keywords"');
    expect(html).not.toContain('private-report-id');
  });
  it('keeps localhost, preview hosts, unconfigured origins and disabled indexing out of search', async () => {
    for (const [url, env] of [
      ['http://probe.localhost:5173/', live],
      ['https://preview.example/', live],
      [origin, { ...live, APP_ENV: 'development' }],
      [origin, { ...live, SEO_INDEXING: 'false' }],
      [origin, { ...live, PUBLIC_SITE_URL: '' }],
    ] as const) {
      const config = seoConfig(env, new URL(url));
      expect(config.indexing).toBe(false);
      const response = serveWeb(new Request(url), env, assets);
      expect(response.headers.get('X-Robots-Tag')).toBe(noIndex);
    }
    const html = await get('/', { APP_ENV: 'development' }).text();
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('application/ld+json');
    expect(html).not.toContain('google-site-verification');
  });
  it('lists only public canonical pages in XML and advertises the sitemap', async () => {
    const response = get('/sitemap.xml');
    expect(response.headers.get('Content-Type')).toContain('application/xml');
    const xml = await response.text();
    expect([...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1])).toEqual(sitemapPaths.map(path => origin + path));
    expect(xml).not.toMatch(/\/admin|\/reports|\/api|\/probe|\/full|\/leaderboard|<lastmod>/);
    const robots = await get('/robots.txt').text();
    expect(robots).toContain(`Sitemap: ${origin}/sitemap.xml`);
    expect(robots).not.toContain('Disallow: /admin');
    expect(await get('/robots.txt', {}).text()).toBe('User-agent: *\nDisallow: /\n');
    expect(await get('/sitemap.xml', {}).text()).not.toContain('<loc>');
  });
  it('returns real 404s and correct HEAD responses instead of a soft-404 SPA shell', async () => {
    for (const path of ['/does-not-exist', '/missing.xml', '/missing.js']) {
      expect(get(path).status).toBe(404);
      expect(get(path).headers.get('X-Robots-Tag')).toBe(noIndex);
    }
    for (const path of ['/', '/full', '/sitemap.xml', '/robots.txt', '/assets/app.js']) {
      const response = get(path, live, 'HEAD');
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('');
    }
    expect(get('/rank', live, 'POST').status).toBe(405);
  });
  it('keeps script/style assets crawlable and does not serialize unrelated environment values', async () => {
    expect(get('/assets/app.js').headers.get('X-Robots-Tag')).toBeNull();
    const html = await get('/', { ...live, GOOGLE_SITE_VERIFICATION: '"><script>alert(1)</script>', ADMIN_PASSWORD: 'must-not-appear' } as SeoEnvironment).text();
    expect(html).not.toContain('must-not-appear');
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('google-site-verification');
  });
  it('uses distinct metadata for public sections', () => {
    const config = seoConfig(live, new URL(origin));
    expect(sitemapPaths).toContain('/status');
    expect(new Set(sitemapPaths.map(path => pageSeo(path, config).title)).size).toBe(4);
    expect(new Set(sitemapPaths.map(path => pageSeo(path, config).description)).size).toBe(4);
  });
  it.each(['', 'not-a-url', 'http://mollyprobe.example', 'https://localhost', 'https://probe.localhost', 'https://127.0.0.1', 'https://[::1]', 'https://user:pass@mollyprobe.example', origin + '/path', origin + '?key=x', origin + '#fragment', origin + ':444'])('rejects invalid canonical origin %s', value => {
    expect(publicSiteUrl(value)).toBeNull();
  });
});
