# Open Code Review 项目执行约定

本项目的实现依据为[实施流程](docs/implementation-flow.md)。新增或修改代码时，后端遵守[后端代码规范](docs/governance/backend-code-standards.md)，前端遵守[前端代码规范](docs/governance/frontend-code-standards.md)；规范的来源与适配范围见[采用说明](docs/governance/README.md)。

## 适用原则

1. 所有新增或修改的文档和代码注释使用中文；代码标识符、配置键、命令及官方产品名称保留原文。代码注释同时遵守 `~/.codex/comment-standards.md`，以更具体、更严格的项目规则为准。
2. 业务事实以 PostgreSQL 中持久化的事件、任务和投递记录为准。GitLab webhook 只负责触发，HTTP 接收端不执行 Git、OCR 或飞书调用；独立 Worker 执行耗时操作。
3. GitLab 合并事件、OCR 结果与飞书投递分别建模和重试。涉及鉴权、幂等、提交范围、部分覆盖、凭据或重试的改动，应有与风险相称的自动化验证。
4. 新增工程检查时提供可执行命令；只有实际运行过的检查才能报告为通过。不得沿用 KnowSpace 的任务编号、脚本、数据库或业务验收结论。
   前端新增或重设计的通用交互组件统一使用 Ant Design，具体采用边界、迁移和例外遵守[前端代码规范](docs/governance/frontend-code-standards.md#8-ant-design-采用规则)；不要求一次性重写存量页面或业务状态层。
   避免不必要的辅助标签与说明，让布局本身发挥解释说明，多花心思在 UI 和交互上；优先用层级、分组、对齐、控件名称和状态表达含义，次要口径按需展开，保留必要的风险、错误、操作前提和可访问名称。
5. 交付说明分别记录代码修改、本地验证与部署生效的实际状态及范围，避免在记录中写入凭据和私有配置。
