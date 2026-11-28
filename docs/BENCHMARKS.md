# 检测基准

## 固定来源

- 数字指纹：Ikaleio/lm-detector，提交 `643587185bf9c54b0c94ec6b2bed600f764177ec`，MIT。
- 质量、格式、完整扩展：Bazaarlinkorg/LLMprobe-engine v0.11.0，提交 `fdd5300b1320cc2a59732fbc35b8b07e481fe25b`，AGPL-3.0。
- 高级行为问题/原始参考回答摘要：pasquini-dario/LLMmap，提交 `f661d550e3409d1bdf7e00b34bcec15296c5215e`，MIT。

所有题面、参考数据与权重来自以上公开版本。MollyProbe 不自行创建模型真值或校准阈值。

## 三种计划

快速为 3 份数字序列，默认流式与宽松截取，由上游检测器识别。高级增加 4 道质量/格式题及 4 道 LLMmap 行为问题，共 11 项。

完整共 80 项：上述 11 项、58 个 LLMprobe-engine 非安全类探针（其中重复一致性拆成 2 个独立请求，共 59 次）、10 个原始 Canary。高级中已经执行的四题不重复。涵盖推理、代码、格式、知识、行为风格、多模态、缓存头、Token、SSE 与思考内容观测。

沿用 upstream runner 的单次行为采样，不把 `repeatCount` 元数据当作已完成的十次分布校准。图像/PDF 使用上游原始素材并按所选协议映射；不支持多模态的服务会显示该项失败。可选长上下文逐级扩展未开启，以保持请求预算确定。所有 security/signature 组、injection/refusal/censorship 类探针被排除，包括被上游放入 quality/identity/submodel 组的相关探针。

## 评分与改进

- 数字指纹负责“相符 / 不相符 / 疑似 / 数据不足”，能力分不会覆盖身份结论。
- 高级四道题沿用题面，JSON 额外验证字段类型、标签个数，逐字回传使用严格相等。
- 完整客观题使用上游 `autoScore`、`scoreCanaryAnswer`。需独立评审的题目在未配置评审模型/参考回答时保留待评审，不冒充通过。
- 报告按上游 `computeProbeScore` 展示保守—乐观评分区间。观察性 neutral 项不计入分母；传输失败算失败；未评分项在两端分别按 0/1 计算。这不是模型身份概率。
- 缺失 Token 或缓存头保持未知；不公开推理内容不算能力下降；同一随机回答重复不足以证实缓存。OpenAI SSE 评分不套用到 Messages/Responses 协议。
- 每个请求独立排队、取消和重试，重复一致性第一份成功回答不会因第二份失败而重发。最多 3 次尝试包括协议协商。
- 旧 `full` 数据根据基准版本恢复为高级模式；旧 `/full` 链接也进入高级模式。历史数据库不被重写或清空。

新增适配器为 `server/bazaar-check.ts`，传输为 `server/lm-provider.ts`。测试使用隔离的模拟上游，不能替代真实模型验收。
