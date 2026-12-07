"""管理路线 B 多 Worker 的节点登记、任务租约、过期回收、并发领取与代次栅栏。"""

from __future__ import annotations

import os
import socket
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Literal

import psycopg
from psycopg.rows import dict_row

from ocr_manager.postgres_store import PostgresStore
from ocr_manager.review_failures import attempt_limit

TaskKind = Literal[
    "event",
    "review",
    "review_recovery",
    "agent_review",
    "notification",
    "recovery_notification",
]
LaneName = Literal["ingress", "model", "agent_shadow", "delivery"]
AuditAction = Literal[
    "requeue_after_lease_expiry",
    "finalize_uncertain_external",
    "stale_write_rejected",
    "stale_artifact_rejected",
    "stale_renew_rejected",
]

UTC_NOW_TEXT = "to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')"
EVENT_REPO_LOCK_NS = 59201
BUSY_MODEL_REPOS_SQL = """
    SELECT repository_id FROM task_leases
    WHERE lane = 'model' AND state = 'active' AND repository_id IS NOT NULL
    UNION SELECT repository_id FROM review_jobs WHERE status = 'running'
    UNION SELECT repository_id FROM premerge_reviews WHERE status = 'running'
    UNION SELECT j.repository_id FROM review_recoveries b
          JOIN review_jobs j ON j.id = b.job_id WHERE b.status = 'running'
    UNION SELECT repository_id FROM connection_checks
          WHERE kind = 'model' AND status = 'running' AND repository_id IS NOT NULL
"""
BUSY_SHADOW_REPOS_SQL = """
    SELECT repository_id FROM task_leases
    WHERE lane = 'agent_shadow' AND state = 'active' AND repository_id IS NOT NULL
    UNION SELECT j.repository_id FROM agent_reviews a
          JOIN review_jobs j ON j.id = a.job_id WHERE a.status = 'running'
"""


class StaleLeaseError(RuntimeError):
    """当前 Worker 的任务租约已过期或已被更高代次接管，拒绝继续续租或写回。"""


@dataclass(frozen=True)
class ClaimedLease:
    """原子领取结果，包含任务类型、业务主键、所属通道、单调递增代次及任务快照。"""

    task_kind: TaskKind
    task_id: int
    lane: LaneName
    repository_id: int | None
    generation: int
    payload: dict[str, Any]


def default_worker_id() -> str:
    """未显式指定 OCR_APP_WORKER_ID 时生成稳定可读的唯一节点标识。"""

    host = "".join(ch if ch.isalnum() or ch in "._-" else "-" for ch in socket.gethostname())[:32]
    return f"{host or 'worker'}-{uuid.uuid4().hex[:12]}"


class MultiWorkerLeaseStore:
    """基于 PostgreSQL v60 行锁与部分唯一索引的多 Worker 协调仓储。

    不持有全局单协调器会话锁，也不使用全局单写咨询锁；所有领取与回收均在短事务内提交。
    """

    def __init__(
        self,
        store: PostgresStore,
        worker_id: str | None = None,
        *,
        host_label: str | None = None,
        lease_seconds: float = 30.0,
    ) -> None:
        store.require_multi_worker_schema()
        self.store = store
        self.worker_id = worker_id or default_worker_id()
        self.host_label = host_label or socket.gethostname() or "unknown"
        self.lease_seconds = float(lease_seconds)

    @contextmanager
    def _dict_cursor(
        self, db: psycopg.Connection[tuple[Any, ...]]
    ) -> Iterator[psycopg.Cursor[dict[str, Any]]]:
        with db.cursor(row_factory=dict_row) as cursor:
            yield cursor

    def record_audit(
        self,
        *,
        task_kind: TaskKind,
        task_id: int,
        previous_owner: str,
        previous_generation: int,
        new_owner: str | None,
        new_generation: int | None,
        action: AuditAction,
        detail: str,
    ) -> None:
        """在独立短事务中落盘拦截审计，确保不随被回滚的业务写回事务一同丢失。"""

        with self.store.raw_connection() as db, db.transaction():
            db.execute(
                """
                INSERT INTO task_takeover_audit
                    (task_kind, task_id, previous_owner, previous_generation,
                     new_owner, new_generation, action, detail)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    task_kind,
                    task_id,
                    previous_owner,
                    previous_generation,
                    new_owner,
                    new_generation,
                    action,
                    detail,
                ),
            )

    def register_worker(self) -> None:
        """登记当前 Worker 节点并建立节点租约；允许多个不同节点同时在线。"""

        with self.store.raw_connection() as db, db.transaction():
            db.execute(
                """
                INSERT INTO worker_nodes
                    (worker_id, host_label, pid, status, heartbeat_at, lease_expires_at)
                VALUES (%s, %s, %s, 'active', statement_timestamp(),
                        statement_timestamp() + make_interval(secs => %s))
                ON CONFLICT (worker_id) DO UPDATE SET
                    host_label = EXCLUDED.host_label,
                    pid = EXCLUDED.pid,
                    status = 'active',
                    heartbeat_at = statement_timestamp(),
                    lease_expires_at = statement_timestamp() + make_interval(secs => %s)
                """,
                (
                    self.worker_id,
                    self.host_label,
                    os.getpid(),
                    self.lease_seconds,
                    self.lease_seconds,
                ),
            )

    def heartbeat_worker(self) -> None:
        """刷新本节点存活租约，供健康检查与运维监控识别活跃节点。"""

        with self.store.raw_connection() as db, db.transaction():
            db.execute(
                """
                UPDATE worker_nodes
                SET heartbeat_at = statement_timestamp(),
                    lease_expires_at = statement_timestamp() + make_interval(secs => %s)
                WHERE worker_id = %s AND status = 'active'
                """,
                (self.lease_seconds, self.worker_id),
            )

    def stop_worker(self) -> None:
        """优雅关闭时标记本节点停止；未确认的在途租约留待过期回收处理。"""

        with self.store.raw_connection() as db, db.transaction():
            db.execute(
                """
                UPDATE worker_nodes
                SET status = 'stopped', heartbeat_at = statement_timestamp()
                WHERE worker_id = %s
                """,
                (self.worker_id,),
            )

    def renew_lease(
        self,
        task_kind: TaskKind,
        task_id: int,
        generation: int,
        lease_seconds: float | None = None,
    ) -> None:
        """按执行人与代次续租；失效时先落独立审计再抛出 StaleLeaseError。"""

        ttl = self.lease_seconds if lease_seconds is None else float(lease_seconds)
        current: dict[str, Any] | None = None
        with self.store.raw_connection() as db, db.transaction(), self._dict_cursor(db) as cur:
            row = cur.execute(
                """
                UPDATE task_leases
                SET heartbeat_at = statement_timestamp(),
                    lease_expires_at = statement_timestamp() + make_interval(secs => %s)
                WHERE task_kind = %s AND task_id = %s
                  AND owner_worker_id = %s AND generation = %s AND state = 'active'
                RETURNING generation
                """,
                (ttl, task_kind, task_id, self.worker_id, generation),
            ).fetchone()
            if row is not None:
                return
            current = cur.execute(
                "SELECT owner_worker_id, generation FROM task_leases "
                "WHERE task_kind = %s AND task_id = %s",
                (task_kind, task_id),
            ).fetchone()
        self.record_audit(
            task_kind=task_kind,
            task_id=task_id,
            previous_owner=self.worker_id,
            previous_generation=generation,
            new_owner=str(current["owner_worker_id"]) if current else None,
            new_generation=int(current["generation"]) if current else None,
            action="stale_renew_rejected",
            detail="续租时租约已失效或已被其他 Worker 接管",
        )
        raise StaleLeaseError(f"续租被拒绝：{task_kind}#{task_id} gen={generation}")

    def _upsert_active_lease(
        self,
        cur: psycopg.Cursor[dict[str, Any]],
        *,
        task_kind: TaskKind,
        task_id: int,
        lane: LaneName,
        repository_id: int | None,
        lease_seconds: float | None = None,
    ) -> int:
        ttl = self.lease_seconds if lease_seconds is None else float(lease_seconds)
        row = cur.execute(
            """
            INSERT INTO task_leases
                (task_kind, task_id, lane, repository_id, owner_worker_id, generation,
                 state, claimed_at, heartbeat_at, lease_expires_at, completed_at)
            VALUES (%s, %s, %s, %s, %s, 1, 'active', statement_timestamp(),
                    statement_timestamp(), statement_timestamp() + make_interval(secs => %s), NULL)
            ON CONFLICT (task_kind, task_id) DO UPDATE SET
                lane = EXCLUDED.lane,
                repository_id = EXCLUDED.repository_id,
                owner_worker_id = EXCLUDED.owner_worker_id,
                generation = task_leases.generation + 1,
                state = 'active',
                claimed_at = statement_timestamp(),
                heartbeat_at = statement_timestamp(),
                lease_expires_at = statement_timestamp() + make_interval(secs => %s),
                completed_at = NULL
            WHERE task_leases.state <> 'active'
            RETURNING generation
            """,
            (task_kind, task_id, lane, repository_id, self.worker_id, ttl, ttl),
        ).fetchone()
        if row is None:
            raise RuntimeError(f"无法为 {task_kind}#{task_id} 建立活动租约")
        return int(row["generation"])

    @contextmanager
    def fenced_transaction(
        self,
        task_kind: TaskKind,
        task_id: int,
        generation: int,
        *,
        audit_action: AuditAction = "stale_write_rejected",
        detail: str = "过期代次尝试写回业务结果被代次栅栏拒绝",
    ) -> Iterator[psycopg.Cursor[dict[str, Any]]]:
        """锁定并校验租约所有权与代次后执行业务写回；校验失败回滚业务并落独立审计。"""

        stale_snapshot: dict[str, Any] | None = None
        rejected = False
        with self.store.raw_connection() as db, db.transaction(), self._dict_cursor(db) as cur:
            current = cur.execute(
                """
                SELECT owner_worker_id, generation, state
                FROM task_leases
                WHERE task_kind = %s AND task_id = %s
                FOR UPDATE
                """,
                (task_kind, task_id),
            ).fetchone()
            if (
                current is None
                or current["state"] != "active"
                or current["owner_worker_id"] != self.worker_id
                or int(current["generation"]) != generation
            ):
                stale_snapshot = current
                rejected = True
            else:
                yield cur
        if rejected:
            self.record_audit(
                task_kind=task_kind,
                task_id=task_id,
                previous_owner=self.worker_id,
                previous_generation=generation,
                new_owner=str(stale_snapshot["owner_worker_id"]) if stale_snapshot else None,
                new_generation=int(stale_snapshot["generation"]) if stale_snapshot else None,
                action=audit_action,
                detail=detail,
            )
            raise StaleLeaseError(
                f"写回被代次栅栏拒绝：{task_kind}#{task_id} gen={generation}"
            )

    def complete_lease(
        self,
        cur: psycopg.Cursor[dict[str, Any]],
        task_kind: TaskKind,
        task_id: int,
        generation: int,
    ) -> None:
        """在调用方已持有的代次栅栏事务内将租约推进至 completed。"""

        cur.execute(
            """
            UPDATE task_leases
            SET state = 'completed', completed_at = statement_timestamp(),
                heartbeat_at = statement_timestamp()
            WHERE task_kind = %s AND task_id = %s
              AND owner_worker_id = %s AND generation = %s AND state = 'active'
            """,
            (task_kind, task_id, self.worker_id, generation),
        )

    def reclaim_expired_leases(self) -> list[dict[str, Any]]:
        """原子回收已过期活动租约；未过期租约绝不提前抢占，付费外部调用绝不自动重放。"""

        reclaimed: list[dict[str, Any]] = []
        with self.store.raw_connection() as db, db.transaction(), self._dict_cursor(db) as cur:
            expired_rows = cur.execute(
                """
                SELECT task_kind, task_id, lane, repository_id, owner_worker_id, generation
                FROM task_leases
                WHERE state = 'active' AND lease_expires_at <= statement_timestamp()
                ORDER BY lease_expires_at, task_kind, task_id
                FOR UPDATE SKIP LOCKED
                """
            ).fetchall()
            for lease in expired_rows:
                kind: TaskKind = lease["task_kind"]
                task_id = int(lease["task_id"])
                prev_owner = str(lease["owner_worker_id"])
                prev_gen = int(lease["generation"])
                action, detail = self._reclaim_one(cur, kind, task_id)
                cur.execute(
                    """
                    UPDATE task_leases
                    SET state = 'expired', heartbeat_at = statement_timestamp()
                    WHERE task_kind = %s AND task_id = %s
                      AND generation = %s AND state = 'active'
                    """,
                    (kind, task_id, prev_gen),
                )
                cur.execute(
                    """
                    INSERT INTO task_takeover_audit
                        (task_kind, task_id, previous_owner, previous_generation,
                         new_owner, new_generation, action, detail)
                    VALUES (%s, %s, %s, %s, %s, NULL, %s, %s)
                    """,
                    (kind, task_id, prev_owner, prev_gen, self.worker_id, action, detail),
                )
                reclaimed.append(
                    {
                        "task_kind": kind,
                        "task_id": task_id,
                        "previous_owner": prev_owner,
                        "previous_generation": prev_gen,
                        "reclaimed_by": self.worker_id,
                        "action": action,
                    }
                )
        return reclaimed

    def _reclaim_one(
        self, cur: psycopg.Cursor[dict[str, Any]], kind: TaskKind, task_id: int
    ) -> tuple[AuditAction, str]:
        """按业务类型执行过期租约恢复规则，确保与单协调器恢复语义一致。"""

        # 1. 可有限重试的常规队列任务：事件、初审评审、初审通知。
        if kind == "event":
            row = cur.execute(
                "SELECT id, attempts, status FROM merge_events WHERE id = %s FOR UPDATE",
                (task_id,),
            ).fetchone()
            if row and row["status"] == "running":
                cur.execute(
                    f"""
                    UPDATE merge_events
                    SET status = CASE WHEN attempts >= 3 THEN 'needs_attention' ELSE 'queued' END,
                        error = 'Worker 租约过期，事件处理未确认',
                        next_run_at = {UTC_NOW_TEXT}
                    WHERE id = %s AND status = 'running'
                    """,
                    (task_id,),
                )
                return (
                    "requeue_after_lease_expiry",
                    f"事件租约过期回收（attempts={row['attempts']}）",
                )
            return "requeue_after_lease_expiry", "事件已非 running，仅清理过期租约"

        if kind == "review":
            job = cur.execute(
                """
                SELECT id, attempts, retry_start_attempts, correlation_id, config_snapshot,
                       failure_stage, changed_files, started_at, status, cancel_requested
                FROM review_jobs WHERE id = %s FOR UPDATE
                """,
                (task_id,),
            ).fetchone()
            if not job or job["status"] != "running":
                return "requeue_after_lease_expiry", "评审已非 running，仅清理过期租约"
            if job["cancel_requested"]:
                cur.execute(
                    """
                    INSERT INTO review_attempts
                        (job_id, attempt_number, status, error, started_at, config_snapshot,
                         failure_stage, correlation_id, changed_files, reason_code)
                    VALUES (%s, %s, 'cancelled', '用户请求停止评审', %s, %s, %s, %s, %s,
                            'interrupted_cancelled')
                    ON CONFLICT (job_id, attempt_number) DO NOTHING
                    """,
                    (
                        task_id, job["attempts"], job["started_at"], job["config_snapshot"],
                        job["failure_stage"], job["correlation_id"], job["changed_files"],
                    ),
                )
                cur.execute(
                    f"""
                    UPDATE review_jobs
                    SET status = 'cancelled', reason_code = 'cancelled',
                        error = '用户请求停止评审', finished_at = {UTC_NOW_TEXT}
                    WHERE id = %s AND status = 'running'
                    """,
                    (task_id,),
                )
                return "requeue_after_lease_expiry", "评审租约过期时检测到取消请求"
            final = (
                int(job["attempts"]) - int(job["retry_start_attempts"])
                >= attempt_limit(job["config_snapshot"])
            )
            cur.execute(
                "UPDATE review_jobs SET reason_code = 'interrupted' WHERE id = %s",
                (task_id,),
            )
            cur.execute(
                f"""
                INSERT INTO review_attempts
                    (job_id, attempt_number, status, error, correlation_id, config_snapshot,
                     failure_stage, changed_files, started_at, reason_code, retry_ready_at)
                VALUES (%s, %s, 'failed', 'Worker 租约过期，评审结果未确认', %s, %s, %s, %s, %s,
                        'interrupted', CASE WHEN %s THEN NULL ELSE {UTC_NOW_TEXT} END)
                ON CONFLICT (job_id, attempt_number) DO NOTHING
                """,
                (
                    task_id, job["attempts"], job["correlation_id"], job["config_snapshot"],
                    job["failure_stage"], job["changed_files"], job["started_at"], final,
                ),
            )
            cur.execute(
                f"""
                UPDATE review_jobs
                SET status = %s,
                    error = 'Worker 租约过期，评审结果未确认',
                    next_run_at = {UTC_NOW_TEXT},
                    finished_at = CASE WHEN %s THEN {UTC_NOW_TEXT} ELSE NULL END
                WHERE id = %s AND status = 'running'
                """,
                ("failed" if final else "queued", final, task_id),
            )
            return (
                "requeue_after_lease_expiry",
                f"评审租约过期回收（attempt={job['attempts']}, final={final}）",
            )

        if kind == "notification":
            row = cur.execute(
                "SELECT id, attempts, status FROM notification_deliveries WHERE id = %s FOR UPDATE",
                (task_id,),
            ).fetchone()
            if row and row["status"] == "sending":
                cur.execute(
                    f"""
                    UPDATE notification_deliveries
                    SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
                        error = 'Worker 租约过期，飞书响应未确认',
                        next_run_at = {UTC_NOW_TEXT}
                    WHERE id = %s AND status = 'sending'
                    """,
                    (task_id,),
                )
                return (
                    "requeue_after_lease_expiry",
                    f"初审通知租约过期回收（attempts={row['attempts']}）",
                )
            return "requeue_after_lease_expiry", "初审通知已非 sending，仅清理过期租约"

        # 2. 付费模型调用或不可盲目重发的补充通知：绝不自动重放，落终态待人工核对。
        if kind == "review_recovery":
            cur.execute(
                f"""
                UPDATE review_recoveries
                SET status = CASE WHEN cancel_requested = 1 THEN 'cancelled' ELSE 'failed' END,
                    error_code = 'worker_interrupted',
                    finished_at = {UTC_NOW_TEXT}
                WHERE id = %s AND status = 'running'
                """,
                (task_id,),
            )
            return (
                "finalize_uncertain_external",
                "付费补审租约过期，禁止自动重跑，落终态等待人工核对",
            )

        if kind == "agent_review":
            cur.execute(
                f"""
                UPDATE agent_reviews
                SET status = CASE WHEN cancel_requested = 1 THEN 'cancelled' ELSE 'failed' END,
                    reason = CASE WHEN cancel_requested = 1
                        THEN 'cancelled' ELSE 'worker_interrupted' END,
                    finished_at = {UTC_NOW_TEXT}
                WHERE id = %s AND status = 'running'
                """,
                (task_id,),
            )
            return "finalize_uncertain_external", "Agent 租约过期且外部调用状态未知，禁止自动重放"

        cur.execute(
            """
            UPDATE review_recovery_deliveries
            SET status = 'failed',
                error = '发送中断，外部结果未知，请核对后重试'
            WHERE id = %s AND status = 'sending'
            """,
            (task_id,),
        )
        return "finalize_uncertain_external", "补充通知租约过期，外部回执未知，禁止自动重发"

    def claim_event(
        self, last_repository_id: int = 0, *, lease_seconds: float | None = None
    ) -> ClaimedLease | None:
        """按仓库串行 FIFO 与 SKIP LOCKED 领取合并事件，多仓库允许跨 Worker 并行展开。"""

        with self.store.raw_connection() as db, db.transaction(), self._dict_cursor(db) as cur:
            candidates = cur.execute(
                f"""
                SELECT e.id, e.repository_id
                FROM merge_events e
                JOIN repositories r ON r.id = e.repository_id
                WHERE e.status = 'queued' AND r.enabled = 1
                  AND e.next_run_at <= {UTC_NOW_TEXT}
                  AND NOT EXISTS (
                      SELECT 1 FROM task_leases l
                      WHERE l.task_kind = 'event' AND l.state = 'active'
                        AND l.repository_id = e.repository_id
                  )
                  AND NOT EXISTS (
                      SELECT 1 FROM merge_events earlier
                      WHERE earlier.repository_id = e.repository_id
                        AND earlier.id < e.id
                        AND earlier.status IN ('queued', 'running')
                  )
                ORDER BY CASE WHEN e.repository_id > %s THEN 0 ELSE 1 END,
                         e.repository_id, e.id
                LIMIT 10
                """,
                (last_repository_id,),
            ).fetchall()
            for candidate in candidates:
                repo_id = int(candidate["repository_id"])
                lock_row = cur.execute(
                    "SELECT pg_try_advisory_xact_lock(%s, %s) AS locked",
                    (EVENT_REPO_LOCK_NS, repo_id),
                ).fetchone()
                if not lock_row or not lock_row["locked"]:
                    continue
                row = cur.execute(
                    f"""
                    SELECT e.*
                    FROM merge_events e
                    WHERE e.id = %s AND e.status = 'queued'
                      AND e.next_run_at <= {UTC_NOW_TEXT}
                      AND NOT EXISTS (
                          SELECT 1 FROM task_leases l
                          WHERE l.task_kind = 'event' AND l.state = 'active'
                            AND l.repository_id = e.repository_id
                      )
                      AND NOT EXISTS (
                          SELECT 1 FROM merge_events earlier
                          WHERE earlier.repository_id = e.repository_id
                            AND earlier.id < e.id
                            AND earlier.status IN ('queued', 'running')
                      )
                    FOR UPDATE OF e SKIP LOCKED
                    """,
                    (candidate["id"],),
                ).fetchone()
                if row is None:
                    continue
                updated = cur.execute(
                    "UPDATE merge_events SET status = 'running', attempts = attempts + 1 "
                    "WHERE id = %s RETURNING *",
                    (row["id"],),
                ).fetchone()
                assert updated is not None
                gen = self._upsert_active_lease(
                    cur,
                    task_kind="event",
                    task_id=int(updated["id"]),
                    lane="ingress",
                    repository_id=repo_id,
                    lease_seconds=lease_seconds,
                )
                return ClaimedLease(
                    "event", int(updated["id"]), "ingress", repo_id, gen, dict(updated)
                )
        return None

    def claim_model_task(
        self,
        last_repository_id: int = 0,
        *,
        allowed_kinds: tuple[Literal["review", "review_recovery", "agent_review"], ...] = (
            "review",
            "review_recovery",
            "agent_review",
        ),
        lease_seconds: float | None = None,
    ) -> ClaimedLease | None:
        """短事务锁定全局配额行，原子核验并发上限、同仓库跨类型互斥及同仓库 FIFO。"""

        with self.store.raw_connection() as db, db.transaction(), self._dict_cursor(db) as cur:
            # 1. 行锁锁定全局配额配置，确保多 Worker 总活跃模型任务绝不超过设定上限。
            cfg = cur.execute(
                "SELECT model_task_concurrency FROM worker_scheduler_settings "
                "WHERE id = 1 FOR UPDATE"
            ).fetchone()
            assert cfg is not None
            limit = int(cfg["model_task_concurrency"])
            count_row = cur.execute(
                "SELECT count(*) AS cnt FROM task_leases WHERE lane = 'model' AND state = 'active'"
            ).fetchone()
            assert count_row is not None
            if int(count_row["cnt"]) >= limit:
                return None

            # 2. 按轮转顺序尝试领取初审、补审或 Agent，受同仓库互斥与部分唯一索引双重保护。
            for kind in allowed_kinds:
                if kind == "review":
                    claimed = self._claim_review(cur, last_repository_id, lease_seconds)
                elif kind == "review_recovery":
                    claimed = self._claim_recovery(cur, last_repository_id, lease_seconds)
                else:
                    claimed = self._claim_agent_review(cur, lease_seconds)
                if claimed is not None:
                    return claimed
        return None

    def _claim_review(
        self,
        cur: psycopg.Cursor[dict[str, Any]],
        last_repository_id: int,
        lease_seconds: float | None,
    ) -> ClaimedLease | None:
        row = cur.execute(
            f"""
            SELECT j.*
            FROM review_jobs j
            JOIN repositories r ON r.id = j.repository_id
            WHERE j.status = 'queued' AND r.enabled = 1 AND j.superseded = 0
              AND (j.source != 'premerge' OR EXISTS (
                  SELECT 1 FROM premerge_settings s
                  WHERE s.repository_id = j.repository_id AND s.enabled = 1
              ))
              AND j.next_run_at <= {UTC_NOW_TEXT}
              AND j.repository_id NOT IN ({BUSY_MODEL_REPOS_SQL})
              AND NOT EXISTS (
                  SELECT 1 FROM merge_events earlier
                  WHERE earlier.repository_id = j.repository_id
                    AND earlier.id < j.event_id
                    AND earlier.status IN ('queued', 'running')
              )
              AND NOT EXISTS (
                  SELECT 1 FROM review_jobs earlier_job
                  WHERE earlier_job.repository_id = j.repository_id
                    AND earlier_job.event_id < j.event_id
                    AND earlier_job.superseded = 0
                    AND earlier_job.status IN ('queued', 'running')
              )
              AND NOT EXISTS (
                  SELECT 1 FROM review_jobs previous
                  WHERE previous.event_id = j.event_id
                    AND previous.ordinal < j.ordinal
                    AND previous.status IN ('queued', 'running')
              )
            ORDER BY CASE WHEN j.repository_id > %s THEN 0 ELSE 1 END,
                     j.repository_id, j.id
            FOR UPDATE OF j SKIP LOCKED
            LIMIT 1
            """,
            (last_repository_id,),
        ).fetchone()
        if row is None:
            return None
        updated = cur.execute(
            f"""
            UPDATE review_jobs
            SET status = 'running', attempts = attempts + 1,
                started_at = {UTC_NOW_TEXT}, finished_at = NULL,
                failure_stage = 'configuration', error = NULL, reason_code = NULL,
                scope_json = NULL, attempt_ready_at = next_run_at
            WHERE id = %s RETURNING *
            """,
            (row["id"],),
        ).fetchone()
        assert updated is not None
        from ocr_manager.gitlab_gate import mark_gate_running_pg

        mark_gate_running_pg(cur, dict(updated), int(updated["attempts"]))
        repo_id = int(updated["repository_id"])
        gen = self._upsert_active_lease(
            cur,
            task_kind="review",
            task_id=int(updated["id"]),
            lane="model",
            repository_id=repo_id,
            lease_seconds=lease_seconds,
        )
        return ClaimedLease("review", int(updated["id"]), "model", repo_id, gen, dict(updated))

    def _claim_recovery(
        self,
        cur: psycopg.Cursor[dict[str, Any]],
        last_repository_id: int,
        lease_seconds: float | None,
    ) -> ClaimedLease | None:
        row = cur.execute(
            f"""
            SELECT b.*, j.repository_id
            FROM review_recoveries b
            JOIN review_jobs j ON j.id = b.job_id
            JOIN repositories r ON r.id = j.repository_id
            WHERE b.status = 'queued' AND r.enabled = 1
              AND j.repository_id NOT IN ({BUSY_MODEL_REPOS_SQL})
            ORDER BY CASE WHEN j.repository_id > %s THEN 0 ELSE 1 END,
                     j.repository_id, b.id
            FOR UPDATE OF b SKIP LOCKED
            LIMIT 1
            """,
            (last_repository_id,),
        ).fetchone()
        if row is None:
            return None
        updated = cur.execute(
            f"""
            UPDATE review_recoveries
            SET status = 'running', execution_token = %s, started_at = {UTC_NOW_TEXT}
            WHERE id = %s RETURNING *
            """,
            (uuid.uuid4().hex, row["id"]),
        ).fetchone()
        assert updated is not None
        repo_id = int(row["repository_id"])
        payload = {**dict(updated), "repository_id": repo_id}
        gen = self._upsert_active_lease(
            cur,
            task_kind="review_recovery",
            task_id=int(updated["id"]),
            lane="model",
            repository_id=repo_id,
            lease_seconds=lease_seconds,
        )
        return ClaimedLease("review_recovery", int(updated["id"]), "model", repo_id, gen, payload)

    def claim_shadow_task(
        self,
        last_repository_id: int = 0,
        *,
        lease_seconds: float | None = None,
    ) -> ClaimedLease | None:
        """在独立 agent_shadow 通道按影子并发上限领取 Agent 任务，与正式 OCR 物理并发。"""

        with self.store.raw_connection() as db, db.transaction(), self._dict_cursor(db) as cur:
            settings_row = cur.execute(
                "SELECT shadow_concurrency FROM agent_shadow_settings WHERE id = 1 FOR UPDATE"
            ).fetchone()
            limit = int(settings_row["shadow_concurrency"]) if settings_row else 2
            active_row = cur.execute(
                "SELECT count(*) AS cnt FROM task_leases "
                "WHERE lane = 'agent_shadow' AND state = 'active'"
            ).fetchone()
            if int(active_row["cnt"] if active_row else 0) >= limit:
                return None
            return self._claim_agent_review(cur, lease_seconds, last_repository_id)

    def _claim_agent_review(
        self,
        cur: psycopg.Cursor[dict[str, Any]],
        lease_seconds: float | None,
        last_repository_id: int = 0,
    ) -> ClaimedLease | None:
        row = cur.execute(
            f"""
            SELECT a.*, j.repository_id
            FROM agent_reviews a
            JOIN review_jobs j ON j.id = a.job_id
            JOIN repositories r ON r.id = j.repository_id
            WHERE a.status = 'queued' AND r.enabled = 1
              AND j.repository_id NOT IN ({BUSY_SHADOW_REPOS_SQL})
            ORDER BY CASE WHEN j.repository_id > %s THEN 0 ELSE 1 END,
                     j.repository_id, a.id
            FOR UPDATE OF a SKIP LOCKED
            LIMIT 1
            """,
            (last_repository_id,),
        ).fetchone()
        if row is None:
            return None
        updated = cur.execute(
            """
            UPDATE agent_reviews
            SET status = 'running', started_at = COALESCE(started_at, ocr_now_iso())
            WHERE id = %s RETURNING *
            """,
            (row["id"],),
        ).fetchone()
        assert updated is not None
        repo_id = int(row["repository_id"])
        payload = {**dict(updated), "repository_id": repo_id}
        gen = self._upsert_active_lease(
            cur,
            task_kind="agent_review",
            task_id=int(updated["id"]),
            lane="agent_shadow",
            repository_id=repo_id,
            lease_seconds=lease_seconds,
        )
        return ClaimedLease(
            "agent_review", int(updated["id"]), "agent_shadow", repo_id, gen, payload
        )

    def claim_delivery(self, *, lease_seconds: float | None = None) -> ClaimedLease | None:
        """投递通道使用 FOR UPDATE SKIP LOCKED 并发领取，不等待模型配额行锁。"""

        with self.store.raw_connection() as db, db.transaction(), self._dict_cursor(db) as cur:
            row = cur.execute(
                f"""
                SELECT d.*, j.repository_id, j.commit_sha, j.commit_author, j.mr_iid,
                       j.status AS review_status, j.attempts AS review_attempt_number,
                       j.source, j.result_json, j.error AS review_error,
                       j.notification_min_severity, r.name AS repository_name,
                       r.path_with_namespace, j.target_branch, r.gitlab_url, r.remote_url
                FROM notification_deliveries d
                JOIN review_jobs j ON j.id = d.job_id
                JOIN repositories r ON r.id = j.repository_id
                WHERE d.status = 'pending' AND r.enabled = 1 AND j.superseded = 0
                  AND d.next_run_at <= {UTC_NOW_TEXT}
                  AND NOT EXISTS (
                      SELECT 1 FROM task_leases l
                      WHERE l.task_kind = 'notification' AND l.task_id = d.id AND l.state = 'active'
                  )
                ORDER BY d.id
                FOR UPDATE OF d SKIP LOCKED
                LIMIT 1
                """
            ).fetchone()
            if row is None:
                return None
            cur.execute(
                "UPDATE notification_deliveries SET status = 'sending', attempts = attempts + 1 "
                "WHERE id = %s",
                (row["id"],),
            )
            payload = dict(row)
            payload["status"] = "sending"
            payload["attempts"] = int(row["attempts"]) + 1
            repo_id = int(row["repository_id"])
            gen = self._upsert_active_lease(
                cur,
                task_kind="notification",
                task_id=int(row["id"]),
                lane="delivery",
                repository_id=repo_id,
                lease_seconds=lease_seconds,
            )
            return ClaimedLease("notification", int(row["id"]), "delivery", repo_id, gen, payload)

    def claim_recovery_delivery(self, *, lease_seconds: float | None = None) -> ClaimedLease | None:
        """并发领取补审补充通知并绑定独立租约与代次。"""

        with self.store.raw_connection() as db, db.transaction(), self._dict_cursor(db) as cur:
            row = cur.execute(
                f"""
                SELECT d.*, j.repository_id
                FROM review_recovery_deliveries d
                JOIN review_jobs j ON j.id = d.job_id
                JOIN repositories r ON r.id = j.repository_id
                WHERE d.status = 'pending' AND r.enabled = 1
                  AND d.next_run_at <= {UTC_NOW_TEXT}
                  AND NOT EXISTS (
                      SELECT 1 FROM task_leases l
                      WHERE l.task_kind = 'recovery_notification'
                        AND l.task_id = d.id AND l.state = 'active'
                  )
                ORDER BY d.id
                FOR UPDATE OF d SKIP LOCKED
                LIMIT 1
                """
            ).fetchone()
            if row is None:
                return None
            token = uuid.uuid4().hex
            cur.execute(
                """
                UPDATE review_recovery_deliveries
                SET status = 'sending', execution_token = %s, attempts = attempts + 1
                WHERE id = %s
                """,
                (token, row["id"]),
            )
            payload = dict(row)
            payload["execution_token"] = token
            payload["status"] = "sending"
            payload["attempts"] = int(row["attempts"]) + 1
            repo_id = int(row["repository_id"])
            gen = self._upsert_active_lease(
                cur,
                task_kind="recovery_notification",
                task_id=int(row["id"]),
                lane="delivery",
                repository_id=repo_id,
                lease_seconds=lease_seconds,
            )
            return ClaimedLease(
                "recovery_notification", int(row["id"]), "delivery", repo_id, gen, payload
            )


def has_active_worker_nodes(store: PostgresStore) -> bool:
    """检查 PostgreSQL v60 是否至少有一个租约未过期的在线 Worker 节点。"""

    with store.raw_connection() as db:
        row = db.execute(
            """
            SELECT 1 FROM worker_nodes
            WHERE status = 'active' AND lease_expires_at > statement_timestamp()
            LIMIT 1
            """
        ).fetchone()
    return row is not None


def multi_worker_cluster_snapshot(store: PostgresStore) -> dict[str, Any]:
    """返回多 Worker 节点、活跃租约与接管审计汇总，供运行监控接口展示。"""

    with store.raw_connection() as db, db.cursor(row_factory=dict_row) as cur:
        nodes = [
            {
                "worker_id": str(row["worker_id"]),
                "host_label": str(row["host_label"]),
                "pid": int(row["pid"]),
                "status": str(row["status"]),
                "alive": bool(row["alive"]),
                "heartbeat_age_seconds": int(row["heartbeat_age_seconds"]),
            }
            for row in cur.execute(
                """
                SELECT worker_id, host_label, pid, status,
                       (status = 'active' AND lease_expires_at > statement_timestamp()) AS alive,
                       GREATEST(
                           0,
                           FLOOR(EXTRACT(EPOCH FROM (statement_timestamp() - heartbeat_at)))
                       ) AS heartbeat_age_seconds
                FROM worker_nodes
                ORDER BY worker_id
                """
            ).fetchall()
        ]
        active_leases = [
            {
                "task_kind": str(row["task_kind"]),
                "task_id": int(row["task_id"]),
                "lane": str(row["lane"]),
                "repository_id": (
                    int(row["repository_id"]) if row["repository_id"] is not None else None
                ),
                "owner_worker_id": str(row["owner_worker_id"]),
                "generation": int(row["generation"]),
                "remaining_seconds": int(row["remaining_seconds"]),
            }
            for row in cur.execute(
                """
                SELECT task_kind, task_id, lane, repository_id, owner_worker_id, generation,
                       GREATEST(
                           0,
                           FLOOR(EXTRACT(EPOCH FROM (lease_expires_at - statement_timestamp())))
                       ) AS remaining_seconds
                FROM task_leases
                WHERE state = 'active'
                ORDER BY lane, task_kind, task_id
                """
            ).fetchall()
        ]
        audit_counts = {
            str(row["action"]): int(row["cnt"])
            for row in cur.execute(
                "SELECT action, count(*) AS cnt FROM task_takeover_audit "
                "GROUP BY action ORDER BY action"
            ).fetchall()
        }
    return {
        "worker_nodes": nodes,
        "active_worker_count": sum(1 for node in nodes if node["alive"]),
        "active_leases": active_leases,
        "running_model_tasks": sum(1 for item in active_leases if item["lane"] == "model"),
        "running_shadow_tasks": sum(1 for item in active_leases if item["lane"] == "agent_shadow"),
        "takeover_audit_counts": audit_counts,
    }
