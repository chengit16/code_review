# PRD 治理规范

## 存放与命名

- 单篇需求：`docs/prd/<kebab-slug>.md`
- 多文档需求（含子文档、原型或附图）：`docs/prd/<kebab-slug>/`（内部按主题组织 `.md` 文件，不限制必须叫 `prd.md`）
- 已上线归档：原样移入 `docs/prd/archive/<kebab-slug>.md` 或 `docs/prd/archive/<kebab-slug>/`

## 状态流转

`draft` → `review` → `approved` → `in-progress` → `done` / `archived`

## 需求闭环要求

1. 使用 `_TEMPLATE.md` 或 `.agents/skills/prd-delivery/templates/prd.md` 起草需求。
2. 每条验收标准必须编号为 `AC-1`、`AC-2`……，并在测试与 MR 描述中显式引用。
3. 需求变更必须先更新对应 PRD 文档与 `updated` 日期，再修改代码实现。
