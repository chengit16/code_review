# Open Code Review 混合演进切流与运维验收清单（Phase 1–7 终版）

> 适用分支：`chen-mastra`（`apps/api` NestJS 12 + Prisma 7 `v2` + Mastra、`apps/web` Next.js 16 + Tailwind v4 + shadcn/ui、`packages/shared`，与存量 `backend/` Python FastAPI + Worker 并存过渡）。

## 一、已完成能力全景（Phase 1–7）

| 阶段 | 落地内容 | 关键路径 |
| --- | --- | --- |
| **Phase 1** | 同仓 pnpm workspace + 隔离 `v2` schema + 双 OpenAPI 客户端 + shadcn/ui 原语 + `rules-update` 固化（`DAT-6`/`WAPI-4`/`UI-4`） | `apps/`, `packages/shared/`, `docs/conventions/`, `docs/decisions/000002`–`000005` |
| **Phase 2** | `@mastra/core` 结构化评审引擎、`agent-scheme` / `agent-review` DDD 模块、独立 TS Worker、NestJS 鉴权桥接（JWT + `x-internal-token` + 存量 Session）、Python 故障隔离旁路与 Shadow 双栏对比 | `apps/api/src/platform/mastra/`, `apps/api/src/worker.main.ts`, `backend/ocr_manager/mastra_shadow.py` |
| **Phase 3** | 核心业务页面迁入 Next.js + shadcn/ui（运行概览、评审任务、Findings、待跟进问题、反馈与有效性、仓库配置、系统设置、双栈审计历史）+ `v2.audit_events` 持久化拦截器 | `apps/web/src/app/(dashboard)/*`, `apps/api/src/modules/audit-event/` |
| **Phase 4** | Mastra 切流准入指标接口（`GET /api/v1/agent-reviews/metrics`）与看板、统一工作台导航、切流与回滚手册 | `apps/web/src/features/agent-review/components/review-metrics-bar.tsx` |
| **Phase 5** | Mastra 只读上下文工具集（`listChangedFiles` / `readContextFile` / `getReviewRules`）、规则与文件快照持久化注入、Python 影子上下文采集与 `PRIMARY` 模式飞书 / GitLab MR 结果回写 | `apps/api/src/platform/mastra/mastra-review.tools.ts`, `apps/api/src/modules/agent-review/infrastructure/webhook-review.publisher.ts` |
| **Phase 6** | 补齐预合入评审（`/premerge`）、事件中心（`/events`）、运维监控（`/operations`）、用户与权限（`/users`）及仓库接入表单，全量 14 页面接入工作台导航与首页 | `apps/web/src/features/{premerge,events,operations,users}/` |
| **Phase 7** | `apps/web` Playwright 真实浏览器端到端测试套件与终版切流运维验收清单 | `apps/web/playwright.config.ts`, `apps/web/e2e/workbench.spec.ts` |

## 二、双栈本地联调、验证与启动命令

1. **数据库迁移与初始化（仅作用于 `v2` schema，不触碰存量 `public`）**：
   ```bash
   DATABASE_URL="postgresql://<user>:<pass>@127.0.0.1:5432/open_code_review?schema=v2" \
   DATABASE_SCHEMA=v2 pnpm migrate && pnpm seed
   ```
2. **全量质量门禁（单测、架构边界、构建、真库集成测试、Playwright 浏览器 E2E）**：
   ```bash
   pnpm check
   pnpm build
   TEST_DATABASE_URL="postgresql://<user>:<pass>@127.0.0.1:5432/open_code_review?schema=v2" \
   DATABASE_SCHEMA=v2 pnpm test:db
   pnpm test:e2e
   ```
3. **存量 Python API 与 Worker（默认 8781，可选开启 Mastra Shadow 旁路）**：
   ```bash
   export OCR_MASTRA_API_URL="http://127.0.0.1:3011"
   export OCR_MASTRA_INTERNAL_TOKEN="<与 apps/api 的 INTERNAL_SHADOW_TOKEN 一致>"
   uv run uvicorn ocr_manager.asgi:app --host 127.0.0.1 --port 8781
   uv run python -m ocr_manager.worker
   ```
4. **新底座 API + Web + 独立 TS Mastra Worker**：
   ```bash
   pnpm dev          # apps/api (:3011) + apps/web (:3010)
   pnpm dev:worker   # 独立 Mastra 评审 Worker（不监听 HTTP）
   ```
   - 离线/低成本联调：在 `apps/api/.env` 保持 `MASTRA_MOCK_MODE=true`；
   - 接入真实模型网关：将 `MASTRA_MOCK_MODE=false`，配置 `MASTRA_DEFAULT_BASE_URL` 与 `MASTRA_DEFAULT_API_KEY`；
   - `PRIMARY` 模式外部回写：在 `apps/api/.env` 按需配置 `MASTRA_FEISHU_WEBHOOK_URL`、`MASTRA_GITLAB_BASE_URL`、`MASTRA_GITLAB_TOKEN`（`SHADOW` 模式强制跳过外发）。

## 三、反向代理（Nginx）灰度切流路由表

| 路径前缀 | 目标服务 | 说明 |
| --- | --- | --- |
| `/overview`、`/jobs`、`/findings`、`/issues`、`/feedback`、`/premerge`、`/events`、`/agent-reviews`、`/agent-schemes`、`/repositories`、`/settings`、`/operations`、`/users`、`/audit-logs` | `apps/web` (`:3010`) | 新前端全量 14 个核心业务页面 |
| `/_next/*`、`/legacy-api/*` | `apps/web` (`:3010`) | Next.js 静态资源与同域代理（透传 Session Cookie） |
| `/api/v1/*` | `apps/api` (`:3011`) | NestJS 控制面、Mastra 评审与 v2 审计接口 |
| `/webhooks/*`、`/api/*`（非 `/api/v1/*`） | `backend/` (`:8781`) | GitLab Webhook 接收、存量业务接口与门禁同步 |

## 四、Mastra 从 Shadow 切换为主审引擎（Primary）的准入门禁

通过 `/agent-reviews` 顶部指标条（`GET /api/v1/agent-reviews/metrics`）与 Shadow 双栏抽屉持续观察至少 **7 天真实业务 MR**：

1. **稳定性**：`successRate >= 98%`（排除上游模型限流），独立 TS Worker 无失租重复消费与内存泄漏；
2. **时效性**：`avgDurationMs` 满足团队 MR 评审 SLA，无阻塞 GitLab 门禁超时；
3. **质量**：通过 Shadow 双栏人工抽检 30–50 个真实 MR，Mastra 高危/中危检出率 ≥ 存量引擎且误报率不高于存量基线；
4. **成本**：`totalPromptTokens + totalCompletionTokens` 单 MR 均摊成本在预算内；
5. **回写可靠**：切入 `PRIMARY` 前验证飞书与 GitLab MR 评论回写结果（`publicationStatus === 'PUBLISHED'`），且外发失败不会回滚已完成的评审记录。

> **务实保留策略**：存量 Python 的 `git_repo.py`、`gitlab_gate.py`、`multi_worker_leases.py` 已稳定承接高并发 Git/门禁任务，除非后续明确成为维护瓶颈，否则继续保留为独立的 Git/门禁执行器服务，无需强行重写。

## 五、回滚预案

- **前端单页回滚**：在 Nginx 将对应路径切回存量 `frontend/` 静态站点即可，秒级生效；
- **关闭 Mastra Shadow 旁路**：清空存量 Python 进程的 `OCR_MASTRA_API_URL` 并重启 Worker，零影响存量主评审；
- **关闭 Mastra 外部回写**：清空 `MASTRA_FEISHU_WEBHOOK_URL` 与 `MASTRA_GITLAB_TOKEN` 或将任务模式切回 `SHADOW`；
- **清理新库 Schema**：在非生产或回滚场景执行 `DROP SCHEMA v2 CASCADE`，对 `public` 下的 84 张存量表零影响。
