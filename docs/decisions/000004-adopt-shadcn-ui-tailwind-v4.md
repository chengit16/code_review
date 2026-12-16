---

status: accepted
date: 2026-12-16
supersedes: null
superseded-by: null
---

# ADR-000004 新前端采用 Tailwind CSS v4 + shadcn/ui 组件体系

## 背景

存量 `frontend/` 使用 Vite 7 + Ant Design 6（101 个文件直接引用）。新建的 `apps/web` 基于 Next.js 16 App Router 与 `create-starter` 工程规范（`web/03-ui-and-a11y.md`），以 Tailwind CSS v4 与无业务语义的 `components/ui/` 原语为核心。

## 选项

| 选项                                       | 优点                                                 | 缺点                                                        |
| ------------------------------------------ | ---------------------------------------------------- | ----------------------------------------------------------- |
| A. 在 `apps/web` 延续 Ant Design 6         | 旧页面照搬成本略低                                   | 与 Next.js RSC/Tailwind v4 规范冲突，包体积与样式覆盖负担重 |
| B. `apps/web` 采用 Tailwind v4 + shadcn/ui | 契合模板规范与 RSC、可完全掌控研发工具高密度 UI 细节 | 迁移旧页面时需重写视图组件                                  |

## 决定

选 B。`apps/web` 统一采用 Tailwind CSS v4 + shadcn/ui 风格原语（基于 `class-variance-authority`、`lucide-react` 与按需引入的 Radix UI / TanStack Table），沉淀在 `apps/web/src/components/ui/`；存量 `frontend/` 继续沿用 Ant Design 6 直至对应页面下线。

## 后果

### 正面

- 100% 遵守 `web/03-ui-and-a11y.md` 与 `boundaries.spec.ts` 边界守卫。
- 组件源码归项目所有，代码 Diff、评审抽屉、快捷键与深色研发主题可控性高。

### 负面 / 代价

- 存量 18 个页面迁入新前端时需逐页重写 UI 组件，过渡期新老页面视觉存在阶段性差异。

### 回滚

新旧前端独立运行，若某迁移页面体验未达标，可在入口路由切回存量 `frontend/` 对应页面。
