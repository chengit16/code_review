"""MR 强合并门禁的领域判定、汇总渲染与短事务状态流转；不执行外部网络调用。"""

from __future__ import annotations

import json
import re
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any, Literal

Severity = Literal["critical", "high", "medium", "low"]

GATE_STATUS_NAME = "open-code-review/gate"
SEVERITIES: tuple[Severity, ...] = ("critical", "high", "medium", "low")
DEFAULT_BLOCK_SEVERITIES: tuple[Severity, ...] = ("critical", "high", "medium")
SEVERITY_LABELS: dict[str, str] = {
    "critical": "严重",
    "high": "高危",
    "medium": "中危",
    "low": "低危",
}
SEVERITY_RANK: dict[str, int] = {"critical": 4, "high": 3, "medium": 2, "low": 1}
BLOCKING_DECISIONS = frozenset({"blocked_findings", "blocked_partial", "blocked_failed"})
_SHA_RE = re.compile(r"^[0-9a-fA-F]{40}$")


@dataclass(frozen=True)
class GateEvaluation:
    """不可变门禁判定结果；供同步状态、汇总渲染与管理员撤销放行复用。"""

    decision: str
    desired_state: str
    description: str
    blocking_counts: dict[str, int]
    total_findings: int


def normalize_block_severities(values: Iterable[str]) -> list[Severity]:
    """校验并按严重度从高到低归一化阻断集合；至少选择一个级别。"""

    selected = {str(item).strip().lower() for item in values}
    if not selected or not selected.issubset(SEVERITIES):
        raise ValueError("阻断严重度仅允许 critical / high / medium / low，且至少选择一项")
    return [level for level in SEVERITIES if level in selected]


def parse_block_severities(raw: str | None) -> list[Severity]:
    """读取持久化 JSON 列表；缺失或损坏时保守回退到默认阻断级别。"""

    try:
        parsed = json.loads(raw or "null")
    except (ValueError, TypeError):
        return list(DEFAULT_BLOCK_SEVERITIES)
    if not isinstance(parsed, list):
        return list(DEFAULT_BLOCK_SEVERITIES)
    try:
        return normalize_block_severities(str(item) for item in parsed)
    except ValueError:
        return list(DEFAULT_BLOCK_SEVERITIES)


def comment_meets_minimum_severity(comment: dict[str, Any], minimum_severity: str) -> bool:
    """判断单条发现是否达到行内评论最低严重度门槛；low 包含全部发现。"""

    threshold = minimum_severity if minimum_severity in SEVERITY_RANK else "medium"
    if threshold == "low":
        return True
    level = str(comment.get("severity") or "").strip().lower()
    return SEVERITY_RANK.get(level, 0) >= SEVERITY_RANK[threshold]


def _format_counts(counts: dict[str, int]) -> str:
    parts = [
        f"{counts[level]} {SEVERITY_LABELS[level]}"
        for level in SEVERITIES
        if counts.get(level)
    ]
    return " / ".join(parts)


def evaluate_gate_decision(
    status: str,
    findings: list[dict[str, Any]],
    block_severities: Iterable[str],
    error: str | None = None,
) -> GateEvaluation:
    """按评审终态、发现级别与项目配置计算门禁结论；失败与取消默认阻断，部分完成按发现级别判定。"""

    levels = normalize_block_severities(block_severities)
    level_set = set(levels)
    counts = dict.fromkeys(SEVERITIES, 0)
    for item in findings:
        if isinstance(item, dict):
            sev = str(item.get("severity") or "").strip().lower()
            if sev in counts:
                counts[sev] += 1
    blocking_counts: dict[str, int] = {
        str(level): counts[level]
        for level in SEVERITIES
        if level in level_set and counts[level]
    }
    total = len(findings)

    if status == "skipped":
        return GateEvaluation(
            decision="pass",
            desired_state="success",
            description="合并门禁通过：本次变更无可审代码，自动放行",
            blocking_counts={},
            total_findings=0,
        )
    if status == "complete":
        if blocking_counts:
            summary = _format_counts(blocking_counts)
            return GateEvaluation(
                decision="blocked_findings",
                desired_state="failed",
                description=f"阻断合并：发现 {summary}，请修复后重试或联系管理员放行"[:240],
                blocking_counts=blocking_counts,
                total_findings=total,
            )
        if total > 0:
            desc = f"合并门禁通过：未发现阻断级问题（另有 {total} 条非阻断提示）"
        else:
            desc = "合并门禁通过：未发现阻断级代码缺陷"
        return GateEvaluation(
            decision="pass",
            desired_state="success",
            description=desc[:240],
            blocking_counts={},
            total_findings=total,
        )
    if status == "partial":
        if blocking_counts:
            summary = _format_counts(blocking_counts)
            desc = f"阻断合并：评审部分完成并发现 {summary}，请反馈、修复或联系管理员放行"
            return GateEvaluation(
                decision="blocked_findings",
                desired_state="failed",
                description=desc[:240],
                blocking_counts=blocking_counts,
                total_findings=total,
            )
        if total > 0:
            desc = f"合并门禁通过：评审部分完成，未发现阻断级问题（另有 {total} 条非阻断提示）"
        else:
            desc = "合并门禁通过：评审部分完成，未发现阻断级代码缺陷"
        return GateEvaluation(
            decision="pass",
            desired_state="success",
            description=desc[:240],
            blocking_counts={},
            total_findings=total,
        )
    if status == "cancelled":
        return GateEvaluation(
            decision="blocked_failed",
            desired_state="failed",
            description="阻断合并：评审已取消，请重新评审或联系管理员放行",
            blocking_counts=blocking_counts,
            total_findings=total,
        )
    hint = f"（{error[:80]}）" if error else ""
    return GateEvaluation(
        decision="blocked_failed",
        desired_state="failed",
        description=f"阻断合并：评审执行失败{hint}，请重审或联系管理员放行"[:240],
        blocking_counts=blocking_counts,
        total_findings=total,
    )


def read_gate_setting(db: sqlite3.Connection, repository_id: int) -> dict[str, Any]:
    """读取项目合并门禁配置；未配置项目默认关闭，阻断级别默认严重/高危/中危。"""

    row = db.execute(
        """SELECT enabled, block_severities, summary_comment_enabled,
                  helpful_release_enabled, reviewer_release_enabled, updated_at
        FROM gitlab_gate_settings WHERE repository_id=?""",
        (repository_id,),
    ).fetchone()
    if row is None:
        return {
            "enabled": False,
            "block_severities": list(DEFAULT_BLOCK_SEVERITIES),
            "summary_comment_enabled": True,
            "helpful_release_enabled": False,
            "reviewer_release_enabled": True,
            "updated_at": None,
        }
    return {
        "enabled": bool(row["enabled"]),
        "block_severities": parse_block_severities(row["block_severities"]),
        "summary_comment_enabled": bool(row["summary_comment_enabled"]),
        "helpful_release_enabled": bool(row["helpful_release_enabled"]),
        "reviewer_release_enabled": bool(row["reviewer_release_enabled"]),
        "updated_at": row["updated_at"],
    }


def read_gate_state(db: sqlite3.Connection, job_id: int) -> dict[str, Any] | None:
    """读取单任务门禁状态投影供详情页与 API 返回，不暴露内部凭据。"""

    row = db.execute("SELECT * FROM gitlab_gate_states WHERE job_id=?", (job_id,)).fetchone()
    if row is None:
        return None
    data = dict(row)
    try:
        blocking_counts = json.loads(data.get("blocking_counts_json") or "{}")
    except (ValueError, TypeError):
        blocking_counts = {}
    return {
        "job_id": int(data["job_id"]),
        "repository_id": int(data["repository_id"]),
        "mr_iid": int(data["mr_iid"]),
        "head_sha": str(data["head_sha"]),
        "attempt_number": int(data["attempt_number"]),
        "decision": str(data["decision"]),
        "base_decision": str(data["base_decision"]),
        "block_severities": parse_block_severities(data.get("block_severities")),
        "blocking_counts": blocking_counts if isinstance(blocking_counts, dict) else {},
        "total_findings": int(data["total_findings"]),
        "desired_state": str(data["desired_state"]),
        "desired_description": str(data["desired_description"]),
        "desired_revision": int(data["desired_revision"]),
        "synced_revision": int(data["synced_revision"]),
        "synced_state": data.get("synced_state"),
        "pipeline_id": int(data["pipeline_id"]) if data.get("pipeline_id") is not None else None,
        "sync_status": str(data["sync_status"]),
        "sync_attempts": int(data["sync_attempts"]),
        "sync_error": data.get("sync_error"),
        "synced_at": data.get("synced_at"),
        "summary_enabled": bool(data["summary_enabled"]),
        "summary_note_id": (
            int(data["summary_note_id"]) if data.get("summary_note_id") is not None else None
        ),
        "summary_sync_status": str(data["summary_sync_status"]),
        "summary_attempts": int(data["summary_attempts"]),
        "summary_error": data.get("summary_error"),
        "summary_synced_at": data.get("summary_synced_at"),
        "override_by": data.get("override_by"),
        "override_reason": data.get("override_reason"),
        "override_at": data.get("override_at"),
        "updated_at": data.get("updated_at"),
    }


def ensure_gate_pending(
    db: sqlite3.Connection,
    job_id: int,
    repository_id: int,
    mr_iid: int,
    head_sha: str,
    attempt_number: int = 0,
) -> bool:
    """合并前任务入队或重审时立即登记 pending 门禁，阻止审查未完成前抢跑合并。"""

    if mr_iid < 1 or not _SHA_RE.fullmatch(head_sha):
        return False
    setting = read_gate_setting(db, repository_id)
    if not setting["enabled"]:
        return False
    levels_json = json.dumps(setting["block_severities"])
    summary_enabled = 1 if setting["summary_comment_enabled"] else 0
    description = "AI 代码评审已排队，完成后更新合并门禁"
    db.execute(
        """INSERT INTO gitlab_gate_states (
            job_id, repository_id, mr_iid, head_sha, attempt_number,
            decision, base_decision, block_severities, blocking_counts_json, total_findings,
            desired_state, desired_description, desired_revision,
            sync_status, sync_attempts, next_sync_at, sync_error,
            summary_enabled, override_by, override_reason, override_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', 'pending', ?, '{}', 0,
            'pending', ?, 1, 'pending', 0, CURRENT_TIMESTAMP, NULL,
            ?, NULL, NULL, NULL, CURRENT_TIMESTAMP)
        ON CONFLICT(job_id) DO UPDATE SET
            attempt_number=excluded.attempt_number,
            decision='pending',
            base_decision='pending',
            block_severities=excluded.block_severities,
            blocking_counts_json='{}',
            total_findings=0,
            desired_state='pending',
            desired_description=excluded.desired_description,
            desired_revision=gitlab_gate_states.desired_revision + 1,
            sync_status='pending',
            sync_attempts=0,
            next_sync_at=CURRENT_TIMESTAMP,
            sync_error=NULL,
            summary_enabled=excluded.summary_enabled,
            override_by=NULL,
            override_reason=NULL,
            override_at=NULL,
            updated_at=CURRENT_TIMESTAMP""",
        (job_id, repository_id, mr_iid, head_sha.lower(), attempt_number,
         levels_json, description, summary_enabled),
    )
    return True


def mark_gate_running(db: sqlite3.Connection, job: dict[str, Any], attempt_number: int) -> None:
    """单 Worker 领取合并前任务时将门禁推进至 running。"""

    if job.get("source") != "premerge" or int(job.get("mr_iid") or 0) < 1:
        return
    setting = read_gate_setting(db, int(job["repository_id"]))
    existing = db.execute(
        "SELECT decision FROM gitlab_gate_states WHERE job_id=?", (job["id"],)
    ).fetchone()
    if existing is not None and existing["decision"] == "superseded":
        return
    if not setting["enabled"] and existing is None:
        return
    levels_json = json.dumps(setting["block_severities"])
    summary_enabled = 1 if setting["summary_comment_enabled"] else 0
    description = "AI 代码评审进行中，点击查看详情"
    db.execute(
        """INSERT INTO gitlab_gate_states (
            job_id, repository_id, mr_iid, head_sha, attempt_number,
            decision, base_decision, block_severities, blocking_counts_json, total_findings,
            desired_state, desired_description, desired_revision,
            sync_status, sync_attempts, next_sync_at, sync_error,
            summary_enabled, override_by, override_reason, override_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'running', 'running', ?, '{}', 0,
            'running', ?, 1, 'pending', 0, CURRENT_TIMESTAMP, NULL,
            ?, NULL, NULL, NULL, CURRENT_TIMESTAMP)
        ON CONFLICT(job_id) DO UPDATE SET
            attempt_number=excluded.attempt_number,
            decision='running',
            base_decision='running',
            block_severities=excluded.block_severities,
            desired_state='running',
            desired_description=excluded.desired_description,
            desired_revision=gitlab_gate_states.desired_revision + 1,
            sync_status='pending',
            sync_attempts=0,
            next_sync_at=CURRENT_TIMESTAMP,
            sync_error=NULL,
            summary_enabled=excluded.summary_enabled,
            override_by=NULL,
            override_reason=NULL,
            override_at=NULL,
            updated_at=CURRENT_TIMESTAMP""",
        (job["id"], job["repository_id"], job["mr_iid"], str(job["commit_sha"]).lower(),
         attempt_number, levels_json, description, summary_enabled),
    )


def mark_gate_running_pg(cur: Any, job: dict[str, Any], attempt_number: int) -> None:
    """多 Worker 原生 psycopg 事务内推进合并前门禁至 running。"""

    if job.get("source") != "premerge" or int(job.get("mr_iid") or 0) < 1:
        return
    cfg = cur.execute(
        """SELECT enabled, block_severities, summary_comment_enabled
        FROM gitlab_gate_settings WHERE repository_id = %s""",
        (job["repository_id"],),
    ).fetchone()
    existing = cur.execute(
        "SELECT decision FROM gitlab_gate_states WHERE job_id = %s",
        (job["id"],),
    ).fetchone()
    if existing is not None and existing["decision"] == "superseded":
        return
    enabled = bool(cfg and cfg["enabled"])
    if not enabled and existing is None:
        return
    levels_json = json.dumps(
        parse_block_severities(cfg["block_severities"] if cfg else None)
    )
    summary_enabled = 1 if (cfg["summary_comment_enabled"] if cfg else True) else 0
    description = "AI 代码评审进行中，点击查看详情"
    cur.execute(
        """INSERT INTO gitlab_gate_states (
            job_id, repository_id, mr_iid, head_sha, attempt_number,
            decision, base_decision, block_severities, blocking_counts_json, total_findings,
            desired_state, desired_description, desired_revision,
            sync_status, sync_attempts, next_sync_at, sync_error,
            summary_enabled, override_by, override_reason, override_at, updated_at
        ) VALUES (%s, %s, %s, %s, %s, 'running', 'running', %s, '{}', 0,
            'running', %s, 1, 'pending', 0, public.ocr_datetime('now'), NULL,
            %s, NULL, NULL, NULL, public.ocr_datetime('now'))
        ON CONFLICT (job_id) DO UPDATE SET
            attempt_number = EXCLUDED.attempt_number,
            decision = 'running',
            base_decision = 'running',
            block_severities = EXCLUDED.block_severities,
            desired_state = 'running',
            desired_description = EXCLUDED.desired_description,
            desired_revision = gitlab_gate_states.desired_revision + 1,
            sync_status = 'pending',
            sync_attempts = 0,
            next_sync_at = public.ocr_datetime('now'),
            sync_error = NULL,
            summary_enabled = EXCLUDED.summary_enabled,
            override_by = NULL,
            override_reason = NULL,
            override_at = NULL,
            updated_at = public.ocr_datetime('now')""",
        (job["id"], job["repository_id"], job["mr_iid"], str(job["commit_sha"]).lower(),
         attempt_number, levels_json, description, summary_enabled),
    )


def evaluate_gate_on_finish(
    db: sqlite3.Connection,
    job: dict[str, Any],
    attempt_number: int,
    status: str,
    findings: list[dict[str, Any]],
    error: str | None = None,
) -> None:
    """评审终态或补审提升后在同一短事务更新合并门禁与汇总评论目标态。"""

    if job.get("source") != "premerge" or int(job.get("mr_iid") or 0) < 1 or job.get("superseded"):
        return
    setting = read_gate_setting(db, int(job["repository_id"]))
    existing = db.execute(
        "SELECT decision FROM gitlab_gate_states WHERE job_id=?", (job["id"],)
    ).fetchone()
    if existing is not None and existing["decision"] == "superseded":
        return
    if not setting["enabled"] and existing is None:
        return
    evaluation = evaluate_gate_decision(status, findings, setting["block_severities"], error)
    levels_json = json.dumps(setting["block_severities"])
    counts_json = json.dumps(evaluation.blocking_counts, ensure_ascii=False)
    summary_enabled = 1 if setting["summary_comment_enabled"] else 0
    summary_status = "pending" if summary_enabled else "skipped"
    db.execute(
        """INSERT INTO gitlab_gate_states (
            job_id, repository_id, mr_iid, head_sha, attempt_number,
            decision, base_decision, block_severities, blocking_counts_json, total_findings,
            desired_state, desired_description, desired_revision,
            sync_status, sync_attempts, next_sync_at, sync_error,
            summary_enabled, summary_desired_revision, summary_sync_status,
            summary_attempts, summary_next_sync_at, summary_error,
            override_by, override_reason, override_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1,
            'pending', 0, CURRENT_TIMESTAMP, NULL,
            ?, ?, ?, 0, CURRENT_TIMESTAMP, NULL,
            NULL, NULL, NULL, CURRENT_TIMESTAMP)
        ON CONFLICT(job_id) DO UPDATE SET
            attempt_number=excluded.attempt_number,
            decision=excluded.decision,
            base_decision=excluded.base_decision,
            block_severities=excluded.block_severities,
            blocking_counts_json=excluded.blocking_counts_json,
            total_findings=excluded.total_findings,
            desired_state=excluded.desired_state,
            desired_description=excluded.desired_description,
            desired_revision=gitlab_gate_states.desired_revision + 1,
            sync_status='pending',
            sync_attempts=0,
            next_sync_at=CURRENT_TIMESTAMP,
            sync_error=NULL,
            summary_enabled=excluded.summary_enabled,
            summary_desired_revision=CASE WHEN excluded.summary_enabled=1
                THEN gitlab_gate_states.summary_desired_revision + 1
                ELSE gitlab_gate_states.summary_desired_revision END,
            summary_sync_status=excluded.summary_sync_status,
            summary_attempts=0,
            summary_next_sync_at=CURRENT_TIMESTAMP,
            summary_error=NULL,
            override_by=NULL,
            override_reason=NULL,
            override_at=NULL,
            updated_at=CURRENT_TIMESTAMP""",
        (job["id"], job["repository_id"], job["mr_iid"], str(job["commit_sha"]).lower(),
         attempt_number, evaluation.decision, evaluation.decision, levels_json, counts_json,
         evaluation.total_findings, evaluation.desired_state, evaluation.description,
         summary_enabled, 1 if summary_enabled else 0, summary_status),
    )


def evaluate_gate_on_finish_pg(
    cur: Any,
    job: dict[str, Any],
    attempt_number: int,
    status: str,
    findings: list[dict[str, Any]],
    error: str | None = None,
) -> None:
    """多 Worker 栅栏事务内按终态结果更新合并门禁与汇总评论目标态。"""

    if job.get("source") != "premerge" or int(job.get("mr_iid") or 0) < 1 or job.get("superseded"):
        return
    cfg = cur.execute(
        """SELECT enabled, block_severities, summary_comment_enabled
        FROM gitlab_gate_settings WHERE repository_id = %s""",
        (job["repository_id"],),
    ).fetchone()
    existing = cur.execute(
        "SELECT decision FROM gitlab_gate_states WHERE job_id = %s",
        (job["id"],),
    ).fetchone()
    if existing is not None and existing["decision"] == "superseded":
        return
    enabled = bool(cfg and cfg["enabled"])
    if not enabled and existing is None:
        return
    block_severities = parse_block_severities(cfg["block_severities"] if cfg else None)
    evaluation = evaluate_gate_decision(status, findings, block_severities, error)
    levels_json = json.dumps(block_severities)
    counts_json = json.dumps(evaluation.blocking_counts, ensure_ascii=False)
    summary_enabled = 1 if (cfg["summary_comment_enabled"] if cfg else True) else 0
    summary_status = "pending" if summary_enabled else "skipped"
    cur.execute(
        """INSERT INTO gitlab_gate_states (
            job_id, repository_id, mr_iid, head_sha, attempt_number,
            decision, base_decision, block_severities, blocking_counts_json, total_findings,
            desired_state, desired_description, desired_revision,
            sync_status, sync_attempts, next_sync_at, sync_error,
            summary_enabled, summary_desired_revision, summary_sync_status,
            summary_attempts, summary_next_sync_at, summary_error,
            override_by, override_reason, override_at, updated_at
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 1,
            'pending', 0, public.ocr_datetime('now'), NULL,
            %s, %s, %s, 0, public.ocr_datetime('now'), NULL,
            NULL, NULL, NULL, public.ocr_datetime('now'))
        ON CONFLICT (job_id) DO UPDATE SET
            attempt_number = EXCLUDED.attempt_number,
            decision = EXCLUDED.decision,
            base_decision = EXCLUDED.base_decision,
            block_severities = EXCLUDED.block_severities,
            blocking_counts_json = EXCLUDED.blocking_counts_json,
            total_findings = EXCLUDED.total_findings,
            desired_state = EXCLUDED.desired_state,
            desired_description = EXCLUDED.desired_description,
            desired_revision = gitlab_gate_states.desired_revision + 1,
            sync_status = 'pending',
            sync_attempts = 0,
            next_sync_at = public.ocr_datetime('now'),
            sync_error = NULL,
            summary_enabled = EXCLUDED.summary_enabled,
            summary_desired_revision = CASE WHEN EXCLUDED.summary_enabled = 1
                THEN gitlab_gate_states.summary_desired_revision + 1
                ELSE gitlab_gate_states.summary_desired_revision END,
            summary_sync_status = EXCLUDED.summary_sync_status,
            summary_attempts = 0,
            summary_next_sync_at = public.ocr_datetime('now'),
            summary_error = NULL,
            override_by = NULL,
            override_reason = NULL,
            override_at = NULL,
            updated_at = public.ocr_datetime('now')""",
        (job["id"], job["repository_id"], job["mr_iid"], str(job["commit_sha"]).lower(),
         attempt_number, evaluation.decision, evaluation.decision, levels_json, counts_json,
         evaluation.total_findings, evaluation.desired_state, evaluation.description,
         summary_enabled, 1 if summary_enabled else 0, summary_status),
    )


def reconcile_gate_after_feedback(db: sqlite3.Connection, job_id: int) -> bool:
    """在发现反馈写入或撤销后，按全部阻断项是否已反馈自动放行或恢复阻断门禁。"""

    gate = db.execute(
        "SELECT * FROM gitlab_gate_states WHERE job_id=?",
        (job_id,),
    ).fetchone()
    if gate is None:
        return False
    if (
        str(gate["base_decision"]) not in {"blocked_findings", "blocked_partial"}
        or str(gate["decision"]) not in {"blocked_findings", "blocked_partial", "pass"}
    ):
        return False
    job = db.execute(
        "SELECT superseded, cancel_requested FROM review_jobs WHERE id=?",
        (job_id,),
    ).fetchone()
    if job is None or job["superseded"] or job["cancel_requested"]:
        return False

    from ocr_manager.review_conclusions import read_conclusion

    try:
        current = read_conclusion(db, job_id)
    except LookupError:
        return False
    level_set = set(parse_block_severities(gate["block_severities"]))
    blocking = [
        item
        for item in current.findings
        if str(item.severity or "").strip().lower() in level_set
    ]
    current_decision = str(gate["decision"])
    if not blocking:
        if str(gate["base_decision"]) != "blocked_partial":
            return False
        if current_decision == "pass" and str(gate["desired_state"]) == "success":
            return False
        next_decision = "pass"
        next_state = "success"
        next_desc = "合并门禁通过：评审部分完成，未发现阻断级代码缺陷，自动放行"
    else:
        setting = read_gate_setting(db, int(gate["repository_id"]))
        helpful_release = bool(setting["helpful_release_enabled"])
        reviewer_release = bool(setting["reviewer_release_enabled"])
        allowed_verdicts = {"false_positive", "ignored"}
        if helpful_release:
            allowed_verdicts.add("helpful")
        allowed_roles = {"admin", "reviewer"} if reviewer_release else {"admin"}

        blocking_ids = [item.finding_id for item in blocking]
        placeholders = ",".join("?" for _ in blocking_ids)
        feedback_rows = db.execute(
            f"""SELECT finding_id, verdict, actor_role FROM review_finding_feedback
                WHERE finding_id IN ({placeholders})
                  AND verdict IN ('helpful', 'false_positive', 'ignored')""",
            tuple(blocking_ids),
        ).fetchall()
        feedback_by_id = {
            str(row["finding_id"]): (str(row["verdict"]), str(row["actor_role"]))
            for row in feedback_rows
        }
        satisfied_ids = {
            fid
            for fid, (verdict, role) in feedback_by_id.items()
            if verdict in allowed_verdicts and role in allowed_roles
        }
        unresolved = [item for item in blocking if item.finding_id not in satisfied_ids]

        if not unresolved:
            if current_decision == "pass" and str(gate["desired_state"]) == "success":
                return False
            next_decision = "pass"
            next_state = "success"
            next_desc = f"合并门禁通过：全部 {len(blocking)} 条阻断项已反馈确认，自动放行"
        else:
            unmarked_count = 0
            accepted_pending_fix = 0
            awaiting_admin = 0
            counts: dict[str, int] = dict.fromkeys(SEVERITIES, 0)
            for item in unresolved:
                sev = str(item.severity or "").strip().lower()
                if sev in counts:
                    counts[sev] += 1
                record = feedback_by_id.get(item.finding_id)
                if record is None:
                    unmarked_count += 1
                else:
                    verdict, role = record
                    if verdict == "helpful" and not helpful_release:
                        accepted_pending_fix += 1
                    elif role != "admin" and not reviewer_release:
                        awaiting_admin += 1
                    else:
                        unmarked_count += 1

            if unmarked_count == 0 and accepted_pending_fix > 0 and awaiting_admin == 0:
                next_desc = (
                    f"阻断合并：尚有 {accepted_pending_fix} 条已采纳阻断项待修复并重新推送，"
                    "或联系管理员放行"
                )[:240]
            elif unmarked_count == 0 and accepted_pending_fix == 0 and awaiting_admin > 0:
                next_desc = (
                    f"阻断合并：研发已完成全部阻断项反馈（{awaiting_admin} 条），"
                    "当前项目需管理员审核放行"
                )[:240]
            elif unmarked_count == 0:
                next_desc = (
                    f"阻断合并：尚有 {accepted_pending_fix} 条已采纳项待修复、"
                    f"{awaiting_admin} 条研发反馈待管理员审核放行"
                )[:240]
            else:
                summary = _format_counts(counts) or f"{len(unresolved)} 条阻断项"
                next_desc = (
                    f"阻断合并：尚有 {summary} 未满足放行条件，请反馈、修复或联系管理员放行"
                )[:240]

            if current_decision == "blocked_findings":
                if str(gate["desired_description"]) != next_desc:
                    db.execute(
                        """UPDATE gitlab_gate_states
                        SET desired_description=?, updated_at=CURRENT_TIMESTAMP
                        WHERE job_id=?""",
                        (next_desc, job_id),
                    )
                return False
            next_decision = "blocked_findings"
            next_state = "failed"

    summary_enabled = int(gate["summary_enabled"] or 0)
    db.execute(
        """UPDATE gitlab_gate_states
        SET decision=?,
            desired_state=?,
            desired_description=?,
            desired_revision=desired_revision + 1,
            sync_status='pending',
            sync_attempts=0,
            next_sync_at=CURRENT_TIMESTAMP,
            sync_error=NULL,
            summary_desired_revision=CASE WHEN ?=1 THEN summary_desired_revision + 1
                ELSE summary_desired_revision END,
            summary_sync_status=CASE WHEN ?=1 THEN 'pending' ELSE summary_sync_status END,
            summary_attempts=CASE WHEN ?=1 THEN 0 ELSE summary_attempts END,
            summary_next_sync_at=CASE WHEN ?=1 THEN CURRENT_TIMESTAMP ELSE summary_next_sync_at END,
            summary_error=CASE WHEN ?=1 THEN NULL ELSE summary_error END,
            updated_at=CURRENT_TIMESTAMP
        WHERE job_id=?""",
        (
            next_decision,
            next_state,
            next_desc,
            summary_enabled,
            summary_enabled,
            summary_enabled,
            summary_enabled,
            summary_enabled,
            job_id,
        ),
    )
    return True


def reconcile_blocked_gates(store: Any) -> int:
    """启动时校准所有未失效的阻断中门禁，确保已全部反馈的历史任务自动进入放行同步队列。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        rows = db.execute(
            """SELECT g.job_id
            FROM gitlab_gate_states g
            JOIN review_jobs j ON j.id=g.job_id
            WHERE g.base_decision IN ('blocked_findings', 'blocked_partial')
              AND g.decision IN ('blocked_findings', 'blocked_partial')
              AND j.superseded=0
              AND j.cancel_requested=0"""
        ).fetchall()
        updated = 0
        for row in rows:
            if reconcile_gate_after_feedback(db, int(row["job_id"])):
                updated += 1
        return updated


def supersede_gate(db: sqlite3.Connection, repository_id: int, mr_iid: int) -> None:
    """新提交替代旧 MR 版本时，停止旧版本未完成的门禁和汇总评论重试。"""

    db.execute(
        """UPDATE gitlab_gate_states
        SET decision='superseded',
            base_decision='superseded',
            sync_status=CASE WHEN sync_status IN ('pending','failed') THEN 'skipped'
                ELSE sync_status END,
            sync_error=CASE WHEN sync_status IN ('pending','failed') THEN '版本已被替代'
                ELSE sync_error END,
            summary_sync_status=CASE WHEN summary_sync_status IN ('pending','failed')
                THEN 'skipped' ELSE summary_sync_status END,
            summary_error=CASE WHEN summary_sync_status IN ('pending','failed')
                THEN '版本已被替代' ELSE summary_error END,
            updated_at=CURRENT_TIMESTAMP
        WHERE repository_id=? AND mr_iid=? AND job_id IN (
            SELECT id FROM review_jobs WHERE repository_id=? AND mr_iid=?
            AND source='premerge' AND superseded=1
        )""",
        (repository_id, mr_iid, repository_id, mr_iid),
    )


def render_summary_markdown(
    gate: dict[str, Any],
    findings: list[dict[str, Any]],
    detail_url: str | None,
) -> str:
    """生成单条原地更新的 MR 顶层汇总评论正文；聚焦阻断项并折叠低风险提示。"""

    decision = str(gate["decision"])
    short_sha = str(gate["head_sha"])[:8]
    levels = parse_block_severities(gate.get("block_severities"))
    level_set = set(levels)
    level_text = " / ".join(SEVERITY_LABELS[item] for item in levels)
    titles = {
        "pass": "✅ AI 代码评审合并门禁：通过",
        "blocked_findings": "🚫 AI 代码评审合并门禁：阻断合并",
        "blocked_partial": "🚫 AI 代码评审合并门禁：部分完成（已阻断）",
        "blocked_failed": "🚫 AI 代码评审合并门禁：评审未完成（已阻断）",
        "overridden": "⚠️ AI 代码评审合并门禁：已由管理员强制放行",
    }
    lines = [f"### {titles.get(decision, 'AI 代码评审合并门禁')}", ""]
    meta = (
        f"- **评审提交**：`{short_sha}`（第 {gate['attempt_number']} 次尝试）"
        f" | **阻断级别**：{level_text}"
    )
    if detail_url:
        meta += f" | [查看完整报告]({detail_url})"
    lines.append(meta)
    if decision == "overridden":
        actor = gate.get("override_by") or "管理员"
        reason = gate.get("override_reason") or "已人工确认放行"
        lines.append(
            f"- **管理员放行**：{actor}（原因：{reason}；仅对当前提交 `{short_sha}` 生效）"
        )
    elif decision == "pass" and str(gate.get("base_decision") or "") == "blocked_findings":
        lines.append(f"- **放行说明**：{gate['desired_description']}")
    elif decision in {"blocked_partial", "blocked_failed"}:
        lines.append(f"- **阻断说明**：{gate['desired_description']}")

    counts = dict.fromkeys(SEVERITIES, 0)
    blocking: list[dict[str, Any]] = []
    non_blocking: list[dict[str, Any]] = []
    for item in findings:
        if not isinstance(item, dict):
            continue
        sev = str(item.get("severity") or "").strip().lower()
        if sev in counts:
            counts[sev] += 1
        if sev in level_set:
            blocking.append(item)
        else:
            non_blocking.append(item)
    summary_counts = " · ".join(f"{SEVERITY_LABELS[level]} {counts[level]}" for level in SEVERITIES)
    lines.append(f"- **发现统计**：{summary_counts}（共 {len(findings)} 条）")

    if blocking:
        lines.extend(["", "#### 阻断项清单"])
        for index, item in enumerate(blocking[:20], start=1):
            sev = SEVERITY_LABELS.get(str(item.get("severity") or "").lower(), "未分级")
            path = str(item.get("path") or "未知文件")
            line_no = item.get("start_line")
            loc = f"`{path}:{line_no}`" if isinstance(line_no, int) and line_no > 0 else f"`{path}`"
            content = " ".join(str(item.get("content") or "").split())[:260]
            lines.append(f"{index}. **[{sev}]** {loc} — {content}")
        if len(blocking) > 20:
            lines.append(
                f"\n> 另有 {len(blocking) - 20} 条阻断项未展开，请前往评审报告查看完整详情。"
            )

    if non_blocking:
        lines.extend(["", f"<details><summary>非阻断提示（{len(non_blocking)} 条）</summary>", ""])
        for index, item in enumerate(non_blocking[:20], start=1):
            sev = SEVERITY_LABELS.get(str(item.get("severity") or "").lower(), "提示")
            path = str(item.get("path") or "未知文件")
            line_no = item.get("start_line")
            loc = f"`{path}:{line_no}`" if isinstance(line_no, int) and line_no > 0 else f"`{path}`"
            content = " ".join(str(item.get("content") or "").split())[:200]
            lines.append(f"{index}. **[{sev}]** {loc} — {content}")
        if len(non_blocking) > 20:
            lines.append(f"\n另有 {len(non_blocking) - 20} 条非阻断提示，请前往评审报告查看。")
        lines.append("</details>")
    return "\n".join(lines)
