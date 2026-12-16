---

status: accepted
date: 2026-12-16
supersedes: null
superseded-by: null
---

# ADR-000005 双 OpenAPI 契约客户端与过渡期路由/鉴权桥接

## 背景

混合演进期间，`apps/web` 需要同时消费 `apps/api`（NestJS `/api/v1`）与存量 `backend/`（FastAPI 189 个接口），且不能要求用户进行两次登录。仓库根已持久化存量契约 `docs/openapi.json`。

## 选项

| 选项                                              | 优点                                 | 缺点                                  |
| ------------------------------------------------- | ------------------------------------ | ------------------------------------- |
| A. 全部经 NestJS BFF 透传后再给前端               | 前端单客户端                         | 需在 NestJS 重复包装近 189 个存量接口 |
| B. 双 OpenAPI 客户端 + Next.js `/legacy-api` 代理 | 零手写类型即可调旧接口，按域迁完即删 | 前端短期并存两套生成客户端            |

## 决定

选 B。`apps/web` 维护两套由 `@hey-api/openapi-ts` 自动生成的客户端：

1. `src/lib/api-client/`（来自 `apps/api` 导出的 OpenAPI 3.1），经 `src/lib/api.ts` 访问；
2. `src/lib/legacy-api-client/`（来自仓库根 `docs/openapi.json`），经 `src/lib/legacy-api.ts` 与 Next.js `/legacy-api/*` 重写代理访问存量 FastAPI，透传同源 Session Cookie。

## 后果

### 正面

- Phase 1 起新前端即可强类型读取存量接口，支持“先迁高频页面、再迁后端域”的解耦节奏。
- 两套生成产物均不入 Git，由 `pnpm codegen` / `pnpm sync:contract` 一键再生。

### 负面 / 代价

- 当存量 FastAPI 变更接口时，需同步刷新 `docs/openapi.json` 并重新执行 `pnpm codegen`。

### 回滚

当所有存量接口迁移完毕后，移除 `openapi-ts.legacy.config.ts`、`src/lib/legacy-api.ts` 与 `/legacy-api/*` 重写规则即可收敛为单一客户端。
