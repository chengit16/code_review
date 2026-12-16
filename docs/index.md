---

layer: 地图
temporal: 描述现在
expires: 目录、规则或 skills 变化时
---

# 文档地图

## 场景路由

| 我要做什么              | 先读                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| 了解工作流、风格、命令  | `conventions/common/01-workflow.md` → `02-style.md` → `04-operations.md`                                      |
| 改写或新增后端 DDD 模块 | `conventions/api/01-architecture.md` → `02-contracts.md` → `06-errors-and-observability.md`                   |
| 改数据库 Schema / SQL   | `conventions/api/03-data.md`                                                                                  |
| 改写或新增前端 Feature  | `conventions/web/01-architecture.md` → `02-contracts.md` → `03-ui-and-a11y.md` → `06-components-and-forms.md` |
| 全栈接口契约联动        | `conventions/common/05-workspace.md` → `api/02-contracts.md` → `web/02-contracts.md`                          |
| 需求文档与验收用例      | `prd/README.md` → `prd/_TEMPLATE.md`                                                                          |
| 记录技术选型或沉淀规范  | `decisions/_TEMPLATE.md`（ADR）或触发 `rules-update` Skill                                                    |

## 目录分层

- `conventions/common/`：跨端工作流、命名与注释禁令、安全基线、命令与规则映射、Monorepo 编排
- `conventions/api/`：`apps/api` NestJS DDD 架构、OpenAPI 3.1、Prisma 数据、测试、运行时与异常防卫
- `conventions/web/`：`apps/web` Next App Router、OpenAPI 客户端、Tailwind/a11y、组件表单与运行时
- `decisions/`：只追加的架构决策记录（ADR）
- `prd/`：产品需求文档治理规范、模板与编号验收用例（`AC-1`/`AC-2`）
