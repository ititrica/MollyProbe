export interface SeoEnvironment {
  APP_ENV?: string;
  PUBLIC_SITE_URL?: string;
  SEO_INDEXING?: string;
  GOOGLE_SITE_VERIFICATION?: string;
  BING_SITE_VERIFICATION?: string;
}
export interface SeoConfig {
  siteUrl: string | null;
  indexing: boolean;
  googleVerification?: string;
  bingVerification?: string;
}
export const siteDescription = 'MollyProbe 是 AI 中转站检测工具，提供模型指纹检测、模型一致性检测与模型降智检测参考。支持快速、高级、完整三种模式，通过公开指纹库和数学推理测试评估模型身份与能力表现，并提供公开检测报告和 AI 中转站排行榜。';
const publicPages = {
  '/status': {
    heading: 'Status', title: 'AI 厂商服务状态 - MollyProbe',
    description: '查询主要 AI 厂商官方服务状态，了解 AI API、网页聊天与开发工具的可用性和故障情况，查看实际采集时间及官方数据来源。',
    keywords: ['AI 服务状态', 'AI API 可用性', 'AI API 故障', 'OpenAI 服务状态', 'Claude 服务状态', 'Gemini 服务状态', 'MollyProbe'],
  },
  '/': {
    heading: '模型一致性检测', title: 'AI 中转站检测：模型指纹与降智检测 - MollyProbe', description: siteDescription,
    keywords: ['中转站检测', 'AI 中转站检测', '模型指纹检测', '模型降智检测', '模型一致性检测', '模型身份检测', 'AI 中转站排行榜', 'MollyProbe'],
  },
  '/history': {
    heading: '检测记录', title: '中转站检测记录与模型检测报告 - MollyProbe',
    description: '查看 MollyProbe 最近 150 条公开中转站检测记录与模型检测报告，查询模型指纹检测、身份一致性、数学推理测试的结论及项目汇总，了解模型降智检测参考和检测时间。',
    keywords: ['中转站检测记录', '模型检测报告', '模型指纹检测结果', '模型降智检测结果', '模型一致性检测', 'MollyProbe'],
  },
  '/rank': {
    heading: '排行榜', title: 'AI 中转站排行榜 - MollyProbe',
    description: '依据真实检测结果汇总 AI 中转站排行榜，查看模型指纹通过率、智力通过率与有效检测次数，辅助比较中转 API 的模型身份一致性和推理表现。',
    keywords: ['AI 中转站排行榜', '中转站排名', '中转站检测', '模型指纹通过率', '模型智力通过率', 'AI API 评测', 'MollyProbe'],
  },
} as const;
export const sitemapPaths = ['/', '/history', '/rank', '/status'];
const aliases: Record<string, string> = { '/probe': '/', '/full': '/', '/leaderboard': '/rank', '/index.html': '/' };
export const noIndex = 'noindex, nofollow';

export function pageRedirect(pathname: string): string | null {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (clean === '/index.html') return '/';
  if (clean === '/leaderboard') return '/rank';
  if (clean !== pathname && pageSeo(clean, { siteUrl: null, indexing: false }).status === 200) return clean;
  return null;
}

export function publicSiteUrl(raw?: string): string | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash || url.pathname !== '/') return null;
    if (!url.hostname.includes('.') || /^[\d.]+$/.test(url.hostname) || /(?:^|\.)(?:localhost|local|internal)$/.test(url.hostname) || url.hostname.includes(':')) return null;
    return url.origin;
  } catch { return null; }
}
const verification = (value?: string) => value && /^[A-Za-z0-9_-]{1,256}$/.test(value) ? value : undefined;
export function seoConfig(env: SeoEnvironment, requestUrl: URL): SeoConfig {
  const siteUrl = publicSiteUrl(env.PUBLIC_SITE_URL);
  return {
    siteUrl,
    indexing: !!siteUrl && env.APP_ENV === 'production' && env.SEO_INDEXING === 'true' && requestUrl.origin === siteUrl,
    googleVerification: verification(env.GOOGLE_SITE_VERIFICATION),
    bingVerification: verification(env.BING_SITE_VERIFICATION),
  };
}
export function pageSeo(pathname: string, config: SeoConfig) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const canonicalPath = aliases[path] ?? path;
  const page = Object.hasOwn(publicPages, canonicalPath) ? publicPages[canonicalPath as keyof typeof publicPages] : undefined;
  const admin = path === '/admin';
  const report = /^\/reports\/[^/]+$/.test(path);
  const heading = page?.heading ?? (admin ? '管理后台' : report ? '检测报告' : '页面不存在');
  const canonical = page && config.siteUrl ? config.siteUrl + canonicalPath : null;
  return {
    heading,
    title: page?.title ?? `${heading} - MollyProbe`,
    description: page?.description ?? (admin ? 'MollyProbe 管理后台。' : report ? 'MollyProbe 检测报告。' : '此页面不存在。'),
    keywords: page?.keywords ?? [],
    status: page || admin || report ? 200 : 404,
    public: !!page,
    canonical,
    robots: page && config.indexing ? 'index, follow, max-image-preview:large' : noIndex,
    structuredData: page && config.siteUrl ? {
      '@context': 'https://schema.org',
      '@graph': [
        ...(canonicalPath === '/' ? [{ '@type': 'WebSite', '@id': config.siteUrl + '/#website', name: 'MollyProbe', url: config.siteUrl + '/', description: siteDescription, inLanguage: 'zh-CN' }] : []),
        { '@type': 'WebPage', '@id': canonical + '#webpage', url: canonical, name: page.title, description: page.description, keywords: page.keywords.join(', '), inLanguage: 'zh-CN', isPartOf: { '@id': config.siteUrl + '/#website' } },
      ],
    } : null,
  };
}
export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}
export function renderPageHead(pathname: string, config: SeoConfig): string {
  const page = pageSeo(pathname, config);
  const meta = (name: string, value: string, property = false) => `<meta data-mp-seo ${property ? 'property' : 'name'}="${name}" content="${escapeHtml(value)}">`;
  const tags = [
    `<title data-mp-seo>${escapeHtml(page.title)}</title>`,
    meta('description', page.description), meta('robots', page.robots), meta('application-name', 'MollyProbe'),
    meta('og:site_name', 'MollyProbe', true), meta('og:type', 'website', true), meta('og:locale', 'zh_CN', true),
    meta('og:title', page.title, true), meta('og:description', page.description, true),
    meta('twitter:card', 'summary'), meta('twitter:title', page.title), meta('twitter:description', page.description),
  ];
  if (page.keywords.length) tags.push(meta('keywords', page.keywords.join(', ')));
  if (page.canonical) tags.push(`<link data-mp-seo rel="canonical" href="${escapeHtml(page.canonical)}">`, meta('og:url', page.canonical, true));
  if (config.siteUrl && page.public) {
    const image = config.siteUrl + '/branding/mollyprobe.webp';
    tags.push(meta('og:image', image, true), meta('og:image:type', 'image/webp', true), meta('og:image:width', '693', true), meta('og:image:height', '693', true), meta('og:image:alt', 'MollyProbe Logo', true), meta('twitter:image', image), meta('twitter:image:alt', 'MollyProbe Logo'));
  }
  if (page.structuredData) tags.push(`<script data-mp-seo type="application/ld+json">${JSON.stringify(page.structuredData).replace(/</g, '\\u003c')}</script>`);
  return tags.join('\n');
}
export function renderSeoHtml(html: string, pathname: string, config: SeoConfig): string {
  const head = [renderPageHead(pathname, config),
    `<meta name="mollyprobe:site-url" content="${escapeHtml(config.siteUrl ?? '')}">`,
    `<meta name="mollyprobe:indexing" content="${config.indexing}">`,
    ...(config.googleVerification ? [`<meta name="google-site-verification" content="${escapeHtml(config.googleVerification)}">`] : []),
    ...(config.bingVerification ? [`<meta name="msvalidate.01" content="${escapeHtml(config.bingVerification)}">`] : []),
  ].join('\n');
  const page = pageSeo(pathname, config);
  // A real no-JavaScript fallback, using the same navigation and heading as the
  // app. Script-enabled visits keep their existing initial layout without a flash.
  const shell = `<noscript><header><a href="/">MollyProbe</a><nav aria-label="主导航">${sitemapPaths.map(path => `<a href="${path === '/' ? '/probe' : path}">${publicPages[path as keyof typeof publicPages].heading}</a>`).join(' ')}</nav></header><main><h1>${page.heading}</h1><p>请启用 JavaScript 后使用检测功能。</p></main></noscript>`;
  return html.replace(/<!--mollyprobe:seo:start-->[\s\S]*?<!--mollyprobe:seo:end-->/, `<!--mollyprobe:seo:start-->\n${head}\n<!--mollyprobe:seo:end-->`)
    .replace('<!--mollyprobe:shell-->', shell);
}
export function robotsTxt(config: SeoConfig): string {
  if (!config.indexing || !config.siteUrl) return 'User-agent: *\nDisallow: /\n';
  // Admin/report noindex headers must remain crawlable. APIs reject mutations
  // and carry noindex headers; public GET APIs remain available for JS rendering.
  return `User-agent: *\nAllow: /\n\nSitemap: ${config.siteUrl}/sitemap.xml\n`;
}
export function sitemapXml(config: SeoConfig): string {
  const urls = config.indexing && config.siteUrl ? sitemapPaths.map(path => `  <url><loc>${escapeHtml(config.siteUrl + path)}</loc></url>\n`).join('') : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}</urlset>\n`;
}
