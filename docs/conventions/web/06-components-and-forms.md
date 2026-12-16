---

layer: 规范
temporal: 约束未来
expires: 组件规范、表单校验或前端错误边界策略变化时
watch: ["**/src/components/ui/**", "**/src/features/**/components/**", "**/src/app/**/error.tsx", "**/src/app/global-error.tsx"]
scope: web
rules: [COMP-1, COMP-2, COMP-3]
---

# Web 组件、表单与错误防卫

## 范围

管组件 Props 设计、复杂表单校验/回填与路由错误边界防卫。

## 表单交互生命周期

1. **校验时机**：复用 `feature/schema.ts` 的 Zod schema，在失焦（已交互字段）与提交时执行本地校验。
2. **提交防重**：提交中锁定按钮（`disabled={mutation.isPending}`）并切换为进行态文案。
3. **错误回填**：捕获服务端异常后经 `parseProblemDetails()` 将 `fieldErrors` 精确映射到对应字段下方，顶层错误经 `role="alert"` 播报；成功后重置或刷新缓存。

## 硬约束

- **COMP-1** 公共组件优先通过组合（`children` / slot）扩展而非布尔 props 爆炸；基础组件透传 `className` 并经 `cn()` 合并，严禁在父组件渲染函数体内定义子组件函数。
- **COMP-2** 表单必须复用 Feature `schema.ts` 执行 Zod 校验、支持服务端 `ProblemDetails.errors` 字段级回填，并在提交中禁用重复提交。
- **COMP-3** 路由级必须配备 `error.tsx`（含恢复重置按钮）与根 `global-error.tsx`；渲染可选字段与外部枚举值时必须提供空值或未知值兜底，严禁直接假设非空导致白屏。
