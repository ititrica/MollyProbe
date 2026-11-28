# Cloudflare 部署

使用独立 Worker、D1 和 SQLite Durable Objects，不共享其他项目的数据库。此仓库不包含任何账号 ID、生产密码、验证码或数据库副本。

1. `npm ci`，运行检查和 `npm run build`。
2. 复制 `wrangler.production.example.jsonc` 为 `wrangler.production.jsonc`。填写自己的域名、Worker 名与 D1 数据库 ID。后者被 Git 忽略。
3. 登录 Cloudflare：`npx wrangler login`；创建独立库：`npx wrangler d1 create mollyprobe-production`，将返回的 ID 填入配置。
4. 写入管理员 Secret：`npx wrangler secret put ADMIN_PASSWORD --config wrangler.production.jsonc`，使用至少 16 位随机密码，不写到 vars。
5. 迁移与部署：

```sh
npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc
npx wrangler deploy --config wrangler.production.jsonc --upload-source-maps=false
```

配置使用自定义域名、统一路径。仅绑定自己的专用域名；不要覆盖同账号其他站点。先备份已有数据库，正常更新不清空数据。开发、Docker 与云端数据库互相独立。

前端静态资源直接托管；HTML、API、robots/sitemap 由 Worker 处理。未公开后台入口仍为 `/admin`，需要登录并使用独立 Cookie。源码入口指向本仓库，修改版部署应指向对应源码。

Status 首次访问后启动共享采集，每 6 分钟一轮，保留 60 分钟。API Key 仅在任务进程内存中；重启、部署或平台实例重建会使进行中检测中断。已发送请求不会自动重放。部署前等待活动任务结束。

验证 HTTPS、静态资源、API、后台鉴权、robots/sitemap 与实际状态采集。免费额度不是无限资源保证；实际限制以账号配置与 Cloudflare 官方文档为准。

参考：[Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)、[Static Assets](https://developers.cloudflare.com/workers/static-assets/binding/)。
