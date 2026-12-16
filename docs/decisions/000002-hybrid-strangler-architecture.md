---

status: accepted
date: 2026-12-16
supersedes: null
superseded-by: null
---

# ADR-000002 采用绞杀者混合架构同仓增量重构

## 背景

`open-code-review` 存量代码体量约 9.1 万行（Python FastAPI + 独立 Worker + 84 张 PostgreSQL 表 + 20 触发器 + Vite/AntD 6 前端）。一次性推倒重写风险极高、冻结期过长；但引入 Mastra（TypeScript Agent 框架）与统一工程规范契约层需要标准化的 TS Monorepo 底座。

## 选项

| 选项                  | 优点                                         | 缺点                                      |
| --------------------- | -------------------------------------------- | ----------------------------------------- |
| A. 维持现状           | 零迁移成本                                   | 无法平滑落地 Mastra 与统一全栈契约        |
| B. 全量推倒重写       | 技术栈一步统一                               | 工期 4–6 个月，并发租约与门禁回归风险极高 |
| C. 同仓绞杀者混合架构 | 可双跑灰度、新能力优先落地、存量按域渐进迁移 | 过渡期需维护双栈目录与构建隔离            |

## 决定

选 C。在 `chen-mastra` 分支同仓增量建立 pnpm workspace（`apps/api`、`apps/web`、`packages/shared`），存量 `backend/` 与 `frontend/` 保持原位并存。通过 `pnpm-workspace.yaml`、`biome.json` 与双区 `AGENTS.md` 严格隔离新老代码检查与依赖。

## 后果

### 正面

- 存量 Python 核心执行链路（Git 仓库、GitLab 门禁、多 Worker 租约）零停机零回归。
- 新页面与 Mastra Agent 编排可在 `apps/web` + `apps/api` 立即享受 OpenAPI 契约同步与 AST 架构守卫。

### 负面 / 代价

- 过渡期仓库并存 Python（`uv`）、旧前端（`npm`）与新 Monorepo（`pnpm`）三套工具链。

### 回滚

删除根级 workspace 新增文件及 `apps/`、`packages/`、`.agents/` 目录并还原 `AGENTS.md` / `.gitignore` 即可无损退回纯存量形态。
