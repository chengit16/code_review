---

layer: 规范
temporal: 约束未来
expires: Web 目录结构、Feature 划分或边界规则变化时
watch: ["**/src/app/**", "**/src/features/**", "**/src/components/**"]
scope: web
rules: [FE-1, FE-2, FE-3, FE-4, FE-5]
---

# Web 架构与 Feature 划分

## 范围

管前端的 Route Groups、Feature 划分原则、渲染边界与状态归属。

## Feature 划分原则

- **新建独立 Feature**：具备独立业务领域语义、独立 API 契约或复杂交互时，新建 `src/features/<domain>/`。
- **上移共享层**：无业务语义的视觉原语放 `src/components/ui/`；通用格式化/请求/工具放 `src/lib/`。
- **跨切片通信**：禁止 `features/a` 直接导入 `features/b`；跨切片联动通过 URL `searchParams`、TanStack Query 缓存键或在 `app/` 页面层组合。

## 渲染与状态决策表

| 决策项   | 服务端（RSC）                                     | 客户端（`'use client'` 叶子）        |
| -------- | ------------------------------------------------- | ------------------------------------ |
| 适用场景 | 路由组装、SEO 元数据、首屏数据预取                | 表单输入、弹窗、Mutation、浏览器 API |
| 数据获取 | `queryClient.prefetchQuery` + `HydrationBoundary` | `useQuery` / `useMutation` 消费缓存  |

| 状态类型   | 唯一归属                            |
| ---------- | ----------------------------------- |
| URL 状态   | `searchParams`（分页、筛选、Tab）   |
| 服务端状态 | TanStack Query（`feature/api/`）    |
| 表单状态   | 叶子组件本地受控状态 + Zod `schema` |
| 临时 UI 态 | 叶子组件本地 `useState` / `hooks/`  |

## 硬约束

- **FE-1** 业务后端不在本组件；route handler 仅限 BFF 白名单与健康探针。
- **FE-2** `features` 之间禁止相互 import（无论 `@/features` 还是相对路径）；跨切片复用上移 `components/ui` 或 `lib`。
- **FE-3** `'use client'` 只出现在叶子组件；`page.tsx` 与 `layout.tsx` 保持服务端（`error.tsx` / `global-error.tsx` 例外），采用 `(public)/(auth)/(dashboard)` Route Groups。
- **FE-4** `page.tsx` 只做薄组装，取数走 `feature/api` + `HydrationBoundary`；query key 使用带模块前缀的可序列化字符串数组，禁止 `Symbol`。
- **FE-5** 切片固定四件（`components` / `api` / `hooks` / `schema`），查询放 `queries.ts`、变更放 `mutations.ts`，禁止 `api/hooks.ts` 混放。

## 新增 Feature 步骤

1. 运行 `pnpm codegen` 同步最新 OpenAPI 契约类型与操作。
2. 创建 `features/<domain>/schema.ts`、`api/queries.ts` 与 `api/mutations.ts`。
3. 编写叶子 `'use client'` 组件与 `loading` / `empty` / `error` / `data` 四态处理。
4. 在 `src/app/(group)/<route>/page.tsx` 组装 RSC 预取与 `HydrationBoundary`。
5. 补齐组件交互测试（`__tests__/*.spec.tsx`）并执行 `pnpm check`。
