# Open Code Review 执行约定（混合演进期）

> 项目：`open-code-review`，采用**绞杀者混合架构**。新底座为 pnpm workspace（`apps/api` NestJS DDD + Prisma 7 + Mastra、`apps/web` Next.js 16 + Tailwind v4 + shadcn/ui、`packages/shared`），存量 `backend/`（Python FastAPI + Worker）与 `frontend/`（Vite + AntD 6）并存过渡。

## 目录分区与读取顺序

- **重构新区（`apps/`、`packages/`）**：读本文件 → `docs/index.md` → 按栈读 `docs/conventions/{common,api,web}/`（禁止预读整个 `docs/`）。
- **存量维护区（`backend/`、`frontend/`）**：遵循 `docs/implementation-flow.md`、`docs/governance/backend-code-standards.md`、`docs/governance/frontend-code-standards.md`（Ant Design 6 规则仅限存量 `frontend/`，新前端 `apps/web` 使用 Tailwind v4 + shadcn/ui）。

## 不可协商

- **语言与事实**：新增/修改的文档与代码注释使用中文（标识符/命令/官方产品名保留原文）。业务事实以 PostgreSQL 持久化记录为准；HTTP 接收端禁止执行 Git、OCR、Agent 或飞书长耗时操作，由独立 Worker 异步执行。
- **Schema 隔离**：`public` schema 由存量 Python 独占维护；`apps/api` 的 Prisma 7 独占 `v2` schema，严禁跨区直接迁移对方表结构。
- **WS-1 / WS-2**：跨端共享纯 TS 类型只放 `packages/shared`；接口变更须运行 `pnpm sync:contract` 并全绿 `pnpm check`。
- **GEN-1**：严禁手改生成目录 `apps/api/src/platform/prisma/generated/`、`apps/web/src/lib/api-client/` 与 `apps/web/src/lib/legacy-api-client/`。
- **CMT-1**：业务源码注释禁止出现 `$1`/`$&`、`file://`、Markdown 链接与硬编码源码路径。
- **UI 表达**：避免冗余辅助文案，用层级、分组、对齐、控件名称与状态表达含义，保留必要风险、错误、前提与无障碍名称。
- **PROC-1~4**：未执行即未验证；范围外不动；不放宽断言或改配置换绿；交付说明区分代码修改、本地验证与部署生效范围，严禁写入凭据。

## 任务分级

| 级别      | 判定                                       | 要求                       |
| --------- | ------------------------------------------ | -------------------------- |
| L0 只读   | 只回答，不写文件                           | 引用真实路径               |
| L1 单点   | ≤ 3 个文件，不改契约                       | 最小相关验证               |
| L2 跨模块 | 跨 app/package、改共享类型或契约、多调用方 | 先列影响面，再全量相关验证 |
| L3 高风险 | 改文档结构、CI、依赖、构建或破坏性变更     | 先方案确认，留回滚路径     |

## Skills 与文档落位

| 场景               | 路径 / Skill                                            |
| ------------------ | ------------------------------------------------------- |
| 需求起草与验收用例 | `prd-delivery` → `docs/prd/`                            |
| 规格驱动提案与变更 | `openspec-*`                                            |
| 规范演进与决策记录 | `rules-update` → `docs/conventions/`、`docs/decisions/` |

## 收口

必含：改了什么（路径 + 关键改动）/ 验证了什么（真实命令 + 输出）/ 遗留风险 / `git status --short`。命中规范 `watch:` 路径时主动提示是否用 `rules-update` 演进规范。中文输出。
