---

layer: 规范
temporal: 约束未来
expires: 全仓工程安全基线变化时
watch: ["**/src/config/http-security.ts", "**/src/proxy.ts", "**/src/pipeline/guards/**"]
scope: common
rules: [SEC-1, SEC-2, SEC-3]
---

# 工程安全基线

## 范围

管跨端传输安全、HTTP 安全头、CSRF 防护与敏感凭据保护。

## 硬约束

- **SEC-1** API 全局默认启用 `JwtAuthGuard`（公开端点显式 `@Public()`），Cookie 端点挂 `CsrfGuard`；Web `proxy.ts` 注入标准安全头。
- **SEC-2** API 必须启用 `helmet`、CORS 白名单与 1MB 请求体上限；Web 严禁将服务端密钥放入 `NEXT_PUBLIC_*`。
- **SEC-3** 严禁将密钥或真实凭据写入仓库；API 日志必须对 `authorization`、`cookie`、`*.password`、`*.token` 脱敏。

## 验证

```bash
pnpm check
```
