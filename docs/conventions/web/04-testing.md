---

layer: 规范
temporal: 约束未来
expires: Web 测试分层或工具变化时
watch: ["**/vitest.config.mts", "**/src/**/*.spec.ts", "**/src/**/*.spec.tsx"]
scope: web
rules: [WTEST-1, WTEST-2, WTEST-3]
---

# Web 测试

## 范围

管前端的 AST 边界守护、组件交互测试与环境校验。

## 硬约束

- **WTEST-1** 边界测试只做静态 AST 与源码检查，不启动浏览器与服务。
- **WTEST-2** 组件交互测试使用 `// @vitest-environment happy-dom` + `@testing-library/react`；禁止 mock `api-client` 内部文件。
- **WTEST-3** 新增 Web 环境变量必须同步写入 `.env.example` 并通过 `env.spec.ts` 校验。
