# 本地部署与联调

模型、共享飞书通道、HTTPS 仓库和统一 GitLab Webhook 的填写步骤见[后台配置与接入操作](./configuration-guide.md)。整体架构、当前页面与代码目录见[项目总览](project-overview.md)，全部资料见[文档索引](README.md)。

## 前置条件

- Python 3.12、`uv`、Node.js、Git 2.41 或更新版本。
- 固定版本的 Alibaba Open Code Review CLI，确认 `ocr version` 与 `ocr review --help` 可运行。项目既有部署示例固定使用 `1.12.9` 并安装到 `.local-tools/`；升级前应重新核对参数和输出契约。历史联调记录见[实施进度](progress.md)，不代替新环境中的模型与真实评审验收。
- GitLab 项目访问令牌、可从 GitLab 访问的 HTTPS 回调地址、飞书群机器人 webhook 和 OCR 模型 API key。

本地固定端口为 `8781`，服务仅监听 `127.0.0.1:8781`，不占用 `8080`。内网穿透用于 GitLab 回调时，只向外转发 `/api/webhooks/gitlab`；开发模式没有管理鉴权，不可将整个管理台端口公开。新项目从管理台复制统一回调地址与自动生成的 Webhook Secret 到 GitLab，并按项目开关选择 Merge request events 和 Push events。

## 安装与启动

在项目根目录执行：

```bash
uv sync --extra dev
cd frontend && npm ci && npm run build && cd ..
npm install --prefix .local-tools --no-save @alibaba-group/open-code-review@1.12.9
export OCR_APP_DATA_DIR="$PWD/.local-data"
export OCR_APP_ADMIN_TOKEN="请替换为随机长口令"
# 本地开发可改用 OCR_APP_DEV_MODE=1，并省略 OCR_APP_ADMIN_TOKEN；生产环境不要开启开发模式。
export OCR_APP_MASTER_KEY="请用 cryptography.fernet.Fernet.generate_key() 生成"
export OCR_APP_WEBHOOK_URL="https://hooks.example.com"
export OCR_APP_MANAGEMENT_URL="http://127.0.0.1:8781"
export OCR_APP_OCR_COMMAND="$PWD/.local-tools/node_modules/.bin/ocr"
export OCR_APP_REVIEW_LANGUAGE="zh-CN"
export OCR_APP_OCR_CONCURRENCY="4"
export OCR_APP_OCR_EFFORT="low"
uv run uvicorn ocr_manager.asgi:app --app-dir backend --host 127.0.0.1 --port 8781
```

模型编辑使用 POST 更新，以兼容不转发 PATCH 的内网穿透。

回调与管理入口分别配置；管理入口可使用本机地址或受控 HTTPS 地址。旧的 `OCR_APP_PUBLIC_URL` 继续作为回调地址后备值，管理入口默认本机 `8781`。这两个设置为进程配置，修改后需重启 API 与 Worker。本机开发配置如下：

```bash
export OCR_APP_DEV_MODE=1
export OCR_APP_MASTER_KEY="请替换为有效的 Fernet 主密钥"
export OCR_APP_WEBHOOK_URL="http://127.0.0.1:8781"
export OCR_APP_MANAGEMENT_URL="http://127.0.0.1:8781"
uv run uvicorn ocr_manager.asgi:app --app-dir backend --host 127.0.0.1 --port 8781
```

已有仅当前用户可读的 `.local-data/local/private.json` 时，重启本机实例应沿用该文件中的主密钥和数据目录。在两个终端分别运行以下命令，不能重新生成主密钥，否则已保存的仓库、模型和飞书凭据无法解密：

```bash
OCR_APP_CONFIG_FILE="$PWD/.local-data/local/private.json" \
  uv run uvicorn ocr_manager.asgi:app --app-dir backend --host 127.0.0.1 --port 8781
OCR_APP_CONFIG_FILE="$PWD/.local-data/local/private.json" \
  uv run python -m ocr_manager.worker
```

`127.0.0.1` 只适合本机验证，GitLab 服务器无法访问它。真正接收 GitLab webhook 时，需要把 `OCR_APP_WEBHOOK_URL` 设置为 GitLab 可访问的 HTTPS 地址，并将该地址配置到项目 Webhook。飞书卡片的详情使用 `OCR_APP_MANAGEMENT_URL`，群成员须能够访问该受控地址；只在服务机器查看时可保留本机值。“运维与审计 → 运行监控”可核对生效地址和服务状态；移除管理页面不代表停止独立 monitor 进程。项目访问令牌、模型密钥、飞书 Webhook 与 GitLab Webhook Secret 均在管理台录入，不使用旧的全局 GitLab 或模型环境变量。

采用手动环境变量启动时，另一个终端使用相同配置启动独立 Worker（已有同数据目录 Worker 时不要重复启动）：

```bash
uv run python -m ocr_manager.worker
```

需要独立异常检测、告警投递与孤立工件维护时，在第三个终端使用同一私有配置启动 monitor：

```bash
OCR_APP_CONFIG_FILE="$PWD/.local-data/local/private.json" \
  uv run python -m ocr_manager.alerts
```

monitor 与 Worker 为不同进程，隐藏或移动运行监控入口不会停止它。告警消息是否发送仍受已保存的告警开关与目标配置控制。

访问 `GET /api/health` 可分别核对 API/SQLite、鉴权模式与 Worker：`status=ok` 表示管理进程和数据库可用，`auth_mode=dev` 表示本地开发模式不要求管理口令，`auth_mode=admin` 表示共享管理口令已启用，`auth_mode=users` 表示已在管理页切换为多人账号登录；`worker=running` 表示独立 Worker 正持有单实例锁，`worker=stopped` 时即使页面仍可访问，队列也不会继续消费。概览页会显示同一状态。

开发前端可在 `frontend/` 运行 `npm run dev`，Vite 默认监听 `127.0.0.1:5173` 并代理 `/api` 到 `8781`。生产页面由 FastAPI 从 `frontend/dist` 提供。请在专用系统用户的环境中配置主密钥，限制数据目录权限，并在该用户会话验证 HTTPS Git、OCR 和飞书连接。API、Worker 和 monitor 可分别交给 `launchd` 守护；正式启用 webhook 前须确认重启后所需进程与环境变量均可恢复。

使用 `launchd` 时可将进程配置保存为仅服务用户可读的 JSON 文件，所有配置键均使用上述环境变量原名，值必须为字符串。例如：

```json
{
  "OCR_APP_DATA_DIR": "/absolute/path/to/review-data",
  "OCR_APP_ADMIN_TOKEN": "请替换为随机长口令",
  "OCR_APP_DEV_MODE": "0",
  "OCR_APP_MASTER_KEY": "请替换为有效的 Fernet 主密钥",
  "OCR_APP_OCR_COMMAND": "/absolute/path/to/project/.local-tools/node_modules/.bin/ocr",
  "OCR_APP_REVIEW_LANGUAGE": "zh-CN",
  "OCR_APP_OCR_CONCURRENCY": "4",
  "OCR_APP_OCR_EFFORT": "low",
  "OCR_APP_WEBHOOK_URL": "https://hooks.example.com",
  "OCR_APP_MANAGEMENT_URL": "http://127.0.0.1:8781"
}
```

文件属主须为实际运行的用户，权限不得宽于 `0600`。用以下命令生成 API、Worker、monitor 与每日备份四个不包含密钥的 plist；备份目录须位于业务数据目录之外：

公网入口默认必须使用 HTTPS。仅在临时受控联调且入口确实不支持 HTTPS 时，才可在私有配置中设置 `OCR_APP_ALLOW_INSECURE_HTTP=1`；该开关允许 Webhook 和管理入口使用公网明文 HTTP，不应作为正式部署配置。

```bash
uv run python -m ocr_manager.launchd \
  --project-dir "$PWD" \
  --config-file "/absolute/path/to/private.json" \
  --data-dir "/absolute/path/to/review-data" \
  --backup-dir "/absolute/path/to/review-backups" \
  --backup-hour 3 \
  --backup-minute 0 \
  --output-dir "/absolute/path/to/launchd-output" \
  --no-proxy "gitlab.example.com,127.0.0.1" \
  --node-bin-dir "/absolute/path/to/node-bin" \
  --port 8781
```

当系统代理会处理内网 GitLab 请求时，`launchd` 不会继承终端的 `NO_PROXY`；用 `--no-proxy` 明确填写需要直连的 GitLab 主机和本机地址。遗漏时 GitLab API 可能在 TLS 握手阶段报 `UNEXPECTED_EOF_WHILE_READING`。若 Node.js 安装在 nvm 等用户目录，`--node-bin-dir` 应填写包含可执行 `node` 的绝对目录；`launchd` 不加载 shell 初始化文件，遗漏时 OCR 脚本可能无法运行。生成清单后须重新加载已运行的服务，单纯改写 plist 不会更新进程环境。

生成器不会自动执行 `launchctl`。部署者先核对 plist 的绝对路径、监听端口、备份时间与文件权限，再以专用服务用户安装并启用。当前用户的本机实例可依次运行 `launchctl bootstrap gui/$(id -u) /absolute/path/to/ai.open-code-review.api.plist`、对应的 `worker.plist`、`monitor.plist` 和 `backup.plist`；随后用 `launchctl print gui/$(id -u)/ai.open-code-review.api` 与 `/api/health` 核对进程。API、Worker 和 monitor 共享配置文件，Worker 通过数据目录的文件锁保证单实例；在同一个数据目录启动第二个 Worker 会失败。备份任务由 `StartCalendarInterval` 每日启动一次，也会在加载时执行一次，所以应先启动 API 完成数据库初始化再加载备份任务。停止 Worker 时会清理当前 OCR 进程组，重启时中断尝试计入有限重试次数。

## 质量检查

```bash
uv run ruff check backend
uv run mypy backend/ocr_manager
uv run pytest -q
uv run python -m ocr_manager.openapi_contract
npm --prefix frontend run lint
npm --prefix frontend test
npm --prefix frontend run build
```

浏览器回归命令、隔离服务说明和窄屏检查范围见[前端交互回归](frontend-interaction-checks.md)。这些命令是检查入口，不表示每次文档更新都执行过全部检查。

模型设置可在管理台单向录入；已有 API key 不会回显。项目配置列表中的 Webhook Secret 默认遮罩，管理员可按需查看或复制；开发模式免管理员口令，因此只能在可信本机使用。模型配置、每仓库 GitLab Token、Webhook Secret 与飞书地址在 SQLite 中用环境主密钥加密。备份数据库时必须同时妥善备份主密钥。切换启用模型前必须先处理完队列中的事件和评审任务；重新评审在配置变化后会创建新的任务 ID，原结果仍保留。

升级 OCR CLI 或调整服务级评审超时时，应先处理完排队任务。Worker 会比较任务入队时的 OCR、模型与规则快照；配置变化后的旧任务会标为失败，不会用新配置静默执行，可在任务详情中按当前配置重新评审。

### 评审执行策略升级注意事项

2026-11-05 的评审优化第一阶段将数据库版本从 `34` 升至 `35`，为合并前审查增加 `execution_policy` 列；旧记录保持空值，不回填为已采用新策略。新建评审快照增加 `review_policy`，明确整体超时不自动重跑，瞬态故障最多两次完整尝试。升级前必须在副本验证迁移、凭据解密与恢复，并保留数据库及私有配置的成对备份。

第二、三阶段继续迁移 `35 → 36`，增加范围分析、原因、逐次调度与阶段计时；从 34 会依次迁移，旧值保持未知，不补造历史。新快照增加 `input_policy`，`review_policy` 升至版本 2，仍为最多两次完整尝试。配置合计上限 30 秒、预览 60 秒，均受原 OCR 总预算约束。换行分析为 `analyze_only`，自动过滤关闭，项目生产限额和 Token 预算未自动修改。范围、时间口径与兼容探针见[第二、三阶段实施记录](review-performance-phase23.md)。

后续纯换行过滤开关使用独立迁移 `36 → 37`，旧项目默认关闭，不改写 36 的迁移。当前策略版本为 `input_policy.version=2`，项目级开关进入合并前/合并后冻结快照。仅本机运行也需要先备份、处理旧队列，并协调 API 与 Worker 使用同版代码；不能只刷新页面。此次代码实现未迁移或重启本机 `8781` 业务实例。开关与验证见[过滤实施记录](review-newline-filter.md)。

第四阶段使用独立迁移 `37 → 38` 新增执行槽表。正式 Worker 入口在独占进程锁和恢复后启用单协调器、模型/事件/投递各一个执行槽；模型任务总并发仍为 1。Git/OCR 专用进程组栅栏持有 Worker 与资源锁，协调器强杀后终止受控命令组；不能凭过期心跳或删除锁文件强行恢复。无需新增服务或配置开关，同版 Worker 启动后可在“运行监控 → Worker 调度与执行槽”核对。本轮未切换业务实例，细节见[第四阶段记录](review-performance-phase4.md)。

本次发布不能直接重启所有进程：先停止产生新评审的入口并处理在途和排队任务，待 OCR 空闲后协调停止旧 API、Worker 与 monitor，以新代码完成迁移和启动检查，再恢复入口，避免新旧版本混写。未处理的旧合并后快照会按既有配置冲突机制失败；旧合并前任务也会提示“执行策略已变化”，由管理员确认后通过重新审查创建新策略任务，不能直接修改数据库快照绕过校验。终态历史结果不改写，也不自动批量重跑历史失败。

仓库设置中的“测试 Git”“测试 GitLab API”、飞书配置中的连接测试和 Agent 模型中的“测试模型”会建立独立诊断任务，由 Worker 异步执行并显示最近结果。Git 测试实际拉取目标分支；GitLab API 测试读取项目与目标分支，并核对 HTTPS Clone URL 的仓库路径；模型测试调用 `ocr llm test`，可能消耗少量模型额度；飞书测试会向已保存的目标群发送“Open Code Review 连接测试”。先保存配置，再发起测试；连接测试状态不等同于真实 MR 评审验收。失败摘要不保存外部响应或凭据。

SQLite 在线备份支持数据库以 WAL 模式运行时执行，并对副本做完整性检查。传入私有配置文件后，同批生成同名 `.private.json`，包含解密数据库凭据所需的主密钥。备份目录权限为 `0700`，快照文件权限为 `0600`；异机副本应加密保管。携带 `--config-file` 的成对备份默认保留 90 天且至少保留最近两份，可通过 `--retain-days` 调整。仅数据库备份不执行这组成对清理策略；正式部署应确认主密钥副本与保留期。

```bash
uv run python -m ocr_manager.backup \
  --data-dir "$OCR_APP_DATA_DIR" \
  --config-file "/path/to/private.json" \
  --output-dir "/path/to/review-backups"
```

恢复工具要求目标目录尚不存在，并使用同批数据库及私有配置快照生成恢复目录：

```bash
uv run python -m ocr_manager.backup \
  --restore-from "/path/to/review-backups/app-YYYYMMDD-HHMMSS.db" \
  --restore-to "/path/to/new-restore-data"
```

先核对新目录的 `app.db` 和 `private.json`，切换前停止 API、Worker 和 monitor，确保配置指向恢复后的数据目录，再按原主密钥启动并检查仓库、任务和凭据可解密。不要覆盖正在运行的 `app.db`。备份目录须在数据目录外，正式环境还应安排加密异机副本及定期恢复演练。

可先在同批备份上做隔离恢复演练。命令会在 `--output-dir` 下创建临时副本，执行 SQLite 完整性检查、数据库迁移和已保存凭据解密验证；演练结束后删除临时恢复副本，仅保留权限为 `0600` 的脱敏结果记录：

```bash
uv run python -m ocr_manager.backup \
  --drill-from "/path/to/review-backups/app-YYYYMMDD-HHMMSS.db" \
  --output-dir "/path/to/recovery-drills"
```

普通恢复会在新数据目录写入 `restore-manifest.json`，记载备份标识、数据库版本、完整性结果和操作时间。它与备份数据同样受文件权限保护。

### PostgreSQL 自动备份与恢复

配置 `OCR_APP_POSTGRES_DSN` 后，同一个 `ocr_manager.backup` 命令和每日 `backup.plist` 会为 PostgreSQL 归档。运行角色需要读取 `public` 业务表、`ocr_schema_migrations` 和序列。将同主版本的 `pg_dump` 和 `pg_restore` 放入计划任务的 `PATH`，或在私有配置中通过 `OCR_APP_POSTGRES_BIN_DIR` 指定两者所在目录。生成清单时使用 `--backup-dir`，API、monitor 和备份任务会共用该目录。手工安装服务时，可在私有配置设置 `OCR_APP_BACKUP_DIR`，并将计划任务的 `--output-dir` 指向同一目录。

每天默认在本机时间 03:00 归档，加载计划任务时也会执行一次。归档使用一致性快照，解压校验后才公布包含 `database.dump`、`private.json` 和 `manifest.json` 的 `pg-*` 成对目录。`private.json` 保留解密主密钥。默认保留 90 天，至少保留最近两份通过校验的归档。运行监控按当前数据库识别归档，并对缺失、损坏、超过 48 小时和最近一次执行失败产生告警。恢复后沿用现有飞书告警目标、开关和去重规则。Git 缓存及评审工件仍由各自的数据目录保存。

恢复时，先创建独立空库，在 `0600` 私有配置中将 `OCR_APP_POSTGRES_RESTORE_DSN` 指向该库。命令用单事务恢复 `public` schema 的业务对象，并检查版本及凭据配对。恢复使用目标角色拥有的对象，业务运行角色的权限需按部署约定重新授予。

```bash
uv run python -m ocr_manager.backup \
  --config-file "/path/to/restore-private.json" \
  --postgres-restore-from "/path/to/review-backups/pg-archive-bundle"
```

运行目录需要允许 launchd 用户执行 Python、读取私有配置并写入归档。部署时用 `RunAtLoad` 的首次归档核对实际执行结果，再核对运行监控状态。停写窗口和回退路径见[PostgreSQL 路线 A 演练](sqlite-postgresql-migration-plan.md#路线-a-每日备份告警与停写回退演练)。

如果终端能运行备份，而同一用户的 `launchd` 作业读取 `Desktop` 下的文件时返回 `Operation not permitted`，用同一 `launchd` 域分别验证程序、工作目录、私有配置与归档目录的实际访问。可将运行程序、配置和归档安装到服务用户可访问的持久目录，例如 `~/Library/Application Support/OpenCodeReview`。更换数据目录时，逐条核对数据库中的绝对工件路径与对应文件，切换和回退时都要转换路径。同主机 PostgreSQL 使用 `launchd` 启动时，在服务清单中显式设定 `LC_ALL=C`，并核对实例重启后仍能连接。实测见[正式目录与切库准备](sqlite-postgresql-migration-plan.md#路线-a-正式目录与切库准备)。

“运维与审计 → 数据对账”按 SQLite 事件、任务、尝试、通知及工件目录报告不一致，不自动修改事件状态或删除目录。下载的诊断包仅含状态、时间、错误是否存在和关联 ID，不含凭据、评审发现正文、原始代码或模型推理内容。收到错误报告时优先提供包内的 `correlation_id`，配合响应 `X-Request-ID` 定位。

## 试点验收

先接入一个测试仓库：保存仓库与模型配置，手动在 GitLab 项目中创建 webhook，发送非合并测试投递确认鉴权与连通性，再合并测试 MR。核对事件、每个 commit 的任务、OCR JSON/preview 工件及飞书投递状态；分别演练重复 webhook、GitLab API 暂时失败、OCR 失败、通知失败和人工重发。当前自动测试用合成 GitLab/OCR/飞书服务验证本地闭环，真实 GitLab、模型和飞书验收必须在具备上述凭据的 Mac mini 环境执行。

## 平台改进记录下线

第 59 版删除平台改进记录、修订、主题、同步游标和聊天采集专属表。升级前先成对备份数据库与私有配置，在副本演练升级和恢复。待评审及投递执行结束后，停止共享数据库的 API、Worker 和 monitor，再执行迁移并以同版代码启动各进程。旧 `OCR_APP_IMPROVEMENT_LOG_PATH` 配置可以移除。

升级后核对数据库版本、外键完整性，以及运行监控、配置历史、评审任务和告警。管理员打开旧 `/improvements` 页面会转到运行监控，已下线的 API 返回 404。查阅历史时用 SQLite 工具只读打开升级前的备份副本。回退旧版须恢复成对备份并核对迁移后业务增量。

## macOS 本机只读数据库检查

本机核查发现，系统自带的 `/usr/bin/sqlite3 -readonly` 在 WAL 数据库的 `-wal`、`-shm` 旁路文件不存在时可能报 `unable to open database file (14)`；隔离合成 WAL 库可复现，同环境 DELETE 模式库不报错。该错误本身不证明业务库损坏，也不能通过改用绝对路径保证解决。不要删除数据库、旁路文件或放宽权限，也不要对运行库使用 `immutable=1` 绕过 WAL。

当前本地实例可从项目根目录使用项目虚拟环境 Python 进行只读检查；其他实例须替换为实际业务库路径，不得误用 `.local-data/app.db`：

```sh
.venv/bin/python - <<'PY'
from pathlib import Path
import sqlite3

path = Path('.local-data/local/app.db').resolve(strict=True)
connection = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)
try:
    print('数据库版本：', connection.execute('PRAGMA user_version').fetchone()[0])
    print('完整性检查：', connection.execute('PRAGMA quick_check').fetchone()[0])
finally:
    connection.close()
PY
```

当前代码的目标数据库版本为 48；读到该版本只证明结构已升级，不代表 Worker、monitor、前端或预算诊断已就绪。`/api/health` 中 `worker=stopped` 表示独立 Worker 尚未运行，与上述只读命令错误分别处理。

## 部分评审补审的版本发布边界

人工失败子集补审默认可用，不再设置功能开关或项目白名单；来源完整性、权限、并发互斥和预算校验保留。schema 46 新增独立历史诊断表，47 增加限定会话混合记录，48 增加预算数字证据及单任务人工额度授权，需要同版 API/Worker/monitor/前端；迁移不自动扫描工件、增加额度、回填候选或发送历史补充通知。最大批次和累计批准 Token 仍有默认上限；Token 上限不代替真实费用额度，见[补审预算说明](recovery-budget.md)。运行健康或 API 单进程升级不能替代整套部署确认。

[部分评审完整恢复与上线准备](review-partial-rollout.md)提供副本迁移事实、成对备份/恢复、真实根因试点及回退步骤。先在新目录演练，再协调在途任务发布；禁止直接降低 schema 版本、让旧进程打开新库或覆盖新版本产生的业务事实。本文档不表示本轮已经部署或启用。

历史诊断批量预览、导入、审计与失效规则见[受控历史诊断导入](review-historical-diagnostic-import.md)。旧版默认关闭/项目白名单操作单只代表历史阶段，不再用于当前版本。

## 单 Worker 可配置任务池（schema 49）

48 → 49 将执行槽改为独立槽标识，增加 1～10 调度容量和版本化变更历史；默认 1，迁移不自动调高并发或扩大付费补审授权。必须正常停止共享库的 API/Worker/monitor、完成备份后，以同版后端及前端整体升级，禁止新 API 迁移后仍保留旧 Worker/monitor。旧程序拒绝新版库，回退不能仅替换代码或降低版本号，须恢复备份并核对新增数据补偿。首次启动核对“运行监控”的配置版本、已应用上限和槽心跳；后续由管理员在页面自由设置 1～10，无需重启。完整语义、安全边界、隔离验证和回退约束见[任务并发说明](worker-task-concurrency.md)，实际发布状态以运行实例核验为准。

## 评审反馈与问题处置分离（schema 50–51）

49 → 50 将可由持久审计精确识别的旧“误报同步忽略”处置投影为独立误报状态；普通忽略仍保持忽略，未依据其他历史反馈猜测问题处置。50 → 51 扩展反馈值以支持“忽略”，迁移保留既有“已修复”反馈和更新时间。当前发现卡片仅提交“有帮助 / 误报 / 忽略”，三者互斥；新 API 不再接受“已修复”作为价值反馈，但历史值保持可读。反馈不会自动修改问题状态；已修复等人工处置只在跟进问题页面操作。API、Worker 与前端需配套升级，不要让旧进程打开新版 SQLite；上线前备份并在副本验证迁移、状态列表与反馈统计，当前代码已修改不代表业务实例已部署。

## 穿透入口的请求方法兼容

部分 HTTP 穿透链路会在转发带 JSON 请求体的 `PATCH` 时断开连接，浏览器可能收到代理生成的 502；本机直连正常不代表穿透入口也支持该方法。当前管理前端统一通过以下 `POST` 更新入口保存原先的部分更新，原 `PATCH` 保留给已有调用方：

- `/api/notification-targets/{target_id}`：飞书配置。
- `/api/repositories/{repository_id}`：仓库基础接入与启停。
- `/api/model-profiles/{profile_id}`：模型草稿（既有兼容入口）。
- `/api/auth/users/{user_id}`：账号角色、状态与密码。
- `/api/review-issues/{issue_id}`：问题状态与说明。

兼容入口和原接口共用处理函数、鉴权、字段校验、凭据省略语义及事务，不使用客户端方法覆盖头，也不在 502 后自动重试。前后端必须配套发布；只更新静态资源而未重启 API，会出现兼容路由 405。`PUT`、`DELETE` 及 GitLab webhook 不因本次兼容而改写。

代理故障时应先刷新核对持久化事实，不能将 502 视为一定未保存。排查可对比本机与穿透入口对必然无效输入的响应状态、是否带 `X-Request-ID`，禁止用真实配置写入作探针，禁止将凭据或完整响应写入日志。修改代理前应确认其请求体和请求方法支持情况；域名可访问不代表 HTTPS 已启用，公网管理仍需受控 HTTPS 和认证，不能为兼容关闭鉴权。

隔离回归命令（不操作正式库，不发送真实飞书或模型请求）：

```sh
.venv/bin/pytest -q backend/tests/test_proxy_updates.py backend/tests/test_notification_targets.py backend/tests/test_auth.py backend/tests/test_review_issues.py
PYTHONPATH=backend .venv/bin/python -m ocr_manager.openapi_contract
cd frontend
npx tsc -b
npx vite build --outDir /tmp/ocr-proxy-compat-dist --emptyOutDir
OCR_BROWSER_FRONTEND_DIST=/tmp/ocr-proxy-compat-dist npx playwright test e2e/workflows.spec.ts --output /tmp/ocr-proxy-compat-browser
```

工作流浏览器回归在网络层显式拒绝 `PATCH`，验证页面仍可保存；该测试是隔离证据，不代表真实穿透入口已发布或已完成生产验收。

### 单次评审历史清理（PI-20261109-001）

仅用于用户明确确认的本机维护，不是定时保留策略，也不等于 `/api/maintenance/prune` 工件清理。离线模块 `ocr_manager.review_history_cleanup` 没有 HTTP 或自动执行入口；仅支持已核对的 schema 51，不自动迁移，调用者必须先备份和在副本演练。

- 以任务 `created_at` 的 UTC 时间确定范围。本次北京时间 2026-11-09 00:00 对应 UTC 2026-11-08 16:00；边界时刻及之后的任务保留，不能用“当前时刻减一天”代替。
- 清理任务的关联尝试、反馈、补审、结论及本地投递；无保留任务来源的旧问题和处置记录随之清理。跨日问题或保留问题引用旧合并目标时拒绝自动执行，须另行核对，不能只按问题首次发现时间删除。
- 合并事件、项目/模型/规则/飞书/账号配置、合并前审查、运维审计、平台问题与改进、任务身份序列保持不变；远端 GitLab/飞书内容不操作。保留幂等事件后，对账可能报告已清理事件没有任务，这不表示应重放旧事件；不为消除提示删除事件或重跑评审。
- 确认没有排队、运行、待投递或真实外部子进程，暂停同库全部写进程后，制作最终数据库与私有配置成对备份；使用 SQLite 在线备份，不复制活跃 WAL 主文件冒充完整快照。备份目录 0700、文件 0600，不将配置内容输出到日志。
- `plan_cleanup` 生成只读预览；在最终备份副本运行 `apply_cleanup`，逐表核对保留内容、外键及完整性。正式连接独立事务重新核对预览签名；任何并发变化或意外副作用拒绝提交，不能绕过安全检查。
- 工件目录只按已核对的旧任务编号移入受保护隔离目录，拒绝符号链接；数据库事务失败须移回。原进程恢复后检查真实 API 的任务/问题/统计及健康，不将隔离演练通过写成正式维护成功。恢复备份须另开维护窗口，考虑维护后新任务，不直接覆盖活动库。

专项可执行检查（仅临时库，不清理业务实例）：

```sh
.venv/bin/ruff check backend/ocr_manager/review_history_cleanup.py backend/tests/test_review_history_cleanup.py
.venv/bin/mypy backend/ocr_manager/review_history_cleanup.py
.venv/bin/pytest -q backend/tests/test_review_history_cleanup.py
```

实际清理状态通过运行实例的维护预览和审计记录核验。

## 接入易用性升级：schema 52

本次 51 → 52 重建连接测试表，增加模型与通知目标、内部配置指纹及临时仓库资料队列。历史记录保留，无指纹的旧通过仅作历史，不能自动认定当前连接已验证。资料获取由 Worker 执行，HTTP 不调用 GitLab；连接检查与资料获取不代表真实评审验收。

发布须协调共享同一数据库的全部 API 实例（含备用端口）、Worker 和 monitor，先确认队列空闲，成对备份数据库与原私有配置，隔离演练迁移、完整性和凭据解密，再停止旧进程并整体切换同版前端后端。不得重新生成主密钥，不得让旧进程混写 52 版库。恢复旧版必须使用配对备份并核对升级后新增数据，不能仅回退前端、替换旧代码或降低 user_version。检查与功能边界见[易用性实施说明](usability-simplification-implementation.md)，具体本机发布状态以 PI-20261110-003 最新记录为准。

## 统一任务与仓库接入升级（53 版）

53 版把合并前版本迁入普通评审任务，保留旧编号映射、结果及已知用量，增加事件多对多关联、合并范围证明、删除留痕及短期仓库查询会话。历史迁移不重跑模型、不补发飞书；缺少配置与工件的历史不伪造补审资格。

须配套切换 API、Worker、monitor 和前端，禁止旧合并前消费者继续领取。先确认队列与外发空闲，停止同库所有入口及写进程，保存数据库、私有配置、原前端和代码差异；在副本运行 `ocr_manager.backup --drill-from` 验证 52→53、完整性与凭据解密。再迁移运行库、安装已验收前端并按原配置启动进程。检查 `/api/health`、统一任务来源、旧链接和无双消费者；备份主密钥不能重新生成。

回退须停止全部同库进程，在新目录恢复升级前成对备份，核对升级后新增事件、任务、通知和台账的补偿，再切回对应旧代码和前端。不得降低 user_version，也不得用旧备份覆盖活跃数据库。真实 MR 与飞书送达验收须单列，不以本地合成测试或 health=ok 代替。


## 多分支与触发配置升级（54 版）

54 版将旧 target_branch 回填为 target_branches 单元素数组，事件和预审版本保存实际分支；历史任务分支不随配置改变。合并覆盖、删除留痕均按分支隔离，所有所选分支需 Worker 查询证明。同一项目不同配置的目标分支不可重叠。Git 与 GitLab API 连接测试核验全部订阅分支，分支变化后旧成功记录显示过期。

原 enable_merge_requests=1 的项目迁移为 Push 启用、合并后 MR 关闭，不生成模型任务或投递。外部 GitLab Webhook 必须勾选 Push events；本平台迁移不代表远端已勾选。历史 MR 任务、旧显式 API 及人工恢复入口保留。新增界面默认 Push 开启，用户仍可按需关闭。

沿上一节流程先成对备份、在副本执行 53→54 与凭据解密演练，再空闲停 API、Worker、monitor 配套迁移。核对原分支、触发配置、记录数量、外键、两个既有 API 入口和静态版本；真实外部事件与飞书验收单列。
