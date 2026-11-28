import { getLanguage, t } from './i18n';
import { publicSiteUrl, renderPageHead } from '../../shared/seo';

/** Keep SPA navigation consistent with the metadata returned on a direct visit. */
export function updatePageSeo(pathname: string) {
  const siteUrl = publicSiteUrl(document.querySelector<HTMLMetaElement>('meta[name="mollyprobe:site-url"]')?.content);
  const indexing = document.querySelector<HTMLMetaElement>('meta[name="mollyprobe:indexing"]')?.content === 'true';
  const template = document.createElement('template');
  template.innerHTML = renderPageHead(pathname, { siteUrl, indexing });
  document.head.querySelectorAll('[data-mp-seo]').forEach(node => node.remove());
  document.head.appendChild(template.content);
  if(getLanguage()!=='zh') {
    const name=pathname==='/history'?'检测记录':pathname.startsWith('/reports/')?'检测报告':pathname==='/rank'||pathname==='/leaderboard'?'排行榜':pathname==='/status'?'Status':pathname==='/admin'?'管理后台':'模型一致性检测';
    document.title=t(name)+' - MollyProbe';
    const ogTitle=document.querySelector<HTMLMetaElement>('meta[property="og:title"]');
    if(ogTitle)ogTitle.content=document.title;
  }
}
