---

layer: 规范
temporal: 约束未来
expires: Prisma schema、SQL 规范、迁移或事务策略变化时
watch: ["**/prisma/**", "**/src/platform/prisma/**"]
scope: api
rules: [DAT-1, DAT-2, DAT-3, DAT-4, DAT-5, DAT-6]
---

# API 数据、SQL 与迁移

## 范围

管 Prisma 7 建模、物理表与索引设计、SQL 防护、迁移与事务边界。

## SQL 与索引设计准则

- **字段类型**：金额严禁使用浮点（`Float`），统一用 `Decimal` 或最小货币整数单位；时间统一存 UTC `DateTime`（`TIMESTAMPTZ`）。
- **索引设计**：联合索引遵循最左前缀原则（高选择性列或等值查询列在前）；带软删除模型的唯一约束必须考虑与 `deletedAt` 兼容（部分唯一索引或归档键）。
- **查询防卫**：严禁在循环中查库（防 N+1，改用 `in` 批量查询或显式关联加载）；列表查询必须带 `take`/`skip` 分页上限，禁止无上限全表查询；读取大表时显式 `select` 所需列。

## 硬约束

- **DAT-1** model 用 PascalCase 单数、字段 camelCase；物理表名必须通过 `@@map("<snake_case_plural>")` 映射。
- **DAT-2** 迁移只追加不回改；命名 `<时间戳>_<英文短名>`，一次迁移只表达一个意图。
- **DAT-3** 事务边界由 `application` 用例层决定范围、由仓储实现内 `PrismaService.withTransaction` 执行；`controller` 禁止开启事务。
- **DAT-4** 软删除只置 `deletedAt`，读路径默认过滤 `deletedAt: null`；`prisma/seed.ts` 必须幂等。
- **DAT-5** 原生 SQL 必须使用 Prisma 参数化模板 `$queryRaw` / `$executeRaw`，严禁字符串拼接 SQL，禁止使用 `$queryRawUnsafe` 拼接用户输入。
- **DAT-6** 混合演进期 Prisma 独占 `v2` schema（连接串带 `?schema=v2` 且 `PrismaPg` 显式传入 `DATABASE_SCHEMA`），严禁迁移或直写存量 `public` schema。
