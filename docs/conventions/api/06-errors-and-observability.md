---

layer: 规范
temporal: 约束未来
expires: API 异常处理、日志规范或外部集成策略变化时
watch: ["**/src/pipeline/filters/**", "**/src/config/**", "**/src/modules/**/*.service.ts"]
scope: api
rules: [ERR-1, ERR-2, ERR-3]
---

# API 异常防卫与可观测性

## 范围

管异常分层转译、边界防卫、结构化日志脱敏与外部 HTTP 调用超时控制。

## 异常分层与处理矩阵

| 异常来源         | 捕获与转译位置                     | 响应形式                                    |
| ---------------- | ---------------------------------- | ------------------------------------------- |
| 领域不变量失败   | Domain / Application 抛 `AppError` | `ProblemDetailsFilter` 转为对应 HTTP 状态码 |
| 入参 Zod 校验    | `ZodValidationPipe`                | `400` + `VALIDATION_FAILED` + `errors[]`    |
| 第三方 / DB 异常 | `Infrastructure` 转译为 `AppError` | 屏蔽内部堆栈，记录结构化错误日志            |

## 硬约束

- **ERR-1** 严禁使用空 `catch {}` 吞掉异常或捕获后只打日志不向上传播；已知业务异常抛出携带 `UPPER_SNAKE` 错误码的 `AppError`。
- **ERR-2** 业务日志统一使用注入的 Pino Logger 并保留请求上下文（`requestId`、`durationMs`）；严禁输出密码、Token、身份证号等敏感字段原值。
- **ERR-3** 外部 HTTP 调用必须设置显式超时（`AbortSignal.timeout`）与错误转译，严禁在数据库事务内执行外部网络请求。
