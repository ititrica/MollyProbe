# 开源许可记录

核对日期：2026-11-29。项目代码为 AGPL-3.0-only，全文在根目录 LICENSE。第三方独立作品保留原许可；题目、指纹、校准和权重来源见 THIRD_PARTY_NOTICES.md。

本次补充根目录 NOTICE、腾讯模块和 PAMELA 采样改动说明，以及构建时的许可原文同步。`npm run licenses:build` 从锁定依赖重新生成声明，并将项目、腾讯、PAMELA、GSM8K、lm-detector 的原文复制到 `public/licenses/`。AGPL 许可条款原文不作修改；第三方许可与版权声明不被项目许可证覆盖。

- lm-detector：MIT，保留原始权重、版权及上游对照测试。
- Tencent/AI-Infra-Guard api_checker：Apache-2.0，固定源码、归一化规则及审计常量，保留原始 LICENSE/NOTICE 和改动说明。
- PAMELA 参考数据：Tomáš Bruckner，Zenodo DOI 10.5281/zenodo.21278557，CC BY 4.0；研究归属、许可原文、来源与哈希随源码分发。
- GSM8K：OpenAI，MIT；test 前 20 题的问题与答案原文不变，保留完整许可。
- 旧 LLMprobe-engine / LLMmap 的执行代码与题库已移除；旧报告的数据展示不依赖旧题库。
- Bloub：MIT，保留版权、原始眼形与表情参数说明。
- PanelUI、React、React Router、Hono、Zod 等生产依赖使用锁文件中的 MIT/ISC/BSD/0BSD/Unlicense 许可。声明见 licenses/DEPENDENCY-LICENSES.txt。
- 厂商 favicon 仅标识对应服务，原图与来源列表保留；商标不转移所有权。

开源分发不包含 meow 的非商业限定题库、移植评分器或 golden 对照文件。历史报告仍可读取，但原有 meow 采样不可重启。React Bits StatusMark 的 Commons Clause 版本也不包含；当前状态组件是独立的 React/SVG/CSS 实现。

公开仓库以审查后的源码快照初始化，不携带早期托管历史、账号部署配置、浏览器缓存、API Key、数据库、测试运行记录或本地备份。旧材料仅保留在原用户本地忽略目录中。
