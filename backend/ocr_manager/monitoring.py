"""汇总队列、备份与磁盘状态；清理范围只限终态任务的受控运行目录。"""

from __future__ import annotations

import shutil
import sqlite3
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from ocr_manager.artifact_lock import artifact_lock
from ocr_manager.postgres_backup import BACKUP_ALERT, BACKUP_FAILURE_ALERT, BACKUP_MAX_AGE
from ocr_manager.postgres_backup import backup_health as postgres_backup_health
from ocr_manager.review_conclusions import candidate_counts
from ocr_manager.review_effective import status_sql
from ocr_manager.review_metrics import performance_metrics
from ocr_manager.scheduler_state import scheduler_snapshot
from ocr_manager.storage import Store


def _backup_snapshot(store: Store, data_dir: Path, backup_dir: Path) -> dict[str, Any]:
    if identity := store.backup_identity():
        return dict(postgres_backup_health(backup_dir, data_dir, identity))
    snapshots = sorted(backup_dir.glob("app-*.db"), key=lambda path: path.stat().st_mtime,
                       reverse=True) if backup_dir.is_dir() else []
    latest = snapshots[0] if snapshots else None
    health: dict[str, Any] = {"last_at": None, "healthy": False, "age_seconds": None}
    if latest:
        try:
            timestamp = datetime.fromtimestamp(latest.stat().st_mtime, UTC)
            health["last_at"] = timestamp.isoformat()
            health["age_seconds"] = int((datetime.now(UTC) - timestamp).total_seconds())
            with closing(sqlite3.connect(f"file:{latest}?mode=ro", uri=True)) as db:
                health["healthy"] = (db.execute("PRAGMA quick_check").fetchone()[0] == "ok"
                                     and latest.with_suffix(".private.json").is_file())
        except (OSError, sqlite3.Error):
            pass
    return health


def backup_conditions(backup: dict[str, Any]) -> dict[str, bool]:
    """监控页面和飞书共享备份时效及最近任务的告警规则。"""

    age = backup["age_seconds"]
    conditions = {BACKUP_ALERT: not backup["healthy"] or age is None or age > BACKUP_MAX_AGE}
    if "latest_attempt_failed" in backup:
        conditions[BACKUP_FAILURE_ALERT] = backup["latest_attempt_failed"]
    return conditions


def operations_snapshot(
    store: Store,
    data_dir: Path,
    backup_dir: Path,
    *,
    worker_mode: str = "single",
) -> dict[str, Any]:
    """由活动库计算指标，备份只检查当前数据库的最近归档。"""

    with store.connection() as db:
        db.execute("BEGIN")
        queue = [dict(row) for row in db.execute(
            f"""SELECT {status_sql()} AS status, COUNT(*) AS count FROM review_jobs j
            GROUP BY {status_sql()}"""
        )]
        oldest = db.execute(
            """SELECT MIN(created_at) FROM review_jobs WHERE status IN ('queued','running')"""
        ).fetchone()[0]
        durations = db.execute(
            """SELECT COUNT(*) AS count, AVG(
              (julianday(finished_at)-julianday(started_at))*86400
            ) AS average_seconds FROM review_jobs
            WHERE started_at IS NOT NULL AND finished_at IS NOT NULL
            AND status='complete'
            AND created_at>=datetime('now','-7 days')"""
        ).fetchone()
        retries = db.execute(
            """SELECT COALESCE(SUM(CASE WHEN attempts>1 THEN attempts-1 ELSE 0 END),0)
            FROM review_jobs"""
        ).fetchone()[0]
        delivery = [dict(row) for row in db.execute(
            "SELECT status, COUNT(*) AS count FROM notification_deliveries GROUP BY status"
        )]
        recovery_deliveries = dict(db.execute(
            "SELECT status,count(*) FROM review_recovery_deliveries GROUP BY status").fetchall())
        recovery_jobs = dict(db.execute(
            "SELECT status,count(*) FROM review_recoveries GROUP BY status").fetchall())
        execution_jobs = dict(db.execute(
            "SELECT status,count(*) FROM review_jobs GROUP BY status").fetchall())
        events = [dict(row) for row in db.execute(
            "SELECT status, COUNT(*) AS count FROM merge_events GROUP BY status"
        )]
        performance = performance_metrics(db)
        conclusions = candidate_counts(db)
        orphan_count = db.execute("SELECT COUNT(*) FROM orphan_artifacts").fetchone()[0]
    disk = shutil.disk_usage(data_dir)
    backup = _backup_snapshot(store, data_dir, backup_dir)
    queue_map = {row["status"]: row["count"] for row in queue}
    delivery_map = {row["status"]: row["count"] for row in delivery}
    alerts = []
    if queue_map.get("failed", 0) or queue_map.get("partial", 0):
        alerts.append("存在失败或部分完成的评审")
    if delivery_map.get("failed", 0):
        alerts.append("存在飞书投递失败")
    if recovery_deliveries.get("failed", 0):
        alerts.append("存在补审补充通知失败，仅需重试通知")
    alerts.extend(message for message, active in backup_conditions(backup).items() if active)
    if disk.free < 2 * 1024**3:
        alerts.append("可用磁盘空间少于 2 GB")
    if oldest:
        try:
            queued_at = datetime.strptime(oldest, "%Y-%m-%d %H:%M:%S").replace(tzinfo=UTC)
            if datetime.now(UTC) - queued_at > timedelta(minutes=30):
                alerts.append("最早任务已等待超过 30 分钟")
        except ValueError:
            alerts.append("队列时间格式无效")
    return {"scheduler": scheduler_snapshot(store, worker_mode=worker_mode),
            "conclusion_candidates": conclusions,
            "execution_jobs": execution_jobs, "recovery_jobs": recovery_jobs,
            "recovery_deliveries": recovery_deliveries,
            "duration_scope": "initial_complete_execution",
            "jobs": queue_map, "events": {r["status"]: r["count"] for r in events},
            "deliveries": delivery_map, "retry_count": retries,
            "performance_7d": performance,
            "average_review_seconds": round(durations["average_seconds"] or 0),
            "review_count_7d": durations["count"], "oldest_pending_at": oldest,
            "disk_free_bytes": disk.free, "orphan_artifacts": orphan_count,
            "backup": backup, "alerts": alerts}


def eligible_artifacts(
    store: Store, data_dir: Path, days: int, job_id: int | None = None,
) -> list[tuple[int, Path, int]]:
    """只匹配终态任务 ID 对应的非符号链接目录；保存的结论继续保留。"""

    cutoff = (datetime.now(UTC) - timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")
    with store.connection() as db:
        rows = db.execute(
            """SELECT j.id FROM review_jobs j WHERE j.finished_at<?
            AND j.status IN ('complete','partial','failed','skipped')
            AND (? IS NULL OR j.id=?)
            AND NOT EXISTS (SELECT 1 FROM notification_deliveries d
              WHERE d.job_id=j.id AND d.status IN ('pending','sending'))
            AND NOT EXISTS (SELECT 1 FROM review_recoveries b WHERE b.job_id=j.id
              AND (b.status='running' OR (b.status='queued'
                AND b.created_at>=datetime('now','-7 days'))))""",
            (cutoff, job_id, job_id),
        ).fetchall()
    root = data_dir / "runs"
    result = []
    for row in rows:
        path = root / str(row["id"])
        if not path.is_dir() or path.is_symlink():
            continue
        # 工件可能含模型诊断和源代码；目录大小只用于操作预览。
        size = sum(file.stat().st_size for file in path.rglob("*") if file.is_file()
                   and not file.is_symlink())
        result.append((row["id"], path, size))
    return result


def prune_artifacts(store: Store, data_dir: Path, days: int) -> dict[str, int]:
    """删除已确认的旧工件目录，任务与报告安全投影继续保留。"""

    removed = []
    for job_id, _path, _size in eligible_artifacts(store, data_dir, days):
        with artifact_lock(data_dir, job_id) as acquired:
            if not acquired:
                continue
            # 预览与删除间任务可能被重审或通知重发，锁内重新校验当前事实。
            candidates = eligible_artifacts(store, data_dir, days, job_id)
            if not candidates:
                continue
            _candidate_id, path, size = candidates[0]
            shutil.rmtree(path)
            with store.connection() as db:
                db.execute("UPDATE review_jobs SET result_path=NULL WHERE id=?", (job_id,))
            removed.append(size)
    return {"count": len(removed), "bytes": sum(removed)}


def prune_orphan_artifacts(store: Store, data_dir: Path) -> dict[str, int]:
    """项目删除后逐个取得任务锁清理；运行中任务留待下一次扫描。"""

    with store.connection() as db:
        ids = [row[0] for row in db.execute("SELECT job_id FROM orphan_artifacts ORDER BY job_id")]
    removed = 0
    for job_id in ids:
        with artifact_lock(data_dir, job_id) as acquired:
            if not acquired:
                continue
            with store.connection() as db:
                if db.execute("SELECT 1 FROM review_jobs WHERE id=?", (job_id,)).fetchone():
                    continue
            path = data_dir / "runs" / str(job_id)
            if path.is_dir() and not path.is_symlink():
                shutil.rmtree(path)
                removed += 1
            with store.connection() as db:
                db.execute("DELETE FROM orphan_artifacts WHERE job_id=?", (job_id,))
    return {"count": removed}
