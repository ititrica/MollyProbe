# 架构

- `src/`：React/PanelUI 单页应用，导航、主题和语言组件常驻；后台只通过 `/admin` 进入。
- `shared/`：接口类型、检测模式、身份别名、SEO、官方 Status 模型。
- `server/index.ts`：Hono API，会话、鉴权、报告和公开记录。
- `server/queue.ts` / `sampling-plan.ts`：一个 Durable Object 对所有任务执行 FIFO；快速最多 3 路，高级与完整最多 5 路，默认开启，关闭后串行。请求完成即补位，每个闹钟的入场窗口为 30 秒，之后排空在途请求再交接。按探针 ID 调度、保存乱序返回的结果，依赖链等待前置样本结束。凭据只保留在活跃对象内存。
- `server/lm-bank.ts` / `lm-provider.ts`：数字指纹、协议协商、流式解析和单请求重试。
- `server/engine-plan.ts`：高级/完整计划，三组数组去重、腾讯审计、高级 80 次 / 完整 160 次 PAMELA、20 道 GSM8K 及原生签名依赖。
- `server/aig/`：腾讯算法的 TypeScript 适配、PAMELA 归一化/JSD、原生协议签名、流式证据及 GSM8K 客观评分；`identity.ts` 负责强优势、候选接近和参考库覆盖的身份汇总策略。原始 Python 和参考数据在 `server/vendor/tencent-api-checker/`；原题/答案在 `server/vendor/gsm8k/`。
- `shared/assessment.ts`：独立身份、智力及双核心否决；当前版本为 `dual-core-aig-gsm8k-v1`。旧报告保留原版本和结果，旧执行器不再参与新任务。
- `server/leaderboard.ts`：有效结果自动审核、同站点/模型/核心结论的 6 小时去重、地址聚合。收据保存模型且独立于历史记录保留期，不再设周期次数上限。
- `server/status/`：官方状态适配、共享六分钟缓存、有限历史窗口。
- `drizzle/`：D1 SQLite 迁移，最多保留 500 条检测记录。
- `scripts/build-worker.mjs`：本地自包含 Worker 与 Cloudflare 静态资源 Worker 两种产物。

执行过但未持久化的采样不自动重复；运行中任务失去内存凭据会失败并提示重提。数字指纹身份、客观能力评分、观察性行为证据分别展示。当前基准与许可见 BENCHMARKS.md、THIRD_PARTY_NOTICES.md。
