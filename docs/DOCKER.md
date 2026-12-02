# 本地 Docker

仅在本机运行，不推送镜像或开放公网。默认地址为 `http://localhost:18787`，页面路径与开发预览一致：`/probe`、`/full`、`/history`、`/rank`、`/status`、`/admin`。

容器提供编译后的 React 页面与本地 workerd/Miniflare 运行时，支持现有 D1 SQLite 数据库和 Durable Object 检测队列。它使用项目已经锁定的运行时版本，面向本地使用，不依赖 Cloudflare 账号。搜索引擎收录保持关闭。

## 启动与维护

项目目录中已有 `.dev.vars` 时，直接运行：

```sh
docker compose up -d --build --wait
docker compose ps
docker compose logs --tail 100
```

全新检出先运行 `npm run setup` 生成 `.dev.vars`；已有文件不会覆盖。Compose 将该文件以只读 secret 挂载，启动器只读取 `ADMIN_PASSWORD`，密码不写入镜像或 Compose 环境变量。

默认仅映射 `127.0.0.1:18787`。需要其他空闲端口时，在同一项目目录使用 `MOLLYPROBE_PORT=端口 docker compose up -d --wait`，后续维护沿用同一端口设置。原开发服务 `5173` / `8787` 可同时运行。

```sh
docker compose restart
docker compose stop
docker compose down
```

`down` 保留数据卷。不要使用 `docker compose down -v` 或删除 `mollyprobe-data`，这会删除 Docker 数据。更新代码后使用 `docker compose up -d --build --wait`，已有数据卷会继续使用，尚未应用的迁移在启动时执行。

## 数据

- 镜像：`mollyprobe:local`。
- 持久化卷：`mollyprobe-data`，挂载到 `/data`，D1 与任务队列状态保存在 `/data/v3`。
- Docker 与开发数据库各自写入，不实时同步。
- 容器重建和正常重启保留记录、设置、管理员会话和数据库结构。
- API Key 不持久化；与开发运行时一样，重启会使当时尚未结束的检测无法继续，需重新提交。停止前先等正在运行的检测完成。

## 首次导入开发记录

仅对**全新的空数据卷**执行。源开发数据库不被覆盖，脚本会检查活动检测任务并使用 SQLite backup API 取一致性快照。

```sh
python3 scripts/docker-snapshot.py --output .docker/seed-initial
docker compose build
docker compose create
docker compose cp .docker/seed-initial/. mollyprobe:/data
docker compose up -d --wait
```

已启动过的容器不要重复覆盖 `/data`；先备份并单独规划数据合并。快照含检测记录与会话，`.docker/` 已同时被 Git 和 Docker 构建忽略；原 `.wrangler/state` 也不进入镜像。


参考：[Cloudflare 本地运行时](https://developers.cloudflare.com/workers/testing/miniflare/)、[Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/)。

## 2026-11-28 本地更新

已重建花型动画与自动审核版本。在重建前，按本次用户指令清理开发环境 6 条、Docker 7 条既有测试记录及对应审核日志；保留配置、管理员密码和会话。清理前的独立备份保存在 `.docker/pre-flower-20261128/`（已排除在 Git 与镜像构建上下文外）。

后续正常构建不会自动清空数据库。迁移 `0002_automatic_ranking.sql` 保存站点统计收据，独立于 150 条公开记录的保留上限。`0004_ranking_six_hour_results.sql` 补存模型并将旧次数上限改为 6 小时同结果去重；升级会重新汇总原有有效结果，不清空数据。

## Status 与多语言更新

新镜像包含独立的 StatusCollector Durable Object，缓存与 60 分钟观测历史保存在现有数据卷内；状态请求不写入检测历史。三语言偏好保存在各浏览器。此次测试使用临时数据库，没有向开发或 Docker 数据库添加测试检测；重建前两边公共记录均为空，保留设置、密码、会话与数据卷。

Status 后续精简为 13 家，Grok 接入官方原生 JSON、DeepSeek 改用经过页面身份校验的官方托管 JSON；每次读取和后台轮询清理 60 分钟窗口之外的缓存记录。正常镜像重建保留检测数据与配置。
