# 项目文档索引

> 整理日期：2026-10-23。当前功能先看项目总览和操作指南，阶段记录用于追溯，不作为当前页面入口或最新测试结论。

## 推荐阅读顺序

1. [项目总览](project-overview.md)：了解平台用途、当前功能、目录与架构。
2. [本地部署与联调](deployment.md)：安装依赖、启动服务、管理主密钥、备份与恢复。
3. [后台配置与接入操作](configuration-guide.md)：实际配置 GitLab、模型、飞书、审核规则和权限。
4. [图文操作手册](operation-manual.md)：按当前界面完成首次接入、评审处理、异常恢复与自建 Agent 试点。
5. [前端交互回归](frontend-interaction-checks.md)：复核近期页面与批量操作改动。
6. [工程规范采用说明](governance/README.md)：开发前阅读前后端规范及根目录 [AGENTS.md](../AGENTS.md)。
7. [项目完善实施路线](implementation-roadmap.md)：查看四轮优先级、当前进度及验收边界。
8. [评审稳定性与耗时优化方案](review-performance-plan.md)：查看失败归因、范围治理、重试预算、耗时展示和分阶段实施规划。

## 当前维护文档

| 文档 | 解决的问题 |
| --- | --- |
| [项目总览](project-overview.md) | 项目做什么、代码在哪里、业务如何流转、有哪些边界。 |
| [操作指南](configuration-guide.md) | 页面怎么配置、如何处理误报 / 已修复问题、如何批量处理。 |
| [图文操作手册](operation-manual.md) | 用当前界面截图串联首次接入、任务阅读、反馈处置、异常恢复和 Agent 试点。 |
| [部署说明](deployment.md) | API、Worker、monitor、launchd、私有配置、备份和恢复。 |
| [前端交互回归](frontend-interaction-checks.md) | 测试范围、执行命令、隔离数据和截图产物。 |
| [管理台页面功能、交互与布局评审](page-interaction-audit.md) · [浏览器阅读版](../output/page-interaction-audit.html) · [Web 逐页对照](../output/page-interaction-audit.html#desktop) | 2026-12-18 的页面地图、三种角色、关键路径、缺陷复现、22 组桌面端改造前后对照与移动端布局建议。含当前工作区的实施记录。前后对照沿用评审截图与设计稿。 |
| [运行监控页重设计规划](operations-redesign-plan.md) | 用户已确认的四分区设计、执行槽与并发前置、数据口径及分阶段验收；业务页面待实施。 |
| [全站体验重设计规划](whole-site-ux-redesign-plan.md) | 各主要页面的信息层级、状态表达和操作可发现性排查，以及分批实施与验证边界。 |
| [全项目列表统一体验规划](global-list-redesign-plan.md) | 以紧凑任务列表为基准，盘点 11 类主列表与内嵌记录，明确逐页方案、数据缺口、分批迁移与验收边界；本轮仅规划，未实施或部署。 |
| [统一评审任务与项目接入简化规划](unified-review-and-repository-setup-plan.md) | 重新规划：统一任务与飞书、同版本 MR／Push 复用规则、异常处理、新增编辑表单与远程分支搜索，以及分阶段验收；待实施。 |
| [运行概览修复与信息层级优化](overview-repair-plan.md) | 数据优先首页与反馈质量、已忽略处置、项目/类别优化和样本下钻；含历史方案、隔离验证及未部署边界。 |
| [任务列表精简与问题处理展示](task-list-redesign-plan.md) | 紧凑任务列表的字段、问题处置与数量口径，以及代码实施、本地验证和未部署边界。 |
| [部分评审治理第一、二步](review-partial-phase12.md) | 分层诊断、历史只读复核、真实 CLI 合成恢复矩阵及独立失败子集路线；仅本地验证，未部署补审功能。 |
| [部分评审补审后端核心](review-partial-phase3.md) | 默认关闭的独立失败子集队列、固定输入执行、候选聚合与迁移验证；消费者统一、按钮和补充通知尚未接入。 |
| [部分评审结论读取与发现身份](review-partial-conclusions.md) | 初审/候选统一只读摘要、显式版本复核、稳定发现来源和版本费用；尚未提升有效结论。 |
| [部分评审反馈与运行核查](review-partial-feedback.md) | 核查并更正业务库版本表述；稳定身份反馈、补审问题出现记录及 44 版隔离迁移验证，生产入口仍关闭。 |
| [项目完善实施路线](implementation-roadmap.md) | 第一至第四轮实施范围、原第十项归属与验收边界。 |
| [评审稳定性与耗时优化方案](review-performance-plan.md) | 错误处理、输入保护、耗时诊断与调度优化的分阶段方案及当前状态。 |
| [自研 Agent 与 OCR 双评审规划](dual-engine-review-agent-plan.md) | 同一输入下的双引擎独立运行、工具／Skill／MCP、结果留存、人工对比与分阶段验收；仅规划，待实施。 |
| [评审引擎复用与平台迁移评估](review-engine-integration-plan.md) | Mastra 与 PostgreSQL 宿主的接入方式、OCR 和 Agent 抽取顺序，以及现有平台的迁移条件。 |
| [SQLite 迁移 PostgreSQL 方案](sqlite-postgresql-migration-plan.md) | 对比单 Worker 换库与多机扩展，列出 SQL 和事务改动、历史数据导入、停写切换、回退和验收。 |
| [自研代码评审 Agent 项目建议书](review-agent-pilot-proposal.md) | 项目决策入口，包含推荐路线、示例、首版验收、人工评价与试点推广条件。 |
| [评审 Agent 框架选型与详细设计](review-agent-framework-design.md) | 比较全部自研、LangChain 与 LangGraph；明确推荐组合、节点、状态、Skill／MCP、恢复及技术验证；仅规划，待实施。 |
| [评审优化第一阶段实施记录](review-performance-phase1.md) | 结果兼容、分类重试、超时诊断的本地实施与检查结果，以及升级和回滚边界。 |
| [评审优化第二、三阶段实施记录](review-performance-phase23.md) | 范围预检、预算保护、耗时原因与历史成本、近七天指标；自动过滤关闭及版本 36 升级边界。 |
| [评审优化第四阶段实施记录](review-performance-phase4.md) | 单协调器有界解耦、执行槽心跳、进程组栅栏、仓库轮转及版本 38 的本机生效边界。 |
| [单 Worker 可配置任务并发](worker-task-concurrency.md) | 1～10 管理设置、热升降排空、跨类型同仓库互斥、schema 49 迁移与验证边界。 |
| [OpenAPI 契约快照](openapi.json) | 管理 API 的提交版 schema；运行一致性命令检查是否漂移。 |
| [后端代码规范](governance/backend-code-standards.md) | 后端分层、持久化、鉴权、重试与自动化验证。 |
| [前端代码规范](governance/frontend-code-standards.md) | 组件、状态、异步反馈、草稿、布局、可访问性与验证。 |

## 设计依据与历史记录

| 文档 | 定位与注意事项 |
| --- | --- |
| [实施流程](implementation-flow.md) | 实现依据与分阶段目标；第一版范围不代表后续未扩展功能。 |
| [实施进度](progress.md) | 早期实现及本机联调记录；具体环境结果只对记录时有效。 |
| [第二轮功能完善](enhancement-roadmap.md) | 历史增强与当时验证结果，不作为当前菜单清单。 |
| [长期运维完善任务](operations-roadmap.md) | 运维阶段实施记录；部分当时不在范围内的能力后来已实现。 |
| [评审闭环增强实施记录](kodus-enhancements.md) | 问题跟踪、效果统计及业务上下文的阶段演进。 |
| [OCR 调研笔记](open-code-review-research.md) | OCR 模式、参数与输出的调研依据；升级前重新核对对应版本。 |

## 文档维护约定

- 页面、配置入口或业务语义改变时，同步更新操作指南与项目总览；保留旧路由不等于保留菜单。
- 安装、配置键、进程、备份策略改变时，同步更新部署说明。
- 阶段测试数量保留历史语义，不改写成当前全部测试数量；新增验证结论必须来自实际执行。
- 不记录密钥、Webhook 完整地址、私有配置内容或真实代码片段；示例使用占位值。
- 根目录说明只保留项目入口和常用命令，细节放入 `docs/`，避免多个文件重复维护完整操作步骤。

- [纯换行过滤验证与项目开关](review-newline-filter.md)：特殊路径、正式覆盖一致性、默认关闭及本机启用边界。


- [部分评审完整恢复与上线准备](review-partial-rollout.md)：有效结论、页面、补充通知、迁移恢复演练及真实试点门槛。
- [受控历史诊断导入与默认人工补审](review-historical-diagnostic-import.md)：当前默认无开关的补审行为、46 版独立诊断表、批量预览/导入及来源失效规则。
- [HTTP 域名与浏览器兼容](http-browser-compatibility.md)：普通 HTTP 的 UUID/剪贴板兼容、请求取消超时、补审预算失败说明与隔离验证边界。

- [Ant Design 首批接入与运行监控改造](ant-design-adoption.md)：统一规则、首批边界、隔离检查与包体积实测。
