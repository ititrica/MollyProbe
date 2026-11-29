# Third-party notices / 第三方声明

## 检测动画与样本状态

- Bloub 提供眼位投影、胶囊眼形、眨眼节奏、弹出曲线，以及专注、困惑、怀疑、无趣的原生表情参数。MollyProbe 根据重试、失败和检测结果短暂切换表情。MollyProbe 调整结束时的视线与眼形，并用相同的圆润几何自行绘制右上角放大的勾、叉、问号与加载三点。Copyright (c) 2026 Jérémy Perret。[固定版本](https://github.com/jeremy-prt/bloub/tree/b4bb3c1b5f93c7b87a2e8d620f667c4093d97749) · [MIT 许可原文](public/licenses/bloub.txt)
- 样本状态指示器为 MollyProbe 自行实现的 React/SVG/CSS 组件，按本项目 AGPL-3.0 分发。旧 Commons Clause 实现未包含在开源版本。

## Ikaleio/lm-detector

快速检测采用 MIT 许可的公开数字指纹库，固定版本为 [643587185bf9c54b0c94ec6b2bed600f764177ec](https://github.com/Ikaleio/lm-detector/tree/643587185bf9c54b0c94ec6b2bed600f764177ec)。Copyright (c) 2026 xqy2006。项目保留[完整许可](server/vendor/lm-detector/LICENSE)。

- `server/vendor/lm-detector/shared_detector.bin` 是该提交的原始检测器权重，SHA-256 为 `72002fd126b9be41bfab515199c07f416e66a18a9e1b529383864d42f4f8453c`。
- `bank.json` 按上游 SDK 使用的字段保留 77 个参考模型的元数据。`core.mjs` 从该提交的共享实现打包，含题目生成、数字解析、请求格式、响应解析和指纹评分。
- 上游将 `gpt-6-astra` 和 `gpt-6.1-sol` 合并为同一指纹类别，内部 ID 为 `gpt-6-astra`。MollyProbe 按该类别比较请求名，并在报告中显示上游类别名称。[上游数据变更记录](https://github.com/Ikaleio/lm-detector/blob/643587185bf9c54b0c94ec6b2bed600f764177ec/docs/content/docs/reference/data.mdx#L210-L212)
- `tests/fixtures/lm-haiku-outputs.json` 来源为同一提交 `sdk/conformance/analyze.json` 的首组对照输入，仅用于本地测试。

## 历史高级测试题目与参考回答

- 质量与格式的四道原题取自 [BazaarLink LLMprobe-engine 固定版本](https://github.com/Bazaarlinkorg/LLMprobe-engine/blob/fdd5300b1320cc2a59732fbc35b8b07e481fe25b/src/probe-suite.ts)。本地保留[上游许可声明](server/vendor/full-check/BazaarLink-LICENSE)和 [AGPL-3.0 全文](server/vendor/full-check/AGPL-3.0.txt)。MollyProbe 独立执行这四项，对数学时间、JSON 字段类型和原文回传使用确定性校验。结果按项展示。
- 行为问题来自 [LLMmap 固定版本](https://github.com/pasquini-dario/LLMmap/tree/f661d550e3409d1bdf7e00b34bcec15296c5215e)。使用 `data/pretrained_models/default/conf.json` 的问题索引 2、3、4、6（从零计数），取 `data/datasets/default_dataset.jsonl` 的 train 行中这四个问题的参考回答。按空白归一并计算 SHA-256，保留匹配的原始模型标签。报告展示逐题文本相同的模型；数字指纹承担模型识别。未使用其完整的八题神经网络推理器。详见 [MIT 许可](server/vendor/full-check/LLMmap-LICENSE)。

## LLMprobe-engine 高级与完整基准

`server/vendor/bazaarlink/` 保留上游 v0.11.0 的题目、原始多模态素材、Canary 题库、原生签名回传工具、V2/V3/V3E/V3F/IKP/V4/V3H 分类器及公开静态基准，固定提交 `fdd5300b1320cc2a59732fbc35b8b07e481fe25b`。Copyright 2026 BazaarLink。根 LICENSE 和包元数据声明 AGPL-3.0；部分历史源码头仍写 MIT，保留原文并以根许可分发。见 [上游声明](server/vendor/bazaarlink/LICENSE)、[完整 AGPL-3.0](LICENSE)、[计划与适配说明](docs/BENCHMARKS.md)。

历史 meow 数据、移植评分器及其对照题库未包含在本开源版本；旧报告仍可读取，不能继续执行旧采样。

上游文件仅清理两个文件末尾空行；原始 `context-check.ts` 仅增加生成器导出，以支持每次请求独立排队和重试。`tests/upstream/` 保留四组上游回归测试，仅改动导入路径。IKP 公开 API 原始语料不再分发；运行时读取规则见检测基准文档。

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
