---

layer: 规范
temporal: 约束未来
expires: API 分层或 DDD 规则变化时
watch: ["**/src/modules/**", "**/src/app.module.ts"]
scope: api
rules: [ARC-1, ARC-2, ARC-3, ARC-4, ARC-5]
---

# API 架构与领域划分

## 范围

管后端领域划分原则、DDD 四层目录、建模与依赖方向。

## 领域划分原则

- **新建独立模块**：具备独立聚合根生命周期、独立数据表或跨用例复用需求时，新建 `src/modules/<domain>/`。
- **归入现有模块**：仅作为现有聚合的子实体或值对象、且不脱离主聚合单独流转时，留在原模块内。
- **下沉 `shared`**：仅放跨模块/跨端纯 TS 错误模型、分页与通用值工具；严禁把业务规则或 Nest/Prisma 依赖放入 `shared`。

## 模块结构

```text
src/modules/<domain>/
├── <domain>.module.ts        # 组合根：唯一同时 import domain 与 infrastructure
├── <resource>.controller.ts  # 只依赖 application 与 dto
├── dto/                      # Request / Response / Query / Param Zod DTO
├── domain/                   # 富实体（create/restore）、值对象、领域服务、仓储接口
├── application/              # *.service.ts：用例编排
└── infrastructure/           # Prisma 仓储实现（含事务）与 mapper
```

## 领域构件范例

- **Entity**：私有构造 + `create()` / `restore()` 工厂，状态变更经实体方法；领域错误抛 `AppError`。
- **Value Object**（`<值>.vo.ts`）：不可变值 + 构造期不变量校验（如 `Email.create(raw)` 负责归一与格式校验）。
- **跨模块通信**：模块间只注入对方 `*.module.ts` 显式 `exports` 的 `ApplicationService`，禁止跨模块直引 `domain/`、`infrastructure/` 或 `dto/`。

## 硬约束

- **ARC-1** 业务请求只经 `/api/v1`；模块间只经对方 Nest 模块导出的 service 通信，禁止跨模块引用 `domain/`、`infrastructure/`、`dto/`。
- **ARC-2** `domain/` 层禁止 import `@nestjs/*`、`@prisma/*`。
- **ARC-3** 禁止跨层越级引用（`application` 不得依赖 `infrastructure`/`dto`/`pipeline`，`controller` 不得依赖 `infrastructure`）。
- **ARC-4** 一个事务只修改一个聚合；跨聚合一致性经应用服务或领域事件处理。
- **ARC-5** 实体必须封装行为与不变量（禁止贫血模型），领域错误抛 `AppError`；应用服务只做编排与调用仓储端口。

## 新增 DDD 模块步骤

1. 在 `prisma/schema.prisma` 建模并加 `@@map` 复数表名，生成迁移与 Prisma Client。
2. 创建 `domain/`（富实体 + 值对象 + 仓储接口与 DI Token）。
3. 创建 `infrastructure/`（Mapper + Prisma 仓储实现）。
4. 创建 `dto/` 与 `application/*.service.ts`，补齐内存仓储单测。
5. 创建 `*.controller.ts`、`*.module.ts` 与 HTTP E2E 测试，执行 `pnpm check`。
