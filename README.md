# MollyProbe

模型一致性检测、公开检测记录、中转站排行榜与模型厂商 Status。React 19 + PanelUI，Cloudflare Workers / D1 / Durable Objects；支持本地开发及 Docker。

源码：[ititrica/MollyProbe](https://github.com/ititrica/MollyProbe) · [AGPL-3.0-only](LICENSE)

## 检测模式

| 模式 | 请求项数 | 内容 | 并发 |
| --- | ---: | --- | --- |
| 快速 | 3 | Ikaleio/lm-detector 数字指纹 | 默认开启，可关闭 |
| 高级 | 144 | 模型家族识别、子模型识别、行为扩展指纹、模型质量 | 顺序 |
| 完整 | 最多 183 | 高级同组核心 + 安全性、接口完整性、多模态、签名验证 | 顺序 |

单项失败最多请求 3 次（包括首次与协议协商），仅重试失败项。请求数显示在提交按钮上方。检测消耗用户自己的 API 额度，可暂停。详细范围和评分限制见 [检测基准](docs/BENCHMARKS.md)。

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
- 勾选费用与公开结果同意项后提交。后端 FIFO 排队，公开记录只显示地址、模型、识别结果、时间。原始报告仅提交者和管理员可读，最多保留 500 条记录。
- API Key 只保留在活跃队列内存，不写入数据库或日志；服务重启或平台重建会中断未结束检测，不自动重放已发送的请求。
- 高级、完整的有效综合结果自动审核上榜；快速结果不自动上榜。相同站点按北京时间自然日/周/月最多计入 3/7/20 次，按地址合并。数据不足、演示数据不进入榜单。指纹与智力通过率按报告独立统计；身份或智力任一不通过，总结果即不相符。
- Status 每 6 分钟采集官方状态，保留最近 60 分钟；未知不会显示为正常。中、英、日三种界面语言。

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
