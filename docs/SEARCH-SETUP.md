# 搜索引擎设置

在自己的生产配置设置 `PUBLIC_SITE_URL=https://your-domain`、`APP_ENV=production`、`SEO_INDEXING=true`。仅完全匹配该 HTTPS origin 的公开页面开启索引；本地保持 noindex。

在 Google Search Console / Bing Webmaster Tools 添加自己的网址前缀资源，将 HTML meta 的 content 值分别写入 `GOOGLE_SITE_VERIFICATION` 与 `BING_SITE_VERIFICATION`。只填值，不填整个标签。重新构建/部署后检查首页源码中的验证码，再完成平台验证。

提交 `https://your-domain/sitemap.xml`。站点地图包含首页、记录、排行榜和 Status；后台、API、报告详情保持 noindex。`/probe`、旧 `/full` canonical 指向首页。标题、描述、OG、JSON-LD、robots/sitemap 由 Worker 生成，客户端路由切换同步更新。

开发时公开 SEO 值可放在被忽略的 `.env.local`，修改后重启 Vite；不要将 Key/密码放进 VITE_*。站点地图提交不保证收录或排名。

参考：[Google 网站验证](https://support.google.com/webmasters/answer/9008080)、[Bing 网站验证](https://www.bing.com/webmasters/help/add-and-verify-site-12184f8b)。
