"""查询任务分页和构造脱敏报告；不运行 Git 或读取原始 OCR 工件。"""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Literal

from ocr_manager.model_pricing import estimate_cost
from ocr_manager.review_effective import status_sql
from ocr_manager.review_observability import enrich_jobs
from ocr_manager.review_quality import ALL_FINDINGS_WINDOW, QUALITY_CTE
from ocr_manager.storage import Store
from ocr_manager.task_issue_summary import LIST_STATUS_CTE, TASK_FACTS_CTE, attach_task_facts


def task_view_clause(view: str | None) -> str | None:
    """快捷视图与首页共用口径；同一输入被后续完整评审覆盖后不再算未恢复异常。"""

    if view == "active":
        return (
            "j.superseded=0 AND (j.status IN ('queued','running') OR EXISTS (SELECT 1 FROM "
            "review_recoveries b WHERE b.job_id=j.id AND b.status IN ('queued','running')))"
        )
    if view == "notification_failed":
        return (
            "j.superseded=0 AND (EXISTS (SELECT 1 FROM notification_deliveries d "
            "WHERE d.job_id=j.id AND d.status='failed') OR EXISTS (SELECT 1 FROM "
            "review_recovery_deliveries s WHERE s.job_id=j.id AND s.source_attempt=j.attempts "
            "AND j.status='partial' AND s.status='failed'))"
        )
    if view == "attention":
        return f"""j.superseded=0 AND {status_sql()} IN ('failed','partial') AND NOT EXISTS (
            SELECT 1 FROM review_jobs n WHERE n.repository_id=j.repository_id
            AND n.mr_iid=j.mr_iid AND n.commit_sha=j.commit_sha
            AND COALESCE(n.base_sha,'')=COALESCE(j.base_sha,'')
            AND n.id>j.id AND {status_sql("n")}='complete')"""
    if view == "gate_blocked":
        return (
            "j.superseded=0 AND EXISTS (SELECT 1 FROM gitlab_gate_states g "
            "WHERE g.job_id=j.id AND g.decision IN "
            "('blocked_findings','blocked_partial','blocked_failed'))"
        )
    return None


def _job_filters(filters: dict[str, Any]) -> tuple[list[str], list[Any]]:
    """列表和详情导航共享筛选语义，字段名固定，用户值始终参数化。"""

    clauses: list[str] = []
    values: list[Any] = []
    view = task_view_clause(filters.get("view"))
    if view:
        clauses.append(f"({view})")
    # 默认按 MR 收口仅展示当前有效版本，避免同一 MR 多次推送刷屏；查历史或按 SHA 精查时放开。
    event_id = filters.get("event_id")
    if event_id is not None:
        # 事件包含实际复用的任务及历史版本，使用关联记录而非相同 MR 的任务集合。
        clauses.append("EXISTS (SELECT 1 FROM review_event_links l WHERE l.event_id=? AND l.job_id=j.id)")
        values.append(event_id)
    if not filters.get("include_superseded") and not filters.get("sha") and event_id is None:
        if filters.get("view") not in {
            "active", "notification_failed", "attention", "gate_blocked",
        }:
            clauses.append("j.superseded=0")
    for field in ("repository_id", "status", "target_branch", "mr_iid", "source"):
        if filters.get(field) is not None:
            clauses.append(f"{'f.list_status' if field == 'status' else f'j.{field}'}=?")
            values.append(filters[field])
    issue_state = filters.get("issue_state")
    issue_clauses = {
        "open": "f.open_count>0",
        "resolved": "f.resolved=1",
        "none": "f.no_findings=1",
        "unknown": "f.unknown=1",
    }
    if issue_state in issue_clauses:
        clauses.append(issue_clauses[issue_state])
    feedback_state = filters.get("feedback_state")
    if feedback_state in {"pending", "handled"}:
        # 与首页、发现列表共用有效主身份；任务自身不受首页日期窗口限制。
        condition = (
            "COUNT(*) FILTER(WHERE verdict IS NULL)>0"
            if feedback_state == "pending" else "COUNT(*) FILTER(WHERE verdict IS NULL)=0"
        )
        clauses.append(
            f"j.id IN ({QUALITY_CTE} SELECT job_id FROM scoped GROUP BY job_id HAVING {condition})"
        )
        values.extend(
            (
                None,
                None,
                *ALL_FINDINGS_WINDOW,
                *ALL_FINDINGS_WINDOW,
            )
        )
    if filters.get("notification_failed"):
        clauses.append(f"({task_view_clause('notification_failed')})")
    if filters.get("sha"):
        clauses.append("j.commit_sha LIKE ?")
        values.append(f"{filters['sha']}%")
    commit_author = (filters.get("commit_author") or "").strip()
    if author := filters.get("author"):
        clauses.append("trim(j.commit_author)=?")
        values.append(author)
    elif commit_author:
        clauses.append("instr(lower(j.commit_author),lower(?))>0")
        values.append(commit_author)
    for field, operator in (("since", ">="), ("until", "<=")):
        if filters.get(field):
            clauses.append(f"j.created_at {operator} ?")
            values.append(filters[field])
    return clauses, values


def list_review_authors(store: Store, repository_id: int | None,
                        scope: Literal["tasks", "findings"]) -> list[str]:
    """选项独立于当前页；发现范围只包含当前有效发现的来源作者。"""

    with store.connection() as db:
        if scope == "findings":
            rows = db.execute(f"""{QUALITY_CTE}
                SELECT DISTINCT trim(commit_author) AS author FROM scoped
                WHERE trim(commit_author)<>''""",
                (repository_id, repository_id, *ALL_FINDINGS_WINDOW, *ALL_FINDINGS_WINDOW))
        else:
            rows = db.execute("""SELECT DISTINCT trim(commit_author) AS author FROM review_jobs
                WHERE (? IS NULL OR repository_id=?) AND trim(commit_author)<>''""",
                (repository_id, repository_id))
        # 延续 SQLite NOCASE 只折叠 ASCII 的排序口径。
        ascii_case_fold = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")
        return sorted((str(row["author"]) for row in rows),
                      key=lambda name: (name.translate(ascii_case_fold), name))


def _task_facts_source(
    filters: dict[str, Any], *, force_list_status: bool = False
) -> tuple[str, str]:
    """按筛选条件选择最小 CTE，避免未按问题处置筛选时全表解析结果 JSON。"""

    if filters.get("issue_state") in {"open", "resolved", "none", "unknown"}:
        return f"{TASK_FACTS_CTE} ", " JOIN task_facts f ON f.job_id=j.id"
    if force_list_status or filters.get("status") is not None:
        return f"{LIST_STATUS_CTE} ", " JOIN task_facts f ON f.job_id=j.id"
    return "", ""


def search_jobs(store: Store, filters: dict[str, Any], page: int, page_size: int) -> dict[str, Any]:
    """使用参数化 SQL 检索全量历史，以 ID 降序稳定分页。"""

    clauses, values = _job_filters(filters)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    cte, facts_join = _task_facts_source(filters)
    with store.connection() as db:
        # 数量和数据在同一读事务内，避免 Worker 更新时出现自相矛盾的分页结果。
        db.execute("BEGIN")
        total = db.execute(
            f"""{cte}SELECT COUNT(*) FROM review_jobs j{facts_join}{where}""",
            values,
        ).fetchone()[0]
        rows = db.execute(
            f"""{cte}SELECT j.id, j.repository_id, j.event_id,
            j.mr_iid, j.commit_sha, j.commit_author,
            j.source,j.mr_state,j.superseded,j.ordinal,j.target_branch,j.status,
            j.error,j.attempts,
            j.failure_stage, j.started_at, j.created_at, j.finished_at,
            j.usage_json, j.config_snapshot,
            CASE WHEN json_valid(j.scope_json) THEN
              json_remove(j.scope_json,'$.newline_only_paths') END AS scope_json,
            j.reason_code, j.next_run_at,
            CASE WHEN json_valid(j.result_json) THEN
              json_extract(j.result_json,'$.failure_analysis.summary') END AS failure_summary,
            r.name AS repository_name,
            (SELECT COUNT(*) FROM review_issue_occurrences o WHERE o.job_id=j.id
              AND o.attempt_number=j.attempts AND o.recovery_id IS NULL) AS finding_count,
            (SELECT o.severity FROM review_issue_occurrences o WHERE o.job_id=j.id
              AND o.attempt_number=j.attempts AND o.recovery_id IS NULL ORDER BY CASE o.severity
              WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2
              WHEN 'low' THEN 1 ELSE 0 END DESC LIMIT 1) AS highest_severity,
            (SELECT d.status FROM notification_deliveries d WHERE d.job_id=j.id)
              AS delivery_status,
            (SELECT g.decision FROM gitlab_gate_states g WHERE g.job_id=j.id)
              AS gate_decision,
            (SELECT g.sync_status FROM gitlab_gate_states g WHERE g.job_id=j.id)
              AS gate_sync_status,
            CASE WHEN j.source='premerge' AND j.mr_iid>0 THEN
              (SELECT COUNT(*) FROM review_jobs m WHERE m.repository_id=j.repository_id
                AND m.mr_iid=j.mr_iid AND m.source='premerge')
            ELSE 1 END AS mr_revision_count FROM review_jobs j
            JOIN repositories r ON r.id=j.repository_id{facts_join}{where}
            ORDER BY j.id DESC LIMIT ? OFFSET ?""",
            [*values, page_size, (page - 1) * page_size],
        )
        items: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            raw_usage = item.pop("usage_json")
            raw_snapshot = item.pop("config_snapshot")
            usage = json.loads(raw_usage) if raw_usage else None
            snapshot = json.loads(raw_snapshot) if raw_snapshot else None
            item["usage"] = usage
            item["estimated_cost"] = estimate_cost(usage, snapshot)
            items.append(item)
        enrich_jobs(db, items)
        attach_task_facts(db, items)
        status_counts = _status_counts(db, filters)
        return {
            "items": items,
            "total": total,
            "page": page,
            "page_size": page_size,
            "status_counts": status_counts,
            "feedback_counts": _feedback_counts(db, filters),
            "gate_blocked_count": _gate_blocked_count(db, filters),
        }


def _gate_blocked_count(db: sqlite3.Connection, filters: dict[str, Any]) -> int:
    """门禁阻断快捷计数；忽略状态与自身视图，保留项目、来源与日期等筛选。"""

    base = dict(filters)
    base.pop("status", None)
    base["view"] = "gate_blocked"
    clauses, values = _job_filters(base)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    cte, facts_join = _task_facts_source(base)
    return int(
        db.execute(
            f"""{cte}SELECT COUNT(*) FROM review_jobs j{facts_join}{where}""",
            values,
        ).fetchone()[0]
    )


def _feedback_counts(db: sqlite3.Connection, filters: dict[str, Any]) -> dict[str, int]:
    """反馈分面忽略自身条件和分页，保留评审状态等条件；单次扫描同时统计待反馈与已反馈任务数。"""

    base = dict(filters)
    base.pop("feedback_state", None)
    if base.get("issue_state") in {"open", "resolved", "none", "unknown"}:
        counts: dict[str, int] = {}
        for state in ("pending", "handled"):
            clauses, values = _job_filters(base | {"feedback_state": state})
            where = " AND ".join(clauses)
            counts[state] = db.execute(
                f"""{TASK_FACTS_CTE} SELECT COUNT(*) FROM review_jobs j
                JOIN task_facts f ON f.job_id=j.id WHERE {where}""",
                values,
            ).fetchone()[0]
        return counts

    clauses, values = _job_filters(base)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    repo_id = base.get("repository_id")
    extra_cte = ""
    facts_join = ""
    if base.get("status") is not None:
        extra_cte = (
            ", task_facts AS ("
            "SELECT j.id AS job_id, COALESCE("
            "(SELECT b.status FROM review_recoveries b WHERE b.job_id=j.id "
            "AND b.source_attempt=j.attempts AND b.status IN ('queued','running') "
            "ORDER BY b.id DESC LIMIT 1), "
            "json_extract(e.document_json,'$.version.terminal_state'), j.status"
            ") AS list_status FROM review_jobs j LEFT JOIN effective e ON e.job_id=j.id)"
        )
        facts_join = " JOIN task_facts f ON f.job_id=j.id"
    row = db.execute(
        f"""{QUALITY_CTE}, feedback_jobs AS (
            SELECT job_id, COUNT(*) FILTER(WHERE verdict IS NULL) AS pending_cnt
            FROM scoped GROUP BY job_id
        ){extra_cte}
        SELECT
            COUNT(*) FILTER(WHERE fb.pending_cnt > 0) AS pending_count,
            COUNT(*) FILTER(WHERE fb.pending_cnt = 0) AS handled_count
        FROM review_jobs j
        JOIN feedback_jobs fb ON fb.job_id=j.id{facts_join}{where}""",
        (repo_id, repo_id, *ALL_FINDINGS_WINDOW, *ALL_FINDINGS_WINDOW, *values),
    ).fetchone()
    return {
        "pending": int(row["pending_count"]) if row else 0,
        "handled": int(row["handled_count"]) if row else 0,
    }


def _status_counts(db: sqlite3.Connection, filters: dict[str, Any]) -> dict[str, int]:
    """同一事务忽略状态导航自身条件和分页，保留项目、问题处置及通知条件。"""

    base = dict(filters)
    base.pop("status", None)
    if base.get("view") in {"active", "attention", "gate_blocked"}:
        base.pop("view", None)
    clauses, values = _job_filters(base)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    cte, facts_join = _task_facts_source(base, force_list_status=True)
    rows = db.execute(
        f"""{cte}SELECT f.list_status AS state,COUNT(*) AS count
        FROM review_jobs j{facts_join}{where} GROUP BY f.list_status""",
        values,
    )
    counts = {
        key: 0
        for key in ("queued", "running", "complete", "partial", "failed", "skipped", "cancelled")
    }
    for row in rows:
        if row["state"] in counts:
            counts[row["state"]] = row["count"]
    counts["total"] = sum(counts.values())
    return counts


def job_neighbors(store: Store, job_id: int, filters: dict[str, Any]) -> dict[str, int | None]:
    """查找降序列表中相邻任务，跨分页和编号空洞；当前任务消失时拒绝导航。"""

    clauses, values = _job_filters(filters)
    cte, facts_join = _task_facts_source(filters)
    with store.connection() as db:
        # 同一快照核对任务与邻项；状态已离开筛选时仍以当前编号作为导航锚点。
        db.execute("BEGIN")
        if db.execute("SELECT id FROM review_jobs WHERE id=?", (job_id,)).fetchone() is None:
            raise LookupError("任务不存在")
        neighbors: dict[str, int | None] = {}
        for direction, operator, order in (("previous_id", ">", "ASC"), ("next_id", "<", "DESC")):
            where = " AND ".join([*clauses, f"j.id {operator} ?"])
            row = db.execute(
                f"""{cte}SELECT j.id FROM review_jobs j{facts_join}
                WHERE {where} ORDER BY j.id {order} LIMIT 1""",
                [*values, job_id],
            ).fetchone()
            neighbors[direction] = row["id"] if row else None
        return neighbors


def set_job_stage(store: Store, job_id: int, stage: str) -> None:
    """阶段先持久化，进程中断后仍能定位最后执行步骤。"""

    with store.connection() as db:
        job = db.execute(
            "SELECT attempts,status,failure_stage FROM review_jobs WHERE id=?", (job_id,)
        ).fetchone()
        if not job or job["status"] != "running":
            return
        current = db.execute(
            "SELECT stage FROM review_stage_timings WHERE job_id=? AND finished_at IS NULL",
            (job_id,),
        ).fetchone()
        if current is None or current["stage"] != stage:
            db.execute(
                "UPDATE review_stage_timings SET finished_at=CURRENT_TIMESTAMP "
                "WHERE job_id=? AND finished_at IS NULL",
                (job_id,),
            )
            db.execute(
                "INSERT INTO review_stage_timings(job_id,attempt_number,stage) VALUES(?,?,?)",
                (job_id, job["attempts"], stage),
            )
        db.execute("UPDATE review_jobs SET failure_stage=? WHERE id=?", (stage, job_id))


def report_projection(job: dict[str, Any]) -> dict[str, Any]:
    """固定字段导出，覆盖项只导出数量，避免嵌套模型推理或工件路径泄漏。"""

    result = job.get("result") or {}
    manifest = result.get("manifest") or {}
    coverage = manifest.get("coverage") or {}
    preview = result.get("preview") or {}
    snapshot = public_snapshot(job.get("config_snapshot"))
    report: dict[str, Any] = {
        "job": {
            key: job.get(key)
            for key in (
                "id",
                "repository_id",
                "mr_iid",
                "commit_sha",
                "target_branch",
                "status",
                "failure_stage",
                "error",
                "attempts",
                "created_at",
                "finished_at",
            )
        },
        "comments": result.get("comments", []),
        "effective_status": job.get("effective_status", job.get("status")),
        "effective_conclusion": job.get("effective_document"),
        "initial_cumulative_usage": job.get("initial_cumulative_usage"),
        "conclusions": job.get("conclusions"),
        "timing": job.get("timing"),
        "reason": job.get("reason"),
        "scope_analysis": job.get("scope_analysis"),
        "cumulative_usage": job.get("cumulative_usage"),
        "diagnostic": result.get("diagnostic"),
        "retry_summary": result.get("retry_summary"),
        "failure_analysis": result.get("failure_analysis"),
        "stage_timings": [
            {
                key: stage.get(key)
                for key in ("attempt_number", "stage", "started_at", "finished_at")
            }
            for stage in job.get("stage_timings", [])
        ],
        "usage": result.get("usage"),
        "estimated_cost": estimate_cost(result.get("usage"), snapshot),
        "coverage": {
            key: len(coverage.get(key) or [])
            for key in (
                "selected",
                "completed",
                "reused",
                "failed",
                "waived",
            )
        },
        "files": [
            {key: item.get(key) for key in ("path", "will_review", "exclude_reason")}
            for item in preview.get("files", [])
            if isinstance(item, dict)
        ],
        "changed_files": json.loads(job["changed_files"]) if job.get("changed_files") else [],
        "attempts": [
            {
                key: item.get(key)
                for key in (
                    "attempt_number",
                    "status",
                    "error",
                    "failure_stage",
                    "started_at",
                    "finished_at",
                    "scheduled_at",
                    "retry_ready_at",
                    "reason_code",
                )
            }
            for item in job["attempt_history"]
        ],
        "delivery": job.get("delivery"),
        "configuration": snapshot,
    }
    effective = job.get("effective_document")
    if effective:
        report["initial_review"] = {
            "status": job["status"],
            **{
                key: report[key]
                for key in (
                    "comments",
                    "coverage",
                    "reason",
                    "diagnostic",
                    "retry_summary",
                    "failure_analysis",
                    "usage",
                    "estimated_cost",
                )
            },
        }
        report["reason"] = {
            "code": job["effective_status"],
            "message": (
                "当前有效覆盖已完成；初审故障证据单独保留"
                if job["effective_status"] == "complete"
                else "补审后仍有失败覆盖；初审故障证据单独保留"
            ),
        }
        report["diagnostic"] = report["retry_summary"] = report["failure_analysis"] = None
        report["usage_scope"] = "initial_attempt"
        report["version_execution_usage"] = effective["execution_usage"]
        report["comments"] = effective["findings"]
        report["coverage"] = effective["version"]["coverage"]
        report["job"]["status"] = job["effective_status"]
    return report


def public_snapshot(raw: str | dict[str, Any] | None) -> dict[str, Any] | None:
    """快照仅展示配置事实，OCR 可执行文件的本机路径不进入报告。"""

    snapshot = json.loads(raw) if isinstance(raw, str) else raw
    if not snapshot:
        return None
    return snapshot | {
        "command": {key: value for key, value in snapshot["command"].items() if key != "path"}
    }
