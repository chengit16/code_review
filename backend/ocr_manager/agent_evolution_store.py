"""自动进化样本沉淀、语义追平度与四维归因查询、待观察池及进化台账存储层。"""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, cast

from pydantic import BaseModel, Field

from ocr_manager.agent_capabilities import get_default, get_scheme
from ocr_manager.agent_comparison_contracts import ComparisonCuration
from ocr_manager.agent_comparison_results import agent_result, ocr_result
from ocr_manager.agent_evolution_judge import (
    LlmUsage,
    ResolvedLlmEndpoint,
    StructuredCaller,
    build_training_payload,
    judge_ocr_vs_agent,
    path_was_truncated,
    resolve_role_endpoint,
)
from ocr_manager.agent_shadow_settings import read_shadow_settings_db
from ocr_manager.config import Settings
from ocr_manager.review_prototype.input import freeze_input
from ocr_manager.storage import Store

SampleRole = Literal["matched_positive", "missed_positive", "negative_guard", "clean_silent"]
GeneralizationStatus = Literal["generalizable", "pending_observation", "digested", "ignored"]


class AttributionBreakdown(BaseModel):
    """四类漏报归因的数量与占比统计。"""

    missing_skill: int = 0
    truncated_budget: int = 0
    missing_cross_file_context: int = 0
    project_specific: int = 0


class ParityDayPoint(BaseModel):
    """按日统计的对阿里 OCR 有效发现语义召回趋势点。"""

    day: str
    matched: int = 0
    missed: int = 0
    recall_rate: float | None = None


class DualPerformanceSummary(BaseModel):
    """近窗口期双路影子评审的样本量、平均耗时与 Token 消耗对比。"""

    completed_shadow_runs: int = 0
    failed_shadow_runs: int = 0
    avg_shadow_elapsed_seconds: float | None = None
    total_shadow_tokens: int = 0
    today_evolution_tokens: int = 0


class FineTuningReadiness(BaseModel):
    """M5 模型微调数据积累进度（SFT 正例、静默正例、DPO 误报反例）。"""

    sft_positive_count: int = 0
    clean_silent_count: int = 0
    dpo_negative_count: int = 0
    sft_target: int = 1500
    dpo_target: int = 500
    ready: bool = False


class EvolutionRunSummary(BaseModel):
    """进化批次台账读模型，包含 Skill 文本 Diff 与离线回放门禁成绩单。"""

    id: int
    trigger_source: str
    window_since: str
    window_until: str
    basis_scheme_id: int | None = None
    candidate_scheme_id: int | None = None
    status: str
    reason: str | None = None
    sample_summary: dict[str, Any] = Field(default_factory=dict)
    skill_diff: list[dict[str, Any]] = Field(default_factory=list)
    gate_metrics: dict[str, Any] = Field(default_factory=dict)
    token_usage: dict[str, Any] = Field(default_factory=dict)
    started_at: str
    finished_at: str | None = None


class EvolutionReplayItem(BaseModel):
    """单条样本在配对回放中的基线与候选对照结果。"""

    id: int
    sample_id: int
    baseline_review_id: int | None = None
    candidate_review_id: int | None = None
    baseline_matched: bool = False
    candidate_matched: bool = False
    baseline_finding_count: int = 0
    candidate_finding_count: int = 0
    extra_findings_verified_rate: float | None = None
    detail: dict[str, Any] = Field(default_factory=dict)
    created_at: str


class EvolutionRunDetail(EvolutionRunSummary):
    """进化批次详情，附加配对回放逐样本明细。"""

    replays: list[EvolutionReplayItem] = Field(default_factory=list)


class EvolutionSampleItem(BaseModel):
    """标准化进化样本及待观察池读模型，支持下钻至具体双评审任务。"""

    id: int
    job_id: int
    repository_id: int
    repository_name: str
    mr_group_key: str
    base_sha: str
    head_sha: str
    source_attempt_id: int | None = None
    agent_review_id: int | None = None
    scheme_id: int | None = None
    sample_role: str
    ocr_finding_id: str | None = None
    agent_finding_index: int | None = None
    match_verdict: str
    miss_category: str | None = None
    generalization_status: str
    abstracted_pattern: str | None = None
    judge_confidence: float | None = None
    judge_rationale: str | None = None
    path: str | None = None
    line: int | None = None
    created_at: str
    updated_at: str


class ParityDashboard(BaseModel):
    """追平度、漏报归因、待观察池与微调准备度全景看板。"""

    days: int
    default_scheme_id: int
    default_scheme_name: str
    matched_positive: int = 0
    missed_positive: int = 0
    negative_guard: int = 0
    clean_silent: int = 0
    semantic_recall_rate: float | None = None
    undigested_missing_skill: int = 0
    pending_observation_count: int = 0
    attribution: AttributionBreakdown = Field(default_factory=AttributionBreakdown)
    trend: list[ParityDayPoint] = Field(default_factory=list)
    performance: DualPerformanceSummary = Field(default_factory=DualPerformanceSummary)
    finetuning: FineTuningReadiness = Field(default_factory=FineTuningReadiness)
    recent_runs: list[EvolutionRunSummary] = Field(default_factory=list)


def _as_json(value: Any, default: Any) -> Any:
    if value is None:
        return default
    if isinstance(value, (dict, list)):
        return value
    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return default
    return default


def _mr_group_key(repository_id: int, mr_iid: int, target_branch: str) -> str:
    if mr_iid > 0:
        return f"repo:{repository_id}:mr:{mr_iid}"
    return f"repo:{repository_id}:branch:{target_branch}"


def _diff_excerpt_for_path(
    settings: Settings | None,
    repository_id: int,
    base_sha: str,
    head_sha: str,
    path: str,
) -> str:
    """尝试从本地固定 Git 对象提取目标文件差异片段；不可用时安静降级为空串。"""

    if settings is None or not path:
        return ""
    repo_dir = settings.data_dir / "repositories" / str(repository_id)
    if not repo_dir.is_dir():
        return ""
    try:
        snapshot = freeze_input(
            repo_dir,
            str(repository_id),
            base_sha,
            head_sha,
            rule_digest="",
            context_digest="",
        )
    except Exception:
        return ""
    chunks: list[str] = []
    for hunk in snapshot.hunks:
        if hunk.path != path:
            continue
        lines = [
            f"{rec.head_line or rec.base_line or 0}: {rec.text}"
            for rec in hunk.lines[:60]
        ]
        chunks.append("\n".join(lines))
    return "\n---\n".join(chunks)[:3500]


def _extract_agent_findings_list(row: sqlite3.Row) -> list[dict[str, Any]]:
    raw = row["result_json"]
    if not raw:
        return []
    try:
        doc = json.loads(str(raw))
    except ValueError:
        return []
    items = doc.get("findings") if isinstance(doc, dict) else None
    if not isinstance(items, list):
        return []
    result: list[dict[str, Any]] = []
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        raw_ev = item.get("evidence")
        evidence: dict[str, Any] = raw_ev if isinstance(raw_ev, dict) else {}
        result.append(
            {
                "index": idx,
                "path": str(evidence.get("path") or ""),
                "line": evidence.get("line"),
                "side": evidence.get("side"),
                "title": str(item.get("title") or ""),
                "trigger": str(item.get("trigger") or ""),
                "impact": str(item.get("impact") or ""),
                "excerpt": str(evidence.get("excerpt") or "")[:400],
            }
        )
    return result


def _extract_scheme_and_skills(row: sqlite3.Row) -> tuple[int | None, list[str]]:
    raw = row["capability_snapshot"] if "capability_snapshot" in row.keys() else None
    if not raw:
        return None, []
    try:
        doc = json.loads(str(raw))
    except ValueError:
        return None, []
    if not isinstance(doc, dict):
        return None, []
    scheme_id = doc.get("scheme_id")
    raw_skills = doc.get("skills")
    skills = raw_skills if isinstance(raw_skills, list) else []
    return (int(scheme_id) if isinstance(scheme_id, int) else None), [str(s) for s in skills]


def _upsert_sample(
    db: sqlite3.Connection,
    *,
    job_id: int,
    repository_id: int,
    mr_group_key: str,
    base_sha: str,
    head_sha: str,
    source_attempt_id: int | None,
    agent_review_id: int | None,
    scheme_id: int | None,
    sample_role: SampleRole,
    ocr_finding_id: str | None,
    agent_finding_index: int | None,
    match_verdict: str,
    miss_category: str | None,
    generalization_status: GeneralizationStatus,
    abstracted_pattern: str | None,
    judge_confidence: float | None,
    judge_rationale: str | None,
    training_payload: dict[str, Any],
) -> tuple[int, bool]:
    """按逻辑主键幂等写入或更新进化样本，已消化或管理员忽略的样本保留其处理状态。"""

    existing = db.execute(
        """SELECT id, generalization_status FROM agent_evolution_samples
           WHERE job_id=?
             AND agent_review_id IS ?
             AND sample_role=?
             AND ocr_finding_id IS ?
             AND agent_finding_index IS ?
           ORDER BY id DESC LIMIT 1""",
        (job_id, agent_review_id, sample_role, ocr_finding_id, agent_finding_index),
    ).fetchone()
    payload_text = json.dumps(training_payload, ensure_ascii=False)
    if existing is not None:
        keep_status = str(existing["generalization_status"])
        next_status = (
            keep_status if keep_status in {"digested", "ignored"} else generalization_status
        )
        db.execute(
            """UPDATE agent_evolution_samples SET
               scheme_id=?, match_verdict=?, miss_category=?, generalization_status=?,
               abstracted_pattern=?, judge_confidence=?, judge_rationale=?,
               training_payload=CAST(? AS jsonb), updated_at=CURRENT_TIMESTAMP
               WHERE id=?""",
            (
                scheme_id,
                match_verdict,
                miss_category,
                next_status,
                abstracted_pattern,
                judge_confidence,
                judge_rationale,
                payload_text,
                int(existing["id"]),
            ),
        )
        return int(existing["id"]), False

    cursor = db.execute(
        """INSERT INTO agent_evolution_samples (
               job_id, repository_id, mr_group_key, base_sha, head_sha,
               source_attempt_id, agent_review_id, scheme_id,
               sample_role, ocr_finding_id, agent_finding_index,
               match_verdict, miss_category, generalization_status,
               abstracted_pattern, judge_confidence, judge_rationale,
               training_payload
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CAST(? AS jsonb))""",
        (
            job_id,
            repository_id,
            mr_group_key,
            base_sha,
            head_sha,
            source_attempt_id,
            agent_review_id,
            scheme_id,
            sample_role,
            ocr_finding_id,
            agent_finding_index,
            match_verdict,
            miss_category,
            generalization_status,
            abstracted_pattern,
            judge_confidence,
            judge_rationale,
            payload_text,
        ),
    )
    assert cursor.lastrowid is not None
    return int(cursor.lastrowid), True


def _latest_shadow_run_for_attempt(
    db: sqlite3.Connection, job_id: int, attempt_id: int, attempt_number: int
) -> sqlite3.Row | None:
    return cast(
        sqlite3.Row | None,
        db.execute(
            """SELECT a.*, c.snapshot AS capability_snapshot
               FROM agent_reviews a
               LEFT JOIN agent_run_capabilities c ON c.run_id=a.id
               WHERE a.job_id=?
                 AND a.trigger_mode IN ('auto_shadow', 'manual')
                 AND a.status IN ('complete', 'partial')
                 AND (
                     a.source_attempt_id=?
                     OR (a.source_attempt_id IS NULL AND a.source_attempt_number=?)
                 )
               ORDER BY CASE WHEN a.trigger_mode='auto_shadow' THEN 0 ELSE 1 END, a.id DESC
               LIMIT 1""",
            (job_id, attempt_id, attempt_number),
        ).fetchone(),
    )


def daily_evolution_token_usage(db: sqlite3.Connection) -> int:
    """汇总当前 UTC 自然日所有进化与裁判批次已记录的 Token 消耗。"""

    row = db.execute(
        """SELECT COALESCE(SUM(
               COALESCE(NULLIF(token_usage_json->>'total_tokens', ''), '0')::bigint
           ), 0)
           FROM agent_evolution_runs
           WHERE started_at >= date('now')"""
    ).fetchone()
    return int(row[0]) if row and row[0] is not None else 0


def evolution_budget_exceeded(db: sqlite3.Connection) -> bool:
    """判断当日进化与语义裁判 Token 预算是否已达熔断上限。"""

    shadow = read_shadow_settings_db(db)
    if shadow.daily_evolution_token_limit <= 0:
        return False
    return daily_evolution_token_usage(db) >= shadow.daily_evolution_token_limit


def ingest_evolution_samples(
    store: Store,
    settings: Settings | None = None,
    *,
    since: str | None = None,
    judge_caller: StructuredCaller | None = None,
    clean_sample_limit: int = 10,
) -> dict[str, Any]:
    """扫描增量反馈与双评审人工裁定，执行语义对齐、四维归因与微调载荷预埋。"""

    window_since = since or (datetime.now(UTC) - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S")
    usage = LlmUsage()
    stats = {
        "processed_feedback": 0,
        "processed_curations": 0,
        "created_samples": 0,
        "updated_samples": 0,
        "matched_positive": 0,
        "missed_positive": 0,
        "negative_guard": 0,
        "clean_silent": 0,
        "missing_skill": 0,
        "truncated_budget": 0,
        "missing_cross_file_context": 0,
        "project_specific": 0,
    }

    # 1. 先短读事务抓取需要对齐的反馈条目、人工裁定和静默候选，避免长事务持锁调用模型。
    with store.connection() as db:
        endpoint: ResolvedLlmEndpoint | None = None
        if judge_caller is None and settings is not None:
            try:
                endpoint = resolve_role_endpoint(db, role="judge", master_key=settings.master_key)
            except ValueError:
                endpoint = None

        curation_rows = list(
            db.execute(
                """SELECT DISTINCT ON (c.agent_review_id)
                       c.agent_review_id, c.version, c.document, c.actor, c.created_at,
                       a.id, a.model_snapshot,
                       a.job_id, a.source_attempt_id, a.source_attempt_number,
                       a.base_sha, a.head_sha, a.result_json, a.progress_json,
                       a.input_manifest_json, a.reason, cap.snapshot AS capability_snapshot,
                       j.repository_id, j.mr_iid, j.target_branch,
                       COALESCE(
                           o.attempt_number, a.source_attempt_number, j.attempts
                       ) AS ocr_attempt,
                       COALESCE(o.status, j.status) AS ocr_status,
                       COALESCE(o.config_snapshot, a.ocr_snapshot_json) AS ocr_snapshot
                   FROM agent_comparison_curations c
                   JOIN agent_reviews a ON a.id=c.agent_review_id
                   JOIN review_jobs j ON j.id=a.job_id
                   LEFT JOIN review_attempts o ON o.id=a.source_attempt_id
                   LEFT JOIN agent_run_capabilities cap ON cap.run_id=a.id
                   WHERE c.created_at >= ?
                   ORDER BY c.agent_review_id, c.version DESC""",
                (window_since,),
            )
        )
        curated_pairs: set[tuple[int, str]] = set()
        curation_work: list[tuple[sqlite3.Row, list[dict[str, Any]], list[dict[str, Any]]]] = []
        for row in curation_rows:
            ocr = ocr_result(db, row)
            agent = agent_result(db, row)
            curation_work.append(
                (
                    row,
                    [item.model_dump() for item in ocr.findings],
                    [item.model_dump() for item in agent.findings],
                )
            )

        feedback_rows = list(
            db.execute(
                """SELECT f.finding_id, f.verdict, f.actor, f.updated_at,
                       o.job_id, o.attempt_number, o.comment_index, o.path,
                       o.start_line, o.content, o.category, o.severity,
                       a_att.id AS source_attempt_id,
                       j.repository_id, j.mr_iid, j.target_branch
                   FROM review_finding_feedback f
                   JOIN review_issue_occurrences o ON o.finding_id=f.finding_id
                   JOIN review_jobs j ON j.id=o.job_id
                   LEFT JOIN review_attempts a_att
                     ON a_att.job_id=o.job_id AND a_att.attempt_number=o.attempt_number
                   WHERE f.verdict IN ('helpful', 'fixed', 'false_positive')
                     AND f.updated_at >= ?
                   ORDER BY f.updated_at DESC, o.id DESC
                   LIMIT 200""",
                (window_since,),
            )
        )
        feedback_work: list[tuple[sqlite3.Row, sqlite3.Row]] = []
        for frow in feedback_rows:
            if frow["source_attempt_id"] is None:
                continue
            shadow_run = _latest_shadow_run_for_attempt(
                db,
                int(frow["job_id"]),
                int(frow["source_attempt_id"]),
                int(frow["attempt_number"]),
            )
            if shadow_run is not None:
                feedback_work.append((frow, shadow_run))

        clean_rows = list(
            db.execute(
                """SELECT a.id AS agent_review_id, a.job_id, a.source_attempt_id,
                       a.base_sha, a.head_sha, a.result_json, cap.snapshot AS capability_snapshot,
                       j.repository_id, j.mr_iid, j.target_branch,
                       att.result_json AS ocr_result_json
                   FROM agent_reviews a
                   JOIN review_jobs j ON j.id=a.job_id
                   JOIN review_attempts att ON att.id=a.source_attempt_id
                   LEFT JOIN agent_run_capabilities cap ON cap.run_id=a.id
                   WHERE a.trigger_mode='auto_shadow'
                     AND a.status='complete'
                     AND a.finished_at >= ?
                     AND NOT EXISTS (
                         SELECT 1 FROM review_finding_feedback f
                         JOIN review_issue_occurrences o ON o.finding_id=f.finding_id
                         WHERE o.job_id=a.job_id
                     )
                   ORDER BY a.id DESC
                   LIMIT ?""",
                (window_since, max(1, clean_sample_limit * 3)),
            )
        )

    pending_writes: list[dict[str, Any]] = []

    # 2. 优先处理双评审页人工裁定（最高置信度 1.0，覆盖自动裁判结论）。
    for row, ocr_findings, agent_findings in curation_work:
        stats["processed_curations"] += 1
        doc = ComparisonCuration.model_validate_json(str(row["document"]))
        ocr_by_id = {item["id"]: item for item in ocr_findings}
        agent_by_id = {item["id"]: item for item in agent_findings}
        scheme_id, active_skills = _extract_scheme_and_skills(row)
        group_key = _mr_group_key(
            int(row["repository_id"]), int(row["mr_iid"]), str(row["target_branch"])
        )
        matched_ocr_ids: set[str] = set()
        for group in doc.matches:
            for ocr_id in group.ocr_ids:
                matched_ocr_ids.add(ocr_id)
                ocr_item = ocr_by_id.get(ocr_id)
                agent_id = group.agent_ids[0]
                agent_idx = int(agent_id.split(":")[1])
                agent_item = agent_by_id.get(agent_id)
                curated_pairs.add((int(row["agent_review_id"]), ocr_id))
                path = str((ocr_item or agent_item or {}).get("path") or "")
                line = (ocr_item or agent_item or {}).get("line")
                pending_writes.append(
                    {
                        "job_id": int(row["job_id"]),
                        "repository_id": int(row["repository_id"]),
                        "mr_group_key": group_key,
                        "base_sha": str(row["base_sha"]),
                        "head_sha": str(row["head_sha"]),
                        "source_attempt_id": row["source_attempt_id"],
                        "agent_review_id": int(row["agent_review_id"]),
                        "scheme_id": scheme_id,
                        "sample_role": "matched_positive",
                        "ocr_finding_id": ocr_id,
                        "agent_finding_index": agent_idx,
                        "match_verdict": "matched",
                        "miss_category": None,
                        "generalization_status": "generalizable",
                        "abstracted_pattern": group.label,
                        "judge_confidence": 1.0,
                        "judge_rationale": f"人工裁定同根因匹配（{row['actor']}）",
                        "training_payload": build_training_payload(
                            sample_role="matched_positive",
                            path=path,
                            line=line,
                            ocr_finding=ocr_item,
                            agent_finding=agent_item,
                            active_skills=active_skills,
                            grounded_cot=[f"人工裁定同根因匹配：{group.label}"],
                        ),
                    }
                )
        for ev in doc.evaluations:
            if ev.verdict == "invalid":
                is_agent = ev.finding_id.startswith("agent:")
                item = agent_by_id.get(ev.finding_id) if is_agent else ocr_by_id.get(ev.finding_id)
                path = str((item or {}).get("path") or "")
                line = (item or {}).get("line")
                ev_agent_idx: int | None = int(ev.finding_id.split(":")[1]) if is_agent else None
                ocr_fid = None if is_agent else ev.finding_id
                if ocr_fid:
                    curated_pairs.add((int(row["agent_review_id"]), ocr_fid))
                pattern_text = (ev.note or (item or {}).get("title") or "人工裁定误报")[:200]
                rationale_text = f"人工裁定不成立（{row['actor']}）：{ev.note}".strip("：")
                pending_writes.append(
                    {
                        "job_id": int(row["job_id"]),
                        "repository_id": int(row["repository_id"]),
                        "mr_group_key": group_key,
                        "base_sha": str(row["base_sha"]),
                        "head_sha": str(row["head_sha"]),
                        "source_attempt_id": row["source_attempt_id"],
                        "agent_review_id": int(row["agent_review_id"]),
                        "scheme_id": scheme_id,
                        "sample_role": "negative_guard",
                        "ocr_finding_id": ocr_fid,
                        "agent_finding_index": ev_agent_idx,
                        "match_verdict": "false_positive_confirmed",
                        "miss_category": None,
                        "generalization_status": "generalizable",
                        "abstracted_pattern": pattern_text,
                        "judge_confidence": 1.0,
                        "judge_rationale": rationale_text,
                        "training_payload": build_training_payload(
                            sample_role="negative_guard",
                            path=path,
                            line=line,
                            ocr_finding=None if is_agent else item,
                            agent_finding=item if is_agent else None,
                            active_skills=active_skills,
                            grounded_cot=[f"人工裁定误报：{ev.note or '证据不成立'}"],
                        ),
                    }
                )
            elif (
                ev.verdict == "valid"
                and ev.finding_id.startswith("ocr:")
                and ev.finding_id not in matched_ocr_ids
            ):
                item = ocr_by_id.get(ev.finding_id)
                if item is None:
                    continue
                curated_pairs.add((int(row["agent_review_id"]), ev.finding_id))
                path = str(item.get("path") or "")
                truncated = path_was_truncated(
                    path,
                    reason=row["reason"],
                    input_manifest_json=row["input_manifest_json"],
                    result_json=row["result_json"],
                    progress_json=row["progress_json"],
                )
                miss_cat = "truncated_budget" if truncated else "missing_skill"
                pending_writes.append(
                    {
                        "job_id": int(row["job_id"]),
                        "repository_id": int(row["repository_id"]),
                        "mr_group_key": group_key,
                        "base_sha": str(row["base_sha"]),
                        "head_sha": str(row["head_sha"]),
                        "source_attempt_id": row["source_attempt_id"],
                        "agent_review_id": int(row["agent_review_id"]),
                        "scheme_id": scheme_id,
                        "sample_role": "missed_positive",
                        "ocr_finding_id": ev.finding_id,
                        "agent_finding_index": None,
                        "match_verdict": "missed",
                        "miss_category": miss_cat,
                        "generalization_status": "generalizable",
                        "abstracted_pattern": (ev.note or item.get("title") or "")[:200] or None,
                        "judge_confidence": 1.0,
                        "judge_rationale": f"人工裁定有效但 Agent 未命中（{row['actor']}）",
                        "training_payload": build_training_payload(
                            sample_role="missed_positive",
                            path=path,
                            line=item.get("line"),
                            ocr_finding=item,
                            active_skills=active_skills,
                            grounded_cot=[
                                f"人工裁定有效漏报：{ev.note or item.get('content', '')[:120]}"
                            ],
                        ),
                    }
                )

    # 3. 处理阿里 OCR 有效/误报反馈，调用语义裁判模型做对齐与四维漏报归因。
    for frow, shadow_run in feedback_work:
        stats["processed_feedback"] += 1
        agent_review_id = int(shadow_run["id"])
        ocr_ref = f"ocr:{int(frow['comment_index'])}"
        if (agent_review_id, ocr_ref) in curated_pairs:
            continue
        verdict = str(frow["verdict"])
        scheme_id, active_skills = _extract_scheme_and_skills(shadow_run)
        group_key = _mr_group_key(
            int(frow["repository_id"]), int(frow["mr_iid"]), str(frow["target_branch"])
        )
        ocr_finding_dict = {
            "finding_id": str(frow["finding_id"]),
            "path": str(frow["path"]),
            "line": int(frow["start_line"]) if frow["start_line"] is not None else None,
            "title": str(frow["category"] or "OCR 发现"),
            "severity": frow["severity"],
            "content": str(frow["content"]),
        }
        diff_excerpt = _diff_excerpt_for_path(
            settings,
            int(frow["repository_id"]),
            str(shadow_run["base_sha"]),
            str(shadow_run["head_sha"]),
            str(frow["path"]),
        )
        if verdict == "false_positive":
            pending_writes.append(
                {
                    "job_id": int(frow["job_id"]),
                    "repository_id": int(frow["repository_id"]),
                    "mr_group_key": group_key,
                    "base_sha": str(shadow_run["base_sha"]),
                    "head_sha": str(shadow_run["head_sha"]),
                    "source_attempt_id": int(frow["source_attempt_id"]),
                    "agent_review_id": agent_review_id,
                    "scheme_id": scheme_id,
                    "sample_role": "negative_guard",
                    "ocr_finding_id": str(frow["finding_id"]),
                    "agent_finding_index": None,
                    "match_verdict": "false_positive_confirmed",
                    "miss_category": None,
                    "generalization_status": "generalizable",
                    "abstracted_pattern": str(frow["content"])[:200],
                    "judge_confidence": 1.0,
                    "judge_rationale": f"研发反馈阿里 OCR 发现为误报（{frow['actor']}）",
                    "training_payload": build_training_payload(
                        sample_role="negative_guard",
                        path=str(frow["path"]),
                        line=ocr_finding_dict["line"],
                        ocr_finding=ocr_finding_dict,
                        active_skills=active_skills,
                        grounded_cot=["研发标记为 false_positive，作为降误报负例守卫"],
                        diff_excerpt=diff_excerpt,
                    ),
                }
            )
            continue

        agent_findings = _extract_agent_findings_list(shadow_run)
        truncated = path_was_truncated(
            str(frow["path"]),
            reason=shadow_run["reason"],
            input_manifest_json=shadow_run["input_manifest_json"],
            result_json=shadow_run["result_json"],
            progress_json=shadow_run["progress_json"],
        )
        judged, call_usage = judge_ocr_vs_agent(
            ocr_finding_dict,
            agent_findings,
            truncated=truncated,
            diff_excerpt=diff_excerpt,
            endpoint=endpoint,
            caller=judge_caller,
        )
        usage = usage.add(call_usage)
        if judged.match_verdict in {"matched", "partial"}:
            matched_idx = judged.matched_agent_index
            matched_agent = (
                agent_findings[matched_idx]
                if matched_idx is not None and 0 <= matched_idx < len(agent_findings)
                else None
            )
            pending_writes.append(
                {
                    "job_id": int(frow["job_id"]),
                    "repository_id": int(frow["repository_id"]),
                    "mr_group_key": group_key,
                    "base_sha": str(shadow_run["base_sha"]),
                    "head_sha": str(shadow_run["head_sha"]),
                    "source_attempt_id": int(frow["source_attempt_id"]),
                    "agent_review_id": agent_review_id,
                    "scheme_id": scheme_id,
                    "sample_role": "matched_positive",
                    "ocr_finding_id": str(frow["finding_id"]),
                    "agent_finding_index": matched_idx,
                    "match_verdict": judged.match_verdict,
                    "miss_category": None,
                    "generalization_status": "generalizable",
                    "abstracted_pattern": judged.abstracted_pattern,
                    "judge_confidence": judged.judge_confidence,
                    "judge_rationale": judged.judge_rationale,
                    "training_payload": build_training_payload(
                        sample_role="matched_positive",
                        path=str(frow["path"]),
                        line=ocr_finding_dict["line"],
                        ocr_finding=ocr_finding_dict,
                        agent_finding=matched_agent,
                        active_skills=active_skills,
                        grounded_cot=judged.grounded_cot,
                        diff_excerpt=diff_excerpt,
                    ),
                }
            )
        else:
            fallback_cat = "truncated_budget" if truncated else "missing_skill"
            miss_cat = judged.miss_category or fallback_cat
            gen_status: GeneralizationStatus = (
                "pending_observation" if miss_cat == "project_specific" else "generalizable"
            )
            pending_writes.append(
                {
                    "job_id": int(frow["job_id"]),
                    "repository_id": int(frow["repository_id"]),
                    "mr_group_key": group_key,
                    "base_sha": str(shadow_run["base_sha"]),
                    "head_sha": str(shadow_run["head_sha"]),
                    "source_attempt_id": int(frow["source_attempt_id"]),
                    "agent_review_id": agent_review_id,
                    "scheme_id": scheme_id,
                    "sample_role": "missed_positive",
                    "ocr_finding_id": str(frow["finding_id"]),
                    "agent_finding_index": None,
                    "match_verdict": "missed",
                    "miss_category": miss_cat,
                    "generalization_status": gen_status,
                    "abstracted_pattern": judged.abstracted_pattern,
                    "judge_confidence": judged.judge_confidence,
                    "judge_rationale": judged.judge_rationale,
                    "training_payload": build_training_payload(
                        sample_role="missed_positive",
                        path=str(frow["path"]),
                        line=ocr_finding_dict["line"],
                        ocr_finding=ocr_finding_dict,
                        active_skills=active_skills,
                        grounded_cot=judged.grounded_cot,
                        diff_excerpt=diff_excerpt,
                    ),
                }
            )

    # 4. 抽样双路零报警且无负面反馈的干净代码页，为 M5 SFT 维持 1:1~1:1.5 静默正例配比。
    clean_added = 0
    for crow in clean_rows:
        if clean_added >= clean_sample_limit:
            break
        agent_findings = _extract_agent_findings_list(crow)
        ocr_doc = _as_json(crow["ocr_result_json"], {})
        ocr_comments = ocr_doc.get("comments") if isinstance(ocr_doc, dict) else []
        if agent_findings or (isinstance(ocr_comments, list) and len(ocr_comments) > 0):
            continue
        clean_added += 1
        scheme_id, active_skills = _extract_scheme_and_skills(crow)
        group_key = _mr_group_key(
            int(crow["repository_id"]), int(crow["mr_iid"]), str(crow["target_branch"])
        )
        pending_writes.append(
            {
                "job_id": int(crow["job_id"]),
                "repository_id": int(crow["repository_id"]),
                "mr_group_key": group_key,
                "base_sha": str(crow["base_sha"]),
                "head_sha": str(crow["head_sha"]),
                "source_attempt_id": crow["source_attempt_id"],
                "agent_review_id": int(crow["agent_review_id"]),
                "scheme_id": scheme_id,
                "sample_role": "clean_silent",
                "ocr_finding_id": None,
                "agent_finding_index": None,
                "match_verdict": "clean",
                "miss_category": None,
                "generalization_status": "generalizable",
                "abstracted_pattern": "双路零报警干净变更",
                "judge_confidence": 1.0,
                "judge_rationale": "阿里 OCR 与自建 Agent 均零发现且无负面反馈",
                "training_payload": build_training_payload(
                    sample_role="clean_silent",
                    path="",
                    line=None,
                    active_skills=active_skills,
                    grounded_cot=["无实质缺陷，输出空 findings 数组保持静默"],
                ),
            }
        )

    # 5. 短写事务统一幂等落库并统计结果。
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        for item in pending_writes:
            _, created = _upsert_sample(db, **item)
            if created:
                stats["created_samples"] += 1
            else:
                stats["updated_samples"] += 1
            role = item["sample_role"]
            if role in stats:
                stats[role] += 1
            cat = item["miss_category"]
            if cat and cat in stats:
                stats[cat] += 1

    return {**stats, "token_usage": usage.to_dict()}


def _row_to_run_summary(row: sqlite3.Row) -> EvolutionRunSummary:
    return EvolutionRunSummary(
        id=int(row["id"]),
        trigger_source=str(row["trigger_source"]),
        window_since=str(row["window_since"]),
        window_until=str(row["window_until"]),
        basis_scheme_id=row["basis_scheme_id"],
        candidate_scheme_id=row["candidate_scheme_id"],
        status=str(row["status"]),
        reason=row["reason"],
        sample_summary=_as_json(row["sample_summary_json"], {}),
        skill_diff=_as_json(row["skill_diff_json"], []),
        gate_metrics=_as_json(row["gate_metrics_json"], {}),
        token_usage=_as_json(row["token_usage_json"], {}),
        started_at=str(row["started_at"]),
        finished_at=row["finished_at"],
    )


def list_evolution_runs(store: Store, *, limit: int = 20) -> list[EvolutionRunSummary]:
    """按时间倒序列出最近的自动进化批次台账。"""

    with store.connection() as db:
        rows = db.execute(
            "SELECT * FROM agent_evolution_runs ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
    return [_row_to_run_summary(row) for row in rows]


def get_evolution_run(store: Store, run_id: int) -> EvolutionRunDetail:
    """获取单次进化批次详情及其配对回放逐样本明细。"""

    with store.connection() as db:
        row = db.execute("SELECT * FROM agent_evolution_runs WHERE id=?", (run_id,)).fetchone()
        if row is None:
            raise LookupError("进化批次记录不存在")
        replay_rows = db.execute(
            "SELECT * FROM agent_evolution_replays WHERE evolution_run_id=? ORDER BY id",
            (run_id,),
        ).fetchall()
    summary = _row_to_run_summary(row)
    return EvolutionRunDetail(
        **summary.model_dump(),
        replays=[
            EvolutionReplayItem(
                id=int(item["id"]),
                sample_id=int(item["sample_id"]),
                baseline_review_id=item["baseline_review_id"],
                candidate_review_id=item["candidate_review_id"],
                baseline_matched=bool(item["baseline_matched"]),
                candidate_matched=bool(item["candidate_matched"]),
                baseline_finding_count=int(item["baseline_finding_count"]),
                candidate_finding_count=int(item["candidate_finding_count"]),
                extra_findings_verified_rate=item["extra_findings_verified_rate"],
                detail=_as_json(item["detail_json"], {}),
                created_at=str(item["created_at"]),
            )
            for item in replay_rows
        ],
    )


def list_evolution_samples(
    store: Store,
    *,
    sample_role: str | None = None,
    generalization_status: str | None = None,
    miss_category: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[EvolutionSampleItem]:
    """查询标准化进化样本或待观察样本池，附带仓库名与定位路径以便下钻。"""

    clauses: list[str] = []
    params: list[Any] = []
    if sample_role:
        clauses.append("s.sample_role=?")
        params.append(sample_role)
    if generalization_status:
        clauses.append("s.generalization_status=?")
        params.append(generalization_status)
    if miss_category:
        clauses.append("s.miss_category=?")
        params.append(miss_category)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.extend([limit, offset])
    with store.connection() as db:
        rows = db.execute(
            f"""SELECT s.*, r.name AS repository_name
                FROM agent_evolution_samples s
                JOIN repositories r ON r.id=s.repository_id
                {where}
                ORDER BY s.id DESC
                LIMIT ? OFFSET ?""",
            params,
        ).fetchall()
    items: list[EvolutionSampleItem] = []
    for row in rows:
        payload = _as_json(row["training_payload"], {})
        raw_line = payload.get("line") if isinstance(payload, dict) else None
        items.append(
            EvolutionSampleItem(
                id=int(row["id"]),
                job_id=int(row["job_id"]),
                repository_id=int(row["repository_id"]),
                repository_name=str(row["repository_name"]),
                mr_group_key=str(row["mr_group_key"]),
                base_sha=str(row["base_sha"]),
                head_sha=str(row["head_sha"]),
                source_attempt_id=row["source_attempt_id"],
                agent_review_id=row["agent_review_id"],
                scheme_id=row["scheme_id"],
                sample_role=str(row["sample_role"]),
                ocr_finding_id=row["ocr_finding_id"],
                agent_finding_index=row["agent_finding_index"],
                match_verdict=str(row["match_verdict"]),
                miss_category=row["miss_category"],
                generalization_status=str(row["generalization_status"]),
                abstracted_pattern=row["abstracted_pattern"],
                judge_confidence=row["judge_confidence"],
                judge_rationale=row["judge_rationale"],
                path=str(payload.get("path") or "") or None if isinstance(payload, dict) else None,
                line=int(raw_line) if isinstance(raw_line, int) else None,
                created_at=str(row["created_at"]),
                updated_at=str(row["updated_at"]),
            )
        )
    return items


def update_sample_status(
    store: Store,
    sample_id: int,
    status: Literal["generalizable", "pending_observation", "ignored"],
    actor: str,
) -> EvolutionSampleItem:
    """管理员手工调整待观察池样本状态（忽略或提升为可泛化待进化样本）。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT id, miss_category FROM agent_evolution_samples WHERE id=?", (sample_id,)
        ).fetchone()
        if row is None:
            raise LookupError("进化样本不存在")
        next_miss = row["miss_category"]
        if status == "generalizable" and next_miss == "project_specific":
            next_miss = "missing_skill"
        db.execute(
            """UPDATE agent_evolution_samples
               SET generalization_status=?, miss_category=?, updated_at=CURRENT_TIMESTAMP
               WHERE id=?""",
            (status, next_miss, sample_id),
        )
        db.execute(
            """INSERT INTO agent_capability_audit(actor,action,subject_id,change_json)
               VALUES (?,?,?,?)""",
            (
                actor,
                "evolution_sample_status",
                sample_id,
                json.dumps({"status": status, "miss_category": next_miss}, ensure_ascii=False),
            ),
        )
    items = list_evolution_samples(store, limit=1, offset=0)
    with store.connection() as db:
        updated = db.execute(
            """SELECT s.*, r.name AS repository_name
               FROM agent_evolution_samples s
               JOIN repositories r ON r.id=s.repository_id
               WHERE s.id=?""",
            (sample_id,),
        ).fetchone()
    assert updated is not None
    payload = _as_json(updated["training_payload"], {})
    raw_line = payload.get("line") if isinstance(payload, dict) else None
    del items
    return EvolutionSampleItem(
        id=int(updated["id"]),
        job_id=int(updated["job_id"]),
        repository_id=int(updated["repository_id"]),
        repository_name=str(updated["repository_name"]),
        mr_group_key=str(updated["mr_group_key"]),
        base_sha=str(updated["base_sha"]),
        head_sha=str(updated["head_sha"]),
        source_attempt_id=updated["source_attempt_id"],
        agent_review_id=updated["agent_review_id"],
        scheme_id=updated["scheme_id"],
        sample_role=str(updated["sample_role"]),
        ocr_finding_id=updated["ocr_finding_id"],
        agent_finding_index=updated["agent_finding_index"],
        match_verdict=str(updated["match_verdict"]),
        miss_category=updated["miss_category"],
        generalization_status=str(updated["generalization_status"]),
        abstracted_pattern=updated["abstracted_pattern"],
        judge_confidence=updated["judge_confidence"],
        judge_rationale=updated["judge_rationale"],
        path=str(payload.get("path") or "") or None if isinstance(payload, dict) else None,
        line=int(raw_line) if isinstance(raw_line, int) else None,
        created_at=str(updated["created_at"]),
        updated_at=str(updated["updated_at"]),
    )


def read_parity_dashboard(store: Store, *, days: int = 30) -> ParityDashboard:
    """聚合近 N 天对阿里 OCR 有效发现的语义召回率、四维漏报归因、双路性能与微调进度。"""

    since = (datetime.now(UTC) - timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")
    with store.connection() as db:
        db.execute("BEGIN")
        default_id = get_default(db)
        default_scheme = get_scheme(db, default_id)

        role_rows = db.execute(
            """SELECT sample_role, COUNT(*) AS cnt
               FROM agent_evolution_samples
               WHERE created_at >= ?
               GROUP BY sample_role""",
            (since,),
        ).fetchall()
        role_counts = {str(r["sample_role"]): int(r["cnt"]) for r in role_rows}

        attr_rows = db.execute(
            """SELECT miss_category, COUNT(*) AS cnt
               FROM agent_evolution_samples
               WHERE sample_role='missed_positive'
                 AND miss_category IS NOT NULL
                 AND created_at >= ?
               GROUP BY miss_category""",
            (since,),
        ).fetchall()
        attr_counts = {str(r["miss_category"]): int(r["cnt"]) for r in attr_rows}

        undigested_row = db.execute(
            """SELECT COUNT(*) FROM agent_evolution_samples
               WHERE sample_role='missed_positive'
                 AND miss_category='missing_skill'
                 AND generalization_status='generalizable'"""
        ).fetchone()
        pending_obs_row = db.execute(
            """SELECT COUNT(*) FROM agent_evolution_samples
               WHERE generalization_status='pending_observation'"""
        ).fetchone()

        trend_rows = db.execute(
            """SELECT substr(created_at, 1, 10) AS day,
                   SUM(CASE WHEN sample_role='matched_positive' THEN 1 ELSE 0 END) AS matched,
                   SUM(CASE WHEN sample_role='missed_positive' THEN 1 ELSE 0 END) AS missed
               FROM agent_evolution_samples
               WHERE sample_role IN ('matched_positive', 'missed_positive')
                 AND created_at >= ?
               GROUP BY substr(created_at, 1, 10)
               ORDER BY day ASC""",
            (since,),
        ).fetchall()

        perf_row = db.execute(
            """SELECT
                   SUM(CASE WHEN status IN ('complete', 'partial') THEN 1 ELSE 0 END) AS completed,
                   SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
                   AVG(
                       CASE WHEN status IN ('complete', 'partial')
                            AND started_at IS NOT NULL AND finished_at IS NOT NULL
                       THEN GREATEST(
                           0.0, (julianday(finished_at) - julianday(started_at)) * 86400.0
                       )
                       END
                   ) AS avg_elapsed
               FROM agent_reviews
               WHERE trigger_mode='auto_shadow' AND created_at >= ?""",
            (since,),
        ).fetchone()
        token_row = db.execute(
            """SELECT COALESCE(SUM(
                   COALESCE(c.prompt_tokens, 0) + COALESCE(c.completion_tokens, 0)
               ), 0)
               FROM agent_review_calls c
               JOIN agent_reviews a ON a.id=c.agent_review_id
               WHERE a.trigger_mode='auto_shadow' AND a.created_at >= ?""",
            (since,),
        ).fetchone()
        today_evo_tokens = daily_evolution_token_usage(db)

        ft_rows = db.execute(
            """SELECT sample_role, COUNT(*) AS cnt
               FROM agent_evolution_samples
               WHERE generalization_status <> 'ignored'
               GROUP BY sample_role"""
        ).fetchall()
        ft_counts = {str(r["sample_role"]): int(r["cnt"]) for r in ft_rows}

        run_rows = db.execute(
            "SELECT * FROM agent_evolution_runs ORDER BY id DESC LIMIT 10"
        ).fetchall()

    matched = role_counts.get("matched_positive", 0)
    missed = role_counts.get("missed_positive", 0)
    total_pos = matched + missed
    recall = round(matched / total_pos, 4) if total_pos > 0 else None

    trend: list[ParityDayPoint] = []
    for row in trend_rows:
        m = int(row["matched"] or 0)
        ms = int(row["missed"] or 0)
        trend.append(
            ParityDayPoint(
                day=str(row["day"]),
                matched=m,
                missed=ms,
                recall_rate=round(m / (m + ms), 4) if (m + ms) > 0 else None,
            )
        )

    sft_pos = ft_counts.get("matched_positive", 0) + ft_counts.get("missed_positive", 0)
    clean_cnt = ft_counts.get("clean_silent", 0)
    dpo_neg = ft_counts.get("negative_guard", 0)
    sft_total = sft_pos + clean_cnt

    return ParityDashboard(
        days=days,
        default_scheme_id=default_id,
        default_scheme_name=default_scheme.name,
        matched_positive=matched,
        missed_positive=missed,
        negative_guard=role_counts.get("negative_guard", 0),
        clean_silent=role_counts.get("clean_silent", 0),
        semantic_recall_rate=recall,
        undigested_missing_skill=int(undigested_row[0]) if undigested_row else 0,
        pending_observation_count=int(pending_obs_row[0]) if pending_obs_row else 0,
        attribution=AttributionBreakdown(
            missing_skill=attr_counts.get("missing_skill", 0),
            truncated_budget=attr_counts.get("truncated_budget", 0),
            missing_cross_file_context=attr_counts.get("missing_cross_file_context", 0),
            project_specific=attr_counts.get("project_specific", 0),
        ),
        trend=trend,
        performance=DualPerformanceSummary(
            completed_shadow_runs=int(perf_row["completed"] or 0) if perf_row else 0,
            failed_shadow_runs=int(perf_row["failed"] or 0) if perf_row else 0,
            avg_shadow_elapsed_seconds=(
                round(float(perf_row["avg_elapsed"]), 2)
                if perf_row and perf_row["avg_elapsed"] is not None
                else None
            ),
            total_shadow_tokens=int(token_row[0]) if token_row and token_row[0] is not None else 0,
            today_evolution_tokens=today_evo_tokens,
        ),
        finetuning=FineTuningReadiness(
            sft_positive_count=sft_pos,
            clean_silent_count=clean_cnt,
            dpo_negative_count=dpo_neg,
            sft_target=1500,
            dpo_target=500,
            ready=sft_total >= 1500 and dpo_neg >= 500,
        ),
        recent_runs=[_row_to_run_summary(r) for r in run_rows],
    )
