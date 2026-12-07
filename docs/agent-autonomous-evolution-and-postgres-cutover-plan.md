# 全仓纯 PostgreSQL 收口与自建评审 Agent 自动进化及模型微调规划

日期：2026-12-07（北京时间）。状态：方案已形成，待按阶段实施；本文不代表新业务功能已完成开发、测试通过或部署生效。

本文在既有[双评审规划](dual-engine-review-agent-plan.md)、[反馈优化方案](review-agent-feedback-evolution-plan.md)与已上线的[PostgreSQL 路线 B 多 Worker 架构](sqlite-postgresql-migration-plan.md)基础上，收敛出面向终极目标（**全量仓库物理并发影子双跑 → 每日全自动提炼全局通用 Skill → 数据驱动升级工具引擎 → 开源模型 SFT/DPO 微调降本 → 最终追平并替代阿里 OCR**）的完整工程路线，并同步完成全仓残留 SQLite 依赖的彻底清退。

---

## 1. 总体路线全景（M0 ～ M5）

| 阶段 | 核心目标 | 交付边界 | 进入下一阶段的依据 |
| --- | --- | --- | --- |
| **M0：全仓去 SQLite 化** | 彻底移除运行态、运维脚本、单测、E2E 与 CI 中的 SQLite 依赖，统一至 PostgreSQL 16+ | 运行配置强制要求 `OCR_APP_POSTGRES_DSN`；清理 `app.db` 回退与旧 SQLite 迁移；40+ 单测、浏览器 E2E 与 GitHub CI 全量切换至隔离 PostgreSQL 测试库 | 全量 `ruff`、`mypy`、`pytest`、OpenAPI 契约与 Playwright E2E 在纯 PostgreSQL 16 下通过 |
| **M1：全量并发影子双跑** | 所有启用仓库默认开启阿里 OCR + 自建 Agent 物理并发运行，且绝不干扰 OCR 主链路 | 预检冻结后立即分叉入队；新增独立 `agent_shadow` 调度通道（单机与路线 B 双 Worker 同步支持）；放宽基线 Prompt、Skill 数量与大 PR 分页截断；上线全局日预算熔断 | 线上双 Worker 下双路物理并发稳定运行，OCR 排队与耗时零劣化，开始全量沉淀双路对照结果 |
| **M2：语义对齐与归因看板** | 自动量化自建 Agent 对阿里 OCR 高价值发现的真实追平度与短板分布 | 接入强推理 Judge 模型做语义匹配与 4 类漏报归因；沉淀标准化进化/微调样本表与「待观察池」；上线追平度与漏报归因看板 | 每日自动产出对 OCR `helpful` 的语义召回率及归因分布，可从看板下钻至具体双评审任务 |
| **M3：每日全自动 Skill 进化** | 每日定时聚类漏报、自动迭代全局通用 Skill、离线回放验收、自动发布与异常自动回滚 | 满 3 条缺 Skill 漏报自动生成候选方案（增/合/改/汰）；执行配对回放与三道误报防线；达标自动切换 `agent_scheme_default`，线上指标异常自动回滚 | 端到端跑通自动聚类 → 回放准入 → 自动切流，且退化/误报飙升场景能被门禁拦截或自动回滚 |
| **M4：多轮工具引擎升级** | 突破分页固定上下文天花板，具备跨文件查定义与调用链的自主取证能力 | 当 M2/M3 归因显示 `missing_cross_file_context` 成为漏报主因时，升级 `review_prototype/graph.py` 支持受限只读 Git 工具（`read_file`、`grep`、符号定位） | 跨文件调用链与非 JS/TS 语言的漏报率显著下降，整体召回与有效率追平阿里 OCR |
| **M5：SFT 蒸馏 + DPO 微调** | 用自建高质量数据集微调自部署开源代码模型，内化评审直觉与低误报偏好，大幅降本提速并完成主引擎替代 | 导出 M2～M4 积累的标准化三元组数据集；执行 Coder 基座 LoRA SFT + DPO 偏好对齐；接入 `model_profiles` 完成封存回放与灰度切流 | 自部署微调模型 + 全局动态 Skill 在召回率、准确率、耗时和单位成本上全面满足替代阿里 OCR 的切主门禁 |

---

## 2. M0：全仓 SQLite 残留盘点与纯 PostgreSQL 切换方案

线上生产环境已于 2026-12-04 切换至 PostgreSQL 16.15（v60 路线 B 双 Worker），但代码库中仍保留 6 类 SQLite 兼容与回退代码。M0 将其一次性收口至纯 PostgreSQL。

### 2.1 现有 SQLite 残留全量清单

| 类别 | 涉及文件 | 现状问题 | M0 切换动作 |
| --- | --- | --- | --- |
| **1. 配置与存储静默回退** | [config.py](../backend/ocr_manager/config.py)、[storage.py](../backend/ocr_manager/storage.py) | `OCR_APP_POSTGRES_DSN` 未配置时，`Store.from_settings` 会静默退回本地创建 `app.db`，存在配置遗漏时误写空 SQLite 库的隐患；`storage.py` 及 10+ 个 `*_migration.py` 仍维护 59 版 SQLite DDL。 | 启动配置强制校验 `OCR_APP_POSTGRES_DSN`（fail-fast）；`Store.from_settings` 仅返回 PostgreSQL 存储实现；移除 `sqlite3.connect` 连接路径与仅服务 SQLite 的历史 DDL 迁移模块，后续统一通过 `postgres_schema.py`（v61+）演进。 |
| **2. 备份与运行监控回退** | [backup.py](../backend/ocr_manager/backup.py)、[monitoring.py](../backend/ocr_manager/monitoring.py) | `backup.py` 保留 `app.db` 备份、恢复、`PRAGMA quick_check` 与 `sqlite_master` 校验分支；`monitoring.py` 保留 `app-*.db` 巡检分支（PostgreSQL 正式实现已在 [postgres_backup.py](../backend/ocr_manager/postgres_backup.py)）。 | 移除 `backup.py` 与 `monitoring.py` 中的 `app.db` 分支，统一收敛到 `postgres_backup.py` 的 `pg_dump` / `pg_restore` 与归档健康检查。 |
| **3. 离线运维与 CLI 工具** | [agent_review_cli.py](../backend/ocr_manager/agent_review_cli.py)、[review_history_cleanup.py](../backend/ocr_manager/review_history_cleanup.py)、[recovery_budget_import.py](../backend/ocr_manager/recovery_budget_import.py)、[review_diagnostic_import.py](../backend/ocr_manager/review_diagnostic_import.py) | `agent_review_cli.py` 仍保留 `app.db` 与 `PRAGMA user_version` 分支；其余 3 个维护工具硬编码读取 `data_dir / "app.db"` 或 `sqlite_master`。 | `agent_review_cli.py` 与 `review_history_cleanup.py` 统一改走 `Store.from_settings` + `information_schema` / `ocr_schema_migrations`；核对 `recovery_budget_import.py` 与 `review_diagnostic_import.py`，若仍需保留则改接 PostgreSQL `Store`，若属已执行完毕的历史一次性补数脚本则归档移除。 |
| **4. 早期独立演示原型** | [review_prototype/store.py](../backend/ocr_manager/review_prototype/store.py)、[review_prototype/demo.py](../backend/ocr_manager/review_prototype/demo.py) | Phase 1 演示用的独立 `PrototypeStore` 直接调用 `sqlite3.connect`；线上 `agent_review_worker.py` 仅使用同目录下的 `graph.py`、`input.py`、`result.py`。 | 退役 `PrototypeStore` 与 `demo.py` 中的本地 SQLite 存储（相关图执行单测直接测试纯内存 `run_agent` 与 PostgreSQL 业务队列）。 |
| **5. 单测、E2E 与 GitHub CI** | [backend/tests/conftest.py](../backend/tests/conftest.py)、40+ 个 `test_*.py`、[browser_app.py](../backend/tests/browser_app.py)、[.github/workflows/ci.yml](../.github/workflows/ci.yml) | 绝大部分单测和 Playwright 浏览器夹具仍直接实例化 `Store(tmp_path / "app.db")`；GitHub CI 未配置 PostgreSQL 服务容器。 | `conftest.py` 与 `browser_app.py` 统一改为连接测试 PostgreSQL（强制校验库名前缀 `ocr_pg_test_`，按会话安装基线模板库并通过 `CREATE DATABASE ... TEMPLATE` 或隔离 Schema 实现毫秒级用例隔离，结束后自动清理）；`.github/workflows/ci.yml` 增加 `postgres:16` 服务容器。 |
| **6. 类型注解、异常与文档** | [postgres_store.py](../backend/ocr_manager/postgres_store.py) 等 30+ 个后端模块、[AGENTS.md](../AGENTS.md)、运维文档 | 业务模块以 `sqlite3.Connection` 标注连接类型，以 `sqlite3.IntegrityError` / `OperationalError` 承接 `PostgresStore` 转换后的异常；文档中仍有 SQLite 表述。 | 定义统一的 `DatabaseConnection` 协议与领域数据库异常（渐进替换 `sqlite3` 导入，保留已验证的 `postgres_sql.py` 共享 SQL 兼容层以降低无改动模块的回归风险，所有新代码一律编写原生 PostgreSQL SQL）；同步更新 `AGENTS.md` 与运维文档。 |

---

## 3. M1：全量仓库物理并发影子双跑与能力边界放宽

### 3.1 预检后立即分叉入队（物理并发）

1. **触发时机前移**：在 [worker.py](../backend/ocr_manager/worker.py) 完成 `git fetch`、`inspect_range` 与 `save_preflight`（`review_jobs.scope_json` 持久化、固定 `base_sha..head_sha` 对象已落盘、阿里 OCR 尚未启动）后，立即调用影子入队函数写入 `agent_reviews`。
2. **解除对 `review_attempts` 终态的前置耦合**：
   - 现有 `review_attempts` 仅在阿里 OCR 执行完毕或延迟重试时才插入。为保持 OCR 主链路零侵入，`postgres_v61` 为 `agent_reviews` 扩展：
     - `trigger_mode text NOT NULL DEFAULT 'manual' CHECK (trigger_mode IN ('manual', 'auto_shadow', 'evolution_replay'))`
     - `source_attempt_number bigint NOT NULL`
     - `ocr_snapshot_json jsonb`（冻结入队时刻的 OCR 规则与配置快照）
     - 将 `source_attempt_id` 改为可空；当阿里 OCR 在 `finish_job` / `defer_job`（含 `multi_worker_writeback.py`）写入 `review_attempts` 时，同事务按 `(job_id, attempt_number)` 自动回填 `agent_reviews.source_attempt_id`，既有双评审对比接口无缝兼容。
   - 放宽 [agent_review_store.py](../backend/ocr_manager/agent_review_store.py) 的 `source_is_current()`：只要关联的 `review_jobs` 处于 `running` 或终态、当前尝试号未被重审替代、未请求取消且仓库处于启用状态，自建 Agent 即可并发执行并独立落库。

### 3.2 独立 `agent_shadow` 并发通道与双 Worker Git 兜底

1. **彻底隔离资源池与仓库锁**：
   - 在 [multi_worker_leases.py](../backend/ocr_manager/multi_worker_leases.py) 的 `BUSY_MODEL_REPOS_SQL` 与单机 [scheduler_config.py](../backend/ocr_manager/scheduler_config.py) 的 `BUSY_MODEL_REPOSITORIES` 中**移除 `agent_reviews`**，阿里 OCR 初审与补审不再被自建 Agent 阻塞，自建 Agent 也不再等待阿里 OCR 结束。
   - `task_leases.lane` 与 `worker_execution_slots.lane` 新增 `'agent_shadow'` 通道，单独建立部分唯一索引：
     ```sql
     CREATE UNIQUE INDEX uq_task_leases_active_shadow_repo
         ON public.task_leases (repository_id)
         WHERE lane = 'agent_shadow' AND state = 'active' AND repository_id IS NOT NULL;
     ```
     保证**同一仓库同一时刻最多运行 1 个影子 Agent 任务**，同时与同一仓库正在运行的阿里 OCR 完全物理并发；影子通道拥有独立的全局并发上限配置（`shadow_task_concurrency`），即使全量仓库高峰排队也绝不占用正式 `model` 槽位。
2. **多 Worker 独立 Git 缓存兜底**：
   - 线上路线 B 中 `worker-1`（`data/`）与 `worker-2`（`data-worker-2/`）各自持有本地 Git 缓存目录。若 `worker-1` 完成预检并入队影子任务、而 `worker-2` 抢到 `agent_review` 租约，[agent_review_worker.py](../backend/ocr_manager/agent_review_worker.py) 在检测到本机仓库缺少 `base_sha` 或 `head_sha` 对象时，在本地仓库文件锁保护下按固定 SHA 执行一次受控 `git fetch`（仍不签出工作树），消除跨节点 `input_unavailable` 假失败。

### 3.3 全量开关、模型分工、预算熔断与能力上限放宽

1. **全局影子与模型配置（`agent_shadow_settings` 单行配置表）**：
   - `auto_shadow_enabled`：全量自动影子开关（开启后所有 `enabled=1` 且未在 `agent_project_settings` 显式排除的仓库自动双跑）。
   - `default_shadow_model_profile_id`：全局默认影子评审模型（仓库若在 `agent_project_settings.model_profile_id` 指定了专属模型则优先按项目覆盖）。
   - `evolution_model_profile_id` / `judge_model_profile_id`：每日进化与语义裁判使用的强推理模型档案。
   - `daily_shadow_token_limit` / `daily_evolution_token_limit`：按 UTC 自然日汇总 `agent_review_calls` 与进化调用账目；触发熔断阈值后当日新影子任务直接标记 `status='skipped', reason='daily_budget_exceeded'`，次日自动恢复，绝不影响阿里 OCR。
2. **解除三项硬编码能力束缚（保留安全护栏）**：
   - **基线 System Prompt 升级**：将 [agent_review_config.py](../backend/ocr_manager/agent_review_config.py) 中仅聚焦“重试、重复消息、事务中断、幂等”的窄 Prompt，升级为覆盖**逻辑正确性与空值/边界条件、并发与事务一致性、安全隐患、资源与内存泄漏、性能退化、明确工程规范违反**的通用基线；继续强制要求“仅引用本页真实代码行、看到上游保护不误报、证据不足保持静默、防 Prompt 注入、严格 JSON 输出”。
   - **Skill 容量放宽与按文件预算路由**：将 `SchemeDocument.skill_ids` 上限从 `4` 提升至 `48`；为 `agent_skills` 增加可选 `priority` 与状态元数据；[agent_capability_runtime.py](../backend/ocr_manager/agent_capability_runtime.py) 装配单页请求时，仅筛选 `fnmatchcase(page.path, skill.pattern)` 命中的 Skill，并按「精确语言/目录匹配优先于通用 `*`」在单页 Skill 字节预算（例如 12 KB）内注入，确保总请求严格低于 64 KB 上限。
   - **大 PR 分页与输出预算调宽**：支持在全局影子设置中配置 `page_lines`（默认由 40 提升至 80）、`max_reads`（默认由 8 提升至 32，可覆盖约 2,500 行净差异）、`max_output_tokens`（默认由 512 提升至 1,536）与 `timeout_seconds`（默认 180 秒），解决中大型 MR 未审完即截断的问题。

---

## 4. M2 & M3：每日全自动 Skill 进化闭环与三道防线

### 4.1 PostgreSQL v61 新增核心表（原生语法）

在 `postgres_v61_agent_shadow_evolution.sql` 中新增以下表，并向受限运行角色 `ocr_app` 显式授予表读写与序列权限：

1. `public.agent_shadow_settings`：保存第 3.3 节全局开关、影子并发数、模型分工、分页预算、日熔断额度、每日进化触发时间（如 `02:00 Asia/Shanghai`）、自动发布开关及回滚阈值。
2. `public.agent_evolution_samples`（**同时作为 M5 模型微调的标准化数据底座**）：
   - 身份与分组：`id`、`job_id`、`repository_id`、`mr_group_key`（同仓库同 MR 或同分支连续推送归为同组，防训练/评测集穿越泄露）、`base_sha`、`head_sha`、`source_attempt_id`、`agent_review_id`、`scheme_id`。
   - 样本类型与对齐结论：`sample_role`（`matched_positive` / `missed_positive` / `negative_guard` / `clean_silent`）、`ocr_finding_id`、`agent_finding_index`、`match_verdict`（`matched` / `partial` / `missed` / `false_positive_confirmed`）、`judge_confidence`、`judge_rationale`。
   - 漏报归因与泛化状态：`miss_category`（`missing_skill` / `truncated_budget` / `missing_cross_file_context` / `project_specific`）、`generalization_status`（`generalizable` / `pending_observation` / `digested`）、`abstracted_pattern`（泛化后的通用缺陷模式摘要）。
   - 微调预埋载荷（`training_payload jsonb`）：冻结保存目标文件 `path`、`hunk_id`、分页范围、生效规则与 Skill 摘要、Judge 生成的**基于代码证据的标准核查推理链（Grounded CoT）**、期望正例 JSON 输出（Chosen）及误报反例原始输出（Rejected）。
3. `public.agent_evolution_runs`：记录每次每日进化任务的起止时间、扫描反馈窗口、新增样本与 4 类归因统计、`basis_scheme_id`、`candidate_scheme_id`、结构化 Skill 变更清单（`diff_json jsonb`）、离线回放门禁指标快照、裁决状态（`skipped` / `rejected` / `published` / `rolled_back`）及原因码。
4. `public.agent_evolution_replays`：记录配对回放中每条样本在「基线方案 vs 候选方案」下的 `agent_review_id`、语义命中结果、发现条数、覆盖页数、Token 消耗及新增发现的 Judge 证据充分度评分。

### 4.2 每日定时进化五步流水线

由调度器在每日固定时间窗口触发（独立消费 `daily_evolution_token_limit` 预算，不抢占实时评审）：

1. **Step 1：增量反馈采集与 LLM 语义裁判对齐**
   - 扫描新增或变更的 `review_finding_feedback`（阿里 OCR 的 `helpful` 与 `false_positive`）以及双评审页人工裁定（`agent_comparison_curations`，人工裁定拥有最高优先级，可覆盖自动裁判）。
   - 对同次提交下的 OCR 发现与影子 Agent 发现，先执行同文件邻近行粗筛，再调用 **Judge 强模型**结合差异代码判定语义一致性，产出 `matched_positive`（双命中锚点）、`missed_positive`（Agent 漏报）与 `negative_guard`（OCR 被标误报或人工标 Agent 误报的反例），同时自动按比例抽样零问题且无负面反馈的干净代码页记为 `clean_silent`。
2. **Step 2：漏报四维归因与「待观察池」分流**
   - Judge 模型核对当次影子运行的 `input_manifest_json` 与覆盖进度，将每条 `missed_positive` 精确归入四类之一：
     - `truncated_budget`：该变更块因页数或 Token 上限未送达模型（提示调优预算，不乱改 Skill）；
     - `missing_cross_file_context`：仅凭本文件 diff 及现有自动上下文无法确认缺陷，需跨文件查调用方或类型定义（计入看板，作为启动 **M4** 的量化指标）；
     - `project_specific`：尝试剥离业务表名/私有 SDK 抽象成通用工程规则失败的强单项目约定 → 标记为 `pending_observation` 存入**待观察样本池**，绝不写入全局通用 Skill；
     - `missing_skill`：当前可见上下文内已有充足代码证据、且可泛化为跨项目通用检查方法的漏报 → 进入待消化进化池。
3. **Step 3：聚类归纳与结构化 Skill 演进（触发门槛：未消化 `missing_skill >= 3`）**
   - 未满 3 条时当日记录 `skipped` 继续累积；满 3 条时，调用 **进化强模型** 输入「当前 `agent_scheme_default` 的完整 Skill 列表 + 按缺陷模式聚类的漏报正例 + 相关 `negative_guard` 反例」。
   - 强制要求模型遵守**防膨胀三原则**，输出受严格 Schema 校验的修订动作：
     - **优先合并/精炼（`merge` / `refine`）**：已有同语言或同领域 Skill 时，将新检查点与反例边界融合进既有 Skill（单条 `body <= 4000` 字符，保持触发条件 + 排除反例成对出现）；
     - **克制新增（`add`）**：仅在现有 Skill 均不覆盖该文件 `pattern` 或缺陷域时新增；
     - **主动淘汰（`retire`）**：对连续多轮零有效命中或关联高误报的冗余 Skill 提议下线。
   - 生成不可变的新 `agent_skills` 版本，并组装为 `state='draft'`、`basis_id=当前默认方案` 的候选 `agent_schemes`。
4. **Step 4：离线配对回放与三道误报防线自动准入**
   - 构造隔离回放集：**本批待修复漏报样本 + 分层抽样的历史 `matched_positive` 锚点集（15～25 条）+ 历史 `negative_guard` 误报反例集**。
   - 使用相同影子评审模型与预算，对回放集中未有基线缓存或需重验的提交运行候选 `draft` 方案（`trigger_mode='evolution_replay'`），必须**同时通过以下全部硬门禁**才准许发布：
     1. **漏报召回净增益**：候选方案在本批漏报样本上的语义命中数严格高于基线（净增 ≥ 1 条且无同批反向丢失）；
     2. **历史锚点防退化**：历史双命中正例锚点的保留率 **≥ 95%**；
     3. **三道误报防线**：
        - **防线 ①（反例静默）**：在已知 `negative_guard` 误报反例集上，误报触发数不高于基线（目标为 0 新增）；
        - **防线 ②（密度护栏）**：回放集整体平均每任务/每千行变更报告发现数较基线增幅 **≤ 25%**，杜绝“靠无脑多报刷高召回率”；
        - **防线 ③（独立裁判验真）**：对候选方案在回放集中相比基线“额外新增”的发现，由独立 Judge 模型逐条核验代码证据充分度，成立率 **≥ 80%**。
5. **Step 5：原子自动切流与线上滑动窗口自动回滚**
   - **自动发布**：门禁全绿后，短事务内将候选方案置为 `published`、更新 `agent_scheme_default(scheme_id)`、将本批已修复样本标为 `digested`，并写入 `agent_capability_audit` 与进化台账。
   - **线上自动回滚**：监控新默认方案生效后的滑动窗口（默认最近 20 次影子运行或 24 小时）：若出现 **运行失败/超时率较上一稳定版恶化 > 15%**、**平均每单发现数激增 > 2.0 倍基线**、或 **对比页人工抽检确认误报率突破阈值**，守护任务自动将 `agent_scheme_default` 切回 `basis_id` 上一稳定方案，将问题方案标记为回滚并暂停下一轮自动发布供排查；管理台亦提供一键回滚与自动发布开关。

### 4.3 管理台界面增量（遵循 Ant Design 采用规范）

在现有「系统设置 → 自建 Agent」与「双评审对比」基础上扩展 3 个紧凑视图（通用交互控件统一使用 Ant Design，依靠清晰分组、指标对比与状态标签自解释）：
1. **全局影子与自动进化配置面板**：管理全量开关、影子独立并发数、影子/进化/裁判模型绑定、日预算熔断及自动发布/回滚开关。
2. **追平度与自动进化看板**：展示近 7/30 天对阿里 OCR `helpful` 的语义召回率曲线、双路耗时与 Token 对比、**4 类漏报归因占比**、每日进化版本时间轴（点击查看 Skill 文本 Diff 与回放门禁成绩单）及一键回滚操作。
3. **待观察样本池抽屉/列表**：集中展示被识别为 `project_specific` 而未进入全局 Skill 的样本，支持管理员按需查看、忽略或手工提炼。

---

## 5. M4（阶段 B）：数据驱动的多轮只读工具调用引擎升级

### 5.1 启动时机（用真实归因数据说话）
当 M2/M3 跑满 2～4 周后，若看板满足以下信号，则启动 M4：
- 全局通用 Skill 对单文件可见缺陷的召回已趋于收敛；
- 未命中样本中 `missing_cross_file_context`（缺跨文件调用链、接口定义、非 JS/TS 语言的上下游实现）占比超过 **40%**，成为阻碍追平阿里 OCR 的第一大瓶颈。

### 5.2 引擎升级要点
升级 [review_prototype/graph.py](../backend/ocr_manager/review_prototype/graph.py) 的固定分页单轮图，在保持**纯只读、固定 Git commit 对象、严格预算上限与行号证据校验**的前提下，引入有界 ReAct / 工具循环节点：
1. **变更全局概览先行**：首轮先向模型提供本次 `base_sha..head_sha` 的变更文件清单与差异摘要，模型可按风险优先级聚焦关键 hunk。
2. **三项受限只读 Git 工具**（全部直接读取本地仓库固定 `head_sha` / `base_sha` 的 Git 对象，不接触工作树、不执行任意 Shell）：
   - `read_blob_lines(path, commit_side, start_line, line_count)`：读取同仓库任意关联文件的指定行段（如被调用函数定义、DTO/Schema、配置常量）；
   - `search_repo_text(query, path_glob, max_matches)`：基于 `git grep <query> <head_sha>` 快速定位跨文件调用方、全局中间件或上游校验保护；
   - `list_dir_entries(dir_path)`：查看模块目录结构。
3. **硬性护栏**：单次影子运行限制最大工具调用轮数（如 ≤ 12 次）、单次返回字节上限与总 Token 预算；最终输出的每条 `Finding` 仍必须通过本地 `_validate` 精确锚定在本次变更差异的真实代码行上，杜绝工具多轮对话引入位置幻觉。

---

## 6. M5（阶段 C）：自建 Agent 模型微调（SFT 蒸馏 + DPO 降误报）规划方案

### 6.1 核心架构原则：「微调内化直觉与降本 + Skill 承载热更新知识」

| 能力层 | 承担职责 | 更新节奏 | 解决的核心痛点 |
| --- | --- | --- | --- |
| **微调开源基座模型（SFT + DPO）** | 内化代码审查推理范式、跨语言通用缺陷直觉、**“上游有保护/证据不足绝不乱报”的克制偏好**、以及 99.5%+ 的严格 JSON 格式稳定性；以自部署中等尺寸开源模型替代昂贵商业大模型 API | **按月 / 按季度**批量迭代权重 | 全量并发双跑与多轮工具调用下的 **Token 成本压降 70%～90%**、推理延迟可控、代码不出内网、大幅减少 System Prompt 冗余篇幅与顽固误报 |
| **全局动态 Skill（M3 自动进化）** | 承载高频涌现的新型缺陷检查方法、框架升级陷阱、架构与安全专项检查规则 | **每日定时**热更新，秒级生效与回滚 | 无需重训权重即可当天吸收新漏报教训；某条规则不合时宜可精准合并或下线，100% 可解释 |

> **关键设计衔接**：SFT 训练时**保留**运行期注入命中 `agent_skills` 的输入槽位（同时随机搭配有 Skill / 无 Skill 样本），让微调后的模型既具备扎实的裸审能力，又学会高度遵从运行期动态挂载的新增 Skill，避免把模型训成“不认新 Skill 的死权重”。

### 6.2 从 M2 第一天起预埋的微调数据标准

M2 的 `agent_evolution_samples.training_payload` 直接按可直接导出训练集的规范构建四类高质量样本，杜绝后期返工补采上下文：

1. **有缺陷正例（SFT Gold & DPO Chosen）**
   - 来源：① 阿里 OCR 被标为 `helpful` 且代码证据确凿的样本（含 Agent 已命中与初期漏报后由 Judge 补全推理链的样本）；② 双评审页人工裁定为“成立且值得处理”的发现。
   - 目标输出构造：由强推理模型结合固定 Git 代码生成 **Grounded CoT（三步短推理：① 定位变更触发路径 → ② 核查上下文/调用链是否存在既有防御 → ③ 确认缺陷影响与行号）+ 标准 `ModelPage` JSON**。只保留能通过本地行号与摘录校验（`_validate`）的 100% 合规样本。
2. **静默克制正例（Clean Silent Gold，防模型“逢页必报”）**
   - 来源：线上真实评审中双路均零报警（或仅有误报且被驳回）、经抽样确认为安全变更的代码页。
   - 配比约束：SFT 训练集中 **有缺陷页 : 静默无缺陷页 严格保持在 `1 : 1` 至 `1 : 1.5`**，训练模型在看到已有防御或无实质缺陷时果断输出 `{"findings": []}`。
3. **成对误报偏好样本（DPO / SimPO Chosen vs Rejected）**
   - 来源：① 研发日常点过 `false_positive` 的真实翻车现场；② M3 离线回放中被防线 ①/③ 拦截的“臆测空指针、忽略上游校验、代码风格凑数”候选输出；③ 双评审人工裁定“不成立”样本。
   - 构造方式：同一份冻结输入 Prompt 下，`Rejected` 为产生误报的模型输出，`Chosen` 为剔除该误报后的精准输出（若整页均系误报则为干净的 `{"findings": []}`）。这种同输入同代码的真实负反馈对，降误报效果远超通用开源指令集。
4. **严格防泄露切分协议（Anti-Leakage Split）**
   - 导出脚本强制按 `mr_group_key` + `repository_id` + **时间窗口**切分 `train` / `val` / `sealed_test`（封存评测集）：同一 MR 的多次推送、重跑及同根因派生样本严禁跨集合出现；封存评测集仅用于最终门禁打分，永不进入训练或 Skill 提示词。

### 6.3 启动微调的三大明确信号

管理台看板持续追踪数据积累进度，当同时满足以下 3 项指标时正式触发首轮微调流水线：
1. **有效去重样本量达标**：`agent_evolution_samples` 中通过证据校验的去重 **SFT 正例（含静默页）≥ 1,500～2,000 条**，且高置信度 **DPO 误报偏好对 ≥ 500～800 对**，覆盖团队主力编程语言分布；
2. **Skill 规则层进入稳定期**：M3 每日自动进化连续 2～4 周不再高频大改核心通用 Skill，线上对阿里 OCR `helpful` 的语义召回率稳定在 **≥ 75%～80%**；
3. **成本或延迟收益明确**：全量双跑（尤其 M4 开启多轮工具后）的商业 API 月度账单或高峰响应耗时具备显著的自部署替换 ROI。

### 6.4 训练、部署与切主替代流水线

1. **基座选型与两阶段微调**
   - **推荐基座**：开源代码专精模型（如 `Qwen2.5-Coder-14B/32B-Instruct` 或新一代同级别 `Qwen3-Coder` / `DeepSeek-Coder` 指令基座；若已升级 M4 多轮工具引擎，同步纳入工具调用轨迹样本训练）。
   - **阶段一（LoRA / QLoRA SFT）**：低秩微调（例如 `rank=32/64`，学习率 `1e-4`～`2e-4`，只计算 Assistant 推理与 JSON 段的 Loss），对齐缺陷识别视野、Skill 遵循能力与输出格式。
   - **阶段二（DPO 偏好对齐）**：在 SFT Checkpoint 基础上用真实误报偏好对执行 DPO（低学习率 `5e-6`、`beta=0.1`～`0.2`），定向压制幻觉与低价值噪音。
2. **零改造接入现有平台与三步灰度验收**
   - **标准端点接入**：使用 `vLLM` 或 `SGLang` 部署微调权重，暴露标准 OpenAI `/v1/chat/completions` 接口，直接在管理台登记为新的 `model_profiles` 档案，无需改动任何业务执行代码。
   - **Gate 1（封存集离线回放）**：复用 M3 配对回放引擎，在同一套当前默认全局 Skill 下对比「现网商业模型 vs 自部署微调模型」：要求封存集正例召回率 **≥ 商业基线的 95%**、已知误报反例触发率**显著下降**、JSON 格式合规率 **≥ 99.5%**、P95 延迟更优。
   - **Gate 2（影子通道灰度切流）**：利用项目级模型覆盖能力（`agent_project_settings.model_profile_id`），按 **10% 仓库 → 50% 仓库 → 全局默认影子模型** 分批切换，观察线上真实召回与稳定性，异常一键切回原商业模型档案。
3. **最终目标：替代阿里 OCR 成为主评审引擎（切主门禁）**
   - 当「自建微调模型（或强模型）+ 自动进化全局 Skill + 工具引擎」在连续 **30 天全量仓库双跑**中同时达成：
     1. 对阿里 OCR 被评为 `helpful` 发现的语义覆盖率稳定 **≥ 85%～90%**；
     2. 双评审抽样裁定中，自建 Agent 独有发现的有效率（成立且值得修占比）**不低于**阿里 OCR，且单位 MR 确认误报数**低于**阿里 OCR；
     3. 单任务 P95 完成耗时与任务成功率不劣于阿里 OCR 主链路。
   - 即可在架构上新增主引擎切换开关（`primary_review_engine = 'ocr' | 'self_agent'`）：先按仓库灰度由自建 Agent 接管正式结论投影与飞书通知，阿里 OCR 退居低比例抽样对照直至完全下线，平稳完成国产自研替代闭环。

---

## 7. 实施推进顺序与验收纪律

严格遵守项目 [AGENTS.md](../AGENTS.md) 规范，按里程碑独立提交、独立实测验证：

1. **第一步执行 M0（纯 PostgreSQL 收口）**：先在本机 PostgreSQL 16.15 与 CI `postgres:16` 容器上跑通全量存量测试与 Playwright E2E，确保地基零隐患；
2. **第二步执行 M1（全量物理并发影子双跑 + 能力放宽 + v61 基础迁移）**：第一时间让线上所有启用仓库开始并发采集双路真实数据；
3. **第三步执行 M2 → M3（Judge 语义归因看板 → 每日全自动 Skill 进化与回滚闭环）**；
4. **后续按看板归因与样本达标信号依次推进 M4 与 M5**。
