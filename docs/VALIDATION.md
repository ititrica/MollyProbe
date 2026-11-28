# 验证

```sh
npm ci
npm run typecheck
npm test
npm run build
```

测试包括隔离的 workerd/D1/队列、公开指纹对照、三种检测计划、重试/取消、鉴权、报告隔离、SSRF 边界、自动入榜、Status、SEO 与基准评分。测试不会使用真实模型 Key 或写入开发/生产数据库。

浏览器检查包括模式切换、并发锁定、API Key 清空、默认/深色样式、移动布局与导航。真实服务商兼容性与模型效果需使用有效 Key 单独验证，不以模拟上游通过作为效果证明。
