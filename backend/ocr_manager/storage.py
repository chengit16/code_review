"""管理 PostgreSQL 事件收件箱、评审队列与通知状态。"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, Any

from ocr_manager.artifact_lock import artifact_lock
from ocr_manager.connection_targets import check_is_current, connection_fingerprint
from ocr_manager.postgres_schema import GATE_RELEASE_POLICY_PG_SCHEMA_VERSION
from ocr_manager.repository_branches import branches, normalize_branches
from ocr_manager.review_failures import attempt_limit
from ocr_manager.review_issues import capture_findings
from ocr_manager.review_observability import enrich_jobs, reason_code
from ocr_manager.review_results import REVIEW_HAS_FINDINGS_SQL, project_review_result
from ocr_manager.scheduler_config import BUSY_MODEL_REPOSITORIES
from ocr_manager.task_issue_summary import attach_task_facts

if TYPE_CHECKING:
    from ocr_manager.config import Settings

SCHEMA_VERSION = GATE_RELEASE_POLICY_PG_SCHEMA_VERSION


class Store:
    """提供短事务数据操作；生产与测试统一通过 PostgreSQL 实现连接与持久化。"""

    def __init__(self, path: Path) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)

    @classmethod
    def from_settings(cls, settings: Settings) -> Store:
        """API、Worker 和 monitor 统一经此入口创建 PostgreSQL 存储。"""

        if not settings.postgres_dsn:
            raise RuntimeError("必须配置 OCR_APP_POSTGRES_DSN")
        from ocr_manager.postgres_store import PostgresStore

        return PostgresStore(settings.data_dir / "app.db", settings.postgres_dsn)

    @property
    def backend(self) -> str:
        """返回运维所需的数据库类型。"""

        return "postgresql"

    def backup_identity(self) -> str | None:
        """由 PostgreSQL 存储子类返回当前库指纹。"""

        return None

    def close(self) -> None:
        """释放存储资源；子类负责关闭数据库连接池。"""

    def __enter__(self) -> Store:
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()

    @contextmanager
    def worker_owner(self) -> Iterator[None]:
        """由 PostgreSQL 存储子类持有单协调器数据库会话锁。"""

        raise RuntimeError("系统仅支持 PostgreSQL，请通过 Store.from_settings 初始化存储")
        yield

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        """禁止直接实例化基类连接 SQLite；请通过 Store.from_settings 使用 PostgreSQL。"""

        raise RuntimeError("系统仅支持 PostgreSQL，请通过 Store.from_settings 初始化存储")
        yield

    def migrate(self) -> None:
        """由 PostgreSQL 存储子类校验已登记的迁移版本。"""

        raise RuntimeError("系统仅支持 PostgreSQL，请通过 Store.from_settings 初始化存储")

    def enqueue_connection_check(
        self,
        kind: str,
        repository_id: int | None,
        model_profile_id: int | None = None,
        notification_target_id: int | None = None,
    ) -> int | None:
        """诊断请求先持久化；同一目标只允许一个未完成检查。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            if kind == "model" and model_profile_id is None:
                active = db.execute("SELECT id FROM model_profiles WHERE enabled=1").fetchone()
                model_profile_id = active["id"] if active else None
            fingerprint = connection_fingerprint(
                db,
                kind,
                repository_id,
                model_profile_id,
                notification_target_id,
            )
            cursor = db.execute(
                """INSERT OR IGNORE INTO connection_checks
                (kind, repository_id, model_profile_id, notification_target_id,
                 config_fingerprint, config_revision_id)
                VALUES (?, ?, ?, ?, ?, (SELECT MAX(id) FROM config_revisions
                  WHERE object_type='repository' AND object_id=?))""",
                (
                    kind,
                    repository_id,
                    model_profile_id,
                    notification_target_id,
                    fingerprint,
                    repository_id,
                ),
            )
            return cursor.lastrowid if cursor.rowcount else None

    def list_connection_checks(self) -> list[dict[str, Any]]:
        """仅返回诊断状态和脱敏错误，不向管理页传输凭据。"""

        with self.connection() as db:
            result = []
            for row in db.execute("""SELECT * FROM connection_checks WHERE id IN (
                SELECT MAX(id) FROM connection_checks GROUP BY kind,repository_id,
                model_profile_id,notification_target_id) ORDER BY id DESC"""):
                check = dict(row)
                check["config_current"] = check_is_current(db, check)
                check.pop("config_fingerprint")
                result.append(check)
            return result

    def next_connection_check(self, kinds: tuple[str, ...] | None = None) -> dict[str, Any] | None:
        """领取一个诊断任务；外部调用在事务结束后执行。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            allowed = kinds or ("git", "gitlab", "model", "feishu")
            row = db.execute(
                "SELECT * FROM connection_checks WHERE status='queued' AND kind IN ("
                + ",".join("?" for _ in allowed)
                + f""") AND (kind<>'model'
                OR repository_id IS NULL OR repository_id NOT IN ({BUSY_MODEL_REPOSITORIES}))
                ORDER BY id LIMIT 1""",
                allowed,
            ).fetchone()
            if row:
                db.execute("UPDATE connection_checks SET status='running' WHERE id=?", (row["id"],))
            return dict(row) if row else None

    def finish_connection_check(self, check_id: int, error: str | None) -> None:
        """只保存可展示的错误摘要；诊断不自动重试以免重复发测试消息。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM connection_checks WHERE id=?", (check_id,)).fetchone()
            if error is None and row and row["config_fingerprint"]:
                if not check_is_current(db, dict(row)):
                    error = "配置已更改或目标已删除，请重新测试"
            db.execute(
                """UPDATE connection_checks SET status=?, error=?,
                finished_at=CURRENT_TIMESTAMP WHERE id=? AND status='running'""",
                ("failed" if error else "passed", error, check_id),
            )

    def record_audit(
        self,
        action: str,
        object_type: str,
        object_id: int | None,
        outcome: str,
        actor_id: int | None = None,
        actor_name: str | None = None,
        correlation_id: str = "",
        *,
        actor_role: str = "",
        client_ip: str = "",
        summary: str = "",
    ) -> None:
        """仅记录操作元数据与脱敏摘要，绝不保存请求体、令牌或外部服务响应。"""

        with self.connection() as db:
            db.execute(
                """INSERT INTO audit_log(action, object_type, object_id, outcome,
                actor_id, actor_name, correlation_id, actor_role, client_ip, summary)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    action,
                    object_type,
                    object_id,
                    outcome,
                    actor_id,
                    actor_name,
                    correlation_id,
                    actor_role[:32],
                    client_ip[:64],
                    summary[:300],
                ),
            )

    def list_audit(
        self,
        page: int,
        page_size: int,
        q: str = "",
        *,
        actor: str = "",
        category: str = "",
        outcome: str = "",
        since: str = "",
        until: str = "",
    ) -> dict[str, Any]:
        """只读检索操作人、分类、时间与动作摘要，分页和总数共享快照；不查询请求体。"""

        from ocr_manager.audit_logs import query_audit_logs

        return query_audit_logs(
            self,
            page=page,
            page_size=page_size,
            q=q,
            actor=actor,
            category=category,
            outcome=outcome,
            since=since,
            until=until,
        )

    def add_repository(self, values: dict[str, Any]) -> int:
        """持久化项目配置；调用方负责在写入前加密凭据。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            values = dict(values)
            selected = normalize_branches(
                branches(values)
            )
            self._check_branch_overlap(db, values["gitlab_url"], values["project_id"], selected)
            values["target_branch"] = selected[0]
            values["target_branches"] = json.dumps(selected)
            cursor = db.execute(
                """INSERT INTO repositories
                (name, gitlab_url, project_id, remote_url, target_branch, target_branches,
                 auth_kind, webhook_secret, feishu_webhook, feishu_target_id,
                 path_with_namespace, gitlab_token_ciphertext,
                 enable_merge_requests, enable_default_branch_pushes)
                VALUES (:name, :gitlab_url, :project_id, :remote_url,
                        :target_branch, :target_branches, :auth_kind, :webhook_secret,
                        :feishu_webhook, :feishu_target_id,
                        :path_with_namespace, :gitlab_token_ciphertext,
                        :enable_merge_requests, :enable_default_branch_pushes)""",
                values
                | {
                    "feishu_target_id": values.get("feishu_target_id"),
                    "path_with_namespace": values.get("path_with_namespace", ""),
                    "gitlab_token_ciphertext": values.get("gitlab_token_ciphertext", ""),
                    "enable_merge_requests": values.get("enable_merge_requests", True),
                    "enable_default_branch_pushes": values.get(
                        "enable_default_branch_pushes", False
                    ),
                },
            )
            if cursor.lastrowid is None:
                raise RuntimeError("仓库写入后未返回 ID")
            if values.get("premerge_enabled"):
                db.execute(
                    "INSERT INTO premerge_settings(repository_id,enabled) VALUES(?,1)",
                    (cursor.lastrowid,),
                )
            return cursor.lastrowid

    @staticmethod
    def _check_branch_overlap(
        db: sqlite3.Connection,
        origin: str,
        project: int,
        selected: list[str],
        repository_id: int = -1,
    ) -> None:
        """同一 GitLab 项目的分支不能重叠接入，避免共享 webhook 无法唯一定位。"""

        for row in db.execute(
            "SELECT * FROM repositories WHERE gitlab_url=? AND project_id=? AND id!=?",
            (origin, project, repository_id),
        ):
            if set(selected) & set(branches(dict(row))):
                raise ValueError("目标分支已由该项目的另一条仓库配置订阅")

    def get_repository(self, repository_id: int) -> dict[str, Any] | None:
        """读取仓库配置供内部验证与 Worker 使用。"""

        with self.connection() as db:
            row = db.execute(
                "SELECT r.*,(SELECT enabled FROM premerge_settings WHERE repository_id=r.id) "
                "AS premerge_enabled FROM repositories r WHERE id=?",
                (repository_id,),
            ).fetchone()
            return dict(row) if row else None

    def list_repositories(self) -> list[dict[str, Any]]:
        """列出仓库配置；对外响应必须额外移除密文字段。"""

        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute(
                    "SELECT r.*,(SELECT enabled FROM premerge_settings WHERE repository_id=r.id) "
                    "AS premerge_enabled FROM repositories r ORDER BY id"
                )
            ]

    def list_review_rules(self) -> list[dict[str, Any]]:
        """返回全局与项目规则，供管理台展示当前可编辑版本。"""

        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute(
                    """SELECT repository_id, content, updated_at
                    FROM review_rule_configs ORDER BY repository_id"""
                )
            ]

    def get_review_rule(self, repository_id: int | None) -> str | None:
        """管理规则可覆盖某个项目，也可作为所有项目的全局兜底。"""

        with self.connection() as db:
            row = db.execute(
                "SELECT content FROM review_rule_configs WHERE repository_id IS ?",
                (repository_id,),
            ).fetchone()
            return str(row["content"]) if row else None

    def list_review_rule_revisions(self, repository_id: int | None) -> list[dict[str, Any]]:
        """按范围列出最近版本；正文用于管理员核对和回滚。"""

        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute(
                    """SELECT id, repository_id, content, action, restored_from, created_at
                    FROM review_rule_revisions WHERE repository_id IS ?
                    ORDER BY id DESC LIMIT 50""",
                    (repository_id,),
                )
            ]

    def enqueue_rule_preview(self, repository_id: int, file_path: str) -> int:
        """规则预览先入库；Worker 再访问 Git 与 OCR，避免 HTTP 请求被长任务占用。"""

        with self.connection() as db:
            cursor = db.execute(
                "INSERT INTO rule_previews(repository_id, file_path) VALUES (?, ?)",
                (repository_id, file_path),
            )
            if cursor.lastrowid is None:
                raise RuntimeError("规则预览入队失败")
            # 仅清理已结束的旧诊断；排队和运行记录始终保留到 Worker 确认末态。
            db.execute(
                """DELETE FROM rule_previews WHERE repository_id=?
                AND status IN ('passed', 'failed') AND id NOT IN (
                    SELECT id FROM rule_previews WHERE repository_id=?
                    ORDER BY id DESC LIMIT 100
                )""",
                (repository_id, repository_id),
            )
            return cursor.lastrowid

    def list_rule_previews(self, repository_id: int) -> list[dict[str, Any]]:
        """只展示项目最近的预览结果，命中规则文本不写入审计日志。"""

        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute(
                    """SELECT * FROM rule_previews WHERE repository_id=?
                    ORDER BY id DESC LIMIT 20""",
                    (repository_id,),
                )
            ]

    def next_rule_preview(self) -> dict[str, Any] | None:
        """单 Worker 领取最早的预览，外部操作在事务结束后执行。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT * FROM rule_previews WHERE status='queued' ORDER BY id LIMIT 1"
            ).fetchone()
            if row:
                db.execute("UPDATE rule_previews SET status='running' WHERE id=?", (row["id"],))
            return dict(row) if row else None

    def finish_rule_preview(
        self,
        preview_id: int,
        commit_sha: str | None,
        output: str | None,
        error: str | None,
    ) -> None:
        """结果与提交 SHA 一起落库；删除项目后迟到结果不得重建记录。"""

        with self.connection() as db:
            db.execute(
                """UPDATE rule_previews SET status=?, commit_sha=?, output=?, error=?,
                finished_at=CURRENT_TIMESTAMP WHERE id=? AND status='running'""",
                ("failed" if error else "passed", commit_sha, output, error, preview_id),
            )

    def _write_review_rule(
        self,
        db: sqlite3.Connection,
        repository_id: int | None,
        content: str | None,
        restored_from: int | None = None,
    ) -> bool:
        """在调用方事务内核对活动任务并保存当前配置与历史版本。"""

        if (
            repository_id is not None
            and db.execute("SELECT 1 FROM repositories WHERE id=?", (repository_id,)).fetchone()
            is None
        ):
            raise LookupError("仓库不存在")
        active = db.execute(
            """SELECT 1 FROM review_jobs WHERE status IN ('queued','running')
            AND (? IS NULL OR repository_id=?) LIMIT 1""",
            (repository_id, repository_id),
        ).fetchone()
        if active:
            raise ValueError("有待处理评审任务，请完成后再修改审核规则")
        current = db.execute(
            "SELECT id, content FROM review_rule_configs WHERE repository_id IS ?",
            (repository_id,),
        ).fetchone()
        if content is None and current is None:
            return False
        if current is not None and content == current["content"] and restored_from is None:
            return True
        if content is None:
            db.execute("DELETE FROM review_rule_configs WHERE id=?", (current["id"],))
        elif current:
            db.execute(
                """UPDATE review_rule_configs SET content=?,
                updated_at=CURRENT_TIMESTAMP WHERE id=?""",
                (content, current["id"]),
            )
        else:
            db.execute(
                "INSERT INTO review_rule_configs(repository_id, content) VALUES (?, ?)",
                (repository_id, content),
            )
        db.execute(
            """INSERT INTO review_rule_revisions(repository_id, content, action, restored_from)
            VALUES (?, ?, ?, ?)""",
            (
                repository_id,
                content,
                "restored" if restored_from else "saved" if content is not None else "deleted",
                restored_from,
            ),
        )
        return True

    def change_review_rule(self, repository_id: int | None, content: str | None) -> bool:
        """在写锁内阻止修改运行中或排队任务使用的规则。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            return self._write_review_rule(db, repository_id, content)

    def restore_review_rule(self, repository_id: int | None, revision_id: int) -> bool:
        """同一写事务内读取目标版本并恢复，防止并发配置变更越过队列保护。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            revision = db.execute(
                """SELECT content FROM review_rule_revisions
                WHERE id=? AND repository_id IS ?""",
                (revision_id, repository_id),
            ).fetchone()
            if revision is None:
                raise LookupError("审核规则版本不存在")
            return self._write_review_rule(db, repository_id, revision["content"], revision_id)

    def update_repository(self, repository_id: int, values: dict[str, Any]) -> bool:
        """项目身份有历史后冻结；来源变化必须等待当前事件和评审结束。"""

        values = dict(values)
        premerge_enabled = values.pop("premerge_enabled", None)
        if "target_branches" in values or "target_branch" in values:
            selected = normalize_branches(
                branches(values)
            )
            values["target_branch"] = selected[0]
            values["target_branches"] = json.dumps(selected)
        allowed = {
            "name",
            "gitlab_url",
            "project_id",
            "remote_url",
            "path_with_namespace",
            "target_branch",
            "target_branches",
            "enabled",
            "auth_kind",
            "webhook_secret",
            "feishu_webhook",
            "feishu_target_id",
            "webhook_id",
            "gitlab_token_ciphertext",
            "enable_merge_requests",
            "enable_default_branch_pushes",
        }
        if not values and premerge_enabled is not None:
            current_repository = self.get_repository(repository_id)
            if current_repository is None:
                return False
            values = {"enabled": current_repository["enabled"]}
        if not values or not values.keys() <= allowed:
            raise ValueError("仓库更新字段无效")
        assignments = ", ".join(f"{field}=?" for field in values)
        with self.connection() as db:
            source_fields = {
                "gitlab_url",
                "project_id",
                "remote_url",
                "path_with_namespace",
                "target_branch",
                "target_branches",
            }
            if source_fields & values.keys():
                # 先取得写锁，防止检查队列状态与更新来源之间插入 Webhook 事件。
                db.execute("BEGIN IMMEDIATE")
                current = db.execute(
                    """SELECT gitlab_url, project_id, remote_url, path_with_namespace,
                    target_branch, target_branches, last_webhook_at FROM repositories WHERE id=?""",
                    (repository_id,),
                ).fetchone()
                if current:
                    if "target_branches" in values:
                        self._check_branch_overlap(
                            db,
                            values.get("gitlab_url", current["gitlab_url"]),
                            values.get("project_id", current["project_id"]),
                            json.loads(values["target_branches"]),
                            repository_id,
                        )
                    changed = {
                        key for key in source_fields & values.keys() if values[key] != current[key]
                    }
                    if changed & {"gitlab_url", "project_id"}:
                        has_event = db.execute(
                            "SELECT 1 FROM merge_events WHERE repository_id=? LIMIT 1",
                            (repository_id,),
                        ).fetchone()
                        if current["last_webhook_at"] or has_event:
                            raise ValueError(
                                "已有 Webhook 投递或评审事件，不能修改 GitLab 项目身份"
                            )
                    if changed:
                        active_event = db.execute(
                            """SELECT 1 FROM merge_events WHERE repository_id=?
                            AND status IN ('queued','running') LIMIT 1""",
                            (repository_id,),
                        ).fetchone()
                        active_job = db.execute(
                            """SELECT 1 FROM review_jobs WHERE repository_id=?
                            AND status IN ('queued','running') LIMIT 1""",
                            (repository_id,),
                        ).fetchone()
                        if active_event or active_job:
                            raise ValueError("有待处理事件或评审任务，请完成后再修改仓库来源或分支")
            cursor = db.execute(
                f"UPDATE repositories SET {assignments} WHERE id=?",
                (*values.values(), repository_id),
            )
            if premerge_enabled is not None:
                db.execute(
                    "INSERT INTO premerge_settings(repository_id,enabled) VALUES(?,?) "
                    "ON CONFLICT(repository_id) DO UPDATE SET enabled=excluded.enabled",
                    (repository_id, premerge_enabled),
                )
            return cursor.rowcount == 1

    def clear_feishu_webhook(self, repository_id: int) -> bool:
        """解除仓库与通知通道的关联，保留共享通道及评审历史。"""

        with self.connection() as db:
            cursor = db.execute(
                "UPDATE repositories SET feishu_webhook='', feishu_target_id=NULL WHERE id=?",
                (repository_id,),
            )
            return cursor.rowcount == 1

    def add_notification_target(self, name: str, webhook: str, signing_secret: str) -> int:
        """通知凭据只存密文；仓库通过外键共享同一目标。"""

        with self.connection() as db:
            cursor = db.execute(
                """INSERT INTO notification_targets
                (name, webhook_ciphertext, signing_secret_ciphertext) VALUES (?, ?, ?)""",
                (name, webhook, signing_secret),
            )
            assert cursor.lastrowid is not None
            return cursor.lastrowid

    def get_notification_target(self, target_id: int) -> dict[str, Any] | None:
        with self.connection() as db:
            row = db.execute(
                "SELECT * FROM notification_targets WHERE id=?", (target_id,)
            ).fetchone()
            return dict(row) if row else None

    def list_notification_targets(self) -> list[dict[str, Any]]:
        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute(
                    """SELECT t.*, COUNT(r.id) AS repository_count
                    FROM notification_targets t LEFT JOIN repositories r
                    ON r.feishu_target_id=t.id GROUP BY t.id ORDER BY t.id"""
                )
            ]

    def update_notification_target(self, target_id: int, values: dict[str, str]) -> bool:
        allowed = {"name", "webhook_ciphertext", "signing_secret_ciphertext"}
        if not values or not values.keys() <= allowed:
            raise ValueError("飞书配置更新字段无效")
        assignments = ", ".join(f"{field}=?" for field in values)
        with self.connection() as db:
            cursor = db.execute(
                f"UPDATE notification_targets SET {assignments}, "
                "updated_at=CURRENT_TIMESTAMP WHERE id=?",
                (*values.values(), target_id),
            )
            return cursor.rowcount == 1

    def delete_notification_target(self, target_id: int) -> bool:
        """删除共享通道时外键将所有关联仓库置为未配置。"""

        with self.connection() as db:
            cursor = db.execute("DELETE FROM notification_targets WHERE id=?", (target_id,))
            return cursor.rowcount == 1

    def delete_repository(self, repository_id: int) -> bool:
        """删除项目及其关联事件、评审、通知和连接测试记录。"""

        with self.connection() as db:
            db.execute(
                """INSERT OR IGNORE INTO orphan_artifacts(job_id)
                       SELECT id FROM review_jobs WHERE repository_id=?""",
                (repository_id,),
            )
            db.execute(
                """DELETE FROM review_feedback WHERE job_id IN
                (SELECT id FROM review_jobs WHERE repository_id=?)""",
                (repository_id,),
            )
            db.execute("DELETE FROM project_policies WHERE repository_id=?", (repository_id,))
            db.execute(
                """DELETE FROM notification_deliveries
                WHERE job_id IN (SELECT id FROM review_jobs WHERE repository_id=?)""",
                (repository_id,),
            )
            db.execute(
                """DELETE FROM review_attempts
                WHERE job_id IN (SELECT id FROM review_jobs WHERE repository_id=?)""",
                (repository_id,),
            )
            db.execute("DELETE FROM review_jobs WHERE repository_id=?", (repository_id,))
            db.execute("DELETE FROM merge_events WHERE repository_id=?", (repository_id,))
            db.execute("DELETE FROM connection_checks WHERE repository_id=?", (repository_id,))
            cursor = db.execute("DELETE FROM repositories WHERE id=?", (repository_id,))
            return cursor.rowcount == 1

    def get_project_policy(self, repository_id: int) -> str:
        """读取项目通知重点发现的最低级别；旧项目默认中危。"""

        with self.connection() as db:
            row = db.execute(
                "SELECT minimum_severity FROM project_policies WHERE repository_id=?",
                (repository_id,),
            ).fetchone()
            return str(row["minimum_severity"]) if row else "medium"

    def set_project_policy(self, repository_id: int, minimum_severity: str) -> None:
        """写锁内保护已入队的配置快照，避免阈值变更影响在途任务。"""

        if minimum_severity not in {"critical", "high", "medium", "low"}:
            raise ValueError("通知级别无效")
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            if (
                db.execute("SELECT 1 FROM repositories WHERE id=?", (repository_id,)).fetchone()
                is None
            ):
                raise LookupError("仓库不存在")
            if db.execute(
                """SELECT 1 FROM merge_events WHERE repository_id=?
                AND status IN ('queued','running')
                UNION ALL SELECT 1 FROM review_jobs WHERE repository_id=?
                AND status IN ('queued','running') LIMIT 1""",
                (repository_id, repository_id),
            ).fetchone():
                raise ValueError("有待处理事件或评审任务，请完成后再修改通知级别")
            db.execute(
                """INSERT INTO project_policies(repository_id, minimum_severity)
                VALUES (?, ?) ON CONFLICT(repository_id) DO UPDATE SET
                minimum_severity=excluded.minimum_severity,
                updated_at=CURRENT_TIMESTAMP""",
                (repository_id, minimum_severity),
            )

    def feedback_summary(self) -> list[dict[str, Any]]:
        """按项目聚合三类价值反馈；历史修复值不进入有效评价统计。"""

        from ocr_manager.review_feedback_queries import CURRENT_FEEDBACK

        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute(
                    f"""SELECT r.id AS repository_id, r.name AS repository_name,
                COALESCE(p.minimum_severity, 'medium') AS minimum_severity,
                SUM(CASE WHEN f.verdict IN ('helpful','false_positive','ignored')
                    THEN 1 ELSE 0 END) AS total,
                SUM(CASE WHEN f.verdict='helpful' THEN 1 ELSE 0 END) AS helpful,
                SUM(CASE WHEN f.verdict='false_positive' THEN 1 ELSE 0 END) AS false_positive,
                SUM(CASE WHEN f.verdict='ignored' THEN 1 ELSE 0 END) AS ignored
                FROM repositories r LEFT JOIN project_policies p ON p.repository_id=r.id
                LEFT JOIN review_jobs j ON j.repository_id=r.id
                LEFT JOIN ({CURRENT_FEEDBACK}) f ON f.job_id=j.id
                GROUP BY r.id,p.minimum_severity ORDER BY r.name, r.id"""
                )
            ]

    def set_review_feedback(
        self,
        job_id: int,
        comment_index: int,
        verdict: str,
        actor: str = "系统",
        actor_role: str = "admin",
        reason: str = "",
    ) -> None:
        """终态反馈及稳定身份镜像同事务提交；价值反馈不修改共享问题处置。"""

        if verdict not in {"helpful", "false_positive", "ignored"}:
            raise ValueError("反馈类型无效")
        normalized_reason = reason.strip() if verdict == "false_positive" else ""
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT status, result_json, attempts FROM review_jobs WHERE id=?", (job_id,)
            ).fetchone()
            if row is None:
                raise LookupError("任务不存在")
            if row["status"] not in {"complete", "partial", "failed", "skipped"}:
                raise ValueError("任务尚未结束，不能提交发现反馈")
            result = json.loads(row["result_json"]) if row["result_json"] else {}
            comments = result.get("comments") if isinstance(result, dict) else None
            if (
                not isinstance(comment_index, int)
                or isinstance(comment_index, bool)
                or comment_index < 0
                or not isinstance(comments, list)
                or comment_index >= len(comments)
                or not isinstance(comments[comment_index], dict)
            ):
                raise ValueError("发现序号无效")
            db.execute(
                """INSERT INTO review_feedback(job_id, comment_index, verdict, reason)
                VALUES (?, ?, ?, ?) ON CONFLICT(job_id, comment_index) DO UPDATE SET
                verdict=excluded.verdict, reason=excluded.reason, updated_at=CURRENT_TIMESTAMP""",
                (job_id, comment_index, verdict, normalized_reason),
            )
            from ocr_manager.gitlab_gate import reconcile_gate_after_feedback
            from ocr_manager.review_finding_feedback import mirror_initial_feedback

            mirror_initial_feedback(
                db,
                job_id,
                row["attempts"],
                comment_index,
                verdict,
                actor,
                actor_role=actor_role,
                reason=normalized_reason,
            )
            reconcile_gate_after_feedback(db, job_id)

    def clear_review_feedback(
        self,
        job_id: int,
        comment_index: int,
        actor: str = "系统",
        actor_role: str = "admin",
    ) -> bool:
        """只撤销价值反馈及镜像；已有问题决定及历史审计不撤销。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            deleted = (
                db.execute(
                    "DELETE FROM review_feedback WHERE job_id=? AND comment_index=?",
                    (job_id, comment_index),
                ).rowcount
                == 1
            )
            row = db.execute("SELECT attempts FROM review_jobs WHERE id=?", (job_id,)).fetchone()
            if deleted and row is not None:
                from ocr_manager.gitlab_gate import reconcile_gate_after_feedback
                from ocr_manager.review_finding_feedback import mirror_initial_feedback

                mirror_initial_feedback(
                    db, job_id, row["attempts"], comment_index, None, actor, actor_role=actor_role
                )
                reconcile_gate_after_feedback(db, job_id)
            return deleted

    def record_webhook(self, repository_id: int) -> None:
        """合法鉴权投递可用于判断 GitLab 回调连接是否仍在工作。"""

        with self.connection() as db:
            db.execute(
                "UPDATE repositories SET last_webhook_at=CURRENT_TIMESTAMP WHERE id=?",
                (repository_id,),
            )

    def record_webhook_diagnostic(
        self,
        repository_id: int | None,
        claimed_project_id: int | None,
        claimed_branch: str | None,
        event_kind: str,
        outcome: str,
        reason: str,
        http_status: int,
    ) -> None:
        """仅保留有限数量的脱敏投递元数据，不保存请求体、标头或令牌。"""

        with self.connection() as db:
            db.execute(
                """INSERT INTO webhook_diagnostics
                (repository_id, claimed_project_id, claimed_branch, event_kind,
                 outcome, reason, http_status) VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    repository_id,
                    claimed_project_id,
                    claimed_branch,
                    event_kind,
                    outcome,
                    reason,
                    http_status,
                ),
            )
            # 公网回调会收到无效请求；固定保留上限防止诊断表无限增长。
            db.execute(
                """DELETE FROM webhook_diagnostics WHERE id NOT IN (
                    SELECT id FROM webhook_diagnostics ORDER BY id DESC LIMIT 500
                )"""
            )

    def list_webhook_diagnostics(self) -> list[dict[str, Any]]:
        """管理页只读取最近 100 次投递的安全元数据。"""

        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute(
                    "SELECT * FROM webhook_diagnostics ORDER BY id DESC LIMIT 100"
                )
            ]

    def add_event(
        self,
        repository_id: int,
        mr_iid: int,
        delivery_id: str | None,
        merge_sha: str | None,
        squash_sha: str | None,
        correlation_id: str | None = None,
        target_branch: str | None = None,
    ) -> bool:
        """以 MR 和投递 ID 双重去重，成功保存才允许向 GitLab 确认。"""

        with self.connection() as db:
            cursor = db.execute(
                """INSERT OR IGNORE INTO merge_events
                (repository_id, mr_iid, delivery_id, merge_sha, squash_sha,
                 correlation_id,target_branch)
                VALUES (?, ?, ?, ?, ?, ?,
                  COALESCE(?,(SELECT target_branch FROM repositories WHERE id=?)))""",
                (
                    repository_id,
                    mr_iid,
                    delivery_id,
                    merge_sha,
                    squash_sha,
                    correlation_id or uuid.uuid4().hex,
                    target_branch,
                    repository_id,
                ),
            )
            return cursor.rowcount == 1

    def add_push_event(
        self,
        repository_id: int,
        before_sha: str,
        after_sha: str,
        delivery_id: str | None,
        correlation_id: str | None = None,
        target_branch: str | None = None,
    ) -> bool:
        """复用事件队列保存 Push；负 IID 仅作内部区分，提交范围以后端 Git 为准。"""

        identity = f"{target_branch}:{before_sha}:{after_sha}" if target_branch else after_sha
        synthetic_iid = -(int(hashlib.sha256(identity.encode()).hexdigest()[:15], 16) + 1)
        with self.connection() as db:
            cursor = db.execute(
                """INSERT OR IGNORE INTO merge_events
                (repository_id, mr_iid, delivery_id, merge_sha, squash_sha,
                 correlation_id, source,target_branch)
                VALUES (?, ?, ?, ?, ?, ?, 'push',
                  COALESCE(?,(SELECT target_branch FROM repositories WHERE id=?)))""",
                (
                    repository_id,
                    synthetic_iid,
                    delivery_id,
                    after_sha,
                    before_sha,
                    correlation_id or uuid.uuid4().hex,
                    target_branch,
                    repository_id,
                ),
            )
            return cursor.rowcount == 1

    def enqueue_mr(self, repository_id: int, mr_iid: int) -> bool:
        """手动补触发已合并 MR；已有异常事件可重新展开，已完成事件不重复建任务。"""

        with self.connection() as db:
            cursor = db.execute(
                """INSERT OR IGNORE INTO merge_events(repository_id, mr_iid, correlation_id)
                VALUES (?, ?, ?)""",
                (repository_id, mr_iid, uuid.uuid4().hex),
            )
            if cursor.rowcount:
                return True
            cursor = db.execute(
                """UPDATE merge_events SET status='queued', error=NULL, attempts=0,
                next_run_at=CURRENT_TIMESTAMP WHERE repository_id=? AND mr_iid=?
                AND status='needs_attention'""",
                (repository_id, mr_iid),
            )
            return cursor.rowcount == 1

    def list_events(self) -> list[dict[str, Any]]:
        """返回近期合并事件及处理状态。"""

        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute("SELECT * FROM merge_events ORDER BY id DESC LIMIT 100")
            ]

    def next_event(self, last_repository_id: int | None = None) -> dict[str, Any] | None:
        """领取最早的未展开事件；单 Worker 下状态更新仍需持久化。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                """SELECT e.* FROM merge_events e
                JOIN repositories r ON r.id=e.repository_id
                WHERE e.status='queued' AND r.enabled=1
                AND e.next_run_at<=CURRENT_TIMESTAMP
                AND NOT EXISTS (SELECT 1 FROM merge_events earlier
                    WHERE earlier.repository_id=e.repository_id AND earlier.id<e.id
                    AND earlier.status IN ('queued','running'))
                ORDER BY CASE WHEN e.repository_id>? THEN 0 ELSE 1 END,
                e.repository_id,e.id LIMIT 1""",
                (last_repository_id,),
            ).fetchone()
            if row:
                db.execute(
                    "UPDATE merge_events SET status='running', attempts=attempts+1 WHERE id=?",
                    (row["id"],),
                )
            return dict(row) if row else None

    def finish_event(
        self,
        event_id: int,
        commits: list[str] | None,
        snapshots: dict[str, tuple[str, str]],
        error: str | None,
        base_sha: str | None = None,
        range_bases: dict[str, str] | None = None,
        reused_jobs: list[int] | None = None,
        reuse_evidence: dict[str, Any] | None = None,
    ) -> None:
        """在同一事务写入所有提交任务及事件末态；项目已删除时直接结束。"""

        if base_sha is not None and (commits is None or len(commits) != 1):
            raise ValueError("范围评审必须且只能对应一个目标提交")
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            for job_id in reused_jobs or []:
                if not db.execute("SELECT 1 FROM review_jobs WHERE id=?", (job_id,)).fetchone():
                    raise ValueError("对应任务已删除，请核实范围")
                db.execute(
                    "INSERT OR IGNORE INTO review_event_links"
                    "(event_id,job_id,relation,evidence_json) "
                    "VALUES(?,?,'reused',?)",
                    (event_id, job_id, json.dumps(reuse_evidence or {})),
                )
            if commits is not None:
                event = db.execute("SELECT * FROM merge_events WHERE id=?", (event_id,)).fetchone()
                if event is None:
                    # 管理员允许随时删除项目，Worker 的在途结果因此可能失去写回目标。
                    return
                for ordinal, commit_sha in enumerate(commits):
                    # 每个提交可能携带不同版本的规则文件，事务内固化各自的评审配置。
                    snapshot_hash, rule_digest = snapshots[commit_sha]
                    # 独立序列表永不随项目删除回退，工件路径不再被新任务复用。
                    allocated = db.execute("INSERT INTO job_identity DEFAULT VALUES").lastrowid
                    db.execute(
                        """INSERT OR IGNORE INTO review_jobs
                        (id, repository_id, event_id, mr_iid, commit_sha, base_sha, ordinal,
                         config_hash, rule_digest, correlation_id, target_branch,
                         notification_min_severity,source)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?,
                          COALESCE((SELECT correlation_id FROM merge_events WHERE id=?), ''),
                          COALESCE(NULLIF((SELECT target_branch FROM merge_events WHERE id=?),''),
                            (SELECT target_branch FROM repositories WHERE id=?)),
                          COALESCE((SELECT minimum_severity FROM project_policies
                            WHERE repository_id=?), 'medium'),?)""",
                        (
                            allocated,
                            event["repository_id"],
                            event_id,
                            event["mr_iid"],
                            commit_sha,
                            (range_bases or {}).get(commit_sha, base_sha),
                            ordinal,
                            snapshot_hash,
                            rule_digest,
                            event_id,
                            event_id,
                            event["repository_id"],
                            event["repository_id"],
                            "push" if event["mr_iid"] < 0 else "mr",
                        ),
                    )
                    db.execute(
                        "INSERT OR IGNORE INTO review_event_links(event_id,job_id,relation) "
                        "SELECT ?,id,'created' FROM review_jobs WHERE repository_id=? "
                        "AND mr_iid=? AND commit_sha=? AND config_hash=?",
                        (
                            event_id,
                            event["repository_id"],
                            event["mr_iid"],
                            commit_sha,
                            snapshot_hash,
                        ),
                    )
            db.execute(
                "UPDATE merge_events SET status=?, error=? WHERE id=?",
                ("done" if commits is not None else "needs_attention", error, event_id),
            )

    def defer_event(self, event_id: int, error: str) -> None:
        """临时故障有限重试，超过上限后转人工处理。"""

        with self.connection() as db:
            db.execute(
                """UPDATE merge_events
                SET status=CASE WHEN attempts>=3 THEN 'needs_attention' ELSE 'queued' END,
                error=?, next_run_at=datetime('now', printf('+%d seconds', attempts * 20))
                WHERE id=?""",
                (error[:500], event_id),
            )

    def retry_event(self, event_id: int) -> bool:
        """管理员确认后重置异常事件的自动重试次数。"""

        with self.connection() as db:
            cursor = db.execute(
                """UPDATE merge_events SET status='queued', attempts=0, error=NULL,
                next_run_at=CURRENT_TIMESTAMP WHERE id=? AND status='needs_attention'""",
                (event_id,),
            )
            return cursor.rowcount == 1

    def get_model_profile(self, repository_id: int | None = None) -> dict[str, Any] | None:
        """项目显式指定的模型优先，其余继承全局启用模型。"""

        with self.connection() as db:
            row = db.execute("""SELECT * FROM model_profiles WHERE id=COALESCE(
                (SELECT model_profile_id FROM project_review_limits WHERE repository_id=?),
                (SELECT id FROM model_profiles WHERE enabled=1))""", (repository_id,)).fetchone()
            return dict(row) if row else None

    def list_model_profiles(self) -> list[dict[str, Any]]:
        with self.connection() as db:
            return [dict(row) for row in db.execute("SELECT * FROM model_profiles ORDER BY id")]

    def add_model_profile(
        self,
        name: str,
        provider: str,
        model: str,
        base_url: str,
        ciphertext: str,
        currency: str = "CNY",
        input_price: str | None = None,
        output_price: str | None = None,
        reasoning_effort: str = "",
    ) -> int:
        """新增模型不影响运行任务；明确启用后才参与新任务快照。"""

        with self.connection() as db:
            cursor = db.execute(
                """INSERT INTO model_profiles(name, provider, model, base_url, api_key_ciphertext,
                price_currency, input_price_per_million, output_price_per_million, reasoning_effort)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    name,
                    provider,
                    model,
                    base_url,
                    ciphertext,
                    currency,
                    input_price,
                    output_price,
                    reasoning_effort,
                ),
            )
            assert cursor.lastrowid is not None
            return cursor.lastrowid

    def activate_model_profile(self, profile_id: int) -> bool:
        """模型切换在单个事务中完成，排队任务仍受配置快照保护。"""

        with self.connection() as db:
            existing = db.execute(
                "SELECT id FROM model_profiles WHERE id=?", (profile_id,)
            ).fetchone()
            if existing is None:
                return False
            active = db.execute("SELECT id FROM model_profiles WHERE enabled=1").fetchone()
            if active and active["id"] == profile_id:
                return True
            busy = db.execute(
                """SELECT EXISTS(SELECT 1 FROM merge_events WHERE status IN ('queued','running'))
                OR EXISTS(SELECT 1 FROM review_jobs WHERE status IN ('queued','running'))"""
            ).fetchone()[0]
            # 尚无启用模型时，积压事件需要允许首次启用才能继续处理。
            if busy and active:
                raise ValueError("队列运行期间不能更换全局模型配置")
            db.execute("UPDATE model_profiles SET enabled=0 WHERE enabled=1")
            db.execute(
                "UPDATE model_profiles SET enabled=1, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                (profile_id,),
            )
            return True

    def update_model_profile(self, profile_id: int, values: dict[str, str | None]) -> bool:
        """始终保存模型编辑；执行前的快照检查阻止在途任务静默切换配置。"""

        allowed = {
            "name",
            "provider",
            "model",
            "base_url",
            "api_key_ciphertext",
            "price_currency",
            "input_price_per_million",
            "output_price_per_million",
            "reasoning_effort",
        }
        if not values or not values.keys() <= allowed:
            raise ValueError("模型更新字段无效")
        assignments = ", ".join(f"{field}=?" for field in values)
        with self.connection() as db:
            profile = db.execute(
                "SELECT * FROM model_profiles WHERE id=?", (profile_id,)
            ).fetchone()
            if profile is None:
                return False
            changes_review = any(
                field
                not in {"price_currency", "input_price_per_million", "output_price_per_million"}
                and value != profile[field]
                for field, value in values.items()
            )
            db.execute(
                f"UPDATE model_profiles SET {assignments}, version=version+{int(changes_review)}, "
                "updated_at=CURRENT_TIMESTAMP WHERE id=?",
                (*values.values(), profile_id),
            )
            return True

    def delete_model_profile(self, profile_id: int) -> bool:
        """不允许删除正在使用的模型，防止后续任务落回环境默认值。"""

        with self.connection() as db:
            row = db.execute(
                "SELECT enabled FROM model_profiles WHERE id=?", (profile_id,)
            ).fetchone()
            if row is None:
                return False
            if row["enabled"]:
                raise ValueError("请先启用其他模型")
            if db.execute(
                "SELECT 1 FROM project_review_limits WHERE model_profile_id=?", (profile_id,)
            ).fetchone() or db.execute(
                "SELECT 1 FROM agent_project_settings WHERE model_profile_id=?", (profile_id,)
            ).fetchone():
                raise ValueError("模型已关联项目，请先解除关联")
            db.execute("DELETE FROM model_profiles WHERE id=?", (profile_id,))
            return True

    def next_job(self, last_repository_id: int | None = None) -> dict[str, Any] | None:
        """同仓库与其他模型任务互斥、MR 保持顺序，不同仓库优先轮转领取。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                f"""SELECT j.* FROM review_jobs j
                JOIN repositories r ON r.id=j.repository_id
                WHERE j.status='queued' AND r.enabled=1 AND j.superseded=0
                AND (j.source!='premerge' OR EXISTS(SELECT 1 FROM premerge_settings s
                    WHERE s.repository_id=j.repository_id AND s.enabled=1))
                AND j.next_run_at<=CURRENT_TIMESTAMP
                AND NOT EXISTS (SELECT 1 FROM review_recoveries b JOIN review_jobs root
                    ON root.id=b.job_id WHERE root.repository_id=j.repository_id
                    AND b.status='queued' AND j.source='premerge'
                    AND (SELECT next_kind FROM review_recovery_fairness
                    WHERE id=1)='recovery')
                AND j.repository_id NOT IN ({BUSY_MODEL_REPOSITORIES})
                AND NOT EXISTS (
                  SELECT 1 FROM merge_events earlier
                  WHERE earlier.repository_id=j.repository_id AND earlier.id<j.event_id
                  AND earlier.status IN ('queued','running')
                )
                AND NOT EXISTS (
                  SELECT 1 FROM review_jobs earlier_job
                  WHERE earlier_job.repository_id=j.repository_id
                  AND earlier_job.event_id<j.event_id AND earlier_job.superseded=0
                  AND (earlier_job.source!='premerge' OR EXISTS(SELECT 1 FROM premerge_settings s
                    WHERE s.repository_id=earlier_job.repository_id AND s.enabled=1))
                  AND earlier_job.status IN ('queued','running')
                )
                AND NOT EXISTS (
                  SELECT 1 FROM review_jobs previous
                  WHERE previous.event_id=j.event_id AND previous.ordinal<j.ordinal
                  AND previous.status IN ('queued','running')
                ) ORDER BY CASE WHEN j.repository_id>? THEN 0 ELSE 1 END,
                j.repository_id,j.id LIMIT 1""",
                (last_repository_id,),
            ).fetchone()
            if row:
                db.execute(
                    """UPDATE review_jobs SET status='running', attempts=attempts+1,
                    started_at=CURRENT_TIMESTAMP, finished_at=NULL,
                    failure_stage='configuration', error=NULL, reason_code=NULL,
                    scope_json=NULL, attempt_ready_at=next_run_at WHERE id=?""",
                    (row["id"],),
                )
                from ocr_manager.gitlab_gate import mark_gate_running

                mark_gate_running(db, dict(row), int(row["attempts"]) + 1)
            return dict(row) if row else None

    def finish_job(
        self,
        job_id: int,
        status: str,
        result_path: str | None,
        result: dict[str, Any] | None,
        error: str | None,
    ) -> None:
        """保存评审结论，有发现时在同一事务建立飞书投递；已删除任务不再写回。"""

        # 1. 原始 OCR JSON 留在受控工件；事务前只投影页面与通知必需的字段。
        projection = project_review_result(result) if result is not None else None
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            job = db.execute(
                "SELECT id, repository_id, mr_iid, commit_sha, source, superseded, "
                "attempts, retry_start_attempts, "
                "failure_stage, cancel_requested, config_snapshot, changed_files, started_at "
                "FROM review_jobs WHERE id=?",
                (job_id,),
            ).fetchone()
            if job is None:
                # 项目删除会级联移除任务，在途 OCR 完成后无需恢复已删除的业务记录。
                return
            # 2. 取消优先于迟到结果；终态和独立投递、发布任务在同一事务写入。
            if job["cancel_requested"]:
                status, result_path, projection, error = "cancelled", None, None, "用户请求停止评审"
            db.execute(
                "UPDATE review_jobs SET reason_code=? WHERE id=?",
                (reason_code(status, projection, error), job_id),
            )
            db.execute(
                """UPDATE review_jobs SET status=?, result_path=?, result_json=?, error=?,
                finished_at=CURRENT_TIMESTAMP,
                failure_stage=CASE WHEN ? IN ('complete','skipped') THEN NULL
                  ELSE failure_stage END WHERE id=?""",
                (
                    status,
                    result_path,
                    json.dumps(projection, ensure_ascii=False) if projection is not None else None,
                    error,
                    status,
                    job_id,
                ),
            )
            if status != "cancelled" and projection and projection["comments"]:
                db.execute(
                    """INSERT OR IGNORE INTO notification_deliveries(job_id, correlation_id)
                    SELECT id, correlation_id FROM review_jobs WHERE id=?""",
                    (job_id,),
                )
            findings: list[dict[str, Any]] = []
            if status in {"complete", "partial"} and projection:
                comments = projection.get("comments")
                findings = comments if isinstance(comments, list) else []
                capture_findings(db, dict(job), findings)
                pub_setting = db.execute(
                    """SELECT enabled, minimum_severity FROM gitlab_publication_settings
                    WHERE repository_id=(SELECT repository_id FROM review_jobs WHERE id=?)""",
                    (job_id,),
                ).fetchone()
                mr = db.execute("SELECT mr_iid FROM review_jobs WHERE id=?", (job_id,)).fetchone()
                if pub_setting and pub_setting["enabled"] and mr and mr["mr_iid"] > 0:
                    from ocr_manager.gitlab_gate import comment_meets_minimum_severity

                    min_sev = str(pub_setting["minimum_severity"] or "medium")
                    for index, comment in enumerate(findings):
                        if not isinstance(comment, dict) or not comment_meets_minimum_severity(
                            comment, min_sev
                        ):
                            continue
                        db.execute(
                            """INSERT OR IGNORE INTO gitlab_publications
                            (job_id,attempt_number,comment_index) VALUES(?,?,?)""",
                            (job_id, job["attempts"], index),
                        )
            from ocr_manager.gitlab_gate import evaluate_gate_on_finish

            evaluate_gate_on_finish(db, dict(job), int(job["attempts"]), status, findings, error)
            # 3. 保存本次用量与尝试证据，不能用后续重试覆盖本次事实。
            usage = projection.get("usage") if projection else None
            db.execute(
                "UPDATE review_jobs SET usage_json=? WHERE id=?",
                (json.dumps(usage) if usage else None, job_id),
            )
            db.execute(
                """INSERT INTO review_attempts
                (job_id, attempt_number, status, result_path, error, failure_stage,
                 config_snapshot, result_json, changed_files, started_at, correlation_id)
                SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, correlation_id
                FROM review_jobs WHERE id=?""",
                (
                    job_id,
                    job["attempts"],
                    status,
                    result_path,
                    error,
                    job["failure_stage"] if status in {"failed", "partial"} else None,
                    job["config_snapshot"],
                    json.dumps(projection, ensure_ascii=False) if projection is not None else None,
                    job["changed_files"],
                    job["started_at"],
                    job_id,
                ),
            )
            from ocr_manager.agent_review_store import bind_shadow_attempt

            bind_shadow_attempt(db, job_id, int(job["attempts"]))

    def defer_job(
        self,
        job_id: int,
        error: str,
        *,
        delay_seconds: int | None = None,
        result_path: str | None = None,
        result: dict[str, Any] | None = None,
    ) -> None:
        """按快照预算有限退避；保留可信失败结果，取消与项目删除不能触发重试。"""

        # 1. 在事务内重读任务及周期次数，不能仅依赖 Worker 先前领取的状态。
        projection = project_review_result(result) if result is not None else None
        with self.connection() as db:
            job = db.execute(
                "SELECT attempts, retry_start_attempts, failure_stage, cancel_requested, "
                "config_snapshot, changed_files, started_at, correlation_id "
                "FROM review_jobs WHERE id=?",
                (job_id,),
            ).fetchone()
            if job is None:
                return
            attempts = int(job["attempts"])
            cycle_attempt = attempts - int(job["retry_start_attempts"])
            final = cycle_attempt >= attempt_limit(job["config_snapshot"])
            cancelled = bool(job["cancel_requested"])
            if cancelled:
                result_path, projection = None, None
            if projection and isinstance(projection.get("diagnostic"), dict):
                projection["diagnostic"]["retry_scheduled"] = not final
            projected_json = json.dumps(projection, ensure_ascii=False) if projection else None
            delay = (
                min(300, cycle_attempt * cycle_attempt * 20)
                if delay_seconds is None
                else delay_seconds
            )
            db.execute(
                "UPDATE review_jobs SET reason_code=? WHERE id=?",
                (reason_code("cancelled" if cancelled else "failed", projection, error), job_id),
            )
            # 2. 排队决定、失败证据和实际用量同步写回，取消不保留迟到结果。
            db.execute(
                """UPDATE review_jobs SET status=?, error=?,
                next_run_at=datetime('now', printf('+%d seconds', ?)),
                result_path=?,result_json=?,
                finished_at=CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?""",
                (
                    "cancelled" if cancelled else "failed" if final else "queued",
                    "用户请求停止评审" if cancelled else error[:500],
                    delay,
                    result_path,
                    projected_json,
                    final or cancelled,
                    job_id,
                ),
            )
            usage = projection.get("usage") if projection and not cancelled else None
            db.execute(
                "UPDATE review_jobs SET usage_json=? WHERE id=?",
                (json.dumps(usage) if usage else None, job_id),
            )
            db.execute(
                """INSERT INTO review_attempts
                (job_id, attempt_number, status, error, failure_stage,
                 config_snapshot, changed_files, started_at, correlation_id,result_path,result_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    job_id,
                    attempts,
                    "cancelled" if cancelled else "failed",
                    "用户请求停止评审" if cancelled else error[:500],
                    job["failure_stage"],
                    job["config_snapshot"],
                    job["changed_files"],
                    job["started_at"],
                    job["correlation_id"],
                    result_path,
                    projected_json,
                ),
            )
            from ocr_manager.agent_review_store import bind_shadow_attempt

            bind_shadow_attempt(db, job_id, attempts)
            # 3. 最终失败仍可保留可信发现；只有这些发现需要投递。
            if final and not cancelled and projection and projection["comments"]:
                db.execute(
                    """INSERT OR IGNORE INTO notification_deliveries(job_id, correlation_id)
                    SELECT id, correlation_id FROM review_jobs WHERE id=?""",
                    (job_id,),
                )

    def list_jobs(self) -> list[dict[str, Any]]:
        """返回任务列表，避免在列表接口传输完整 OCR 结果。"""

        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute(
                    """SELECT id, repository_id, event_id, mr_iid, commit_sha, base_sha, ordinal,
                correlation_id, status, error, attempts, created_at, finished_at FROM review_jobs
                ORDER BY id DESC LIMIT 200"""
                )
            ]

    def get_job_rule_digest(self, job_id: int) -> str | None:
        """重审只需要原提交的规则摘要，不读取可能很大的 OCR 原始结果。"""

        with self.connection() as db:
            row = db.execute("SELECT rule_digest FROM review_jobs WHERE id=?", (job_id,)).fetchone()
            return str(row["rule_digest"]) if row else None

    def get_job(self, job_id: int) -> dict[str, Any] | None:
        """读取单任务和机器可读结果供管理页展示。"""

        with self.connection() as db:
            # 任务、尝试与累计指标使用同一读快照，避免异步写回造成重复计时。
            db.execute("BEGIN")
            row = db.execute("SELECT * FROM review_jobs WHERE id=?", (job_id,)).fetchone()
            if not row:
                return None
            result = dict(row)
            result["event_links"] = [
                dict(link)
                for link in db.execute(
                    "SELECT e.id,e.source,e.created_at,l.relation,l.evidence_json "
                    "FROM review_event_links l JOIN merge_events e ON e.id=l.event_id "
                    "WHERE l.job_id=? ORDER BY e.id",
                    (job_id,),
                )
            ]
            raw_result = result.pop("result_json")
            if raw_result:
                # 原始工件可能包含模型推理内容，管理 API 只提供页面必需的投影。
                parsed = json.loads(raw_result)
                manifest = parsed.get("manifest")
                comments = parsed.get("comments")
                result["result"] = {
                    "comments": [
                        {
                            key: comment[key]
                            for key in (
                                "path",
                                "content",
                                "start_line",
                                "end_line",
                                "severity",
                                "category",
                            )
                            if key in comment
                        }
                        for comment in comments
                        if isinstance(comment, dict)
                    ]
                    if isinstance(comments, list)
                    else [],
                    "manifest": {
                        "terminal_state": manifest.get("terminal_state"),
                        "coverage": manifest.get("coverage"),
                    }
                    if isinstance(manifest, dict)
                    else None,
                    "preview": parsed.get("preview"),
                    "summary": parsed.get("summary"),
                    "usage": parsed.get("usage"),
                    "diagnostic": parsed.get("diagnostic"),
                    "retry_summary": parsed.get("retry_summary"),
                    "failure_analysis": parsed.get("failure_analysis"),
                }
            else:
                result["result"] = None
            result["attempt_history"] = [
                dict(attempt)
                for attempt in db.execute(
                    "SELECT * FROM review_attempts WHERE job_id=? ORDER BY id DESC", (job_id,)
                )
            ]
            feedback_rows = db.execute(
                "SELECT comment_index, verdict, reason FROM review_feedback WHERE job_id=?",
                (job_id,),
            ).fetchall()
            result["feedback"] = {
                int(feedback["comment_index"]): str(feedback["verdict"])
                for feedback in feedback_rows
            }
            result["feedback_reasons"] = {
                int(feedback["comment_index"]): str(feedback["reason"])
                for feedback in feedback_rows
                if feedback["reason"]
            }
            delivery = db.execute(
                """SELECT id, correlation_id, status, attempts, error, sent_at
                FROM notification_deliveries WHERE job_id=?""",
                (job_id,),
            ).fetchone()
            result["delivery"] = dict(delivery) if delivery else None
            result["publications"] = [
                dict(item)
                for item in db.execute(
                    "SELECT * FROM gitlab_publications WHERE job_id=? ORDER BY comment_index",
                    (job_id,),
                )
            ]
            from ocr_manager.gitlab_gate import read_gate_state

            result["gitlab_gate"] = read_gate_state(db, job_id)
            issues = db.execute(
                """SELECT o.comment_index,o.issue_id,i.status
                FROM review_issue_occurrences o JOIN review_issue_states i ON i.id=o.issue_id
                WHERE o.job_id=? AND o.attempt_number=? AND o.recovery_id IS NULL""",
                (job_id, result["attempts"]),
            ).fetchall()
            result["issue_ids"] = {
                int(row["comment_index"]): int(row["issue_id"]) for row in issues
            }
            result["issue_statuses"] = {
                int(row["comment_index"]): str(row["status"]) for row in issues
            }
            result["stage_timings"] = [
                dict(stage)
                for stage in db.execute(
                    "SELECT * FROM review_stage_timings WHERE job_id=? ORDER BY id", (job_id,)
                )
            ]
            enrich_jobs(db, [result], include_scope_paths=True)
            attach_task_facts(db, [result], detail=True)
            return result

    def retry_job(self, job_id: int, config_hash: str | None = None) -> int | None:
        """同配置保留尝试历史；配置变化则建立新的不可变任务快照。"""

        with artifact_lock(self.path.parent, job_id) as acquired:
            if not acquired:
                return None
            return self._retry_job(job_id, config_hash)

    def _retry_job(self, job_id: int, config_hash: str | None) -> int | None:
        """调用方已持有工件锁，排队转换不会与目录清理交叉执行。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            old = db.execute("SELECT * FROM review_jobs WHERE id=?", (job_id,)).fetchone()
            if (
                old is None
                or old["superseded"]
                or old["status"] not in ("complete", "partial", "failed", "skipped", "cancelled")
            ):
                return None
            if db.execute(
                "SELECT 1 FROM review_recoveries WHERE job_id=? AND status IN ('queued','running')",
                (job_id,),
            ).fetchone():
                return None
            # 独立投递槽可能仍在发送旧结果；重评审不能删除或复用其投递身份。
            if db.execute(
                """SELECT 1 FROM notification_deliveries
                WHERE job_id=? AND status='sending' UNION ALL
                SELECT 1 FROM gitlab_publications
                WHERE job_id=? AND status='sending' LIMIT 1""",
                (job_id, job_id),
            ).fetchone():
                return None
            if config_hash and config_hash != old["config_hash"]:
                allocated = db.execute("INSERT INTO job_identity DEFAULT VALUES").lastrowid
                cursor = db.execute(
                    """INSERT OR IGNORE INTO review_jobs
                    (id, repository_id, event_id, mr_iid, commit_sha, commit_author,
                     base_sha, ordinal, config_hash, rule_digest, correlation_id, target_branch,
                     notification_min_severity,source,context_hint,context_json,mr_state,execution_policy)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(
                      (SELECT minimum_severity FROM project_policies WHERE repository_id=?),
                      'medium'),?,?,?,?,?)""",
                    (
                        allocated,
                        old["repository_id"],
                        old["event_id"],
                        old["mr_iid"],
                        old["commit_sha"],
                        old["commit_author"],
                        old["base_sha"],
                        old["ordinal"],
                        config_hash,
                        old["rule_digest"],
                        old["correlation_id"],
                        old["target_branch"],
                        old["repository_id"],
                        old["source"],
                        old["context_hint"],
                        old["context_json"],
                        old["mr_state"],
                        old["execution_policy"],
                    ),
                )
                if cursor.rowcount:
                    db.execute(
                        "INSERT INTO review_event_links(event_id,job_id,relation) "
                        "VALUES(?,?,'manual_retry')",
                        (old["event_id"], cursor.lastrowid),
                    )
                    if old["source"] == "premerge":
                        from ocr_manager.premerge import premerge_policy

                        db.execute(
                            "UPDATE review_jobs SET execution_policy=? WHERE id=?",
                            (premerge_policy(db, old["repository_id"]), cursor.lastrowid),
                        )
                        db.execute("UPDATE review_jobs SET superseded=1 WHERE id=?", (job_id,))
                        db.execute(
                            "UPDATE merged_review_ranges SET job_id=? WHERE job_id=?",
                            (cursor.lastrowid, job_id),
                        )
                        db.execute(
                            "UPDATE notification_deliveries SET status='failed',"
                            "error='人工重评审已建立新任务' WHERE job_id=? "
                            "AND status='pending'",
                            (job_id,),
                        )
                        from ocr_manager.gitlab_gate import ensure_gate_pending, supersede_gate

                        supersede_gate(db, int(old["repository_id"]), int(old["mr_iid"]))
                        ensure_gate_pending(
                            db,
                            int(cursor.lastrowid or 0),
                            int(old["repository_id"]),
                            int(old["mr_iid"]),
                            str(old["commit_sha"]),
                            attempt_number=0,
                        )
                return cursor.lastrowid if cursor.rowcount else None
            if old["source"] == "premerge":
                from ocr_manager.premerge import premerge_policy

                db.execute(
                    "UPDATE review_jobs SET execution_policy=? WHERE id=?",
                    (premerge_policy(db, old["repository_id"]), job_id),
                )
            cursor = db.execute(
                """UPDATE review_jobs SET status='queued', error=NULL,
                retry_start_attempts=attempts, cancel_requested=0,
                result_json=NULL, result_path=NULL, changed_files=NULL, config_snapshot=NULL,
                usage_json=NULL, started_at=NULL, attempt_ready_at=NULL,
                scope_json=NULL, reason_code=NULL, finished_at=NULL, failure_stage=NULL,
                next_run_at=CURRENT_TIMESTAMP WHERE id=?
                AND status IN ('complete','partial','failed','skipped','cancelled')""",
                (job_id,),
            )
            if cursor.rowcount:
                # 旧投递不得在重审期间发送，新的评审结论完成后再生成通知。
                db.execute("DELETE FROM notification_deliveries WHERE job_id=?", (job_id,))
                db.execute("DELETE FROM review_feedback WHERE job_id=?", (job_id,))
                if old["source"] == "premerge":
                    from ocr_manager.gitlab_gate import ensure_gate_pending

                    ensure_gate_pending(
                        db,
                        job_id,
                        int(old["repository_id"]),
                        int(old["mr_iid"]),
                        str(old["commit_sha"]),
                        attempt_number=int(old["attempts"]),
                    )
            return job_id if cursor.rowcount else None

    def next_delivery(self) -> dict[str, Any] | None:
        """领取待发送通知；评审结果与通知重试相互独立。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            # 旧版本可能给零发现结果排过通知，补审也需要等这类记录退出待发送状态。
            db.execute(f"""UPDATE notification_deliveries AS d
                SET status='skipped', error='本次评审未报告问题，未发送'
                WHERE d.status='pending' AND EXISTS (
                    SELECT 1 FROM review_jobs j WHERE j.id=d.job_id
                    AND NOT {REVIEW_HAS_FINDINGS_SQL}
                )""")
            row = db.execute(
                """SELECT d.*, j.repository_id, j.commit_sha, j.commit_author, j.mr_iid,
                j.status AS review_status, j.attempts AS review_attempt_number,j.source,
                j.result_json, j.error AS review_error, j.notification_min_severity,
                r.name AS repository_name, r.path_with_namespace, j.target_branch,
                r.gitlab_url, r.remote_url
                FROM notification_deliveries d
                JOIN review_jobs j ON j.id=d.job_id
                JOIN repositories r ON r.id=j.repository_id
                WHERE d.status='pending' AND r.enabled=1 AND j.superseded=0
                AND d.next_run_at<=CURRENT_TIMESTAMP
                ORDER BY d.id LIMIT 1"""
            ).fetchone()
            if row:
                db.execute(
                    """UPDATE notification_deliveries
                    SET status='sending', attempts=attempts+1 WHERE id=?""",
                    (row["id"],),
                )
            return dict(row) if row else None

    def finish_delivery(self, delivery_id: int, error: str | None, retryable: bool = True) -> None:
        """暂时失败有限退避，明确拒绝则立即停止自动投递。"""

        with self.connection() as db:
            if error is None:
                db.execute(
                    """UPDATE notification_deliveries SET status='sent', error=NULL,
                    sent_at=CURRENT_TIMESTAMP WHERE id=?""",
                    (delivery_id,),
                )
            else:
                db.execute(
                    """UPDATE notification_deliveries
                    SET status=CASE WHEN ? OR attempts>=5 THEN 'failed' ELSE 'pending' END,
                    error=?,
                    next_run_at=datetime(
                      'now', printf('+%d seconds', min(300, attempts * attempts * 10))
                    )
                    WHERE id=?""",
                    (not retryable, error[:500], delivery_id),
                )

    def retry_delivery(self, job_id: int) -> bool:
        """仅对已结束评审的投递重新发送，避免读到重审中的旧结果。"""

        with artifact_lock(self.path.parent, job_id) as acquired:
            if not acquired:
                return False
            return self._retry_delivery(job_id)

    def _retry_delivery(self, job_id: int) -> bool:
        """重发也受工件锁保护，避免清理时产生新的在途投递。"""

        with self.connection() as db:
            cursor = db.execute(
                f"""UPDATE notification_deliveries SET status='pending', attempts=0,
                error=NULL, next_run_at=CURRENT_TIMESTAMP, sent_at=NULL
                WHERE job_id=? AND status IN ('failed', 'sent')
                AND EXISTS (SELECT 1 FROM review_jobs j WHERE j.id=notification_deliveries.job_id
                  AND j.superseded=0 AND j.status IN ('complete', 'partial', 'failed', 'skipped')
                  AND {REVIEW_HAS_FINDINGS_SQL})""",
                (job_id,),
            )
            return cursor.rowcount == 1

    def recover(self) -> None:
        """独占 Worker 重启后记录中断尝试，并按原有限重试上限恢复。"""

        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("""UPDATE agent_capability_checks SET status='failed',
                result_json='{"message":"Worker 中断，请重新检查"}',
                finished_at=CURRENT_TIMESTAMP WHERE status='running'""")
            db.execute("""UPDATE repository_discoveries SET status='failed',token_ciphertext='',
                error='Worker 中断，请重新获取',finished_at=CURRENT_TIMESTAMP
                WHERE status='running' OR (status='queued'
                AND created_at<datetime('now','-15 minutes'))""")
            # 发送中断可能已在外部成功；不盲目自动重发，保留人工核对与显式通知重试。
            db.execute("""UPDATE review_recovery_deliveries SET status='failed',
                error='发送中断，外部结果未知，请核对后重试' WHERE status='sending'""")
            # 补审可能已产生外部费用；中断只落终态，绝不自动重复模型调用。
            db.execute("""UPDATE review_recoveries SET
                status=CASE WHEN cancel_requested=1 THEN 'cancelled' ELSE 'failed' END,
                error_code='worker_interrupted',finished_at=CURRENT_TIMESTAMP
                WHERE status='running'""")
            # 已记账且已校验的页才可续读；有未确认调用时留终态，禁止自动重复发送。
            db.execute("""UPDATE agent_reviews SET status='queued'
                WHERE status='running' AND cancel_requested=0 AND completed_pages=(
                  SELECT COUNT(*) FROM agent_review_calls c WHERE c.agent_review_id=agent_reviews.id
                ) AND NOT EXISTS (SELECT 1 FROM agent_review_calls c
                    WHERE c.agent_review_id=agent_reviews.id AND c.status='unknown')""")
            db.execute("""UPDATE agent_reviews SET
                status=CASE WHEN cancel_requested=1 THEN 'cancelled' ELSE 'failed' END,
                reason=CASE WHEN cancel_requested=1 THEN 'cancelled' ELSE 'worker_interrupted' END,
                finished_at=CURRENT_TIMESTAMP WHERE status='running'""")
            # 合并前结果仅在当前版本有效；重启不恢复旧版本，当前运行任务有限重试。
            premerge_running = db.execute("""SELECT id,attempts,execution_policy
                FROM premerge_reviews WHERE status='running'""").fetchall()
            for review in premerge_running:
                final = review["attempts"] >= attempt_limit(review["execution_policy"])
                db.execute(
                    """UPDATE premerge_reviews SET status=?,
                    finished_at=CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END,
                    error='Worker 中断，合并前结果未确认',next_run_at=CURRENT_TIMESTAMP
                    WHERE id=?""",
                    ("failed" if final else "queued", final, review["id"]),
                )
            db.execute("UPDATE gitlab_publications SET status='pending' WHERE status='sending'")
            db.execute(
                "UPDATE gitlab_gate_states SET sync_status='pending' WHERE sync_status='sending'"
            )
            db.execute(
                "UPDATE gitlab_gate_states SET summary_sync_status='pending' "
                "WHERE summary_sync_status='sending'"
            )
            db.execute("""UPDATE mr_backfills SET status='queued' WHERE status='running'""")
            db.execute(
                """UPDATE rule_previews SET status='failed',
                error='Worker 中断，预览结果未确认', finished_at=CURRENT_TIMESTAMP
                WHERE status='running'"""
            )
            # 飞书测试消息可能已被接收，重启后只标失败，不自动补发。
            db.execute(
                """UPDATE connection_checks SET status='failed',
                error='Worker 中断，测试结果未确认', finished_at=CURRENT_TIMESTAMP
                WHERE status='running'"""
            )
            db.execute(
                """UPDATE merge_events SET
                status=CASE WHEN attempts>=3 THEN 'needs_attention' ELSE 'queued' END,
                error='Worker 中断，事件处理未确认', next_run_at=CURRENT_TIMESTAMP
                WHERE status='running'"""
            )
            running = db.execute(
                """SELECT id, attempts, retry_start_attempts, correlation_id,config_snapshot,
                failure_stage,changed_files,started_at
                FROM review_jobs WHERE status='running' AND cancel_requested=0"""
            ).fetchall()
            cancelled = db.execute("""SELECT * FROM review_jobs
                WHERE status='running' AND cancel_requested=1""").fetchall()
            for job in cancelled:
                db.execute(
                    "UPDATE review_jobs SET reason_code='cancelled' WHERE id=?", (job["id"],)
                )
                db.execute(
                    """INSERT OR IGNORE INTO review_attempts
                    (job_id,attempt_number,status,error,started_at,config_snapshot,failure_stage,
                     correlation_id,changed_files)
                    VALUES(?,?,'cancelled','用户请求停止评审',?,?,?,?,?)""",
                    (
                        job["id"],
                        job["attempts"],
                        job["started_at"],
                        job["config_snapshot"],
                        job["failure_stage"],
                        job["correlation_id"],
                        job["changed_files"],
                    ),
                )
                db.execute(
                    """UPDATE review_attempts SET reason_code='interrupted_cancelled'
                    WHERE job_id=? AND attempt_number=?""",
                    (job["id"], job["attempts"]),
                )
            db.execute("""UPDATE review_jobs SET status='cancelled',
                       error='用户请求停止评审', finished_at=CURRENT_TIMESTAMP
                       WHERE status='running' AND cancel_requested=1""")
            for job in running:
                final = job["attempts"] - job["retry_start_attempts"] >= attempt_limit(
                    job["config_snapshot"]
                )
                db.execute(
                    "UPDATE review_jobs SET reason_code='interrupted' WHERE id=?", (job["id"],)
                )
                db.execute(
                    """INSERT OR IGNORE INTO review_attempts
                    (job_id, attempt_number, status, error, correlation_id,
                     config_snapshot,failure_stage,changed_files,started_at)
                    VALUES (?, ?, 'failed', 'Worker 中断，评审结果未确认', ?,?,?,?,?)""",
                    (
                        job["id"],
                        job["attempts"],
                        job["correlation_id"],
                        job["config_snapshot"],
                        job["failure_stage"],
                        job["changed_files"],
                        job["started_at"],
                    ),
                )
                db.execute(
                    """UPDATE review_jobs SET status=?, error='Worker 中断，评审结果未确认',
                    next_run_at=CURRENT_TIMESTAMP,
                    finished_at=CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END
                    WHERE id=?""",
                    ("failed" if final else "queued", final, job["id"]),
                )
                if not final:
                    db.execute(
                        """UPDATE review_attempts SET retry_ready_at=CURRENT_TIMESTAMP
                        WHERE job_id=? AND attempt_number=?""",
                        (job["id"], job["attempts"]),
                    )
            # 响应丢失时飞书可能已收消息；有限重试并在卡片中保留任务 ID 供识别。
            db.execute(
                """UPDATE notification_deliveries SET
                status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'pending' END,
                error='Worker 中断，飞书响应未确认', next_run_at=CURRENT_TIMESTAMP
                WHERE status='sending'"""
            )
