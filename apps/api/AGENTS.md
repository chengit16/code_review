# apps/api/AGENTS.md

- 本包是 workspace 的 NestJS DDD 后端（Prisma 7 + Zod + OpenAPI 3.1）。
- 开发本包前只读根 `docs/conventions/common/` 与 `docs/conventions/api/`（不读 `web/`）。
- 常用命令：`pnpm --filter @ocr/api test`、`pnpm sync:contract`（全仓命令见根 `docs/conventions/common/04-operations.md`）。
- 硬红线：保持 DDD 四层隔离、Controller 禁止 `Promise<unknown>`、禁止手改 `src/platform/prisma/generated/`。
