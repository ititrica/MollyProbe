# 厂商状态

入口 `/status`。导航中位于排行榜之后，每个厂商一张卡片；不按国内外或 API/Chat/Work 分栏。每张卡片展示该厂商的主要 API、网页聊天、编程/工作产品。

## 数据与历史

- 固定官方来源清单：`server/status/catalog.ts`。当前保留 13 家：OpenAI、Anthropic、Google、DeepSeek、Kimi、MiniMax、xAI / Grok、Mistral、Cohere、Perplexity、GitHub、Cursor、Windsurf。MiniMax 只显示 API。未映射的个别产品明确显示无数据，不以首页 HTTP 200 代替健康状态。
- `StatusCollector` Durable Object 在首次访问后启动持久化 alarm，按六分钟时间格边界统一采集（00、06、12 分等），关闭浏览器后仍继续。所有访客共享缓存；前端每 6 分钟读取，启动采集时短暂加快读取。
- 只发出无需密钥的公开状态请求，不消耗模型 token，也不进入检测队列。限制 4 个并发、每次请求 20 秒，同源失败最多重试至 3 次（含首次，最多 39 个请求）、每响应 3 MiB；拒绝重定向。单个来源失败不影响其他厂商。
- 卡片状态条记录最近 60 分钟的 10 个六分钟窗口。空白历史、采集失败、停机间隔用灰色表示，不伪造过去的正常记录。首次访问立即采集，此后与状态条时间格对齐；一个窗口内重复采集替换该窗口，最多保留 10 个窗口。读缓存与后台 alarm 都会持久化清理超出可见窗口的状态、时间和组件明细；已移除厂商及服务同步从缓存删除，停机后首次读取也会清理。
- 当前状态直接显示绿色“正常”、黄色“性能下降”、红色“不可用”；维护保留黄色“维护中”，采集失败、没有映射或更新过期为灰色。以官方组件状态为准，不把事件的影响等级直接当作全产品中断。
- 每个服务保存最后成功时间。失败后保留最后结果供查看，但前端转为未知状态；超过 18 分钟无更新标记延迟。
- 状态缓存和观测历史保存在独立 Durable Object 中，不进入公共检测记录、排行或审核配额。

## 已验证来源

| 提供商 | 官方状态入口 | 范围 |
| --- | --- | --- |
| OpenAI | https://status.openai.com/ | OpenAI API、ChatGPT、Codex / ChatGPT Work |
| Anthropic | https://status.claude.com/ | Claude API、Claude 网页（claude.ai）、Claude Code / Cowork |
| Google | https://status.cloud.google.com/ 与 https://www.google.com/appsstatus/dashboard/ | Vertex AI Gemini、Workspace Gemini、Code Assist / 企业版 Antigravity；不代表所有消费版 Gemini 服务 |
| DeepSeek | https://status.deepseek.com/ | API 与网页服务；读取官方托管方的当前 JSON，并校验页面 ID 和自定义域名 |
| Kimi | https://status.moonshot.cn/ | SaaS/Open API、Kimi、Kimi Code，使用组件分组避免混淆网页内部 API |
| MiniMax | https://status.minimax.io/ | 国际 API 模型组件；使用官方当前 JSON 并校验页面身份，不推断国内 API 与 Agent 状态 |
| Mistral | https://status.mistral.ai/ | API 与 Vibe；summary 失败时使用官方 components 接口；Le Chat 暂无映射 |
| Cohere | https://status.cohere.com/ | 公开 API 模型与端点 |
| Perplexity | https://status.perplexity.com/ | API、Website、Computer |
| GitHub | https://www.githubstatus.com/ | Copilot，排除 Git 操作与其他 GitHub 服务 |
| xAI / Grok | https://status.x.ai/ | Grok API、网页聊天、Grok Build / Bot |
| Cursor | https://status.x.ai/ | Grok Build and Cursor 组件与第三方模型提供方；使用原生摘要，与 Grok 共用一次请求 |
| Windsurf | https://status.windsurf.com/ | Cascade / Tab，不包括 Netlify |

2026-11-28 核对了官方页面的实际请求：

- Grok：`https://data.x.ai/status/summary.json`。此原生摘要包含 Grok API 和网页组件；旧兼容端点仅覆盖 Cursor，已移除。
- DeepSeek：官方页面使用 `/api/status-page/6410630422455/summary/active`。自定义域名在本地 workerd 中间歇性 TLS 握手失败；其 DNS CNAME 为 `cn.statuspage.flashduty.com`，生产优先读取官方域名的同路径 JSON，本地 TLS 失败时再读取这个官方托管域名；这两个地址均在固定白名单内。解析时必须验证 `page_id=6410630422455`、`custom_domain=status.deepseek.com`，否则拒绝数据。当前故障以 `affected_components` 为准，不从历史日历推断。

来源变更、组件改名、无法解析时显示无数据，不能把全站绿色状态直接套到缺少映射的产品。`tests/status.test.ts` 覆盖分组、异常隔离、真实 Workers 运行时、缓存 alarm 与历史缺口。

## 图标与语言

`public/brands/` 保存厂商官网公开 favicon，实际 URL 见 `public/brands/sources.json`。不修改其颜色或把商标视为本项目原创。图标失败时回退首字，不影响状态读取。

界面支持中文、English、日本語。右上角语言菜单保存在浏览器 `mollyprobe.language`；切换不刷新页面，不重置检测表单或任务。题库、原始回答、用户备注和模型 ID 保留原文。

## 部署选择

现有代码原生使用 Workers、D1 和 Durable Objects，直接采用 Cloudflare 的改造量较小。需要掌控检测出口、任务并发和运维时，可以使用自建生产后端并让 Cloudflare 提供域名、防护与静态资源加速，但需先完成后端运行时和存储的生产化适配。

当前 Docker 使用本地 Miniflare/workerd，只用于本地运行验证，不等于生产级自建部署。Cloudflare 生产入口为 `https://probe.mollycloud.org/status`，部署配置与维护见 [CLOUDFLARE.md](CLOUDFLARE.md)。

参考：https://developers.cloudflare.com/durable-objects/platform/limits/ 与 https://developers.cloudflare.com/workers/testing/miniflare/。
