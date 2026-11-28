# 架构

- `src/`：React/PanelUI 单页应用，导航、主题和语言组件常驻；后台只通过 `/admin` 进入。
- `shared/`：接口类型、检测模式、身份别名、SEO、官方 Status 模型。
- `server/index.ts`：Hono API，会话、鉴权、报告和公开记录。
- `server/queue.ts`：一个 Durable Object 对所有任务执行 FIFO；仅快速模式允许三份并发。凭据只保留在活跃对象内存。
- `server/lm-bank.ts` / `lm-provider.ts`：数字指纹、协议协商、流式解析和单请求重试。
- `server/full-check.ts`：高级四题质量和四题行为观察；`bazaar-check.ts`：完整基准计划、客观评分和区间汇总。
- `server/leaderboard.ts`：有效结果自动审核、周期限额、地址聚合。
- `server/status/`：官方状态适配、共享六分钟缓存、有限历史窗口。
- `drizzle/`：D1 SQLite 迁移，最多保留 500 条检测记录。
- `scripts/build-worker.mjs`：本地自包含 Worker 与 Cloudflare 静态资源 Worker 两种产物。

执行过但未持久化的采样不自动重复；运行中任务失去内存凭据会失败并提示重提。数字指纹身份、客观能力评分、观察性行为证据分别展示。当前基准与许可见 BENCHMARKS.md、THIRD_PARTY_NOTICES.md。
