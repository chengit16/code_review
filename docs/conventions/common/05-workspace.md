---

layer: 规范
temporal: 约束未来
expires: Monorepo 包结构或契约联动流程变化时
watch: ["pnpm-workspace.yaml", "turbo.json", "packages/shared/**"]
scope: common
rules: [WS-1, WS-2]
---

# Workspace 协同

## 范围

管 Monorepo 包依赖方向与全栈契约联动执行步骤。

## 硬约束

- **WS-1** 跨端共享纯 TS 类型与错误模型只放 `packages/shared`（编译到 `dist/`）；禁止 `apps/api` 与 `apps/web` 直接相互 import。
- **WS-2** 后端接口或 DTO 变更后必须运行 `pnpm sync:contract`，并执行 `pnpm check` 验证前后端编译与测试同步通过。

## 全栈契约联动步骤

1. 修改 `apps/api` 的 Zod DTO、`*.controller.ts` 或路由返回类型。
2. 在仓库根执行 `pnpm sync:contract`（导出 `apps/web/openapi/api.json` 并生成 `@/lib/api-client`）。
3. 核对 `apps/web/src/features/*/api/` 消费类型与表单校验。
4. 在仓库根执行 `pnpm check && pnpm build` 验证双端通过。

## 验证

```bash
pnpm sync:contract && pnpm check
```
