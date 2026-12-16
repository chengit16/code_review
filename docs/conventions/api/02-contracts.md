---

layer: 规范
temporal: 约束未来
expires: API 路由、状态码或 OpenAPI 契约规则变化时
watch: ["**/src/modules/**/dto/**", "**/src/modules/**/*.controller.ts", "**/src/openapi/**"]
scope: api
rules: [API-1, API-2, API-3, API-4]
---

# API 路由与契约设计

## 范围

管 HTTP 路由、查询参数、状态码选用、Zod DTO、OpenAPI 3.1 导出与幂等性。

## 路由与查询参数规范

- **路由路径**：统一前缀 `/api/v1/<plural-kebab>`；嵌套深度上限为 2 层（如 `/projects/:id/notes`），超深改用平铺资源 + Query 过滤；非 CRUD 动作统一 `POST /<resource>/:id/<verb>`。
- **Query 参数**：使用 `camelCase`，分页统一 `page` / `pageSize`（上限 `100`），排序用 `sort`（如 `-createdAt`）。
- **状态码选用**：`200` 查询与更新、`201` 创建、`204` 无响应体删除、`400` 参数校验失败、`401` 未认证、`403` 无权限、`404` 资源不存在、`409` 状态/唯一冲突、`429` 限流、`500` 未预期异常。
- **错误码与幂等**：业务错误码统一 `UPPER_SNAKE`；写请求（回调、创建支付/订单等）通过请求头 `Idempotency-Key` 或唯一业务键保证幂等。

## 硬约束

- **API-1** 所有入参经 Zod DTO（`createZodDto`）校验；失败返回 400 与 RFC 9457 `ProblemDetails`，字段级错误放 `errors: [{ path, message }]`。
- **API-2** 500 不得透出内部异常信息或堆栈；列表接口统一返回 `{ items, page, pageSize, total }` 分页对象（`pageSize <= 100`）。
- **API-3** 控制器方法禁止返回 `Promise<unknown>`，必须标注明确返回类型、`@ApiOkResponse` / `@ApiCreatedResponse` / `@ApiNoContentResponse` 及小驼峰 `operationId`（如 `listTodos`、`createTodo`）。
- **API-4** Swagger 必须配置 `.addBearerAuth()`，受保护接口标注 `@ApiBearerAuth()`；`export:openapi` 必须断言关键 Request/Response Schema 与 `ProblemDetails`。
