# 搜索引擎设置

在自己的生产配置设置 `PUBLIC_SITE_URL=https://your-domain`、`APP_ENV=production`、`SEO_INDEXING=true`。仅完全匹配该 HTTPS origin 的公开页面开启索引；本地保持 noindex。

在 Google Search Console / Bing Webmaster Tools 添加自己的网址前缀资源，将 HTML meta 的 content 值分别写入 `GOOGLE_SITE_VERIFICATION` 与 `BING_SITE_VERIFICATION`。只填值，不填整个标签。重新构建/部署后检查首页源码中的验证码，再完成平台验证。

提交 `https://your-domain/sitemap.xml`。站点地图包含首页、记录、排行榜和 Status；后台、API、报告详情保持 noindex。报告对所有访问者可读与是否允许搜索引擎收录是独立设置。`/probe`、旧 `/full` canonical 指向首页。标题、描述、关键词、OG、JSON-LD、robots/sitemap 由服务端生成，客户端路由切换同步更新。

中文搜索信息集中于 `shared/seo.ts`：首页覆盖“中转站检测、模型指纹检测、模型降智检测、模型一致性检测”；记录页侧重检测记录与报告；榜单侧重中转站排名、指纹通过率和智力通过率；Status 侧重官方服务状态。仅调整 `<head>` 中的关键词、搜索结果标题与摘要；页面可见的标题、说明、导航文案及无 JavaScript 的正文均保持原样。搜索描述按实际功能编写，降智检测表述为风险参考，不宣称可以证明模型降智。

`keywords` 标签仅保留精简的主题词。Google 明确不使用该标签排名，因此关键词同时自然写入标题与准确的页面描述，不重复堆叠，也不添加隐藏关键词段落。见 [Google 关于关键词元标签的说明](https://developers.google.com/search/blog/2009/09/google-does-not-use-keywords-meta-tag) 和 [Google 支持的 meta 标记](https://developers.google.com/search/docs/crawling-indexing/special-tags)。

开发时公开 SEO 值可放在被忽略的 `.env.local`，修改后重启 Vite；不要将 Key/密码放进 VITE_*。站点地图提交不保证收录或排名。

参考：[Google 网站验证](https://support.google.com/webmasters/answer/9008080)、[Bing 网站验证](https://www.bing.com/webmasters/help/add-and-verify-site-12184f8b)。
