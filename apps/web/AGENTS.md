# apps/web/AGENTS.md

- 本包是 workspace 的 Next.js App Router 前端（Feature Slice + TanStack Query + Tailwind v4）。
- 开发本包前只读根 `docs/conventions/common/` 与 `docs/conventions/web/`（不读 `api/`）。
- 常用命令：`pnpm --filter @ocr/web test`、`pnpm sync:contract`（全仓命令见根 `docs/conventions/common/04-operations.md`）。
- 硬红线：禁止跨 `features` 互引、只经 `@/lib/api-client` 根出口与 `@/lib/api` 请求后端、禁止手改 `src/lib/api-client/`。
