---

layer: 规范
temporal: 约束未来
expires: API 运行时配置或探针变化时
watch: ["**/src/config/env.ts", "**/src/main.ts", "**/Dockerfile", "**/api.Dockerfile"]
scope: api
rules: [ARUN-1, ARUN-2]
---

# API 运行时

## 范围

管后端环境变量校验、日志追踪、探针与优雅停机。

## 硬约束

- **ARUN-1** 环境变量经 `env.ts` Zod schema 启动期校验；`NODE_ENV=production` 禁止使用开发默认 JWT 密钥，缺 `CORS_ORIGINS` 直接退出。
- **ARUN-2** 启用 `app.enableShutdownHooks()` 释放 Prisma 连接；`/healthz` 与 `/readyz` 走 Terminus 形状，不经过 `ProblemDetails` 过滤器。
