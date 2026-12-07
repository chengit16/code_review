"""离线维护专用：按任务创建时间在 PostgreSQL 中清理旧评审及无保留来源的问题。

调用方须暂停同库全部写进程、保存成对备份并隔离演练；跨日问题拒绝自动处理。
此模块没有 HTTP 入口或自动启动入口，工件隔离及进程恢复由维护调用方负责。
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import psycopg

from ocr_manager.postgres_schema import SUPPORTED_PG_SCHEMA_VERSIONS, WRITER_LOCK


@dataclass(frozen=True)
class CleanupPlan:
    """受保护维护快照；时间使用规范 UTC，摘要只用于拒绝预览后的数据变化。"""

    cutoff: str
    job_ids: tuple[int, ...]
    issue_ids: tuple[int, ...]
    signature: str


def _json_default(item: object) -> object:
    if isinstance(item, (bytes, bytearray, memoryview)):
        return bytes(item).hex()
    if isinstance(item, datetime):
        return item.isoformat()
    return str(item)


def _digest(db: psycopg.Connection[Any], table: str, predicate: str = "TRUE") -> str:
    rows = [
        json.dumps(tuple(row), ensure_ascii=True, default=_json_default)
        for row in db.execute(f'SELECT * FROM public."{table}" WHERE {predicate}')
    ]
    return hashlib.sha256("\n".join(sorted(rows)).encode()).hexdigest()


def _tables(db: psycopg.Connection[Any]) -> list[str]:
    return [
        str(row[0])
        for row in db.execute(
            """SELECT table_name FROM information_schema.tables
               WHERE table_schema='public' AND table_type='BASE TABLE'
               ORDER BY table_name"""
        )
    ]


def _validate(db: psycopg.Connection[Any], cutoff: str) -> None:
    if datetime.strptime(cutoff, "%Y-%m-%d %H:%M:%S").strftime("%Y-%m-%d %H:%M:%S") != cutoff:
        raise ValueError("清理边界必须是规范 UTC 时间")
    row = db.execute("SELECT MAX(version) FROM public.ocr_schema_migrations").fetchone()
    version = int(row[0]) if row and row[0] is not None else None
    if version not in SUPPORTED_PG_SCHEMA_VERSIONS:
        raise ValueError("仅支持已核对的 PostgreSQL schema 版本，不自动迁移")
    existing_tables = set(_tables(db))
    active = {
        "review_jobs": "status IN ('queued','running')",
        "review_attempts": "status IN ('queued','running')",
        "merge_events": "status IN ('queued','running')",
        "review_recoveries": "status IN ('queued','running')",
        "notification_deliveries": "status IN ('pending','sending')",
        "review_recovery_deliveries": "status IN ('pending','sending')",
        "gitlab_publications": "status IN ('pending','sending')",
        "premerge_reviews": "status IN ('queued','running')",
        "mr_backfills": "status IN ('queued','running')",
        "rule_previews": "status IN ('queued','running')",
        "repository_discoveries": "status IN ('queued','running')",
        "connection_checks": "status IN ('queued','running')",
        "alert_deliveries": "status IN ('pending','sending')",
        "worker_execution_slots": "state='running'",
        "agent_reviews": "status IN ('queued','running')",
        "agent_capability_checks": "status IN ('queued','running')",
        "task_leases": "state='active'",
    }
    for table, predicate in active.items():
        if table in existing_tables and db.execute(
            f'SELECT 1 FROM public."{table}" WHERE {predicate} LIMIT 1'
        ).fetchone():
            raise ValueError(f"{table} 存在在途或待处理记录，拒绝清理")
    backfill = db.execute(
        "SELECT completed FROM public.review_issue_backfill WHERE id=1"
    ).fetchone()
    if backfill is None or int(backfill[0]) != 1:
        raise ValueError("历史回填未完成，拒绝清理")


def plan_cleanup(db: psycopg.Connection[Any], cutoff: str) -> CleanupPlan:
    """只读预览；拒绝跨日复用、保留问题指向旧合并目标及来源时间异常。"""

    _validate(db, cutoff)
    if db.execute(
        """SELECT 1 FROM public.review_issues i WHERE i.first_seen_at<%s AND EXISTS (
           SELECT 1 FROM public.review_issue_occurrences o
           JOIN public.review_jobs j ON j.id=o.job_id
           WHERE o.issue_id=i.id AND j.created_at>=%s) LIMIT 1""",
        (cutoff, cutoff),
    ).fetchone():
        raise ValueError("存在跨日问题，需单独确认重建口径，不自动改写今天数据")
    if db.execute(
        """SELECT 1 FROM public.review_issue_occurrences o
           JOIN public.review_jobs j ON j.id=o.job_id
           WHERE j.created_at>=%s AND o.created_at<%s LIMIT 1""",
        (cutoff, cutoff),
    ).fetchone():
        raise ValueError("保留任务的来源早于清理边界，拒绝自动处理")
    jobs = tuple(
        int(row[0])
        for row in db.execute(
            "SELECT id FROM public.review_jobs WHERE created_at<%s ORDER BY id", (cutoff,)
        )
    )
    issues = tuple(
        int(row[0])
        for row in db.execute(
            """SELECT i.id FROM public.review_issues i
               WHERE NOT EXISTS (
                 SELECT 1 FROM public.review_issue_occurrences o
                 JOIN public.review_jobs j ON j.id=o.job_id
                 WHERE o.issue_id=i.id AND j.created_at>=%s
               )
               AND (i.first_seen_at<%s OR EXISTS (
                 SELECT 1 FROM public.review_issue_occurrences o
                 JOIN public.review_jobs j ON j.id=o.job_id
                 WHERE o.issue_id=i.id AND j.created_at<%s
               ))
               ORDER BY i.id""",
            (cutoff, cutoff, cutoff),
        )
    )
    old_issues = set(issues)
    for identifier, target in db.execute(
        "SELECT id,merged_into_id FROM public.review_issues WHERE merged_into_id IS NOT NULL"
    ):
        if int(identifier) not in old_issues and int(target) in old_issues:
            raise ValueError("保留问题依赖旧合并目标，拒绝自动删除")
    # 全库摘要留在内存；不输出正文、凭据或私有配置，任一写入使旧预览失效。
    digests = [(table, _digest(db, table)) for table in _tables(db)]
    signature = hashlib.sha256(json.dumps(digests, ensure_ascii=True).encode()).hexdigest()
    return CleanupPlan(cutoff, jobs, issues, signature)


def _expected(db: psycopg.Connection[Any], plan: CleanupPlan) -> dict[str, str]:
    db.execute("CREATE TEMP TABLE cleanup_jobs(id bigint PRIMARY KEY) ON COMMIT DROP")
    db.execute("CREATE TEMP TABLE cleanup_issues(id bigint PRIMARY KEY) ON COMMIT DROP")
    if plan.job_ids:
        db.cursor().executemany(
            "INSERT INTO cleanup_jobs VALUES(%s)", [(item,) for item in plan.job_ids]
        )
    if plan.issue_ids:
        db.cursor().executemany(
            "INSERT INTO cleanup_issues VALUES(%s)", [(item,) for item in plan.issue_ids]
        )
    db.execute(
        """CREATE TEMP TABLE cleanup_findings ON COMMIT DROP AS SELECT finding_id
           FROM public.review_issue_occurrences WHERE job_id IN (SELECT id FROM cleanup_jobs)
           OR issue_id IN (SELECT id FROM cleanup_issues)"""
    )
    db.execute(
        """CREATE TEMP TABLE cleanup_recoveries ON COMMIT DROP AS SELECT id
           FROM public.review_recoveries WHERE job_id IN (SELECT id FROM cleanup_jobs)"""
    )
    by_job = "job_id NOT IN (SELECT id FROM cleanup_jobs)"
    filters = dict.fromkeys(
        (
            "review_jobs",
            "notification_deliveries",
            "review_attempts",
            "review_feedback",
            "gitlab_publications",
            "review_stage_timings",
            "review_recoveries",
            "review_recovery_aggregates",
            "review_effective_conclusions",
            "review_recovery_deliveries",
            "review_historical_diagnostics",
            "review_recovery_authorizations",
            "review_event_links",
            "agent_reviews",
            "shared_artifacts",
        ),
        by_job,
    )
    filters.update(
        {
            "review_jobs": "id NOT IN (SELECT id FROM cleanup_jobs)",
            "review_issues": "id NOT IN (SELECT id FROM cleanup_issues)",
            "review_issue_events": "issue_id NOT IN (SELECT id FROM cleanup_issues)",
            "review_issue_occurrences": (
                f"{by_job} AND issue_id NOT IN (SELECT id FROM cleanup_issues)"
            ),
            "review_finding_feedback": (
                "finding_id NOT IN (SELECT finding_id FROM cleanup_findings)"
            ),
            "review_recovery_budget_evidence": (
                "recovery_id NOT IN (SELECT id FROM cleanup_recoveries)"
            ),
            "agent_review_calls": (
                "agent_review_id NOT IN (SELECT id FROM public.agent_reviews "
                "WHERE job_id IN (SELECT id FROM cleanup_jobs))"
            ),
            "agent_comparison_curations": (
                "agent_review_id NOT IN (SELECT id FROM public.agent_reviews "
                "WHERE job_id IN (SELECT id FROM cleanup_jobs))"
            ),
            "agent_run_capabilities": (
                "run_id NOT IN (SELECT id FROM public.agent_reviews "
                "WHERE job_id IN (SELECT id FROM cleanup_jobs))"
            ),
            "agent_capability_events": (
                "run_id NOT IN (SELECT id FROM public.agent_reviews "
                "WHERE job_id IN (SELECT id FROM cleanup_jobs))"
            ),
            "agent_capability_checks": f"job_id IS NULL OR ({by_job})",
        }
    )
    expected = {table: _digest(db, table, filters.get(table, "TRUE")) for table in _tables(db)}
    rows = [list(row) for row in db.execute("SELECT * FROM public.merged_review_ranges")]
    for row in rows:
        if row[5] in plan.job_ids:
            row[5] = None
    merged_lines = sorted(
        json.dumps(row, ensure_ascii=True, default=_json_default) for row in rows
    )
    expected["merged_review_ranges"] = hashlib.sha256("\n".join(merged_lines).encode()).hexdigest()
    deleted = [tuple(row) for row in db.execute("SELECT * FROM public.deleted_premerge_versions")]
    for row in db.execute(
        """SELECT repository_id,mr_iid,commit_sha,COALESCE(context_hint,''),
                  target_branch,public.ocr_datetime('now') FROM public.review_jobs
           WHERE source='premerge' AND id IN (SELECT id FROM cleanup_jobs)"""
    ):
        if not any(item[:5] == tuple(row)[:5] for item in deleted):
            deleted.append(tuple(row))
    expected["deleted_premerge_versions"] = hashlib.sha256(
        "\n".join(
            sorted(json.dumps(row, ensure_ascii=True, default=_json_default) for row in deleted)
        ).encode()
    ).hexdigest()
    return expected


def apply_cleanup(db: psycopg.Connection[Any], plan: CleanupPlan) -> dict[str, int]:
    """独立事务执行已核对预览；所有保留行逐表摘要相等才提交。"""

    if db.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
        raise ValueError("清理必须使用独立空闲事务连接")
    with db.transaction():
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        if plan_cleanup(db, plan.cutoff) != plan:
            raise ValueError("预览后数据库发生变化，须重新备份并演练")
        expected = _expected(db, plan)
        for table in ("review_feedback", "notification_deliveries", "review_attempts"):
            db.execute(
                f'DELETE FROM public."{table}" WHERE job_id IN (SELECT id FROM cleanup_jobs)'
            )
        db.execute("DELETE FROM public.review_jobs WHERE id IN (SELECT id FROM cleanup_jobs)")
        db.execute("DELETE FROM public.review_issues WHERE id IN (SELECT id FROM cleanup_issues)")
        if any(_digest(db, table) != digest for table, digest in expected.items()):
            raise ValueError("保留数据发生非预期变化，已拒绝提交")
    return {
        "deleted_jobs": len(plan.job_ids),
        "deleted_issues": len(plan.issue_ids),
        "preserved_tables": len(expected),
    }
