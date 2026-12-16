---

layer: 规范
temporal: 约束未来
expires: API 测试分层或工具变化时
watch: ["**/vitest*.mts", "**/src/**/*.spec.ts"]
scope: api
rules: [ATEST-1, ATEST-2, ATEST-3]
---

# API 测试

## 范围

管后端的四层测试矩阵与环境同步检查。

## 硬约束

- **ATEST-1** `application` 单测使用内存仓储替身；真实数据库集成测试独立置于 `src/__tests__/integration/` 并通过 `vitest.integration.config.mts` 运行。
- **ATEST-2** HTTP E2E 测试必须通过 `setupApp()` 挂载真实安全头、限流与异常过滤器。
- **ATEST-3** 新增 API 环境变量必须同步写入 `.env.example` 并通过 `env-example.spec.ts` 校验。
