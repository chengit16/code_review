---

layer: 规范
temporal: 约束未来
expires: Web 运行时配置或构建策略变化时
watch: ["**/src/lib/env.ts", "**/next.config.ts", "**/Dockerfile", "**/web.Dockerfile"]
scope: web
rules: [WRUN-1, WRUN-2]
---

# Web 运行时

## 范围

管前端环境变量内联、容器内网地址与 `standalone` 构建。

## 硬约束

- **WRUN-1** 必须直接成员访问 `process.env.NEXT_PUBLIC_*` 以触发构建期内联；`NODE_ENV=production` 缺变量直接抛错退出。
- **WRUN-2** 浏览器请求走 `NEXT_PUBLIC_API_BASE_URL`，SSR 优先走 `API_INTERNAL_URL`；容器构建采用 `output: 'standalone'`。
