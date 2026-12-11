"""每日全自动 Skill 进化闭环：聚类提炼、配对回放三道误报防线、自动发布与线上滑窗自动回滚。"""

from __future__ import annotations

import json
import logging
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

from ocr_manager.agent_capabilities import (
    audit,
    check_scheme,
    freeze_capabilities,
    get_default,
    get_scheme,
    get_skills,
)
from ocr_manager.agent_capability_contracts import SchemeDocument, SkillVersion
from ocr_manager.agent_evolution_judge import (
    LlmUsage,
    ResolvedLlmEndpoint,
    SkillEvolutionPlan,
    StructuredCaller,
    generate_skill_evolution_plan,
    judge_ocr_vs_agent,
    resolve_role_endpoint,
    verify_extra_findings,
)
from ocr_manager.agent_evolution_store import (
    EvolutionRunDetail,
    _as_json,
    _diff_excerpt_for_path,
    _extract_agent_findings_list,
    evolution_budget_exceeded,
    get_evolution_run,
    ingest_evolution_samples,
)
from ocr_manager.agent_review_store import _context_digest as review_context_digest
from ocr_manager.agent_review_worker import execute as execute_agent_review
from ocr_manager.agent_shadow_settings import (
    read_shadow_settings_db,
    resolve_shadow_agent_config,
)
from ocr_manager.config import Settings
from ocr_manager.storage import Store

LOGGER = logging.getLogger(__name__)
SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")
EVOLUTION_LOCK_KEY = 6102026
MIN_MISSING_SKILL_TRIGGER = 3
MAX_SCHEME_SKILLS = 48
MAX_SKILL_BODY_LEN = 4000
ANCHOR_RETENTION_THRESHOLD = 0.95
DENSITY_INCREASE_CAP = 0.25
EXTRA_FINDING_VERIFIED_THRESHOLD = 0.80
ONLINE_WINDOW_SIZE = 20
ONLINE_MIN_RUNS = 5
ONLINE_FAIL_RATE_DELTA = 0.15
ONLINE_DENSITY_SURGE_RATIO = 2.0


@dataclass(frozen=True)
class ReplayExecution:
    """单次候选方案在历史样本上的配对回放执行结果。"""

    candidate_review_id: int | None
    status: str
    findings: list[dict[str, Any]]
    reason: str | None = None


ReplayRunner = Callable[[Store, Settings, dict[str, Any], int, int], ReplayExecution]


def _parse_findings_from_review(
    db: sqlite3.Connection, review_id: int | None
) -> list[dict[str, Any]]:
    if review_id is None:
        return []
    row = db.execute("SELECT result_json FROM agent_reviews WHERE id=?", (review_id,)).fetchone()
    if row is None:
        return []
    return _extract_agent_findings_list(row)


def _default_replay_runner(
    store: Store,
    settings: Settings,
    sample: dict[str, Any],
    candidate_scheme_id: int,
    evolution_run_id: int,
) -> ReplayExecution:
    """复用线上 Agent 执行器对固定历史提交运行候选方案（trigger_mode='evolution_replay'）。"""

    job_id = int(sample["job_id"])
    repository_id = int(sample["repository_id"])
    sample_id = int(sample["id"])
    request_key = f"evo:{evolution_run_id}:s:{sample_id}:c:{candidate_scheme_id}"

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        resolved = resolve_shadow_agent_config(
            db,
            store,
            settings,
            repository_id,
            require_auto_enabled=False,
            master_key=settings.master_key,
        )
        if resolved is None:
            return ReplayExecution(None, "skipped", [], reason="shadow_config_unavailable")
        config, _ = resolved
        scheme = get_scheme(db, candidate_scheme_id)
        capabilities = freeze_capabilities(db, scheme, repository_id, config, trial=True)
        source_attempt_id = sample.get("source_attempt_id")
        att_num = 1
        ocr_snapshot = None
        if source_attempt_id is not None:
            att = db.execute(
                "SELECT attempt_number, config_snapshot FROM review_attempts WHERE id=?",
                (source_attempt_id,),
            ).fetchone()
            if att is not None:
                att_num = int(att["attempt_number"])
                ocr_snapshot = att["config_snapshot"]
        job = db.execute(
            "SELECT config_hash, context_hint, context_json FROM review_jobs WHERE id=?",
            (job_id,),
        ).fetchone()
        ocr_hash = str(job["config_hash"]) if job and job["config_hash"] else ""
        context_digest = review_context_digest(job) if job is not None else ""
        baseline_review_id = sample.get("agent_review_id")
        if baseline_review_id is not None:
            baseline = db.execute(
                "SELECT ocr_config_hash, context_digest FROM agent_reviews WHERE id=?",
                (baseline_review_id,),
            ).fetchone()
            if baseline is not None:
                if baseline["ocr_config_hash"]:
                    ocr_hash = str(baseline["ocr_config_hash"])
                if baseline["context_digest"]:
                    context_digest = str(baseline["context_digest"])
        cursor = db.execute(
            """INSERT INTO agent_reviews(
                   job_id, source_attempt_id, source_attempt_number,
                   trigger_mode, ocr_snapshot_json, previous_id, request_key,
                   base_sha, head_sha, ocr_config_hash, context_digest,
                   model_snapshot, status, started_at
               ) VALUES (
                   ?,?,?,'evolution_replay',?,NULL,?,?,?,?,?,?,'running',CURRENT_TIMESTAMP
               )""",
            (
                job_id,
                source_attempt_id,
                att_num,
                ocr_snapshot,
                request_key,
                str(sample["base_sha"]),
                str(sample["head_sha"]),
                ocr_hash,
                context_digest,
                config.snapshot(None),
            ),
        )
        assert cursor.lastrowid is not None
        review_id = int(cursor.lastrowid)
        db.execute(
            "INSERT INTO agent_run_capabilities VALUES (?,?)",
            (review_id, capabilities.model_dump_json()),
        )

    execute_agent_review(store, settings, review_id)
    with store.connection() as db:
        row = db.execute(
            "SELECT status, reason, result_json FROM agent_reviews WHERE id=?", (review_id,)
        ).fetchone()
    if row is None:
        return ReplayExecution(review_id, "failed", [], reason="replay_row_missing")
    return ReplayExecution(
        candidate_review_id=review_id,
        status=str(row["status"]),
        findings=_extract_agent_findings_list(row),
        reason=str(row["reason"]) if row["reason"] else None,
    )


def _apply_skill_plan(
    db: sqlite3.Connection,
    basis_scheme_id: int,
    plan: SkillEvolutionPlan,
    actor: str = "agent-evolution",
) -> tuple[int, list[dict[str, Any]]]:
    """根据防膨胀计划创建不可变 Skill 版本并组装候选草稿方案，返回方案 ID 与文本 Diff。"""

    basis = get_scheme(db, basis_scheme_id)
    existing_skills = get_skills(db, basis.document)
    by_id: dict[int, SkillVersion] = {item.id: item for item in existing_skills}
    next_skill_ids = list(basis.document.skill_ids)
    diffs: list[dict[str, Any]] = []

    for action in plan.actions:
        if action.action == "retire":
            if action.target_skill_id is None or action.target_skill_id not in by_id:
                continue
            target = by_id[action.target_skill_id]
            next_skill_ids = [sid for sid in next_skill_ids if sid != target.id]
            diffs.append(
                {
                    "action": "retire",
                    "before_skill_id": target.id,
                    "after_skill_id": None,
                    "before": {"name": target.name, "pattern": target.pattern, "body": target.body},
                    "after": None,
                    "rationale": action.rationale,
                }
            )
            continue

        if not action.name or not action.pattern or not action.body:
            continue
        name = action.name.strip()[:100]
        pattern = action.pattern.strip()[:240]
        body = action.body.strip()[:MAX_SKILL_BODY_LEN]
        if not name or not pattern or not body:
            continue

        if action.action in {"merge", "refine"} and action.target_skill_id in by_id:
            target = by_id[action.target_skill_id]
            cursor = db.execute(
                "INSERT INTO agent_skills(name,pattern,body,actor) VALUES (?,?,?,?)",
                (name, pattern, body, actor),
            )
            assert cursor.lastrowid is not None
            new_skill_id = int(cursor.lastrowid)
            audit(db, actor, "skill_version", new_skill_id, evolved_from=target.id)
            next_skill_ids = [
                new_skill_id if sid == target.id else sid for sid in next_skill_ids
            ]
            diffs.append(
                {
                    "action": action.action,
                    "before_skill_id": target.id,
                    "after_skill_id": new_skill_id,
                    "before": {"name": target.name, "pattern": target.pattern, "body": target.body},
                    "after": {"name": name, "pattern": pattern, "body": body},
                    "rationale": action.rationale,
                }
            )
        elif action.action == "add":
            if len(next_skill_ids) >= MAX_SCHEME_SKILLS:
                continue
            cursor = db.execute(
                "INSERT INTO agent_skills(name,pattern,body,actor) VALUES (?,?,?,?)",
                (name, pattern, body, actor),
            )
            assert cursor.lastrowid is not None
            new_skill_id = int(cursor.lastrowid)
            audit(db, actor, "skill_version", new_skill_id)
            next_skill_ids.append(new_skill_id)
            diffs.append(
                {
                    "action": "add",
                    "before_skill_id": None,
                    "after_skill_id": new_skill_id,
                    "before": None,
                    "after": {"name": name, "pattern": pattern, "body": body},
                    "rationale": action.rationale,
                }
            )

    if not diffs:
        raise ValueError("进化计划未产生任何有效的 Skill 变更")

    deduped_ids = list(dict.fromkeys(next_skill_ids))[:MAX_SCHEME_SKILLS]
    steps = list(basis.document.steps)
    if deduped_ids and "skills" not in steps:
        steps = ["skills", *steps]
    next_doc = SchemeDocument(
        steps=steps,
        skill_ids=deduped_ids,
        files=list(basis.document.files),
        mcp=basis.document.mcp,
    )
    stamp = datetime.now(SHANGHAI_TZ).strftime("%Y%m%d-%H%M")
    scheme_name = f"自动进化方案 {stamp}"[:100]
    cursor = db.execute(
        """INSERT INTO agent_schemes(name,basis_id,document,state,actor)
           VALUES (?,?,?,'draft',?)""",
        (scheme_name, basis_scheme_id, next_doc.model_dump_json(), actor),
    )
    assert cursor.lastrowid is not None
    candidate_id = int(cursor.lastrowid)
    check_scheme(db, get_scheme(db, candidate_id), trial=True)
    audit(db, actor, "scheme_draft", candidate_id, basis_id=basis_scheme_id)
    return candidate_id, diffs


def _finding_matches_baseline(
    candidate: dict[str, Any], baseline_findings: list[dict[str, Any]]
) -> bool:
    c_path = str(candidate.get("path") or "")
    c_line = candidate.get("line")
    for base in baseline_findings:
        if str(base.get("path") or "") != c_path:
            continue
        b_line = base.get("line")
        if c_line is None or b_line is None or abs(int(c_line) - int(b_line)) <= 3:
            return True
    return False


def _sample_target_finding(sample: dict[str, Any]) -> dict[str, Any]:
    payload = _as_json(sample.get("training_payload"), {})
    if isinstance(payload, dict):
        target = payload.get("ocr_finding") or payload.get("agent_finding")
        if isinstance(target, dict):
            return target
        return {
            "path": str(payload.get("path") or ""),
            "line": payload.get("line"),
            "title": str(sample.get("abstracted_pattern") or "目标发现"),
            "content": str(sample.get("judge_rationale") or ""),
        }
    return {"path": "", "line": None, "title": "目标发现", "content": ""}


def _negative_guard_triggered(
    guard_target: dict[str, Any], findings: list[dict[str, Any]]
) -> bool:
    target_path = str(guard_target.get("path") or "")
    target_line = guard_target.get("line")
    for item in findings:
        if str(item.get("path") or "") != target_path:
            continue
        line = item.get("line")
        if target_line is None or line is None or abs(int(line) - int(target_line)) <= 8:
            return True
    return False


def _finish_evolution_run(
    store: Store,
    run_id: int,
    *,
    status: Literal["skipped", "rejected", "published", "rolled_back", "failed"],
    reason: str | None = None,
    candidate_scheme_id: int | None = None,
    sample_summary: dict[str, Any] | None = None,
    skill_diff: list[dict[str, Any]] | None = None,
    gate_metrics: dict[str, Any] | None = None,
    token_usage: dict[str, Any] | None = None,
) -> None:
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            """UPDATE agent_evolution_runs SET
               status=?, reason=?,
               candidate_scheme_id=COALESCE(?, candidate_scheme_id),
               sample_summary_json=COALESCE(CAST(? AS jsonb), sample_summary_json),
               skill_diff_json=COALESCE(CAST(? AS jsonb), skill_diff_json),
               gate_metrics_json=COALESCE(CAST(? AS jsonb), gate_metrics_json),
               token_usage_json=COALESCE(CAST(? AS jsonb), token_usage_json),
               finished_at=CURRENT_TIMESTAMP
               WHERE id=?""",
            (
                status,
                reason,
                candidate_scheme_id,
                json.dumps(sample_summary, ensure_ascii=False)
                if sample_summary is not None
                else None,
                json.dumps(skill_diff, ensure_ascii=False) if skill_diff is not None else None,
                json.dumps(gate_metrics, ensure_ascii=False) if gate_metrics is not None else None,
                json.dumps(token_usage, ensure_ascii=False) if token_usage is not None else None,
                run_id,
            ),
        )


def enqueue_manual_evolution_run(
    store: Store,
    *,
    actor: str,
    window_days: int = 30,
    force: bool = False,
) -> EvolutionRunDetail:
    """由 HTTP 管理接口登记手动进化任务（queued），避免在 Web 进程直接执行 Git/LLM。"""

    now_utc = datetime.now(UTC)
    window_until = now_utc.strftime("%Y-%m-%d %H:%M:%S")
    window_since = (now_utc - timedelta(days=window_days)).strftime("%Y-%m-%d %H:%M:%S")
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        active = db.execute(
            "SELECT id FROM agent_evolution_runs WHERE status IN ('queued', 'running') LIMIT 1"
        ).fetchone()
        if active is not None:
            raise ValueError(f"已有进化任务 #{int(active['id'])} 排队或执行中，请稍后再试")
        basis_scheme_id = get_default(db)
        cursor = db.execute(
            """INSERT INTO agent_evolution_runs(
                   trigger_source, window_since, window_until, basis_scheme_id,
                   status, sample_summary_json
               ) VALUES ('manual',?,?,?,'queued',CAST(? AS jsonb))""",
            (
                window_since,
                window_until,
                basis_scheme_id,
                json.dumps(
                    {"actor": actor, "window_days": window_days, "force": force},
                    ensure_ascii=False,
                ),
            ),
        )
        assert cursor.lastrowid is not None
        run_id = int(cursor.lastrowid)
        audit(db, actor, "evolution_manual_trigger", run_id, window_days=window_days, force=force)
    return get_evolution_run(store, run_id)


def run_evolution_cycle(
    store: Store,
    settings: Settings,
    *,
    trigger_source: Literal["scheduled", "manual"] = "scheduled",
    window_days: int = 30,
    min_missing_skill: int = MIN_MISSING_SKILL_TRIGGER,
    force: bool = False,
    skip_ingest: bool = False,
    existing_run_id: int | None = None,
    judge_caller: StructuredCaller | None = None,
    evolution_caller: StructuredCaller | None = None,
    replay_runner: ReplayRunner | None = None,
) -> EvolutionRunDetail:
    """执行完整五步每日自动 Skill 进化流水线（聚类 → 生成草稿 → 配对回放三防线 → 自动发布）。"""

    now_utc = datetime.now(UTC)
    window_until = now_utc.strftime("%Y-%m-%d %H:%M:%S")
    window_since = (now_utc - timedelta(days=window_days)).strftime("%Y-%m-%d %H:%M:%S")
    total_usage = LlmUsage()

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        basis_scheme_id = get_default(db)
        shadow = read_shadow_settings_db(db)
        budget_hit = evolution_budget_exceeded(db)
        if existing_run_id is not None:
            run_id = existing_run_id
            db.execute(
                """UPDATE agent_evolution_runs
                   SET status='running', basis_scheme_id=?, window_since=?, window_until=?
                   WHERE id=?""",
                (basis_scheme_id, window_since, window_until, run_id),
            )
        else:
            cursor = db.execute(
                """INSERT INTO agent_evolution_runs(
                       trigger_source, window_since, window_until, basis_scheme_id, status
                   ) VALUES (?,?,?,?,'running')""",
                (trigger_source, window_since, window_until, basis_scheme_id),
            )
            assert cursor.lastrowid is not None
            run_id = int(cursor.lastrowid)

    if budget_hit:
        _finish_evolution_run(
            store, run_id, status="skipped", reason="daily_evolution_budget_exceeded"
        )
        return get_evolution_run(store, run_id)

    try:
        # 1. Step 1 & Step 2：采集增量反馈与人工裁定，执行语义对齐和四维漏报归因。
        ingest_summary: dict[str, Any] = {}
        if not skip_ingest:
            ingest_summary = ingest_evolution_samples(
                store, settings, since=window_since, judge_caller=judge_caller
            )
            iu = ingest_summary.get("token_usage") or {}
            total_usage = total_usage.add(
                LlmUsage(
                    prompt_tokens=int(iu.get("prompt_tokens") or 0),
                    completion_tokens=int(iu.get("completion_tokens") or 0),
                    calls=int(iu.get("calls") or 0),
                )
            )

        # 2. Step 3：拉取未消化 missing_skill 样本、锚点与误报反例，校验触发门槛。
        with store.connection() as db:
            missed_rows = [
                dict(r)
                for r in db.execute(
                    """SELECT * FROM agent_evolution_samples
                       WHERE sample_role='missed_positive'
                         AND miss_category='missing_skill'
                         AND generalization_status='generalizable'
                       ORDER BY id DESC LIMIT 15"""
                ).fetchall()
            ]
            anchor_rows = [
                dict(r)
                for r in db.execute(
                    """SELECT * FROM agent_evolution_samples
                       WHERE sample_role='matched_positive'
                         AND generalization_status <> 'ignored'
                       ORDER BY id DESC LIMIT 20"""
                ).fetchall()
            ]
            neg_rows = [
                dict(r)
                for r in db.execute(
                    """SELECT * FROM agent_evolution_samples
                       WHERE sample_role='negative_guard'
                         AND generalization_status <> 'ignored'
                       ORDER BY id DESC LIMIT 15"""
                ).fetchall()
            ]
            basis_scheme = get_scheme(db, basis_scheme_id)
            current_skills = [
                {"id": s.id, "name": s.name, "pattern": s.pattern, "body": s.body}
                for s in get_skills(db, basis_scheme.document)
            ]
            evo_endpoint: ResolvedLlmEndpoint | None = None
            judge_endpoint: ResolvedLlmEndpoint | None = None
            if evolution_caller is None:
                try:
                    evo_endpoint = resolve_role_endpoint(
                        db, role="evolution", master_key=settings.master_key
                    )
                except ValueError:
                    evo_endpoint = None
            if judge_caller is None:
                try:
                    judge_endpoint = resolve_role_endpoint(
                        db, role="judge", master_key=settings.master_key
                    )
                except ValueError:
                    judge_endpoint = None

        sample_summary = {
            **ingest_summary,
            "undigested_missing_skill": len(missed_rows),
            "anchor_count": len(anchor_rows),
            "negative_guard_count": len(neg_rows),
        }
        threshold = 1 if force else min_missing_skill
        if len(missed_rows) < threshold:
            _finish_evolution_run(
                store,
                run_id,
                status="skipped",
                reason="insufficient_missing_skill_samples",
                sample_summary=sample_summary,
                token_usage=total_usage.to_dict(),
            )
            return get_evolution_run(store, run_id)

        # 调用进化强模型提炼结构化 Skill 修订动作（增/合/改/汰）。
        missed_briefs = [
            {
                "sample_id": r["id"],
                "abstracted_pattern": r["abstracted_pattern"],
                "judge_rationale": r["judge_rationale"],
                "target": _sample_target_finding(r),
            }
            for r in missed_rows
        ]
        neg_briefs = [
            {
                "sample_id": r["id"],
                "abstracted_pattern": r["abstracted_pattern"],
                "judge_rationale": r["judge_rationale"],
                "target": _sample_target_finding(r),
            }
            for r in neg_rows
        ]
        plan, evo_usage = generate_skill_evolution_plan(
            current_skills=current_skills,
            missed_samples=missed_briefs,
            negative_guards=neg_briefs,
            endpoint=evo_endpoint,
            caller=evolution_caller,
        )
        total_usage = total_usage.add(evo_usage)

        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            candidate_scheme_id, skill_diff = _apply_skill_plan(db, basis_scheme_id, plan)

        # 3. Step 4：执行离线配对回放并核验全部硬门禁与三道误报防线。
        runner = replay_runner or _default_replay_runner
        all_samples = [*missed_rows, *anchor_rows, *neg_rows]
        replay_cache: dict[tuple[int, str, str], ReplayExecution] = {}

        missed_repaired = 0
        missed_regressions = 0
        anchor_retained = 0
        baseline_neg_triggers = 0
        candidate_neg_triggers = 0
        baseline_findings_by_job: dict[tuple[int, str, str], int] = {}
        candidate_findings_by_job: dict[tuple[int, str, str], int] = {}
        extra_verified_scores: list[float] = []
        extra_total_count = 0
        extra_supported_count = 0
        repaired_sample_ids: list[int] = []
        failed_replay_job_keys: set[tuple[int, str, str]] = set()
        replay_failure_reasons: set[str] = set()

        for sample in all_samples:
            sample_id = int(sample["id"])
            job_key = (int(sample["job_id"]), str(sample["base_sha"]), str(sample["head_sha"]))
            if job_key not in replay_cache:
                replay_cache[job_key] = runner(
                    store, settings, sample, candidate_scheme_id, run_id
                )
            cand_exec = replay_cache[job_key]
            replay_ok = cand_exec.status in {"complete", "partial"}
            if not replay_ok:
                failed_replay_job_keys.add(job_key)
                replay_failure_reasons.add(cand_exec.reason or cand_exec.status)
            with store.connection() as db:
                base_findings = _parse_findings_from_review(db, sample.get("agent_review_id"))
            cand_findings = cand_exec.findings
            baseline_findings_by_job.setdefault(job_key, len(base_findings))
            candidate_findings_by_job.setdefault(job_key, len(cand_findings))

            target = _sample_target_finding(sample)
            role = str(sample["sample_role"])
            base_matched = role == "matched_positive"
            cand_matched = False
            sample_extra_rate: float | None = None
            detail: dict[str, Any] = {"sample_role": role, "candidate_status": cand_exec.status}
            if cand_exec.reason:
                detail["candidate_reason"] = cand_exec.reason

            if not replay_ok:
                detail["replay_failed"] = True
            elif role in {"missed_positive", "matched_positive"}:
                diff_excerpt = _diff_excerpt_for_path(
                    settings,
                    int(sample["repository_id"]),
                    str(sample["base_sha"]),
                    str(sample["head_sha"]),
                    str(target.get("path") or ""),
                )
                judged, j_usage = judge_ocr_vs_agent(
                    target,
                    cand_findings,
                    truncated=False,
                    diff_excerpt=diff_excerpt,
                    endpoint=judge_endpoint,
                    caller=judge_caller,
                )
                total_usage = total_usage.add(j_usage)
                cand_matched = judged.match_verdict in {"matched", "partial"}
                detail["judge_verdict"] = judged.match_verdict
                if role == "missed_positive":
                    if cand_matched and not base_matched:
                        missed_repaired += 1
                        repaired_sample_ids.append(sample_id)
                    elif base_matched and not cand_matched:
                        missed_regressions += 1
                elif role == "matched_positive" and cand_matched:
                    anchor_retained += 1
            elif role == "negative_guard":
                base_hit = _negative_guard_triggered(target, base_findings)
                cand_hit = _negative_guard_triggered(target, cand_findings)
                base_matched = base_hit
                cand_matched = cand_hit
                if base_hit:
                    baseline_neg_triggers += 1
                if cand_hit:
                    candidate_neg_triggers += 1
                detail["negative_triggered"] = cand_hit

            # 防线 ③：仅在回放成功完成时核验候选方案相对基线额外新增的发现。
            extra_findings = (
                [f for f in cand_findings if not _finding_matches_baseline(f, base_findings)]
                if replay_ok
                else []
            )
            if extra_findings:
                diff_excerpt = _diff_excerpt_for_path(
                    settings,
                    int(sample["repository_id"]),
                    str(sample["base_sha"]),
                    str(sample["head_sha"]),
                    str(extra_findings[0].get("path") or ""),
                )
                rate, v_details, v_usage = verify_extra_findings(
                    extra_findings,
                    diff_excerpt=diff_excerpt,
                    endpoint=judge_endpoint,
                    caller=judge_caller,
                )
                total_usage = total_usage.add(v_usage)
                sample_extra_rate = round(rate, 4)
                extra_verified_scores.append(rate)
                extra_total_count += len(extra_findings)
                extra_supported_count += sum(1 for d in v_details if d.get("supported"))
                detail["extra_verdicts"] = v_details

            with store.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                db.execute(
                    """INSERT INTO agent_evolution_replays(
                           evolution_run_id, sample_id, baseline_review_id, candidate_review_id,
                           baseline_matched, candidate_matched,
                           baseline_finding_count, candidate_finding_count,
                           extra_findings_verified_rate, detail_json
                       ) VALUES (?,?,?,?,?,?,?,?,?,CAST(? AS jsonb))
                       ON CONFLICT (evolution_run_id, sample_id) DO UPDATE SET
                           candidate_review_id=excluded.candidate_review_id,
                           candidate_matched=excluded.candidate_matched,
                           candidate_finding_count=excluded.candidate_finding_count,
                           extra_findings_verified_rate=excluded.extra_findings_verified_rate,
                           detail_json=excluded.detail_json""",
                    (
                        run_id,
                        sample_id,
                        sample.get("agent_review_id"),
                        cand_exec.candidate_review_id,
                        int(base_matched),
                        int(cand_matched),
                        len(base_findings),
                        len(cand_findings),
                        sample_extra_rate,
                        json.dumps(detail, ensure_ascii=False),
                    ),
                )

        replay_total_jobs = len(replay_cache)
        replay_failed_jobs = len(failed_replay_job_keys)
        sorted_failure_reasons = sorted(replay_failure_reasons)
        if replay_total_jobs > 0 and replay_failed_jobs == replay_total_jobs:
            reasons_label = ",".join(sorted_failure_reasons) or "unknown"
            _finish_evolution_run(
                store,
                run_id,
                status="failed",
                reason=f"候选方案离线回放全部失败（{reasons_label}）"[:400],
                candidate_scheme_id=candidate_scheme_id,
                sample_summary=sample_summary,
                skill_diff=skill_diff,
                gate_metrics={
                    "replay_total_jobs": replay_total_jobs,
                    "replay_failed_jobs": replay_failed_jobs,
                    "replay_failure_reasons": sorted_failure_reasons,
                    "passed": False,
                },
                token_usage=total_usage.to_dict(),
            )
            return get_evolution_run(store, run_id)

        anchor_retention = (anchor_retained / len(anchor_rows)) if anchor_rows else 1.0
        baseline_total_findings = sum(baseline_findings_by_job.values())
        candidate_total_findings = sum(candidate_findings_by_job.values())
        # 扣除本批已由裁判确认修复的真实漏报后，校验剩余发现密度增幅不得超过 25%，防止靠多报刷召回。
        non_repaired_candidate_findings = max(0, candidate_total_findings - missed_repaired)
        if baseline_total_findings > 0:
            density_increase = (
                non_repaired_candidate_findings - baseline_total_findings
            ) / baseline_total_findings
            density_ok = density_increase <= DENSITY_INCREASE_CAP
        else:
            density_increase = 0.0
            density_ok = non_repaired_candidate_findings <= 2
        extra_verified_rate = (
            (extra_supported_count / extra_total_count) if extra_total_count > 0 else 1.0
        )

        failed_gates: list[str] = []
        if replay_failed_jobs > 0:
            failed_gates.append("replay_execution_failed")
        if missed_repaired < 1 or missed_regressions > 0:
            failed_gates.append("missed_recall_no_net_gain")
        if anchor_retention < ANCHOR_RETENTION_THRESHOLD:
            failed_gates.append("anchor_retention_below_95pct")
        if candidate_neg_triggers > baseline_neg_triggers:
            failed_gates.append("negative_guard_regression")
        if not density_ok:
            failed_gates.append("finding_density_cap_exceeded")
        if extra_verified_rate < EXTRA_FINDING_VERIFIED_THRESHOLD:
            failed_gates.append("extra_findings_verification_below_80pct")

        gate_metrics = {
            "missed_total": len(missed_rows),
            "missed_repaired": missed_repaired,
            "missed_regressions": missed_regressions,
            "anchor_total": len(anchor_rows),
            "anchor_retained": anchor_retained,
            "anchor_retention_rate": round(anchor_retention, 4),
            "baseline_negative_triggers": baseline_neg_triggers,
            "candidate_negative_triggers": candidate_neg_triggers,
            "baseline_total_findings": baseline_total_findings,
            "candidate_total_findings": candidate_total_findings,
            "density_increase_ratio": round(density_increase, 4),
            "extra_findings_total": extra_total_count,
            "extra_findings_verified_rate": round(extra_verified_rate, 4),
            "replay_total_jobs": replay_total_jobs,
            "replay_failed_jobs": replay_failed_jobs,
            "replay_failure_reasons": sorted_failure_reasons,
            "failed_gates": failed_gates,
            "passed": len(failed_gates) == 0,
        }

        if failed_gates:
            _finish_evolution_run(
                store,
                run_id,
                status="rejected",
                reason=",".join(failed_gates),
                candidate_scheme_id=candidate_scheme_id,
                sample_summary=sample_summary,
                skill_diff=skill_diff,
                gate_metrics=gate_metrics,
                token_usage=total_usage.to_dict(),
            )
            return get_evolution_run(store, run_id)

        # 4. Step 5：门禁全绿时原子自动切流；若关闭自动发布则保留草稿等待人工发布。
        if not shadow.auto_publish_enabled:
            _finish_evolution_run(
                store,
                run_id,
                status="skipped",
                reason="auto_publish_disabled",
                candidate_scheme_id=candidate_scheme_id,
                sample_summary=sample_summary,
                skill_diff=skill_diff,
                gate_metrics=gate_metrics,
                token_usage=total_usage.to_dict(),
            )
            return get_evolution_run(store, run_id)

        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            current_default = get_default(db)
            if current_default != basis_scheme_id:
                db.execute(
                    """UPDATE agent_evolution_runs SET
                       status='rejected', reason='default_scheme_changed_concurrently',
                       candidate_scheme_id=?, sample_summary_json=CAST(? AS jsonb),
                       skill_diff_json=CAST(? AS jsonb), gate_metrics_json=CAST(? AS jsonb),
                       token_usage_json=CAST(? AS jsonb), finished_at=CURRENT_TIMESTAMP
                       WHERE id=?""",
                    (
                        candidate_scheme_id,
                        json.dumps(sample_summary, ensure_ascii=False),
                        json.dumps(skill_diff, ensure_ascii=False),
                        json.dumps(gate_metrics, ensure_ascii=False),
                        json.dumps(total_usage.to_dict(), ensure_ascii=False),
                        run_id,
                    ),
                )
                return get_evolution_run(store, run_id)

            db.execute(
                "UPDATE agent_schemes SET state='published' WHERE id=?", (candidate_scheme_id,)
            )
            db.execute(
                "UPDATE agent_scheme_default SET scheme_id=? WHERE id=1", (candidate_scheme_id,)
            )
            for sid in repaired_sample_ids:
                db.execute(
                    """UPDATE agent_evolution_samples
                       SET generalization_status='digested', updated_at=CURRENT_TIMESTAMP
                       WHERE id=?""",
                    (sid,),
                )
            audit(
                db,
                "agent-evolution",
                "evolution_auto_publish",
                candidate_scheme_id,
                run_id=run_id,
                before=basis_scheme_id,
                after=candidate_scheme_id,
                repaired_samples=len(repaired_sample_ids),
            )
            db.execute(
                """UPDATE agent_evolution_runs SET
                   status='published', reason='gates_passed',
                   candidate_scheme_id=?, sample_summary_json=CAST(? AS jsonb),
                   skill_diff_json=CAST(? AS jsonb), gate_metrics_json=CAST(? AS jsonb),
                   token_usage_json=CAST(? AS jsonb), finished_at=CURRENT_TIMESTAMP
                   WHERE id=?""",
                (
                    candidate_scheme_id,
                    json.dumps(sample_summary, ensure_ascii=False),
                    json.dumps(skill_diff, ensure_ascii=False),
                    json.dumps(gate_metrics, ensure_ascii=False),
                    json.dumps(total_usage.to_dict(), ensure_ascii=False),
                    run_id,
                ),
            )
        return get_evolution_run(store, run_id)
    except Exception as error:
        LOGGER.exception("自动 Skill 进化批次 #%s 执行失败", run_id)
        _finish_evolution_run(
            store,
            run_id,
            status="failed",
            reason=f"{type(error).__name__}: {error}"[:400],
            token_usage=total_usage.to_dict(),
        )
        return get_evolution_run(store, run_id)


def rollback_evolution_run(
    store: Store,
    run_id: int,
    *,
    actor: str,
    reason: str,
    pause_auto_publish: bool = False,
) -> EvolutionRunDetail:
    """将指定已发布进化批次原子回滚至 basis_scheme_id；自动回滚时同步暂停自动发布。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM agent_evolution_runs WHERE id=?", (run_id,)).fetchone()
        if row is None:
            raise LookupError("进化批次记录不存在")
        if str(row["status"]) != "published":
            raise ValueError("仅已发布的进化批次支持回滚")
        basis_id = row["basis_scheme_id"]
        cand_id = row["candidate_scheme_id"]
        if basis_id is None:
            raise ValueError("该进化批次缺少可恢复的上一稳定方案")
        basis = get_scheme(db, int(basis_id))
        if basis.state != "published":
            db.execute("UPDATE agent_schemes SET state='published' WHERE id=?", (basis.id,))
        current_default = get_default(db)
        if cand_id is not None and current_default == int(cand_id):
            db.execute("UPDATE agent_scheme_default SET scheme_id=? WHERE id=1", (basis.id,))
        db.execute(
            """UPDATE agent_evolution_runs
               SET status='rolled_back', reason=?, finished_at=CURRENT_TIMESTAMP
               WHERE id=?""",
            (reason[:400], run_id),
        )
        if pause_auto_publish:
            db.execute(
                """UPDATE agent_shadow_settings
                   SET auto_publish_enabled=0, version=version+1, updated_at=CURRENT_TIMESTAMP
                   WHERE id=1"""
            )
        audit(
            db,
            actor,
            "evolution_rollback",
            int(cand_id or basis.id),
            run_id=run_id,
            before=current_default,
            after=basis.id,
            reason=reason,
            pause_auto_publish=pause_auto_publish,
        )
    return get_evolution_run(store, run_id)


def _scheme_window_metrics(
    db: sqlite3.Connection, scheme_id: int, *, since: str | None = None
) -> dict[str, Any]:
    clauses = ["a.trigger_mode='auto_shadow'", "json_extract(c.snapshot,'$.scheme_id')=?"]
    params: list[Any] = [scheme_id]
    if since is not None:
        clauses.append("a.created_at >= ?")
        params.append(since)
    rows = db.execute(
        f"""SELECT a.id, a.status, a.reason, a.result_json
            FROM agent_reviews a
            JOIN agent_run_capabilities c ON c.run_id=a.id
            WHERE {' AND '.join(clauses)}
              AND a.status IN ('complete', 'partial', 'failed')
            ORDER BY a.id DESC
            LIMIT ?""",
        (*params, ONLINE_WINDOW_SIZE),
    ).fetchall()
    total = len(rows)
    failed = sum(
        1 for r in rows if str(r["status"]) == "failed" or str(r["reason"] or "") == "timeout"
    )
    finding_counts = [len(_extract_agent_findings_list(r)) for r in rows if r["status"] != "failed"]
    avg_findings = (sum(finding_counts) / len(finding_counts)) if finding_counts else 0.0
    run_ids = [int(r["id"]) for r in rows]
    curated_total = 0
    curated_invalid = 0
    for rid in run_ids:
        crow = db.execute(
            """SELECT document FROM agent_comparison_curations
               WHERE agent_review_id=? ORDER BY version DESC LIMIT 1""",
            (rid,),
        ).fetchone()
        if crow is None:
            continue
        doc = _as_json(crow["document"], {})
        for ev in doc.get("evaluations") or []:
            if isinstance(ev, dict) and str(ev.get("finding_id") or "").startswith("agent:"):
                curated_total += 1
                if ev.get("verdict") == "invalid":
                    curated_invalid += 1
    return {
        "total": total,
        "fail_rate": (failed / total) if total > 0 else 0.0,
        "avg_findings": avg_findings,
        "curated_total": curated_total,
        "curated_invalid_rate": (curated_invalid / curated_total) if curated_total > 0 else 0.0,
    }


def check_online_regression_and_rollback(
    store: Store, *, min_window_runs: int = ONLINE_MIN_RUNS
) -> EvolutionRunDetail | None:
    """监控最新已自动发布方案的线上滑窗指标；异常时自动回滚至上一稳定版并暂停自动发布。"""

    with store.connection() as db:
        shadow = read_shadow_settings_db(db)
        if not shadow.auto_rollback_enabled:
            return None
        current_default = get_default(db)
        latest = db.execute(
            """SELECT * FROM agent_evolution_runs
               WHERE status='published' AND candidate_scheme_id=?
               ORDER BY id DESC LIMIT 1""",
            (current_default,),
        ).fetchone()
        if latest is None or latest["basis_scheme_id"] is None:
            return None
        run_id = int(latest["id"])
        basis_id = int(latest["basis_scheme_id"])
        since = str(latest["finished_at"] or latest["started_at"])
        cand = _scheme_window_metrics(db, current_default, since=since)
        base = _scheme_window_metrics(db, basis_id)

    if cand["total"] < min_window_runs:
        return None
    reason: str | None = None
    if cand["fail_rate"] - base["fail_rate"] > ONLINE_FAIL_RATE_DELTA:
        reason = (
            f"online_failure_rate_regression: candidate={cand['fail_rate']:.2f}, "
            f"baseline={base['fail_rate']:.2f}"
        )
    elif (
        base["avg_findings"] > 0
        and cand["avg_findings"] > base["avg_findings"] * ONLINE_DENSITY_SURGE_RATIO
        and cand["avg_findings"] >= 2.0
    ):
        reason = (
            f"online_finding_density_surge: candidate={cand['avg_findings']:.2f}, "
            f"baseline={base['avg_findings']:.2f}"
        )
    elif cand["curated_total"] >= 4 and cand["curated_invalid_rate"] >= 0.50:
        reason = (
            f"online_curation_false_positive_surge: invalid_rate={cand['curated_invalid_rate']:.2f}"
        )

    if reason is None:
        return None
    LOGGER.warning("检测到线上指标异常，自动回滚进化批次 #%s：%s", run_id, reason)
    return rollback_evolution_run(
        store,
        run_id,
        actor="agent-evolution-guard",
        reason=reason,
        pause_auto_publish=True,
    )


def maybe_run_scheduled_evolution(store: Store, settings: Settings) -> bool:
    """由调度器周期调用：通过 PostgreSQL 咨询锁确保集群单节点执行回滚守护与每日定时进化。"""

    with store.connection() as lock_db:
        acquired = lock_db.execute(
            "SELECT pg_try_advisory_lock(?)", (EVOLUTION_LOCK_KEY,)
        ).fetchone()
        if not acquired or not acquired[0]:
            return False
        try:
            # 1. 先检查线上最新自动发布方案是否需要滑窗自动回滚。
            check_online_regression_and_rollback(store)

            # 2. 优先消费管理台提交的手动排队进化任务（queued -> running）。
            queued = lock_db.execute(
                """SELECT id, sample_summary_json FROM agent_evolution_runs
                   WHERE status='queued' ORDER BY id ASC LIMIT 1"""
            ).fetchone()
            if queued is not None:
                meta = _as_json(queued["sample_summary_json"], {})
                run_evolution_cycle(
                    store,
                    settings,
                    trigger_source="manual",
                    window_days=int(meta.get("window_days") or 30),
                    force=bool(meta.get("force")),
                    existing_run_id=int(queued["id"]),
                )
                return True

            # 3. 按 Asia/Shanghai 每日定时窗口触发一次全自动 Skill 进化。
            shadow = read_shadow_settings_db(lock_db)
            if not shadow.auto_shadow_enabled:
                return False
            now_sh = datetime.now(SHANGHAI_TZ)
            hh, mm = (int(part) for part in shadow.evolution_schedule_time.split(":"))
            scheduled_today = now_sh.replace(hour=hh, minute=mm, second=0, microsecond=0)
            if now_sh < scheduled_today:
                return False
            day_start_utc = (
                now_sh.replace(hour=0, minute=0, second=0, microsecond=0)
                .astimezone(UTC)
                .strftime("%Y-%m-%d %H:%M:%S")
            )
            already = lock_db.execute(
                """SELECT 1 FROM agent_evolution_runs
                   WHERE trigger_source='scheduled' AND started_at >= ? LIMIT 1""",
                (day_start_utc,),
            ).fetchone()
            if already is not None:
                return False
            run_evolution_cycle(store, settings, trigger_source="scheduled")
            return True
        finally:
            lock_db.execute("SELECT pg_advisory_unlock(?)", (EVOLUTION_LOCK_KEY,))
