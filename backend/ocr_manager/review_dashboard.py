"""图表总览读取同一 SQLite 快照，仅返回指标、分布与可定位的任务身份。"""

from __future__ import annotations

import json
import math
import sqlite3
from datetime import datetime, timedelta
from typing import Any

from ocr_manager.review_conclusions import GROUPS
from ocr_manager.review_effective import EFFECTIVE
from ocr_manager.review_observability import execution_summary
from ocr_manager.review_quality import COUNTS, QUALITY_CTE

FAILURE_REASONS = {
    "timeout": "评审超时", "network": "网络连接失败", "provider_http": "依赖请求失败",
    "scope_limit": "超出评审范围上限", "scope_filter": "范围过滤失败",
    "validation": "输入或结果校验失败", "result_format": "结果格式异常",
    "preview": "范围预览失败", "configuration": "配置异常",
    "interrupted": "执行中断", "git": "Git 准备失败",
    "execution_fence": "执行栅栏异常",
    "ocr_failed": "评审命令失败", "other": "其他或原因未记录",
}
COMPLETED_SCOPE = "j.superseded=0 AND j.status IN ('complete','partial','failed')"
PUBLICATION_SCOPE = """FROM review_issue_occurrences o
 JOIN review_issue_states i ON i.id=o.issue_id
 LEFT JOIN gitlab_publications p ON p.job_id=o.job_id AND p.attempt_number=o.attempt_number
   AND p.comment_index=o.comment_index AND o.recovery_id IS NULL
 WHERE o.created_at>=? AND o.created_at<? AND (? IS NULL OR i.repository_id=?)"""
FAILURE_CODE = """COALESCE(NULLIF(NULLIF(NULLIF(j.reason_code,''),'failed'),'unknown'),
 CASE WHEN json_valid(j.result_json) THEN json_extract(j.result_json,'$.diagnostic.category') END,
 CASE WHEN substr(j.error,1,1)='[' AND instr(j.error,']')>2
      THEN substr(j.error,2,instr(j.error,']')-2) END)"""
FAILURE_CASE = f"""CASE WHEN ({FAILURE_CODE}) IN (
{','.join(repr(code) for code in FAILURE_REASONS if code not in {'git', 'other'})})
THEN ({FAILURE_CODE})
WHEN j.failure_stage='git' THEN 'git'
WHEN j.failure_stage IN ('configuration','ocr_configuration') THEN 'configuration'
ELSE 'other' END"""


def _coverage_sql() -> str:
    document = "CASE WHEN json_valid(j.result_json) THEN j.result_json ELSE '{}' END"
    path = "$.manifest.coverage."
    present = " AND ".join(f"json_type({document},'{path}{name}')='array'" for name in GROUPS)
    counts = ",".join(f"'{name}',json_array_length({document},'{path}{name}')" for name in GROUPS)
    return f"""CASE WHEN e.job_id IS NOT NULL THEN CAST(json_extract(
      e.document_json,'$.version.coverage') AS TEXT)
      WHEN {present} THEN CAST(json_object({counts}) AS TEXT) END"""


def _coverage(rows: list[dict[str, Any]]) -> dict[str, int]:
    totals = dict.fromkeys(("covered", "pending", "waived", "unknown_jobs"), 0)
    for job in rows:
        raw = json.loads(job["coverage"]) if job["coverage"] else None
        if (not isinstance(raw, dict) or any(type(raw.get(name)) is not int or raw[name] < 0
                                              for name in GROUPS)
                or raw["selected"] != sum(raw[name] for name in GROUPS if name != "selected")):
            totals["unknown_jobs"] += 1
            continue
        totals["covered"] += raw["completed"] + raw["reused"]
        totals["pending"] += raw["failed"]
        totals["waived"] += raw["waived"]
    return totals


def _rates(rows: list[dict[str, Any]], counts: dict[str, int],
           generated: int, published: int, coverage: dict[str, int]) -> dict[str, dict[str, int]]:
    pairs = {
        "completion": (sum(bool(job["covered_complete"]) for job in rows), len(rows)),
        "publication": (published, generated),
        "helpful": (counts["helpful"], counts["helpful"] + counts["false_positive"]),
        "feedback": (counts["total"] - counts["unmarked"], counts["total"]),
        "coverage": (coverage["covered"], coverage["covered"] + coverage["pending"]),
    }
    return {key: {"numerator": pair[0], "denominator": pair[1]} for key, pair in pairs.items()}


def _duration(db: sqlite3.Connection, jobs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    samples: dict[str, list[float]] = {key: [] for key in ("queue", "execution", "elapsed")}
    for offset in range(0, len(jobs), 500):
        chunk = jobs[offset:offset + 500]
        marks = ",".join("?" for _ in chunk)
        attempts: dict[int, list[dict[str, Any]]] = {}
        for row in db.execute(f"""SELECT job_id,attempt_number,started_at,finished_at,
            reason_code,CASE WHEN error LIKE 'Worker 中断%' THEN 'Worker 中断' END AS error
            FROM review_attempts WHERE job_id IN ({marks})""", [job["id"] for job in chunk]):
            attempts.setdefault(row["job_id"], []).append(dict(row))
        for job in chunk:
            timing = execution_summary(job, attempts.get(job["id"], []))
            values = {
                "queue": timing["first_queue_seconds"] if job["attempts"] else None,
                "execution": timing["cumulative_execution_seconds"]
                if timing["execution_complete"] else None,
                "elapsed": timing["total_elapsed_seconds"],
            }
            for key, value in values.items():
                if value is not None:
                    samples[key].append(value)
    result = []
    for key, durations in samples.items():
        ordered = sorted(durations)
        size = len(ordered)
        result.append({"key": key, "samples": size,
                       "p50": ordered[math.ceil(size * .5) - 1] if size else None,
                       "p90": ordered[math.ceil(size * .9) - 1] if size else None})
    return result


def _usage_by_day(db: sqlite3.Connection, repository_id: int | None, since: str,
                  until: str) -> dict[str, tuple[int, int]]:
    rows = db.execute("""WITH runs(finished_at,status,result) AS (
        SELECT a.finished_at,a.status,a.result_json
        FROM review_attempts a JOIN review_jobs j ON j.id=a.job_id
        WHERE a.finished_at>=? AND a.finished_at<? AND (? IS NULL OR j.repository_id=?)
        UNION ALL
        SELECT b.finished_at,b.status,b.result_json
        FROM review_recoveries b JOIN review_jobs j ON j.id=b.job_id
        WHERE b.started_at IS NOT NULL AND b.finished_at>=? AND b.finished_at<?
          AND (? IS NULL OR j.repository_id=?)
        UNION ALL
        SELECT j.finished_at,j.status,j.result_json
        FROM review_jobs j
        WHERE j.attempts>0 AND j.finished_at>=? AND j.finished_at<?
          AND (? IS NULL OR j.repository_id=?)
          AND NOT EXISTS (SELECT 1 FROM review_attempts a
            WHERE a.job_id=j.id AND a.attempt_number=j.attempts AND a.finished_at IS NOT NULL)
    ) SELECT date(finished_at),status,
      CASE WHEN json_valid(result) THEN json_extract(result,'$.usage') END
      FROM runs""", (since, until, repository_id, repository_id) * 3)
    daily: dict[str, tuple[int, int]] = {}
    for day, status, raw in rows:
        usage = json.loads(raw) if isinstance(raw, str) and raw.startswith("{") else {}
        values = {key: value for key in ("total_tokens", "input_tokens", "output_tokens")
                  if type(value := usage.get(key)) is int and value >= 0}
        tokens = values.get("total_tokens")
        if tokens is None and "input_tokens" in values and "output_tokens" in values:
            tokens = values["input_tokens"] + values["output_tokens"]
        if tokens is None and status == "skipped":
            tokens = 0
        known, missing = daily.get(day, (0, 0))
        daily[day] = known + (tokens or 0), missing + int(tokens is None)
    return daily


def dashboard_snapshot(db: sqlite3.Connection, repository_id: int | None, days: int,
                       quality: dict[str, Any]) -> dict[str, Any]:
    """按评审结束日、首次入队日及实际执行结束日分别归属，保留未知样本。"""

    since, until = quality["since"], quality["until"]
    previous = (datetime.fromisoformat(since) - timedelta(days=days)).isoformat(sep=" ")
    scope = (repository_id, repository_id)
    result_rows = [dict(row) for row in db.execute(f"""SELECT j.id,j.status,j.attempts,
        j.started_at,j.finished_at,j.created_at,
        COALESCE(json_extract(e.document_json,'$.version.terminal_state'),j.status)='complete'
          AS covered_complete,{_coverage_sql()} AS coverage,
        {FAILURE_CASE} AS failure_reason
        FROM review_jobs j LEFT JOIN ({EFFECTIVE}) e ON e.job_id=j.id WHERE {COMPLETED_SCOPE}
        AND j.finished_at>=? AND j.finished_at<? AND (? IS NULL OR j.repository_id=?)""",
        (previous, until, *scope))]
    current = [job for job in result_rows if job["finished_at"] >= since]
    prior = [job for job in result_rows if job["finished_at"] < since]
    publication: tuple[dict[str, int], dict[str, int]] = ({}, {})
    for period, status, count in db.execute(
            f"""SELECT o.created_at>=? AS period,COALESCE(p.status,'unlinked') AS state,COUNT(*)
                {PUBLICATION_SCOPE} GROUP BY period,state""", (since, previous, until, *scope)):
        publication[period][status] = count
    prior_feedback = dict(db.execute(f"{QUALITY_CTE} SELECT {COUNTS} FROM scoped",
                                    (*scope, previous, since, previous, since)).fetchone())
    coverage = _coverage(current)
    failures: dict[str, int] = {}
    completed: dict[str, int] = {}
    for job in current:
        if job["status"] == "failed":
            code = job["failure_reason"]
            failures[code] = failures.get(code, 0) + 1
        if job["covered_complete"]:
            day = job["finished_at"][:10]
            completed[day] = completed.get(day, 0) + 1
    enqueued = dict(db.execute("""SELECT date(created_at),COUNT(*) FROM review_jobs
        WHERE created_at>=? AND created_at<? AND (? IS NULL OR repository_id=?)
        GROUP BY date(created_at)""", (since, until, *scope)))
    usage = _usage_by_day(db, repository_id, since, until)
    return {
        "current": _rates(current, quality["summary"], sum(publication[1].values()),
                          publication[1].get("sent", 0), coverage),
        "previous": _rates(prior, prior_feedback, sum(publication[0].values()),
                           publication[0].get("sent", 0), _coverage(prior)),
        "publication_counts": publication[1],
        "coverage": coverage,
        "failures": [
            {"key": key, "label": FAILURE_REASONS[key], "count": count}
            for key, count in sorted(failures.items(), key=lambda item: (-item[1], item[0]))
        ],
        "timings": _duration(db, current),
        "trend": [{"day": point["day"], "queued": enqueued.get(point["day"], 0),
                   "completed": completed.get(point["day"], 0), "findings": point["total"],
                   "tokens": usage.get(point["day"], (0, 0))[0],
                   "unknown_runs": usage.get(point["day"], (0, 0))[1]}
                  for point in quality["trend"]],
    }


def dashboard_failures(db: sqlite3.Connection, repository_id: int | None,
                       since: str, until: str, reason: str | None,
                       page: int) -> dict[str, Any]:
    """沿用饼图的失败状态、原因桶和闭开时间窗，按完成日期分页。"""

    where = f"""j.status='failed' AND j.superseded=0 AND j.finished_at>=? AND j.finished_at<?
        AND (? IS NULL OR j.repository_id=?) AND (? IS NULL OR {FAILURE_CASE}=?)"""
    args = (since, until, repository_id, repository_id, reason, reason)
    count = db.execute(f"SELECT COUNT(*) FROM review_jobs j WHERE {where}", args).fetchone()[0]
    items = db.execute(f"""SELECT j.id,r.name AS repository_name,j.finished_at,
        {FAILURE_CASE} AS reason FROM review_jobs j JOIN repositories r ON r.id=j.repository_id
        WHERE {where} ORDER BY j.finished_at DESC,j.id DESC LIMIT 10 OFFSET ?""",
        (*args, (page - 1) * 10))
    return {"total": count, "items": [dict(row) | {"label": FAILURE_REASONS[row["reason"]]}
                                     for row in items]}


def publication_failures(db: sqlite3.Connection, repository_id: int | None,
                         since: str, until: str, page: int) -> dict[str, Any]:
    """按生成时间分页，同一任务中的多条失败评论分别计数。"""

    scope = PUBLICATION_SCOPE + " AND p.status='failed'"
    args = (since, until, repository_id, repository_id)
    total = db.execute(f"SELECT COUNT(*) {scope}", args).fetchone()[0]
    rows = db.execute(f"""SELECT o.id,o.job_id,o.attempt_number,o.comment_index,o.created_at
        {scope} ORDER BY o.created_at DESC,o.id DESC LIMIT 10 OFFSET ?""",
                      (*args, (page - 1) * 10))
    return {"total": total, "items": [dict(row) for row in rows]}
