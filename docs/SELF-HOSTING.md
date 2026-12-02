# 自建服务器（Docker）

原生 Node.js 服务运行前端、API、检测队列与官方状态采集，数据存储在 SQLite WAL 数据库。无需 Cloudflare Workers、D1 或 Miniflare。

- 同时最多执行 6 个检测任务，其余按提交顺序排队；任一任务结束或停止后立即补位。
- 单任务快速最多 3 路，高级/完整最多 5 路，关闭并发后为串行。只重试失败请求，每项最多 3 次（含首次）。
- 状态采集独立运行，每 6 分钟一次，不占检测任务名额。
- 仅运行一个应用进程/容器，不能通过增加副本突破全站 6 任务上限。
- Key 只存在内存，重启会停止尚未结束的任务，需要重新提交；已发出的请求不自动重放。

## 安装

创建 `.env.server`（不要提交 Git）：

```dotenv
PUBLIC_SITE_URL=https://probe.example.com
ADMIN_PASSWORD=replace-with-at-least-16-random-characters
SEO_INDEXING=true
GOOGLE_SITE_VERIFICATION=
BING_SITE_VERIFICATION=
```

```sh
mkdir -p data
chmod 700 data
sudo chown 1000:1000 data
chmod 600 .env.server
docker compose -f compose.server.yaml up -d --build
```

容器仅发布 `127.0.0.1:18787`；使用 Nginx 反向代理并为专用域名配置 HTTPS。Nginx 必须覆盖传入的 `CF-Connecting-IP`，使用可信的客户端地址，不能直接转发用户任意提供的该头。容器内使用固定 `PUBLIC_SITE_URL` 校验来源和签发 Secure Cookie。健康检查为 `/healthz`，包含当前任务数和上限。

数据文件为 `data/mollyprobe.sqlite`，数据库密码哈希、用户会话、记录、榜单、配置与状态快照都位于此处。管理员改密后使用数据库哈希，环境变量只用于初始密码。

## 迁移与更新

先停止接收新任务，等待活动任务完成，再备份原数据库。D1 导出的 SQLite SQL 可导入空数据库；保留 `d1_migrations`，启动时自动应用尚未执行的迁移。不要用空库覆盖已有数据库。Status API 的现有快照可写入 `runtime_kv` 的 `status-v1` 项，采集器会继续按实际时间清理超出窗口的数据。

更新前备份，保留上一镜像以便回滚；不要删除数据目录。迁移 `0006_history_retention_150.sql` 将检测记录上限降至 150 条，优先清理最旧的可删除报告；锁定、运行中和排队任务保留，超出的活动任务结束后继续清理。榜单统计收据独立保留。生产备份使用 SQLite backup API 或停容器后复制数据库，不能在 WAL 活跃时只复制主文件。

报告汇总版本首次启动时会在 `data/backups/before-report-summary-*.sqlite` 保存一致性备份，再把历史记录转换为检测项目汇总。原分数、结论、版本、时间及统计收据保留，逐次原始回答和题面不再保存于运行数据库。备份包含迁移前数据，按私有备份保管。新检测的原始回答只用于内存评分，报告与 JSON 导出均只提供汇总结果；报告读取无需 Cookie，取消和审核权限保持独立。

本地开发库在检测全部结束后可使用 `node scripts/compact-reports.mjs /absolute/path/to/database.sqlite /absolute/path/to/backups` 完成相同备份与转换。该命令不会重新请求模型或重新评分。

迁移域名时先验证源站 HTTPS、后台登录、检测队列、记录和榜单，再解除原 Worker 的专用域名并更新该域名 DNS。保留旧 D1 和 Worker 作为迁移备份，不修改同域其他站点。
