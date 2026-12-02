# MollyProbe

模型一致性检测、公开检测记录、中转站排行榜与模型厂商 Status。React 19 + PanelUI，Cloudflare Workers / D1 / Durable Objects；支持本地开发及 Docker。

源码：[ititrica/MollyProbe](https://github.com/ititrica/MollyProbe) · [AGPL-3.0-only](LICENSE)

## 检测模式

| 模式 | 请求项数 | 内容 | 并发 |
| --- | ---: | --- | --- |
| 快速 | 3 | Ikaleio/lm-detector 数字指纹 | 默认 3 路，可关闭 |
| 高级 | 105 | 共用数组指纹 + 腾讯身份交叉核验、多语言分布指纹 + GSM8K 数学推理 | 默认 5 路，可关闭 |
| 完整 | 最多 198 | 高级全部项目 + 接口与内容审计、上下文完整性、适用的原生协议验证 | 默认 5 路，可关闭 |

单项失败最多请求 3 次（包括首次与协议协商），仅重试失败项；依赖前置样本的对照和签名链按顺序执行。关闭并发后逐项测试。请求数显示在提交按钮上方。高级含 80 次、完整含 160 次 PAMELA 分布采样；完整的 7 个原生协议请求在非 Anthropic 协议下跳过。检测消耗用户自己的 API 额度，可暂停。详细范围和评分限制见 [检测基准](docs/BENCHMARKS.md)。

## 本地开发

要求 Node.js 22+、npm。安装后执行：

```sh
npm ci
npm run setup
npm run db:migrate
npm run dev:api
```

另开终端执行 `npm run dev`，访问 [http://probe.localhost:5173/probe](http://probe.localhost:5173/probe)。记录、榜单、Status、后台分别位于 `/history`、`/rank`、`/status`、`/admin`。后台不显示在导航中，密码由 setup 写入被忽略的 `.dev.vars`；已有密码不会覆盖。

本地 API 默认监听 8787。`.wrangler/` 是开发数据库，不要删除。全新检出不含记录、密码或浏览器预设。

## 使用与数据

- 填写公网 HTTPS Base URL、API Key、模型 ID。可获取模型列表，也可手输。支持自动协商 OpenAI Chat Completions、Responses 和 Anthropic Messages。
- 预设默认名称为“默认”；只填站点名称即可保存。保存包含当前 Key，仅存于本浏览器。
- 勾选费用与公开结果同意项后提交。后端 FIFO 排队，完整检测报告对所有访问者公开，无需原浏览器 Cookie，最多保留 150 条记录。停止检测与后台审核仍须校验操作权限。
- 报告按检测项目汇总：三组数组分别保留，多语言分布、数学推理等各一条。逐次原始回答与测试题面只保留在任务内存；数据库保存原有评分、结论、版本与项目结果。运行期间另保存进度计数，结束后移除逐次进度。
- API Key 只保留在活跃队列内存，不写入数据库或日志；服务重启或平台重建会中断未结束检测，不自动重放已发送的请求。
- 高级、完整的有效综合结果自动审核上榜；快速结果不自动上榜。每次有效测试均纳入统计；同站点、同模型且指纹/智力结论一致的结果，从首次有效结果起 6 小时内合并计一次，之后重新计数，无日/周/月次数上限。榜单按地址合并。数据不足、演示数据不进入榜单。指纹与智力通过率按去重后的有效结果独立统计；身份或智力任一不通过，总结果即不相符。
- Status 每 6 分钟采集官方状态，保留最近 60 分钟；未知不会显示为正常。中、英、日三种界面语言。
- 管理后台的「站点设置 → 修改密码」可更新密码。需输入当前密码并确认至少 16 位的新密码；成功后所有管理员重新登录。新密码以加盐 PBKDF2 哈希保存在 D1，重新部署不会覆盖。

## 构建与部署

```sh
npm run typecheck
npm test
npm run build
```

[Docker](docs/DOCKER.md) · [Cloudflare](docs/CLOUDFLARE.md) · [搜索引擎设置](docs/SEARCH-SETUP.md)

Cloudflare 生产配置从 `wrangler.production.example.jsonc` 复制并填写自己的资源。`wrangler.production.jsonc`、`.env*`、`.dev.vars*`、运行数据库和备份不进入源码仓库。Docker 默认仅映射本机 `127.0.0.1:18787`。

## 许可

Copyright (c) 2026 MollyProbe contributors. 项目代码采用 **GNU AGPL v3 only**；部署修改版时，须按该许可向网络使用者提供相应源码。导航中的 GitHub 入口提供源码访问；派生部署应更新为对应源码地址。

公开指纹、题库、评分规则与第三方组件保留原版权及许可，见 [第三方声明](THIRD_PARTY_NOTICES.md)。厂商图标和商标归对应权利人，软件许可不授予商标权。未包含非商业限定的旧 meow 实现或 Commons Clause 状态组件。

## 自建服务器（Docker）

参见 [自建部署说明](docs/SELF-HOSTING.md)。生产版本使用原生 Node.js 和 SQLite；同时执行最多 6 个检测任务，其余 FIFO 排队。每个任务的快速 3 路、高级/完整 5 路并发和串行开关保持不变。
