"""运行监控「性能分析」只读聚合：端到端耗时、全链路阶段拆解、最慢任务榜与系统健康快照。"""

from __future__ import annotations

import json
import math
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from ocr_manager.api_metrics import summarize_api_latency
from ocr_manager.model_pricing import estimate_cost
from ocr_manager.scheduler_config import read_scheduler_config
from ocr_manager.storage import Store

PerformanceWindow = Literal["24h", "7d", "30d"]

_WINDOW_HOURS: dict[PerformanceWindow, int] = {
    "24h": 24,
    "7d": 24 * 7,
    "30d": 24 * 30,
}

_PREPARE_STAGES = frozenset({
    "configuration",
    "git",
    "preflight",
    "ocr_configuration",
    "preview",
    "scope_validation",
})

_STAGE_META: tuple[tuple[str, str], ...] = (
    ("queue", "排队等待"),
    ("git_prepare", "Git 与变更准备"),
    ("model_review", "AI 模型推理"),
    ("post_process", "校验与收尾"),
)
_STAGE_LABELS = dict(_STAGE_META)


def _parse_ts(value: str | None) -> datetime | None:
    if not value:
        return None
    text = value.strip()
    if not text:
        return None
    try:
        if text.endswith("Z"):
            return datetime.fromisoformat(text.replace("Z", "+00:00"))
        if "T" in text:
            dt = datetime.fromisoformat(text)
            return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
        return datetime.strptime(text[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=UTC)
    except ValueError:
        return None


def _diff_seconds(start: str | None, end: str | None) -> float | None:
    s_dt = _parse_ts(start)
    e_dt = _parse_ts(end)
    if s_dt is None or e_dt is None:
        return None
    return max(0.0, (e_dt - s_dt).total_seconds())


def _percentile(values: list[float], ratio: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    index = max(0, min(len(ordered) - 1, math.ceil(len(ordered) * ratio) - 1))
    return round(ordered[index], 1)


def _is_rate_limit_error(text: str | None) -> bool:
    if not text:
        return False
    lowered = text.lower()
    return (
        "429" in lowered
        or "rate limit" in lowered
        or "限流" in text
        or "too many requests" in lowered
    )


def _parse_tokens(raw_usage: str | None) -> int:
    if not raw_usage:
        return 0
    try:
        usage = json.loads(raw_usage)
    except ValueError:
        return 0
    if not isinstance(usage, dict):
        return 0
    total = usage.get("total_tokens")
    if isinstance(total, int) and total >= 0:
        return total
    inp = usage.get("input_tokens") or usage.get("prompt_tokens") or 0
    out = usage.get("output_tokens") or usage.get("completion_tokens") or 0
    if isinstance(inp, int) and isinstance(out, int):
        return max(0, inp + out)
    return 0


def _collect_database_health(db: Any) -> dict[str, Any] | None:
    """读取 PostgreSQL 实时连接数、总体积与最大表排行；权限受限时安全降级。"""

    try:
        max_conn = int(db.execute("SHOW max_connections").fetchone()[0])
        active_conn = int(
            db.execute(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()"
            ).fetchone()[0]
        )
        size_bytes = int(db.execute("SELECT pg_database_size(current_database())").fetchone()[0])
        tables = [
            {
                "name": str(row[0]),
                "rows": int(row[1] or 0),
                "size_bytes": int(row[2] or 0),
            }
            for row in db.execute(
                """SELECT relname, n_live_tup, pg_total_relation_size(relid)
                FROM pg_stat_user_tables
                ORDER BY pg_total_relation_size(relid) DESC LIMIT 5"""
            ).fetchall()
        ]
        return {
            "connections_active": active_conn,
            "connections_max": max_conn,
            "size_bytes": size_bytes,
            "top_tables": tables,
        }
    except Exception:
        return None


def _collect_worker_health(store: Store, db: Any) -> dict[str, Any]:
    """读取并发上限、运行中模型任务数与在线 Worker 节点数。"""

    config = read_scheduler_config(store)
    running_jobs = int(
        db.execute("SELECT COUNT(*) FROM review_jobs WHERE status='running'").fetchone()[0]
    )
    queued_jobs = int(
        db.execute(
            "SELECT COUNT(*) FROM review_jobs WHERE status='queued' AND superseded=0"
        ).fetchone()[0]
    )
    active_nodes = 0
    try:
        active_nodes = int(
            db.execute(
                """SELECT COUNT(*) FROM worker_nodes
                WHERE status='active' AND lease_expires_at > ?""",
                (datetime.now(UTC),),
            ).fetchone()[0]
        )
    except Exception:
        active_nodes = 0
    return {
        "active_nodes": active_nodes,
        "model_concurrency_limit": int(config["model_task_concurrency"]),
        "running_jobs": running_jobs,
        "queued_jobs": queued_jobs,
    }


def _diagnose_bottleneck(stages: list[dict[str, Any]]) -> str:
    by_key = {item["key"]: item for item in stages}
    total_avg = sum(float(item["avg_seconds"] or 0.0) for item in stages)
    if total_avg <= 0:
        return "当前时间窗内暂无足够的完成任务样本用于瓶颈定位。"
    queue_share = float(by_key["queue"]["share"])
    model_share = float(by_key["model_review"]["share"])
    git_share = float(by_key["git_prepare"]["share"])
    if queue_share >= 0.30:
        return (
            f"排队等待占整体耗时的 {round(queue_share * 100)}%，"
            "并发槽位存在积压，建议在「运行与并发」调大模型任务并发上限。"
        )
    if model_share >= 0.55:
        return (
            f"耗时主要集中在 AI 模型推理（占 {round(model_share * 100)}%），"
            "可优先排查下方最慢任务是否存在大文件、未排除目录或上游模型限流。"
        )
    if git_share >= 0.30:
        return (
            f"Git 与变更准备占整体耗时的 {round(git_share * 100)}%，"
            "建议排查大仓库拉取速度或 GitLab 内网连通性。"
        )
    return "各阶段耗时分布较均衡，暂无明显单点瓶颈。"


def performance_analytics_snapshot(
    store: Store, *, window: PerformanceWindow = "7d"
) -> dict[str, Any]:
    """在单次只读快照中汇总指定时间窗的评审耗时、阶段拆解、最慢任务与系统健康。"""

    hours = _WINDOW_HOURS.get(window, 24 * 7)
    since = (datetime.now(UTC) - timedelta(hours=hours)).strftime("%Y-%m-%d %H:%M:%S")

    with store.connection() as db:
        db.execute("BEGIN")
        jobs = [
            dict(row)
            for row in db.execute(
                """SELECT j.id, j.repository_id, r.name AS repository_name,
                          j.source, j.mr_iid, j.status, j.attempts, j.error,
                          j.created_at, j.started_at, j.finished_at,
                          j.usage_json, j.config_snapshot
                   FROM review_jobs j
                   JOIN repositories r ON r.id = j.repository_id
                   WHERE j.created_at >= ?
                   ORDER BY j.id DESC""",
                (since,),
            ).fetchall()
        ]
        job_ids = [int(job["id"]) for job in jobs]
        stage_rows: list[dict[str, Any]] = []
        rate_limited_attempt_jobs: set[int] = set()
        if job_ids:
            marks = ",".join("?" for _ in job_ids)
            stage_rows = [
                dict(row)
                for row in db.execute(
                    f"""SELECT job_id, attempt_number, stage, started_at, finished_at
                    FROM review_stage_timings
                    WHERE job_id IN ({marks})""",
                    job_ids,
                ).fetchall()
            ]
            for row in db.execute(
                f"""SELECT DISTINCT job_id, error FROM review_attempts
                WHERE job_id IN ({marks}) AND error IS NOT NULL AND error <> ''""",
                job_ids,
            ).fetchall():
                if _is_rate_limit_error(row["error"]):
                    rate_limited_attempt_jobs.add(int(row["job_id"]))

        database_health = _collect_database_health(db)
        worker_health = _collect_worker_health(store, db)

    # 按 (job_id, attempt_number) 汇总阶段耗时
    stages_by_job: dict[int, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    job_attempts = {int(job["id"]): int(job["attempts"] or 1) for job in jobs}
    for srow in stage_rows:
        jid = int(srow["job_id"])
        if int(srow["attempt_number"] or 0) != job_attempts.get(jid):
            continue
        dur = _diff_seconds(srow["started_at"], srow["finished_at"])
        if dur is None:
            continue
        stage = str(srow["stage"] or "")
        if stage in _PREPARE_STAGES:
            stages_by_job[jid]["git_prepare"] += dur
        elif stage == "review":
            stages_by_job[jid]["model_review"] += dur
        else:
            stages_by_job[jid]["post_process"] += dur

    e2e_list: list[float] = []
    queue_list: list[float] = []
    exec_list: list[float] = []
    stage_samples: dict[str, list[float]] = {key: [] for key, _ in _STAGE_META}

    completed_jobs = 0
    failed_jobs = 0
    retried_jobs = 0
    rate_limited_jobs = 0
    total_tokens = 0
    cost_totals: dict[str, float] = defaultdict(float)
    slow_candidates: list[dict[str, Any]] = []

    for job in jobs:
        jid = int(job["id"])
        status = str(job["status"] or "")
        attempts = int(job["attempts"] or 0)
        if status in {"complete", "partial"}:
            completed_jobs += 1
        elif status == "failed":
            failed_jobs += 1
        if attempts > 1:
            retried_jobs += 1
        if _is_rate_limit_error(job.get("error")) or jid in rate_limited_attempt_jobs:
            rate_limited_jobs += 1

        tokens = _parse_tokens(job.get("usage_json"))
        total_tokens += tokens
        raw_usage = job.get("usage_json")
        raw_snapshot = job.get("config_snapshot")
        usage_obj = None
        snapshot_obj = None
        if raw_usage:
            try:
                usage_obj = json.loads(raw_usage)
            except ValueError:
                usage_obj = None
        if raw_snapshot:
            try:
                snapshot_obj = json.loads(raw_snapshot)
            except ValueError:
                snapshot_obj = None
        cost = estimate_cost(usage_obj, snapshot_obj)
        if cost and cost.get("currency") and cost.get("total") is not None:
            try:
                cost_totals[str(cost["currency"])] += float(cost["total"])
            except ValueError:
                pass

        queue_sec = _diff_seconds(job.get("created_at"), job.get("started_at"))
        if queue_sec is not None:
            queue_list.append(queue_sec)

        exec_sec = _diff_seconds(job.get("started_at"), job.get("finished_at"))
        e2e_sec = _diff_seconds(job.get("created_at"), job.get("finished_at"))

        if status in {"complete", "partial"} and e2e_sec is not None and exec_sec is not None:
            e2e_list.append(e2e_sec)
            exec_list.append(exec_sec)
            q_val = queue_sec if queue_sec is not None else 0.0
            s_map = stages_by_job.get(jid, {})
            git_val = float(s_map.get("git_prepare", 0.0))
            model_val = float(s_map.get("model_review", 0.0))
            post_val = float(s_map.get("post_process", 0.0))
            # 若缺少细粒度阶段记录（历史任务），将执行时间归入模型推理以保持拆解守恒。
            if git_val == 0.0 and model_val == 0.0 and post_val == 0.0:
                model_val = exec_sec
            else:
                remainder = exec_sec - (git_val + model_val + post_val)
                if remainder > 0:
                    post_val += remainder
            stage_samples["queue"].append(q_val)
            stage_samples["git_prepare"].append(git_val)
            stage_samples["model_review"].append(model_val)
            stage_samples["post_process"].append(post_val)

        if status in {"complete", "partial", "failed"} and e2e_sec is not None:
            q_val = queue_sec if queue_sec is not None else 0.0
            s_map = stages_by_job.get(jid, {})
            model_stage_sec = (
                float(s_map.get("model_review", 0.0)) if s_map else float(exec_sec or 0.0)
            )
            stage_pairs = [
                ("queue", q_val),
                ("git_prepare", float(s_map.get("git_prepare", 0.0))),
                ("model_review", model_stage_sec),
                ("post_process", float(s_map.get("post_process", 0.0))),
            ]
            slowest_key, slowest_sec = max(stage_pairs, key=lambda item: item[1])
            raw_mr_iid = job.get("mr_iid")
            mr_iid = int(raw_mr_iid) if raw_mr_iid and int(raw_mr_iid) > 0 else None
            slow_candidates.append(
                {
                    "job_id": jid,
                    "repository_id": int(job["repository_id"]),
                    "repository_name": str(job["repository_name"]),
                    "source": str(job["source"] or "push"),
                    "mr_iid": mr_iid,
                    "status": status,
                    "total_seconds": round(e2e_sec, 1),
                    "queue_seconds": round(q_val, 1),
                    "execution_seconds": round(exec_sec or 0.0, 1),
                    "slowest_stage": slowest_key,
                    "slowest_stage_label": _STAGE_LABELS[slowest_key],
                    "slowest_stage_seconds": round(slowest_sec, 1),
                    "attempts": attempts,
                    "tokens": tokens,
                    "cost": cost,
                    "created_at": job["created_at"],
                }
            )

    slow_candidates.sort(key=lambda item: (-item["total_seconds"], -item["job_id"]))

    avg_by_key = {
        key: (sum(vals) / len(vals) if vals else 0.0)
        for key, vals in stage_samples.items()
    }
    total_stage_avg = sum(avg_by_key.values())
    stage_breakdown = [
        {
            "key": key,
            "label": label,
            "avg_seconds": round(avg_by_key[key], 1),
            "p50_seconds": _percentile(stage_samples[key], 0.50),
            "p95_seconds": _percentile(stage_samples[key], 0.95),
            "share": round(avg_by_key[key] / total_stage_avg, 4) if total_stage_avg > 0 else 0.0,
            "samples": len(stage_samples[key]),
        }
        for key, label in _STAGE_META
    ]

    terminal_count = completed_jobs + failed_jobs
    api_summary = summarize_api_latency(window_seconds=hours * 3600)

    return {
        "window": window,
        "generated_at": datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S"),
        "summary": {
            "total_jobs": len(jobs),
            "completed_jobs": completed_jobs,
            "failed_jobs": failed_jobs,
            "failure_rate": round(failed_jobs / terminal_count, 4) if terminal_count > 0 else 0.0,
            "retried_jobs": retried_jobs,
            "retry_rate": round(retried_jobs / len(jobs), 4) if jobs else 0.0,
            "rate_limited_jobs": rate_limited_jobs,
            "e2e_p50_seconds": _percentile(e2e_list, 0.50),
            "e2e_p95_seconds": _percentile(e2e_list, 0.95),
            "e2e_samples": len(e2e_list),
            "queue_p50_seconds": _percentile(queue_list, 0.50),
            "queue_p95_seconds": _percentile(queue_list, 0.95),
            "queue_samples": len(queue_list),
            "execution_p50_seconds": _percentile(exec_list, 0.50),
            "execution_p95_seconds": _percentile(exec_list, 0.95),
            "execution_samples": len(exec_list),
            "total_tokens": total_tokens,
            "total_costs": [
                {"currency": currency, "total": f"{amount:.6f}"}
                for currency, amount in sorted(cost_totals.items())
            ],
        },
        "stage_breakdown": stage_breakdown,
        "bottleneck": _diagnose_bottleneck(stage_breakdown),
        "slowest_jobs": slow_candidates[:10],
        "system_health": {
            "api": api_summary,
            "database": database_health,
            "workers": worker_health,
        },
    }
