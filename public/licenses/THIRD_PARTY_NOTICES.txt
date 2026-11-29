# Third-party notices / 第三方声明

更新日期：2026-11-29。MollyProbe 原创代码（含管理员改密、任务队列与榜单汇总）按 AGPL-3.0-only 分发；完整许可见 [LICENSE](LICENSE)，版权和源码地址见 [NOTICE](NOTICE)。第三方独立作品保留以下许可。构建时会将适用许可原文同步到 `public/licenses/`，随站点和镜像分发。

## 检测动画与样本状态

- Bloub 提供眼位投影、胶囊眼形、眨眼节奏、弹出曲线，以及专注、困惑、怀疑、无趣的原生表情参数。MollyProbe 根据重试、失败和检测结果短暂切换表情。MollyProbe 调整结束时的视线与眼形，并用相同的圆润几何自行绘制右上角放大的勾、叉、问号与加载三点。Copyright (c) 2026 Jérémy Perret。[固定版本](https://github.com/jeremy-prt/bloub/tree/b4bb3c1b5f93c7b87a2e8d620f667c4093d97749) · [MIT 许可原文](public/licenses/bloub.txt)
- 样本状态指示器为 MollyProbe 自行实现的 React/SVG/CSS 组件，按本项目 AGPL-3.0 分发。旧 Commons Clause 实现未包含在开源版本。

## Ikaleio/lm-detector

快速检测采用 MIT 许可的公开数字指纹库，固定版本为 [643587185bf9c54b0c94ec6b2bed600f764177ec](https://github.com/Ikaleio/lm-detector/tree/643587185bf9c54b0c94ec6b2bed600f764177ec)。Copyright (c) 2026 xqy2006。项目保留[完整许可](server/vendor/lm-detector/LICENSE)。

- `server/vendor/lm-detector/shared_detector.bin` 是该提交的原始检测器权重，SHA-256 为 `72002fd126b9be41bfab515199c07f416e66a18a9e1b529383864d42f4f8453c`。
- `bank.json` 按上游 SDK 使用的字段保留 77 个参考模型的元数据。`core.mjs` 从该提交的共享实现打包，含题目生成、数字解析、请求格式、响应解析和指纹评分。
- 上游将 `gpt-6-astra` 和 `gpt-6.1-sol` 合并为同一指纹类别，内部 ID 为 `gpt-6-astra`。MollyProbe 按该类别比较请求名，并在报告中显示上游类别名称。[上游数据变更记录](https://github.com/Ikaleio/lm-detector/blob/643587185bf9c54b0c94ec6b2bed600f764177ec/docs/content/docs/reference/data.mdx#L210-L212)
- `tests/fixtures/lm-haiku-outputs.json` 来源为同一提交 `sdk/conformance/analyze.json` 的首组对照输入，仅用于本地测试。

## Tencent AI-Infra-Guard api_checker

固定提交 [cae129bc7ad58423f555b4bb66a113a405a190f0](https://github.com/Tencent/AI-Infra-Guard/tree/cae129bc7ad58423f555b4bb66a113a405a190f0/services/api_checker)。原项目采用 Apache-2.0；保留 [LICENSE](server/vendor/tencent-api-checker/LICENSE)、[原始第三方声明](server/vendor/tencent-api-checker/THIRD_PARTY_NOTICES.md)、三份原始 Python 算法和数据。MollyProbe 将适用算法移植为 TypeScript，合并重复随机数检测，加入队列、流式、协议协商和失败重试。范围及与上游差异见 [基准说明](docs/BENCHMARKS.md)；逐文件校验见 [来源清单](server/vendor/tencent-api-checker/provenance.json)。未引入 QTest 或其依赖。

## PAMELA 参考分布

作者 **Tomáš Bruckner**，作品 *Single-token output distributions as behavioral fingerprints of large language models*，来自 [Zenodo 21278557](https://doi.org/10.5281/zenodo.21278557)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)（[本地许可全文](server/vendor/tencent-api-checker/PAMELA-CC-BY-4.0.txt)）。本项目使用腾讯固定版本随附的 `distributions.json`，保留文件原文，运行时筛选 Study A 且参考有效样本至少 10 的单元，未改写参考数值。上游 README 中的历史哈希与当前固定文件不同，当前文件哈希以本地 provenance.json 为准。研究和数据不代表作者对本站结论的认可。

请求计划保留全部 10 个任务和 4 种语言，将每单元重复数改为高级 2 次、完整 4 次（共 80/160 次）；原始题面、参考数据及散度算法不变。身份汇总策略为 MollyProbe 的适配，不属于原作者提供的绝对认证阈值。

## GSM8K

Copyright (c) 2021 OpenAI，[MIT 许可](server/vendor/gsm8k/LICENSE)。固定 [3101c7d5072418e28b9008a6636bde82a006892c](https://github.com/openai/grade-school-math/tree/3101c7d5072418e28b9008a6636bde82a006892c)，使用 test.jsonl 前 20 行，问题与原始解答未改动；仅增加行号及请求/评分适配。详见 [来源清单](server/vendor/gsm8k/provenance.json)。20 题小样本结果不是 GSM8K 全测试集成绩，也不等于通用智力或相对官方模型降智结论。

旧 LLMprobe-engine、LLMmap 和 meow 的执行器/题库不包含在当前版本；历史报告继续按原版本展示。

## Panel UI

使用包：`panelui-web`，固定版本 `0.19.0`。

- 项目：[panel-ui/PanelUI](https://github.com/panel-ui/PanelUI)
- 包元数据：[panelui-web 0.19.0](https://registry.npmjs.org/panelui-web/0.19.0)
- 以下原文取自 [上游 LICENSE](https://github.com/panel-ui/PanelUI/blob/main/LICENSE)，核查日期 2026-11-28。

```text
MIT License

Copyright (c) 2026 Khalid Abdi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Lucide React

使用包：`lucide-react`，声明范围 `^0.468.0`。下列原文取自 npm `0.468.0` 发布包的 `package/LICENSE`，包含源自 Feather 的版权说明；后续版本以安装包原文为准。

- [项目与现行许可](https://github.com/lucide-icons/lucide/blob/main/LICENSE)
- [0.468.0 发布元数据](https://registry.npmjs.org/lucide-react/0.468.0)

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

## Other dependencies / 其他依赖

当前生产依赖的许可声明汇集于 [`licenses/DEPENDENCY-LICENSES.txt`](licenses/DEPENDENCY-LICENSES.txt)，Panel UI 的完整原文见上节。下表另提供主要依赖的许可出处。分发源码、构建产物或容器时应保留适用的 LICENSE / NOTICE 文件。

| 组件 | 版权或维护者 | 许可出处 |
| --- | --- | --- |
| React / React DOM | Meta Platforms, Inc. and affiliates | [MIT](https://github.com/facebook/react/blob/main/LICENSE) |
| React Router | React Router contributors | [MIT，7.9.0 npm 元数据](https://registry.npmjs.org/react-router-dom/7.9.0) |
| Hono | Yusuke Wada and Hono contributors | [MIT](https://github.com/honojs/hono/blob/main/LICENSE) |
| Zod | Colin McDonnell and contributors | [MIT，4.1.0 npm 元数据](https://registry.npmjs.org/zod/4.1.0) |
| Tailwind CSS | Tailwind Labs, Inc. | [MIT](https://github.com/tailwindlabs/tailwindcss/blob/main/LICENSE) |
| Vite | Vite contributors | [MIT，7.2.0 npm 元数据](https://registry.npmjs.org/vite/7.2.0) |
| TypeScript | Microsoft Corporation | [Apache-2.0，5.9.2 npm 元数据](https://registry.npmjs.org/typescript/5.9.2) |
| Wrangler | Cloudflare and contributors | [MIT OR Apache-2.0，4.169.0 npm 元数据](https://registry.npmjs.org/wrangler/4.169.0) |

许可清单由锁定版本重新生成。本文不将第三方依赖重新授权为项目自有作品。


## 厂商品牌图标

`public/brands/` 为对应厂商官网公开 favicon 的本地副本，仅用于 Status 页识别服务提供商；保留原图。来源列表为 [`public/brands/sources.json`](public/brands/sources.json)。图形和商标权利归各自权利人，软件依赖许可证不授予这些商标的所有权或额外使用许可。
