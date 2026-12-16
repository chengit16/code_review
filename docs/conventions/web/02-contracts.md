---

layer: 规范
temporal: 约束未来
expires: Web 契约消费或错误处理变化时
watch: ["**/openapi/**", "**/openapi-ts*.config.ts", "**/src/lib/api.ts", "**/src/lib/legacy-api.ts", "**/src/features/**/api/**"]
scope: web
rules: [WAPI-1, WAPI-2, WAPI-3, WAPI-4]
---

# Web 契约消费

## 范围

管 OpenAPI 来源、`@/lib/api-client` 消费、`createApiClient()` 工厂、Query 四态与 `ProblemDetails` 错误解析。

## 契约来源分工

- `openapi/demo.json`：仅单包 `next` 模板保留该离线示例契约，保证无后端时 `pnpm check` 与 `pnpm build` 可独立通过。
- `workspace` 模式：新接口由 `apps/api` 经 `pnpm sync:contract` 导出 `apps/web/openapi/api.json` 生成 `@/lib/api-client`；混合过渡期存量 FastAPI 契约由仓库根 `docs/openapi.json` 经 `codegen:legacy` 生成 `@/lib/legacy-api-client`。

## 数据四态防卫

- 列表与详情消费组件必须显式处理 **加载态（`isPending`/Skeleton）、错误态（`isError` + 重试操作）、空态（`items.length === 0`）、数据态**，禁止把空列表或异常静默渲染为空白区域。

## 硬约束

- **WAPI-1** 业务代码只从 `@/lib/api-client` 根出口或 `@/lib/api` 导入，禁止直连 `api-client/*.gen`，禁止手写 `fetch` 与服务端响应类型。
- **WAPI-2** 基地址与 5 秒超时（`AbortSignal.any` 合并信号）统一在 `createApiClient()` 设置；SSR 按请求新建实例，禁止修改全局单例。
- **WAPI-3** 统一经 `parseProblemDetails()` 提取主提示与 `fieldErrors` 回填表单；服务端预取与客户端查询失败必须有兜底 UI。
- **WAPI-4** 过渡期存量 FastAPI 接口只经 `@/lib/legacy-api` 或 `@/lib/legacy-api-client` 根出口调用，浏览器经 `/legacy-api/*` 同域代理透传 Session Cookie，禁止直连生成子路径或手写 `fetch`。
