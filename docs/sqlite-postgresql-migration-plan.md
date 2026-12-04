# SQLite 迁移 PostgreSQL 方案

评估日期为 2026-12-04（北京时间）。如果确认要换库，建议先迁数据库，继续使用现有 Python、FastAPI 和 LangGraph，以及同机的独立 Worker 和 monitor。这样可以单独验收数据库行为，再根据负载或跨机容灾需求决定是否改造 Worker。

## 当前基线

本机活动库为 SQLite 第 59 版，有 67 张应用表，数据库文件约 22 MiB。只读核对时包含 5 个项目、1,020 条事件、544 个评审任务、550 次评审尝试、287 条正式评审通知投递记录和 35 次自建 Agent 运行。当前仓库有 37 个后端 Python 文件直接导入 `sqlite3`，30 个文件使用 `BEGIN IMMEDIATE`，其中包含历史迁移和运维工具。数据量提供迁移演练的起点，改造复杂度主要来自事务、调度与查询语义。

API、Worker 和 monitor 分别以 `app.db` 初始化 `Store`。CLI、备份恢复、运行监控与部分历史维护也直接访问 SQLite。OCR 原始工件和 Git 仓库缓存由本机目录管理，配置版本及评审结论投影使用数据库触发器或短事务维护。[存储与迁移](../backend/ocr_manager/storage.py#L311) · [Worker 启动](../backend/ocr_manager/worker.py#L1027) · [运行监控](../backend/ocr_manager/monitoring.py#L19)

## 两条实施路线

| 路线 | 交付范围 | 适用条件 | 难度 |
| --- | --- | --- | --- |
| **A · 只迁数据库** | 新建 PostgreSQL schema，迁移业务数据与查询，保留一个 Worker 协调器、现有进程拓扑和本机工件目录。 | 需要统一数据库运维、备份或读写能力，评审仍可集中在一台机器执行。 | 中高。重点是 SQL、写事务及历史口径验收。 |
| **B · 迁库后扩展多机 Worker** | 完成 A 后，增加跨机排队、全局并发、仓库级互斥、执行租约与工件可达性。 | 有明确的多机执行、主机故障接管或单机执行资源瓶颈。 | 高。需要另行验证接管、重复执行、外部调用和资源清理。 |

## 路线 A 的改动清单

| 模块 | 需要改什么 | 验收重点 |
| --- | --- | --- |
| 数据库接入 | 增加受控 PostgreSQL DSN、Psycopg 3 同步驱动和有界连接池。为 API、Worker、monitor 及 CLI 提供统一的 `Store` 装配入口。明确连接、事务、回滚及归还的所有权，分别设置业务角色、迁移角色和备份权限。 | 多进程连接总量有上限。连接配置和 schema 校验通过后才启动业务进程。数据库断开或连接池耗尽时能区分读取失败、未入队和可重试错误。日志和诊断仅提供脱敏信息。[Psycopg 连接池](https://github.com/psycopg/psycopg/blob/master/docs/advanced/pool.rst) |
| Schema 与 SQL | 以 SQLite v59 的有效结构建立 PostgreSQL 基线及独立版本化迁移。迁移主外键、索引、默认值、唯一约束、视图和触发器，并逐处适配 `?` 参数、`lastrowid`、`INSERT OR IGNORE`、`INSERT OR REPLACE`、`json_each`、时间函数、行对象与异常映射。插入 ID 用 `RETURNING`，冲突策略逐条按业务意图指定。 | 配置改动和历史版本同事务，评审结论投影更新准确。校验时间窗口、空值、分页排序、账号大小写唯一性和历史 JSON 的缺失、无效及数值类型。[配置历史](../backend/ocr_manager/config_history.py#L52) · [评审事实投影](../backend/ocr_manager/review_effective_migration.py#L38) |
| 任务与事务 | 把 `BEGIN IMMEDIATE` 所保护的操作改成指定业务行锁、唯一约束或条件更新。事件、评审、补审、Agent 和投递分别建领取事务。短事务内持久化领取或结果，提交后执行 Git、OCR、模型和飞书。需要同一快照的列表与计数用同条 SQL 或显式一致读事务。 | Webhook 重投只登记一次；同仓库互斥及 MR 提交顺序保留；重启能恢复在途任务；通知重试独立于评审。数据库事务重试与外部请求重试分别审查。[事件领取](../backend/ocr_manager/storage.py#L1250) · [评审领取](../backend/ocr_manager/storage.py#L1495) · [投递领取](../backend/ocr_manager/storage.py#L1964) · [事务隔离](https://www.postgresql.org/docs/current/transaction-iso.html) |
| 用量、评审与审计 | 保留 OCR/Agent 快照、结果、发现、配置版本、用量和证据的历史身份。将 Agent 的预算检查与调用登记放在同一事务内锁定预算对应记录；检查不同运行共享同一预算的并发情形。 | 用量上限不被并发突破，调用已发出但回执未知时可追踪。取消、部分覆盖、补审合并、反馈和问题处置语义与旧库一致。[Agent 记账](../backend/ocr_manager/agent_review_store.py#L248) |
| 运维与页面 | 改造当前 SQLite 快照及 `PRAGMA` 检查、运行监控、备份告警、launchd 备份入口、Agent CLI、预算导入及历史评审清理。运行监控更新 SQLite 文件相关说明，管理 API 继续提供兼容响应。 | 使用 `pg_dump` 自定义归档和 `pg_restore` 做恢复演练，同时配对保管主密钥。演练覆盖凭据解密、任务链接与工件可读性。[备份与恢复代码](../backend/ocr_manager/backup.py#L140) · [PostgreSQL 恢复](https://www.postgresql.org/docs/current/app-pgrestore.html) |

首版将实际存在的时间字段分类，明确时间点、业务日期和持续时长。时间点统一 UTC，保持现有 API 序列化和页面时区口径。JSON 按字段决定保留原始文本或转换为 `jsonb`。参与快照哈希、供应商原文留档或兼容历史无效数据的字段，应先保留原值并显式处理查询。迁移工具以当前有效约束为准，SQLite 已移除的改进台账仅从备份查阅。

## 路线 B 的新增工作

- **任务领取与接管。** 每个 Worker 领取时，在同一短事务内核验全局配额、仓库占用和前置顺序，持久化执行人、代次与租约。可用 `FOR UPDATE SKIP LOCKED` 减少消费者互等，需单独保护同仓库 FIFO 和跨初审、补审、Agent 的互斥。结果写回校验代次，过期执行器的回执不可覆盖接管后的结果。[PostgreSQL 行锁与队列](https://www.postgresql.org/docs/current/sql-select.html) · [现有调度与代次](../backend/ocr_manager/scheduler_state.py#L69)
- **Git 与工件。** 每机准备可复现的 Git 缓存，按预先冻结的提交对象执行。工件迁至可跨机读取的受控存储或明确由固定执行节点提供。清理、补审及重试共用可跨机验证的所有权机制。本机 `flock` 继续保护本机进程和缓存，跨机互斥由数据库或等效协调机制承担。[仓库锁](../backend/ocr_manager/repository_lock.py#L17) · [工件锁](../backend/ocr_manager/artifact_lock.py#L15)
- **故障与外部副作用。** 验证 Worker 失联、租约过期、模型请求已发或飞书已接收但回执丢失、旧 Worker 恢复后写回等场景。事件去重、任务领取和投递各自验证，提供重复请求核对和人工补偿入口。

## 分阶段实施与切换

1. **建立基线。** 固定 SQLite v59 备份及主密钥配对，盘点表、索引、触发器、时间字段、JSON 兼容、任务和工件依赖。记录现有实际负载下的 API 查询、队列等待和锁错误基线，约定可接受的停写窗口与恢复指标。
2. **跑通一条真实入口的合成链路。** 在空 PostgreSQL 库建表，用 GitLab、OCR、模型和飞书替身覆盖「Webhook → 事件 → 评审 → 投递」。第二批迁配置和审计、发现和问题、补审、Agent、统计和运维入口。CI 加入 PostgreSQL 集成测试，与 SQLite 基线对照相同的业务用例。
3. **用旧库副本全量演练。** 从只读 SQLite 快照按明确字段映射导入隔离的 PostgreSQL，使用 `COPY FROM STDIN` 或批量导入。保留主键、关联 ID、状态、时间和加密字段。按外键依赖和业务触发器启用时机导入，确保历史版本和通知不会因导入重复生成，完成后验证约束。校正 identity/sequence 至历史安全上限，覆盖原 ID 分配表或 `sqlite_sequence` 记录的高位。对账后进行 PostgreSQL 备份恢复，并实测停写窗口。[批量导入](https://www.postgresql.org/docs/current/sql-copy.html)
4. **生产单写切换。** 对管理写操作启用维护模式，停发新评审任务，等待在途评审和投递记录进入可恢复状态。Webhook 暂停接收，或用独立持久入口保存后续投递，核对停写期间每条事件的来源和去重键。停止旧写入进程，生成最终备份并导入。对账成功后先开放只读验收，再恢复 Worker、monitor 和各写入口，并核对切换窗口收到的事件。
5. **按写入边界回退。** PostgreSQL 开始承接业务写入前，可用切换前的 SQLite 程序和配对备份恢复，并补齐窗口事件。开始承接写入后，先暂停写入和外部投递，再核对并转回新增的事件、评审、配置、审计和投递事实，同时对账已发生的外部副作用。回退演练应覆盖增量导出、冲突处理和权限恢复。无法完整回放增量时，保持 PostgreSQL 为业务事实来源并修复后继续。

## 上线验收

- **数据一致。** 每张业务表按映射校验行数、关键字段和外键。核对任务、发现、配置修订、Agent 调用与飞书投递的状态和历史。保留相同任务链接、旧 SHA 与工件引用。抽样解密配置凭据，核对新增记录 ID 安全且可正常分配。
- **队列与操作一致。** 重复 Webhook、旧任务重启、同仓库顺序、跨仓库轮转、任务取消、部分覆盖、补审及通知独立重试均有自动化验证。注入连接中断、锁冲突和提交回执未知，核对任务状态与实际外部调用次数。
- **日常可恢复。** 用空库和现有数据副本验证版本迁移，用备份重新部署隔离实例，核对所需时间、配套密钥及补偿窗口。负载以实测 p95、排队深度、锁等待和连接池状态对照当前基线。

路线 A 的停写时长由完整演练实测。路线 B 作为后续独立发布，须额外通过两台 Worker 并发、失联接管和工件跨机读取的验收。

## 路线 A 首次数据迁移演练

2026-12-04 从本机活动库制作第 59 版 SQLite 快照，用只读连接取得源数据。在独立的 PostgreSQL 16.15 实例内以 `COPY FROM STDIN` 导入，之后建立并验证外键和索引，校正 identity 序列。PostgreSQL 仅使用本机受限 Unix 套接字。演练进程也用原主密钥对迁移后的密文做仅内存解密校验。

| 验收项 | 实际结果 |
| --- | --- |
| 数据和生成列 | 67 张表、14,819 行逐表核对行数和内容摘要，全部一致。生成列重算结果及 1 个视图查询结果一致。 |
| 约束和序列 | PostgreSQL 验证 65 个外键、69 个 `CHECK` 约束与 137 个索引（含主键和唯一索引）。44 个 identity 序列核对通过。恢复副本实测下一任务 ID 为 965，并拒绝无效外键、非数组的分支配置和仅大小写不同的重复用户名。 |
| 凭据与恢复 | 18 个非空加密字段解密校验通过。执行 `pg_dump --format=custom`，用 `pg_restore --single-transaction` 恢复到第二个隔离库，重新对账通过。 |
| 运行实例 | 本机原 API 在 8781、8000 的健康检查均返回正常，Worker 仍在使用原 SQLite 活动库。 |

本机证据保存在 `.local-data/postgresql-rehearsal-v59.7kV4cC/`。目录包含 SQLite 快照、`rehearse.py`、PostgreSQL schema 草稿、`ocr-rehearsal.dump`、导入与恢复报告，以及恢复副本的写入探测结果。

首次演练验证了数据、结构、约束和备份恢复，业务触发器与评审链路留到下一轮。生产停写时长另由切换演练测量。

## 路线 A 业务触发器与评审流程演练

2026-12-04 从首次迁移的 PostgreSQL 备份重建隔离副本，历史数据恢复后，在一个事务中安装 [v59 业务触发器](../backend/ocr_manager/postgres_v59_triggers.sql)。SQLite 与 PostgreSQL 的触发器名称逐项一致。

| 验收项 | 实际结果 |
| --- | --- |
| 20 个触发器 | 在 SQLite 临时副本和 PostgreSQL 副本执行相同的合成写入。9 个配置历史触发器、7 个有效结论失效触发器、尝试证据写入、评审阶段结束、历史预审投影和删除墓碑均通过。另核对无关字段更新保留有效结论、尝试更换来源时新旧投影同时失效，以及墓碑去重。 |
| 历史数据与新备份 | 安装后逐表核对 67 张表、14,819 行的行数和内容摘要，全部一致。归档干净基线后，以 `pg_restore --single-transaction` 恢复到另一个隔离库，再次通过触发器行为对照和历史数据对账。 |
| 合成 Fast-forward MR | 现有 FastAPI Webhook 返回 HTTP 200，重投返回 `duplicate`。事件完成后只生成一个评审任务，评审为 `complete`，保存一条发现。飞书首次发送失败，第二次发送后状态为 `sent`，OCR 替身只调用一次。 |
| 合成默认分支 Push | 同样通过 Webhook 重投、单任务、发现持久化和飞书独立重试。Git 对两次提交做范围校验，核对任务固定保存 `before` 和 `after`，OCR 替身收到同一个基准，任务记录了分布在两次提交中的两处文件改动。 |
| 本地回归与部署 | 相关后端测试共 60 项通过。演练用的 PostgreSQL 实例已停止。本机现有 SQLite 服务在 8781 和 8000 的 `/api/health` 均返回 `ok`，两处均报告 Worker 为 `running`。 |

该轮评审流程使用现有的 `expand_event`、`review_job` 和 `deliver_notification`，由临时 `RehearsalStore` 适配当时覆盖的 PostgreSQL 语句。Git 对本地合成仓库执行克隆、拉取、提交范围核验及工作区检出，GitLab、OCR 和飞书使用替身。两条链路分别从同一份干净副本开始。正式 `Store` 及领取和恢复的结果见下一轮演练。

本机演练目录 `.local-data/postgresql-rehearsal-v59.7kV4cC/` 保留 `ocr-rehearsal-with-triggers.dump` 和校验文件，以及 `trigger-checks.json`、`trigger-restore-report.json`、`review-mr-report.json` 和 `review-push-report.json`。原 SQLite 快照及首次迁移归档仍保留在同一目录。

启动该目录中的隔离 PostgreSQL 实例后，可从项目根目录运行以下检查。`reset-flow-db.sh` 只重建本轮指定的隔离库。

```bash
root="$PWD/.local-data/postgresql-rehearsal-v59.7kV4cC"
export PYTHONPATH="$PWD/backend:$root/venv/lib/python3.12/site-packages"
zsh "$root/reset-flow-db.sh" ocr_trigger_baseline
.venv/bin/python "$root/trigger_checks.py"
zsh "$root/reset-flow-db.sh"
.venv/bin/python "$root/review_flow.py" --source mr
zsh "$root/reset-flow-db.sh"
.venv/bin/python "$root/review_flow.py" --source push
.venv/bin/python "$root/trigger_checks.py" --database ocr_trigger_restored
PYTHONPATH=backend .venv/bin/python -m pytest -q backend/tests/test_config_history.py backend/tests/test_review_effective.py backend/tests/test_worker_flow.py
PYTHONPATH=backend .venv/bin/python -m pytest -q backend/tests/test_webhook.py backend/tests/test_review_effectiveness.py
```

## 路线 A 正式 Store 与故障恢复演练

2026-12-04 将 PostgreSQL `Store` 接入 API、Worker、monitor 和 Agent CLI。各进程从同一份私有配置读取 `OCR_APP_POSTGRES_DSN`，PostgreSQL 分支使用 Psycopg 3 连接池。未配置 DSN 时沿用 SQLite。PostgreSQL 启动只检查已安装的 v59，连接或版本有误时启动失败。运维工具中历史导入、清理和 SQLite 归档仍面向旧库。

PostgreSQL 领取事务使用同一个数据库事务级咨询锁，保留同仓库互斥、事件顺序、MR 提交顺序和独立投递。已领任务提交后才调用外部服务。Worker 同时持有数据目录进程锁和数据库会话锁，领取和写回均校验数据库会话所有权。若数据库确认丢失，协调器先停止并完成在途执行单元的退出，再由重启后的独占恢复读取已提交状态。飞书初审通知沿用有限重发规则。补充通知的发送回执未知时留失败记录供人工核对，补审和 Agent 的未知付费调用保留中断事实。

| 验收项 | 实际结果 |
| --- | --- |
| 安装与对账 | PostgreSQL 16.15 上通过空库安装、重复安装检查和旧副本登记。旧副本的 67 张业务表、14,819 行、20 个触发器均与上轮一致。含正式 Store 版本标记的归档再次恢复，对账通过。 |
| 正常业务入口 | 使用权限受限的 PostgreSQL 运行角色。管理端 51 个带有效参数的查询返回 HTTP 200。合成 MR 和默认分支 Push 各完成一次评审与独立飞书重试，使用本地 Git 和 GitLab、OCR、飞书替身。隔离空库上的 Worker 和 monitor 均用正式入口启动，演练目录中未生成 SQLite 数据库。 |
| 并发领取 | 8 个并发连接对同一事件只入库一次，按仓库和 MR 顺序领取。不同仓库的两条任务可同时运行。实际调度器的两条模型执行槽均完成持久化验证，通知任务各被领取一次。 |
| 提交前断线与进程崩溃 | 终止领取事务的 PostgreSQL 会话后，下一连接读到回滚前的队列状态。强制结束已提交领取的 Worker 后，重启恢复事件、评审及在途飞书投递。评审中断证据只写一次，重复恢复结果一致。 |
| 所有权丢失与回执未知 | 在途协调器持锁时，第二协调器被拒绝。终止数据库所有权会话后，旧协调器无法通过另一连接继续领取。补审、Agent 与补充通知的未知回执按各自规则落库。模拟投递已提交但应用收到数据库错误后，已发送项没有被重新领取。 |
| 自动化回归 | PostgreSQL 专用库集成测试 7 项通过。默认配置后端套件 757 项通过、8 项跳过，其中 7 项 PostgreSQL 用例在专用库另行执行。 |
| 部署 | 本轮在隔离副本上运行。现有本机服务继续以 SQLite 运行。 |

空库使用迁移角色运行下列安装命令。对于上一轮已恢复、含 20 个触发器且完成数据对账的 v59 副本，改用带 `--adopt-v59` 的命令。DSN 可以写入 `OCR_APP_CONFIG_FILE` 指向的 `0600` 私有配置。API、Worker 和 monitor 使用同一运行角色配置。运行角色需要业务表的读写权限、序列使用权限和 `ocr_schema_migrations` 的读权限。迁移角色执行 DDL。

```bash
# 空库安装
PYTHONPATH=backend .venv/bin/python -m ocr_manager.postgres_schema
# 已导入数据及触发器的 v59 副本登记
PYTHONPATH=backend .venv/bin/python -m ocr_manager.postgres_schema --adopt-v59
# OCR_APP_PG_TEST_DSN 指向隔离的 ocr_pg_test_ 专用库
PYTHONPATH=backend .venv/bin/python -m pytest -q backend/tests/test_postgres_store.py
# 默认 SQLite 后端回归
PYTHONPATH=backend .venv/bin/python -m pytest -q backend/tests
```

正式 Store 的对账、接口、流程和故障演练报告已存入 `.local-data/postgresql-rehearsal-v59.7kV4cC/`，文件名以 `postgres-store-` 开头。同目录保留经过恢复核对的 `ocr-rehearsal-with-store.dump` 及校验文件。自动备份和切换流程见下一轮演练。

## 路线 A 每日备份告警与停写回退演练

2026-12-04 完成 PostgreSQL 在线归档、恢复命令和备份告警接入。旧库变更与 PostgreSQL 写入均使用隔离副本和合成事件。飞书告警与业务投递均使用替身。

| 验收项 | 实际结果 |
| --- | --- |
| 每日归档 | 通过运行角色备份真实旧库副本，校验主密钥和归档摘要。独立安装包上的临时 launchd 清单保留 03:00 日程，加载后自动运行一次，退出码为 0 并发布一份归档。项目 Desktop 目录中首次加载的隔离清单未产出归档，独立安装目录复测通过。临时清单已卸载。 |
| 备份告警 | 缺失、损坏、超过 48 小时、最近执行失败这四种情况均进入 monitor 的持久化告警。模拟备份失败时仍可读取上一份健康归档。收到 4 条告警和 4 条恢复消息，重复检查未新增消息。 |
| 停写切换 | 停止两个 SQLite API 入口，直接尝试写入被锁拒绝。最终成对备份导入 PostgreSQL，67 张表、14,827 行逐表对账一致。旧入口停写到新 API 通过读取验收耗时 1.670 秒。 |
| PostgreSQL 首写前回退 | 从 SQLite 成对备份启动新目录。停写前已受理的事件重投返回 `duplicate`，停写窗口内连接被拒绝的事件在重投后入库。演练用时 0.543 秒。 |
| PostgreSQL 首写后回退 | 停止 PostgreSQL API 后验证另一连接的写入被锁拒绝。将冻结的 67 张业务表、14,845 行复制到新 SQLite 库。对账覆盖两条事件、两项评审、两条发现，以及配置更新和删除。两份评审工件的摘要一致，SQLite 恢复后只领取原待发送通知，已发送记录保持 `sent`。演练用时 1.425 秒。 |
| 恢复保留 | 回退时另保存 PostgreSQL 最终归档，并恢复到独立空库，核对 20 个触发器及回退前的已发送、待发送状态。 |
| 自动化回归 | 默认配置后端套件 760 项通过、8 项跳过。专用 PostgreSQL 副本上的 Store 与归档检查共 10 项通过。恢复命令拒绝向已恢复、已有业务对象的库重复导入。 |

正式切换和回退均使用单写顺序。先收起主、备 Webhook 和管理写入口，记录拒绝投递窗口，等现有评审和投递退出在途，再停止 Worker、monitor 和同库写入脚本。冻结后的 SQLite 用成对快照导入新库。逐表核对历史、外键、序列、凭据和工件后，才允许 PostgreSQL 开始承接业务。停写窗口的 Webhook 在恢复入口后按原投递 ID 核对重投。

首写前可从 SQLite 成对快照恢复，首写后须先冻结 PostgreSQL，将已提交事实及工件转回新 SQLite 目录后再开写。演练使用完整逻辑状态反向复制，保留已有事件、任务、发现、审计和投递状态，并核对工作区工件与旧库序列。PostgreSQL 仍保留最终归档供核对。若反向对账失败，继续保留 PostgreSQL 为事实来源，等待修复或补偿。真实外部通知回执未知的项目，在恢复前按既有投递规则核对。

报告及复跑脚本保留在 `.local-data/postgresql-rehearsal-v59.7kV4cC/backup-cutover.kJHPYI/`。`cutover_drill.py` 会新建隔离数据库和两份回退目录。复跑时把脚本和配对私有配置复制到同一父目录下新的 `backup-cutover.*` 目录，启动原隔离 Unix socket 服务后运行。时间只覆盖本机副本、预建目标结构和合成外部投递。正式 `launchd` 发布、真实 GitLab 重投、飞书送达和生产停写时长仍需单独验收。

```bash
# 仓库回归
PYTHONPATH=backend .venv/bin/python -m pytest -q backend/tests
# 在新演练目录执行，使用相同隔离 Unix socket 服务
PYTHONPATH=backend .venv/bin/python "$drill_dir/cutover_drill.py"
```

## 路线 A 正式目录与切库准备

2026-12-04（北京时间），主、备 API 分别使用本机端口 `8781`、`8000`，与 Worker、monitor 共享 SQLite v59。原目录的每日备份清单未加载。隔离清单可加载到同一账号的 `launchd` 域，但未完成归档。同域探针实际打开 Desktop 中的 Python 源文件和隔离私有配置时均返回 `Operation not permitted`。

| 核对项 | 实测结果 |
| --- | --- |
| 候选部署目录 | 在 `~/Library/Application Support/OpenCodeReview` 安装同一版后端、前端构建产物和 OCR 工具。相同用户和 `launchd` 域下，加载即归档成功，清单保留每日 03:00。另用仅配置日历的清单在 15:08 自动生成第二份归档，两次均退出 0。 |
| 归档恢复与监控 | 用受限角色备份、恢复到独立空库，逐表核对 67 张表、14,819 行、20 个业务触发器和 44 个序列。校验主密钥配对及归档摘要。运行监控读到健康归档，最近执行失败标志为 `false`。 |
| PostgreSQL 目标 | 准备同机专用 PostgreSQL 16 实例，仅使用私有 Unix socket，与现有业务实例隔离。按提示为 `launchd` 显式设定 `LC_ALL=C` 后，启动和重新加载均通过。已验证受限业务角色可登录空库，实例演练结束后停止。 |
| SQLite 与历史工件 | 15:09 为在线 SQLite 制作成对快照，隔离恢复通过。将该快照导入另一个 PostgreSQL 演练库，核对 67 张表、14,973 行、44 个序列和 18 处非空加密字段，再转换 1,186 条历史绝对路径。554 个被引用文件的 SHA-256 与新目录副本一致。 |

验证报告和临时清单保存在 `.local-data/production-backup-check.tos_j_jd/`。本轮使用副本完成验证，正式库和正式备份任务待维护窗口启用。正式首份归档须在切换窗口内生成，首个每日 03:00 结果须在次日核对。

**拟定维护窗口**为 2026-12-04 22:00–22:30（北京时间），待确认。窗口涵盖停写、最终对账、入口恢复和回退决策。实际停写从封闭两个入口起计时。

1. **停写前核对。** 确认两个入口均能在反向代理或转发层独立关闭，验证 GitLab 可查看并重投窗口内失败的 Webhook，确认主备服务可按原配置重启。预同步工件，检查磁盘和候选 PostgreSQL 就绪状态。配置文件、密钥和受限角色授权单独保管。
2. **冻结旧库并做最终备份。** 关闭主备 Webhook 和管理写入口，记录开始时间。让在途评审和通知发送结束，停止 Worker、monitor 及其他写入脚本，确认 SQLite 已冻结。生成最终成对快照，结束工件同步，保留原库和旧工件目录供回退。
3. **导入并验收。** 在专用 PostgreSQL 目标安装 v59，导入冻结快照。核对业务表摘要、外键、20 个触发器、序列、凭据和历史工件。按实测规则只重写经过文件校验的路径。确认主备 API 的只读检查和首份 PostgreSQL 自动归档通过，再开启业务写入。计划在窗口开始 20 分钟后判断是否继续，留 10 分钟处理首写前回退。
4. **恢复生产流量。** 记录 PostgreSQL 首写时刻，恢复单一 Worker、monitor 和两个入口。按投递 ID 核对并重投窗口内未受理事件，确认已受理的重复事件不产生额外评审或通知。跟踪首个日历归档和第一笔真实评审、投递回执。
5. **按首写边界回退。** 首写前从最终 SQLite 成对快照和原工件目录恢复旧服务，补齐窗口事件。首写后先冻结 PostgreSQL 和所有外发，保存最终归档，再把业务状态和新增工件转回新 SQLite 目录，转换路径并对账已发送及待发送记录。对账失败时保留 PostgreSQL 为事实来源，待修复后恢复服务。

## 路线 A 正式切库结果

2026-12-04 经确认提前执行。北京时间 15:30:09 关闭主备写入口，15:30:30 恢复，实际停写约 21 秒。两个本机入口 `8781`、`8000` 均已使用专用 PostgreSQL 16，Worker 和 monitor 通过 `launchd` 启动。核对两端的健康、静态页面、任务、发现、配置历史和告警查询，并确认 PostgreSQL 只有一个 Worker 持有执行栅栏。

- 冻结 SQLite 后生成数据库与私有配置的成对快照。导入核对 67 张业务表、14,986 行、44 个序列和 18 处加密字段，转换并校验 1,188 条历史工件路径。
- 正式备份任务加载即成功归档。恢复到空库后逐表校验行内容、触发器和序列，主备运维接口均显示备份健康。已加载的日历为每天 03:00，下一次定时结果待 2026-12-05 核对。正式飞书告警配置处于关闭状态，尚无告警收件目标。
- 核对了 5 个启用项目的目标分支和 Push 活动，停写窗口内没有发现匹配的 Push。现有 GitLab 令牌没有 Webhook 投递日志读取权限。公网回调路径的只读探测返回 `405`、`Allow: POST` 和应用请求标识，确认请求可到达应用。真实评审和飞书送达随下一笔合格业务事件验收。
- 最终 SQLite 成对快照和原工件目录已保留。正式流量恢复后，如需回退，依照首写后流程转回 PostgreSQL 新增事实及工件。脱敏核对与备份恢复结果存放在运行目录下的 `maintenance` 切库记录中。

## 路线 B 双 Worker 接管副本演练

2026-12-04 在隔离的 PostgreSQL 16 演练实例上，从 `ocr-rehearsal-with-store.dump` 恢复独立副本库 `ocr_route_b_rehearsal`，在不修改现有 v59 业务表、20 个业务触发器及线上路线 A 程序与实例的前提下，附加方案 B 租约原型表（`worker_nodes`、`task_leases`、`task_takeover_audit`、`shared_artifacts`）与数据库层部分唯一索引（`uq_task_leases_active_model_repo`、`uq_task_leases_active_event_repo`），启动两个独立 Worker 子进程（各自维护独立本机数据与 Git 缓存目录，统一使用受限运行角色 `ocr_pg_rehearsal_runtime`，共用受控共享工件目录与本地合成飞书服务）完成全场景演练，总耗时 21.466 秒。

| 验收项 | 实际结果 |
| --- | --- |
| 副本基线与权限 | 恢复并校验 67 张原业务表、14,819 历史行、20 个 v59 业务触发器与版本 `59`。受限运行角色 `ocr_pg_rehearsal_runtime` 执行建表 DDL 被拒绝。演练结束后 20 个触发器保持有效。 |
| 双 Worker 并发、配额、FIFO 与互斥 | 全局配额为 2 时，两个 Worker 子进程在 3 个本地合成 Git 仓库上真实并行执行（峰值活跃模型任务为 2，5 次评审由 `worker-a` 完成 3 次、`worker-b` 完成 2 次），各自维护独立 Git 缓存与本机 `flock`。同仓库提交严格按 `(101,0) → (101,1) → (102,0)` 串行。同仓库存在在途初审时，另一 Worker 无法领取补审或 Agent，且部分唯一索引在数据库层直接拒绝同仓库第二条活跃模型租约。配额调降至 1 后未出现超领。 |
| `SIGKILL` 失联与过期接管 | `worker-a` 领取事件、评审与飞书投递（代次均为 1）后，租约到期前 `worker-b` 回收与领取均为 0。向 `worker-a` 发送 `SIGKILL`（退出码 `-9`）并等待 2.0 秒租约到期后，`worker-b` 原子回收 3 项任务并以代次 2 接管完成（崩溃到接管完成共 4.064 秒）。`review_attempts` 记录了第 1 次 `failed/interrupted` 与第 2 次 `complete/complete`（v59 触发器自动回填）。 |
| `SIGSTOP` 脑裂与过期写回拦截 | 向持锁的 `worker-a` 发送 `SIGSTOP` 模拟冻结，租约过期后 `worker-b` 以代次 2 接管完成评审、共享工件落盘与飞书投递。`SIGCONT` 唤醒 `worker-a` 后，其发起的过期续租、过期共享工件覆写、过期评审写回与过期投递写回全部被代次栅栏拒绝（`StaleLeaseError`），并在独立审计事务中持久化 4 条拒绝记录（`stale_renew_rejected: 1`、`stale_artifact_rejected: 1`、`stale_write_rejected: 2`）；`worker-b` 的结论、共享工件与已发送状态未被覆盖。 |
| 跨机工件可读性 | `worker-a` 完成任务 `977` 并将完整工件写入跨机受控存储后删除 `worker-a` 全部本机目录；`worker-b` 在空白本机目录领取后续投递，通过 `shared_artifacts` 元数据读取共享工件并校验 SHA-256 摘要一致后完成投递。 |
| 外部副作用与回执丢失 | 投递事务提交后模拟应用层回执丢失时，`worker-b` 不重复发送（合成飞书共收 1 次）。付费补审、Agent（保留 `unknown` 调用与 `reserved_tokens=120`）和补充通知在跨过外部边界后遭遇 `SIGKILL`，租约过期只落失败终态并写 `finalize_uncertain_external` 审计，自动重放为 0。初审通知在写库提交前崩溃时，租约过期触发有限重发，两次请求保留相同 `job_id` 与 `correlation_id` 供核对。 |
| 演练清理与线上隔离 | 演练脚本退出时已自动停止隔离 PostgreSQL 实例。演练前后线上路线 A 的 `8781` 与 `8000` 健康检查均返回 `ok` 且 `worker: running`，线上程序、数据与配置未受任何改动。 |

演练脚本、SQL 原型及 JSON 报告保存在 `.local-data/postgresql-rehearsal-v59.7kV4cC/route-b-drill/`（含 `route_b_leases.sql`、`route_b_coordinator.py`、`route_b_worker_proc.py`、`route_b_drill.py`、`run_route_b_drill.sh` 与 `route-b-takeover-report.json`）。本轮演练同时暴露并修正了两个在正式设计路线 B 时必须保留的实现要点：代次栅栏拒绝审计必须在独立短事务中提交（避免随被回滚的业务写回事务一同丢失），以及 `review_issue_occurrences.finding_id` 为 PostgreSQL 生成列，写入时不得显式插入。

可从项目根目录直接复跑本轮演练（自动启动隔离演练 PostgreSQL 并在结束后停止）：

```bash
zsh .local-data/postgresql-rehearsal-v59.7kV4cC/route-b-drill/run_route_b_drill.sh
```

## 路线 B 正式设计与代码实现

2026-12-04 在副本演练基础上完成路线 B 的正式后端设计与实现。路线 B 以显式配置开启（默认仍为路线 A 单协调器 `OCR_APP_WORKER_MODE=single`），保持对 SQLite 与 PostgreSQL v59 的完全向后兼容，线上现网实例继续运行路线 A，未做发布切换。

| 模块 | 实现内容 | 关键边界与不变量 |
| --- | --- | --- |
| 配置与启动校验 | [config.py](../backend/ocr_manager/config.py) 新增 `OCR_APP_WORKER_MODE`（`single`/`multi`，默认 `single`）、`OCR_APP_WORKER_ID`、`OCR_APP_WORKER_LEASE_SECONDS`（2～600 秒，默认 30 秒）与 `OCR_APP_SHARED_ARTIFACT_DIR`。 | `multi` 模式强制要求同时配置 PostgreSQL DSN 与跨机共享工件目录，启动阶段 fail-fast 校验，不允许静默退回本机目录或 SQLite。 |
| PostgreSQL v60 迁移与备份兼容 | 新增 [postgres_v60_multi_worker.sql](../backend/ocr_manager/postgres_v60_multi_worker.sql)，扩展 [postgres_schema.py](../backend/ocr_manager/postgres_schema.py)、[postgres_store.py](../backend/ocr_manager/postgres_store.py) 与 [postgres_backup.py](../backend/ocr_manager/postgres_backup.py)。 | 新增 `worker_nodes`、`task_leases`、`task_takeover_audit`、`shared_artifacts` 与部分唯一索引 `uq_task_leases_active_model_repo`、`uq_task_leases_active_event_repo`，不改写 v59 原表与 20 个触发器。支持空库 `--target-version 60` 与旧库单事务 `--upgrade-v60`；v59 与 v60 均支持在线归档与恢复校验。 |
| 跨机受控共享工件 | 新增 [shared_artifacts.py](../backend/ocr_manager/shared_artifacts.py)（`SharedArtifactStore`）。 | 先写 `.staging/` 并计算 SHA-256，仅在数据库代次栅栏事务确认所有权后原子落盘至 `jobs/<id>/attempt-<n>-gen-<g>/result.json`；跨机读取强制校验相对键格式、目录边界、非符号链接及 SHA-256 摘要。 |
| 多 Worker 租约与代次栅栏 | 新增 [multi_worker_leases.py](../backend/ocr_manager/multi_worker_leases.py)（`MultiWorkerLeaseStore`）。 | 不持单协调器会话锁；模型通道行锁锁定 `worker_scheduler_settings(id=1)` 保障跨 Worker 全局配额，结合 `FOR UPDATE SKIP LOCKED` 与部分唯一索引实现同仓库 FIFO 和跨初审/补审/Agent 互斥；续租与写回拦截审计均在独立短事务提交，避免随回滚丢失；过期租约回收保持付费补审、Agent 与补充通知不自动重放。 |
| 带栅栏写回与调度器 | 新增 [multi_worker_writeback.py](../backend/ocr_manager/multi_worker_writeback.py) 与 [multi_worker_scheduler.py](../backend/ocr_manager/multi_worker_scheduler.py)。 | 所有事件、评审、共享工件、通知写回均在 `fenced_transaction` 内与租约推进原子提交；`MultiWorkerScheduler` 定期刷新节点心跳与在途任务租约、回收过期租约并按全局配额并发领取。 |
| 运行入口与监控 | 接入 [worker.py](../backend/ocr_manager/worker.py)、[api.py](../backend/ocr_manager/api.py)、[alerts.py](../backend/ocr_manager/alerts.py)、[monitoring.py](../backend/ocr_manager/monitoring.py)、[operations_api.py](../backend/ocr_manager/operations_api.py) 与 [scheduler_state.py](../backend/ocr_manager/scheduler_state.py)。 | `multi` 模式仍用本机 `worker.lock` 防止同主机目录冲突，不申请单协调器数据库会话锁；`/api/health` 与告警通过 `worker_nodes` 活跃租约判定集群 Worker 在线状态；`/api/operations` 保持原有字段兼容并返回 `recovery_policy: "multi_worker_lease_fence"`、在线节点、活跃租约与接管审计计数。 |

### 路线 B 可执行验证与结果

| 检查项 | 实际结果 |
| --- | --- |
| 静态检查与契约 | `ruff check backend/ocr_manager backend/tests` 全量通过；`mypy backend/ocr_manager` 162 个源文件 0 错误；`python -m ocr_manager.openapi_contract` 校验通过。 |
| 默认后端测试套件 | `pytest -q backend/tests` 762 项通过、12 项跳过（含 2 项路线 B 配置与共享工件单测，原有 SQLite 行为零回归）。 |
| PostgreSQL v59 向后兼容 | 空库 `--target-version 59` 安装后，`test_postgres_store.py` 与 `test_postgres_backup.py` 共 10 项全部通过。 |
| PostgreSQL v60 安装、升级与双进程集成 | 空库 `--target-version 60` 与 v59 副本 `--upgrade-v60` 均通过；在升级后的隔离副本上运行 `test_multi_worker_route_b.py` 与 `test_postgres_backup.py` 共 9 项全部通过（覆盖双调度器并发配额/FIFO/部分唯一索引、真实子进程 `SIGKILL` 接管、`SIGSTOP`/`SIGCONT` 脑裂 4 类写回拦截与独立审计、跨机工件读取、付费外部任务不重放、多 Worker `/api/health` 与 `/api/operations`，以及 v60 备份恢复）。 |
| 线上部署状态 | 隔离演练 PostgreSQL 已停止；线上已切换至路线 B（见下节正式上线记录）。 |

```bash
# 空库直接安装 PostgreSQL v60，或将现有 v59 升级至 v60
PYTHONPATH=backend .venv/bin/python -m ocr_manager.postgres_schema --target-version 60
PYTHONPATH=backend .venv/bin/python -m ocr_manager.postgres_schema --upgrade-v60

# 静态检查、契约与默认测试套件
.venv/bin/ruff check backend/ocr_manager backend/tests
.venv/bin/mypy backend/ocr_manager
PYTHONPATH=backend .venv/bin/python -m ocr_manager.openapi_contract
PYTHONPATH=backend .venv/bin/pytest -q backend/tests

# 指向隔离 ocr_pg_test_ 专用库执行路线 B 与备份恢复集成测试
OCR_APP_PG_TEST_DSN="host=<socket> port=<port> dbname=ocr_pg_test_route_b" \
  PYTHONPATH=backend .venv/bin/pytest -q backend/tests/test_multi_worker_route_b.py backend/tests/test_postgres_backup.py
```

## 路线 B 正式上线结果

2026-12-04（北京时间 21:12–21:24）确认上线，已将本机运行实例从路线 A（PostgreSQL v59 单协调器）平滑升级至路线 B（PostgreSQL v60 双 Worker 租约调度与跨机受控共享工件存储）。

- **升级前成对备份**：在停服前使用运行中 v59 版本生成最新在线归档（`pg-11161ded43ca5768fa12a86a4b6a07ce-20261204T131227858562Z-0a403ff5`），同时保留原 `v59-20261204.oR7Av0` 发布目录、旧 `launchd` 清单及 `private.json` 副本于 `maintenance/route-b-cutover-20261204/` 供回退。
- **发布与数据库升级**：在独立目录 `releases/v60-route-b-20261204` 通过锁定依赖离线构建 `.venv`；确认无在途评审/事件/投递后停止旧应用进程，由迁移角色单事务执行 `postgres_schema --upgrade-v60` 升级 `ocr_application`（`ocr_schema_migrations` 为 `59`、`60`），并向受限运行角色 `ocr_app` 仅授予 4 张 v60 新表的读写权限与 `task_takeover_audit_id_seq` 序列使用权限。
- **双 Worker 与全服务验收**：启用共享工件目录 `shared-artifacts/` 与双独立 Worker 进程（`ai.open-code-review.worker` 标识 `worker-1`、`ai.open-code-review.worker-2` 标识 `worker-2` 且使用独立本机数据/Git 缓存目录 `data-worker-2/`），同步切换 `api`（8781）、`api-secondary`（8000）、`monitor`、`backup` 与 `cutover-watch-20261205` 至 v60 发布目录。
- **线上运行事实**：`8781` 与 `8000` 的静态页面均返回 `200`，`/api/health` 均返回 `ok` 且 `worker: running`；`/api/operations` 报告 `recovery_policy: "multi_worker_lease_fence"`、`active_worker_count: 2`（`worker-1` 与 `worker-2` 均在线）、`single_worker_advisory_locks: 0`；`backup` 加载后自动产出首份 v60 在线归档（`pg-7652258e6bfd596f4534b139ecd3a2c5-20261204T132434909525Z-73bb08cc`），双端运维接口显示 `backup.healthy: true` 且 `latest_attempt_failed: false`。历史业务记录（553 条已完成评审、1,003 条已完成事件、295 条已发送通知）保持完整。
