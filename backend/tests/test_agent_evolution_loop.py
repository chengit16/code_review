"""验证 M2 语义裁判对齐/四维漏报归因/待观察池 与 M3 每日自动 Skill 进化/三道防线/自动回滚闭环。"""

from __future__ import annotations

import json
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from ocr_manager import agent_review_store as review_queue
from ocr_manager.agent_capabilities import get_default, get_scheme
from ocr_manager.agent_evolution_judge import (
    ExtraFindingsBatchOutput,
    ExtraFindingVerdict,
    JudgeAlignmentOutput,
    LlmUsage,
    ResolvedLlmEndpoint,
    SkillAction,
    SkillEvolutionPlan,
    call_structured_llm,
)
from ocr_manager.agent_evolution_store import (
    ingest_evolution_samples,
    list_evolution_samples,
    read_parity_dashboard,
)
from ocr_manager.agent_evolution_worker import (
    ReplayExecution,
    check_online_regression_and_rollback,
    run_evolution_cycle,
)
from ocr_manager.agent_shadow_settings import read_shadow_settings
from ocr_manager.api import create_app
from ocr_manager.config import Settings
from ocr_manager.review_prototype.input import DiffHunk, DiffLine, ReviewInput
from ocr_manager.review_prototype.result import HunkCoverage, ReviewResult
from ocr_manager.storage import Store
from pydantic import BaseModel

ADMIN = {"X-Admin-Token": "test-admin-token"}


def _seed_completed_dual_run(
    store: Store,
    *,
    project_id: int,
    mr_iid: int,
    ocr_comments: list[dict[str, Any]],
    agent_findings: list[dict[str, Any]],
    scheme_id: int = 1,
    agent_status: str = "complete",
    agent_reason: str | None = None,
    manifest_hunks: list[dict[str, Any]] | None = None,
    coverage: list[dict[str, Any]] | None = None,
) -> tuple[int, int, int, int, list[str]]:
    """构造已完成的阿里 OCR 初审 + 自建影子 Agent 双路结果，并返回各 OCR finding_id。"""

    with store.connection() as db:
        repo = db.execute(
            "SELECT id FROM repositories WHERE project_id=?", (project_id,)
        ).fetchone()
    if repo is None:
        repo_id = store.add_repository(
            {
                "name": f"进化测试仓库-{project_id}",
                "gitlab_url": "https://gitlab.example.test",
                "project_id": project_id,
                "remote_url": f"https://gitlab.example.test/team/evo-{project_id}.git",
                "target_branch": "main",
                "auth_kind": "secret",
                "webhook_secret": "cipher",
                "feishu_webhook": "",
            }
        )
    else:
        repo_id = int(repo["id"])

    head_sha = f"{uuid4().hex[:32]}00000000"
    base_sha = f"{uuid4().hex[:32]}11111111"
    assert store.add_event(repo_id, mr_iid, f"del-{uuid4().hex[:12]}", head_sha, None)
    event = store.next_event()
    assert event is not None
    store.finish_event(event["id"], [head_sha], {head_sha: ("cfg-hash", "rule-digest")}, None)
    job = store.next_job()
    assert job is not None
    job_id = int(job["id"])

    ocr_result_doc = {
        "summary": "初审完成",
        "comments": ocr_comments,
        "coverage": {
            "total": max(1, len(ocr_comments)),
            "reviewed": max(1, len(ocr_comments)),
        },
    }
    store.finish_job(job_id, "complete", None, ocr_result_doc, None)

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        att = db.execute(
            """SELECT id, attempt_number FROM review_attempts
               WHERE job_id=? ORDER BY id DESC LIMIT 1""",
            (job_id,),
        ).fetchone()
        assert att is not None
        attempt_id = int(att["id"])
        attempt_number = int(att["attempt_number"])

        occ_rows = db.execute(
            """SELECT finding_id FROM review_issue_occurrences
               WHERE job_id=? AND attempt_number=? ORDER BY comment_index ASC""",
            (job_id, attempt_number),
        ).fetchall()
        finding_ids = [str(r["finding_id"]) for r in occ_rows]

        default_path = ocr_comments[0]["path"] if ocr_comments else "app.py"
        manifest_json = json.dumps(
            {
                "hunks": manifest_hunks
                or [{"id": 1, "path": default_path, "records": 20}],
                "excluded_paths": [],
                "rule_versions": {},
            },
            ensure_ascii=False,
        )
        result_json = json.dumps(
            {
                "status": agent_status,
                "reason": agent_reason or "covered",
                "findings": [
                    {
                        "title": item["title"],
                        "trigger": item.get("trigger", item["title"]),
                        "impact": item.get("impact", "可能导致运行时故障"),
                        "evidence": {
                            "hunk_id": 1,
                            "path": item["path"],
                            "side": "head",
                            "line": item.get("line", 10),
                            "excerpt": item.get("excerpt", "code line"),
                        },
                        "capability_refs": [],
                    }
                    for item in agent_findings
                ],
                "coverage": coverage
                or [{"hunk_id": 1, "delivered_end": 20, "reviewed_end": 20, "total": 20}],
                "steps": [],
            },
            ensure_ascii=False,
        )
        agent_review_id = db.execute(
            """INSERT INTO agent_reviews(
                   job_id, source_attempt_id, source_attempt_number,
                   trigger_mode, previous_id, request_key,
                   base_sha, head_sha, ocr_config_hash, context_digest,
                   model_snapshot, input_manifest_json, result_json,
                   status, reason, started_at, finished_at
               ) VALUES (
                   ?,?,?,'auto_shadow',NULL,?,?,?,?,?,?,?,?,?,?,
                   CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
               )""",
            (
                job_id,
                attempt_id,
                attempt_number,
                f"shadow-{uuid4().hex[:12]}",
                base_sha,
                head_sha,
                "cfg-hash",
                "",
                json.dumps({"model": "shadow-gpt"}),
                manifest_json,
                result_json,
                agent_status,
                agent_reason,
            ),
        ).lastrowid
        assert agent_review_id is not None
        db.execute(
            "INSERT INTO agent_run_capabilities VALUES (?,?)",
            (
                agent_review_id,
                json.dumps(
                    {
                        "scheme_id": scheme_id,
                        "name": "基础方案",
                        "trial": False,
                        "config_mode": "current",
                        "steps": ["skills"],
                        "skills": [],
                        "mcp": None,
                        "mcp_signature": None,
                        "model_profile_id": None,
                        "model_profile_version": None,
                        "auto_context": True,
                    },
                    ensure_ascii=False,
                ),
            ),
        )
    return repo_id, job_id, attempt_id, int(agent_review_id), finding_ids


def _mark_feedback(store: Store, finding_id: str, verdict: str, actor: str = "dev") -> None:
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            """INSERT INTO review_finding_feedback(finding_id, verdict, actor)
               VALUES (?,?,?)
               ON CONFLICT (finding_id) DO UPDATE
               SET verdict=excluded.verdict, actor=excluded.actor""",
            (finding_id, verdict, actor),
        )


def test_m2_judge_alignment_four_way_attribution_and_observation_pool(
    settings: Settings,
) -> None:
    """验证 M2 语义裁判对齐、截断确定性归因、单项目待观察池分流、微调载荷与看板 API。"""

    store = Store.from_settings(settings)
    # 1. 双命中正例 + 缺 Skill 漏报 + 单项目待观察池 + 误报反例
    _, _, _, _, fids1 = _seed_completed_dual_run(
        store,
        project_id=201,
        mr_iid=11,
        ocr_comments=[
            {
                "path": "svc/pay.py",
                "start_line": 12,
                "content": "未校验空指针导致崩溃",
                "category": "null",
            },
            {
                "path": "svc/pay.py",
                "start_line": 42,
                "content": "异步任务未捕获异常静默吞错",
                "category": "async",
            },
            {
                "path": "svc/pay.py",
                "start_line": 70,
                "content": "私有表 biz_foo 字段命名未遵循内部口径",
                "category": "biz",
            },
            {
                "path": "svc/pay.py",
                "start_line": 90,
                "content": "误报：上游已校验非空",
                "category": "null",
            },
        ],
        agent_findings=[
            {"path": "svc/pay.py", "line": 12, "title": "潜在空指针异常"},
        ],
    )
    assert len(fids1) == 4
    _mark_feedback(store, fids1[0], "helpful")
    _mark_feedback(store, fids1[1], "helpful")
    _mark_feedback(store, fids1[2], "helpful")
    _mark_feedback(store, fids1[3], "false_positive")

    # 2. 因分页截断未审完导致的漏报（无需调用 LLM 即归因 truncated_budget）
    _, _, _, _, fids2 = _seed_completed_dual_run(
        store,
        project_id=201,
        mr_iid=12,
        ocr_comments=[
            {
                "path": "svc/big.py",
                "start_line": 200,
                "content": "连接池未关闭导致句柄泄漏",
                "category": "resource",
            },
        ],
        agent_findings=[],
        agent_status="partial",
        agent_reason="read_limit",
        manifest_hunks=[{"id": 1, "path": "svc/big.py", "records": 100}],
        coverage=[{"hunk_id": 1, "delivered_end": 40, "reviewed_end": 40}],
    )
    _mark_feedback(store, fids2[0], "helpful")

    # 3. 双路零报警干净变更（沉淀 clean_silent 样本）
    _seed_completed_dual_run(
        store,
        project_id=201,
        mr_iid=13,
        ocr_comments=[],
        agent_findings=[],
    )

    # 4. 含双评审页人工裁定（agent_comparison_curations）的双路任务，验证人工裁定采集链路。
    _, _, _, curated_review_id, _ = _seed_completed_dual_run(
        store,
        project_id=201,
        mr_iid=14,
        ocr_comments=[
            {
                "path": "svc/order.py",
                "start_line": 18,
                "content": "并发扣款缺少乐观锁校验",
                "category": "concurrency",
            },
        ],
        agent_findings=[
            {"path": "svc/order.py", "line": 18, "title": "并发扣款缺少版本校验"},
        ],
    )
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            """INSERT INTO agent_comparison_curations(agent_review_id, version, document, actor)
               VALUES (?,1,?,'admin')""",
            (
                curated_review_id,
                json.dumps(
                    {
                        "evaluations": [],
                        "matches": [
                            {
                                "id": "match:ocr:0",
                                "label": "并发扣款缺少乐观锁",
                                "ocr_ids": ["ocr:0"],
                                "agent_ids": ["agent:0"],
                            }
                        ],
                        "missed": [],
                    },
                    ensure_ascii=False,
                ),
            ),
        )

    def fake_judge[T: BaseModel](
        _system: str, user_payload: str, schema: type[T]
    ) -> tuple[T, LlmUsage]:
        data = json.loads(user_payload)
        content = data["ocr_finding"]["content"]
        if "空指针" in content:
            out = JudgeAlignmentOutput(
                match_verdict="matched",
                matched_agent_index=0,
                abstracted_pattern="空值解引用前未判空",
                judge_confidence=0.95,
                judge_rationale="语义与位置一致",
                grounded_cot=[
                    "1. 路径 svc/pay.py:12",
                    "2. 上游无判空",
                    "3. 触发 AttributeError",
                ],
            )
        elif "私有表" in content:
            out = JudgeAlignmentOutput(
                match_verdict="missed",
                miss_category="project_specific",
                abstracted_pattern="单项目私有表字段命名口径",
                judge_confidence=0.9,
                judge_rationale="强绑定私有表 biz_foo，不适合写入全局 Skill",
                grounded_cot=["1. 私有表命名约定"],
            )
        else:
            out = JudgeAlignmentOutput(
                match_verdict="missed",
                miss_category="missing_skill",
                abstracted_pattern="后台异步任务未处理未捕获异常",
                judge_confidence=0.92,
                judge_rationale="当前 diff 证据充分，可抽象为通用检查方法",
                grounded_cot=["1. 创建后台任务", "2. 无异常回调", "3. 异常静默丢失"],
            )
        usage = LlmUsage(prompt_tokens=120, completion_tokens=60, calls=1)
        return schema.model_validate(out.model_dump()), usage

    summary = ingest_evolution_samples(store, settings, judge_caller=fake_judge)
    assert summary["processed_curations"] == 1
    assert summary["matched_positive"] == 2
    assert summary["missed_positive"] == 3
    assert summary["negative_guard"] == 1
    assert summary["clean_silent"] == 1
    assert summary["missing_skill"] == 1
    assert summary["truncated_budget"] == 1
    assert summary["project_specific"] == 1

    # 校验待观察池分流与微调载荷预埋
    obs = list_evolution_samples(store, generalization_status="pending_observation")
    assert len(obs) == 1
    assert obs[0].miss_category == "project_specific"

    with store.connection() as db:
        neg_row = db.execute(
            "SELECT training_payload FROM agent_evolution_samples "
            "WHERE sample_role='negative_guard'"
        ).fetchone()
        assert neg_row is not None
        raw_payload = neg_row["training_payload"]
        payload = json.loads(raw_payload) if isinstance(raw_payload, str) else raw_payload
        assert payload["rejected_output"]["findings"]

    # 校验看板 API 与待观察池状态变更 API
    client = TestClient(create_app(settings, store=store, migrate_store=False))
    dash_resp = client.get("/api/agent/evolution/dashboard?days=30", headers=ADMIN)
    assert dash_resp.status_code == 200
    dash = dash_resp.json()
    assert dash["matched_positive"] == 2
    assert dash["missed_positive"] == 3
    assert dash["semantic_recall_rate"] == 0.4
    assert dash["pending_observation_count"] == 1
    assert dash["undigested_missing_skill"] == 1
    assert dash["attribution"]["truncated_budget"] == 1
    assert dash["finetuning"]["clean_silent_count"] == 1

    promote_resp = client.put(
        f"/api/agent/evolution/samples/{obs[0].id}/status",
        headers=ADMIN,
        json={"status": "ignored"},
    )
    assert promote_resp.status_code == 200
    assert promote_resp.json()["generalization_status"] == "ignored"
    assert read_parity_dashboard(store).pending_observation_count == 0


def test_m3_evolution_threshold_autopublish_gate_rejection_and_rollback(
    settings: Settings,
) -> None:
    """验证 M3 触发门槛、三道误报防线（通过自动发布 / 拦截拒绝）与线上滑窗自动回滚。"""

    store = Store.from_settings(settings)

    # 1. 仅 2 条 missing_skill 样本时未达 3 条门槛，应自动 skipped
    for idx in range(2):
        _, _, _, _, fids = _seed_completed_dual_run(
            store,
            project_id=202,
            mr_iid=20 + idx,
            ocr_comments=[
                {
                    "path": f"api/handler_{idx}.py",
                    "start_line": 15,
                    "content": f"缺少事务回滚 #{idx}",
                },
            ],
            agent_findings=[],
        )
        _mark_feedback(store, fids[0], "helpful")

    def judge_all_missing[T: BaseModel](
        _system: str, user_payload: str, schema: type[T]
    ) -> tuple[T, LlmUsage]:
        if schema is ExtraFindingsBatchOutput:
            data = json.loads(user_payload)
            verdicts = [
                ExtraFindingVerdict(agent_index=item["index"], supported=True, confidence=0.95)
                for item in data["extra_findings"]
            ]
            parsed = schema.model_validate({"verdicts": [v.model_dump() for v in verdicts]})
            return parsed, LlmUsage(50, 20, 1)
        data = json.loads(user_payload)
        candidates = data.get("agent_candidates") or []
        if candidates:
            out = JudgeAlignmentOutput(
                match_verdict="matched", matched_agent_index=0, judge_confidence=0.95
            )
        else:
            out = JudgeAlignmentOutput(
                match_verdict="missed",
                miss_category="missing_skill",
                abstracted_pattern="数据库写入失败缺少事务回滚",
                judge_confidence=0.9,
            )
        return schema.model_validate(out.model_dump()), LlmUsage(80, 40, 1)

    skipped = run_evolution_cycle(store, settings, judge_caller=judge_all_missing)
    assert skipped.status == "skipped"
    assert skipped.reason == "insufficient_missing_skill_samples"

    # 2. 补齐第 3 条 missing_skill + 1 条历史双命中锚点 + 1 条已知误报反例
    _, _, _, _, fids_third = _seed_completed_dual_run(
        store,
        project_id=202,
        mr_iid=22,
        ocr_comments=[
            {"path": "api/handler_2.py", "start_line": 15, "content": "缺少事务回滚 #2"},
        ],
        agent_findings=[],
    )
    _mark_feedback(store, fids_third[0], "helpful")

    _, _, _, _, fids_anchor = _seed_completed_dual_run(
        store,
        project_id=202,
        mr_iid=23,
        ocr_comments=[
            {"path": "api/auth.py", "start_line": 30, "content": "SQL 拼接注入风险"},
        ],
        agent_findings=[{"path": "api/auth.py", "line": 30, "title": "SQL 注入风险"}],
    )
    _mark_feedback(store, fids_anchor[0], "helpful")

    _, _, _, _, fids_neg = _seed_completed_dual_run(
        store,
        project_id=202,
        mr_iid=24,
        ocr_comments=[
            {
                "path": "api/safe.py",
                "start_line": 50,
                "content": "误报：safe_helper 已经做了空校验",
            },
        ],
        agent_findings=[],
    )
    _mark_feedback(store, fids_neg[0], "false_positive")

    def fake_evolution_plan[T: BaseModel](
        _system: str, _user_payload: str, schema: type[T]
    ) -> tuple[T, LlmUsage]:
        plan = SkillEvolutionPlan(
            summary="新增 Python 事务回滚通用检查 Skill，排除只读查询误报",
            actions=[
                SkillAction(
                    action="add",
                    name="Python 事务回滚检查",
                    pattern="*.py",
                    body=(
                        "触发条件：写库异常路径未回滚事务。"
                        "排除反例：上游或上下文管理器已自动回滚。"
                    ),
                    rationale="覆盖 3 条未回滚漏报",
                )
            ],
        )
        return schema.model_validate(plan.model_dump()), LlmUsage(300, 150, 1)

    # 2a. 先测试防线 ① + ③ 拦截：候选方案触发了已知误报且新增未验真噪音 -> 必须 rejected
    def noisy_replay_runner(
        _store: Store, _settings: Settings, sample: dict[str, Any], _cand: int, _run_id: int
    ) -> ReplayExecution:
        role = sample["sample_role"]
        if role == "negative_guard":
            return ReplayExecution(
                None,
                "complete",
                [{"index": 0, "path": "api/safe.py", "line": 50, "title": "臆测空指针误报"}],
            )
        raw_payload = sample["training_payload"]
        payload = json.loads(raw_payload) if isinstance(raw_payload, str) else raw_payload
        path = payload.get("path", "api/x.py")
        line = payload.get("line", 15)
        return ReplayExecution(
            None,
            "complete",
            [
                {"index": 0, "path": path, "line": line, "title": "事务未回滚"},
                {"index": 1, "path": path, "line": 99, "title": "无根据风格抱怨"},
            ],
        )

    def strict_extra_reject_judge[T: BaseModel](
        _system: str, user_payload: str, schema: type[T]
    ) -> tuple[T, LlmUsage]:
        if schema is ExtraFindingsBatchOutput:
            data = json.loads(user_payload)
            verdicts = [
                ExtraFindingVerdict(
                    agent_index=item["index"],
                    supported=(
                        "风格" not in item.get("title", "")
                        and "误报" not in item.get("title", "")
                    ),
                    confidence=0.9,
                )
                for item in data["extra_findings"]
            ]
            parsed = schema.model_validate({"verdicts": [v.model_dump() for v in verdicts]})
            return parsed, LlmUsage(40, 20, 1)
        return judge_all_missing(_system, user_payload, schema)

    rejected = run_evolution_cycle(
        store,
        settings,
        judge_caller=strict_extra_reject_judge,
        evolution_caller=fake_evolution_plan,
        replay_runner=noisy_replay_runner,
    )
    assert rejected.status == "rejected"
    assert "negative_guard_regression" in (rejected.reason or "")
    assert "extra_findings_verification_below_80pct" in (rejected.reason or "")
    with store.connection() as db:
        assert get_default(db) == 1

    # 2b. 再测试三道防线全绿 -> 原子自动发布并切流 agent_scheme_default
    def clean_replay_runner(
        _store: Store, _settings: Settings, sample: dict[str, Any], _cand: int, _run_id: int
    ) -> ReplayExecution:
        role = sample["sample_role"]
        if role == "negative_guard":
            return ReplayExecution(None, "complete", [])
        raw_payload = sample["training_payload"]
        payload = json.loads(raw_payload) if isinstance(raw_payload, str) else raw_payload
        return ReplayExecution(
            None,
            "complete",
            [
                {
                    "index": 0,
                    "path": payload.get("path", "api/x.py"),
                    "line": payload.get("line", 15),
                    "title": "精准缺陷命中",
                }
            ],
        )

    published = run_evolution_cycle(
        store,
        settings,
        skip_ingest=True,
        judge_caller=judge_all_missing,
        evolution_caller=fake_evolution_plan,
        replay_runner=clean_replay_runner,
    )
    assert published.status == "published"
    assert published.candidate_scheme_id is not None
    assert published.gate_metrics["passed"] is True
    assert published.gate_metrics["missed_repaired"] == 3
    assert published.gate_metrics["anchor_retention_rate"] == 1.0
    assert published.gate_metrics["candidate_negative_triggers"] == 0
    assert len(published.skill_diff) == 1
    assert published.skill_diff[0]["action"] == "add"

    new_scheme_id = published.candidate_scheme_id
    with store.connection() as db:
        assert get_default(db) == new_scheme_id
        assert get_scheme(db, new_scheme_id).state == "published"
        remaining = db.execute(
            """SELECT COUNT(*) FROM agent_evolution_samples
               WHERE sample_role='missed_positive' AND generalization_status='generalizable'"""
        ).fetchone()
        assert remaining is not None and int(remaining[0]) == 0

    # 3. 模拟新方案线上滑窗失败率飙升（5 次全部 failed）-> 自动回滚至方案 #1 并暂停自动发布
    for idx in range(5):
        _seed_completed_dual_run(
            store,
            project_id=202,
            mr_iid=40 + idx,
            ocr_comments=[],
            agent_findings=[],
            scheme_id=new_scheme_id,
            agent_status="failed",
            agent_reason="timeout",
        )
    rolled = check_online_regression_and_rollback(store, min_window_runs=5)
    assert rolled is not None
    assert rolled.status == "rolled_back"
    assert "online_failure_rate_regression" in (rolled.reason or "")
    with store.connection() as db:
        assert get_default(db) == 1
    assert read_shadow_settings(store).auto_publish_enabled is False

    # 4. 验证手动入队 API（返回 202 queued，HTTP 层不执行模型）
    client = TestClient(create_app(settings, store=store, migrate_store=False))
    enqueue_resp = client.post(
        "/api/agent/evolution/runs",
        headers=ADMIN,
        json={"window_days": 14, "force": True},
    )
    assert enqueue_resp.status_code == 202
    assert enqueue_resp.json()["status"] == "queued"
    dup_resp = client.post(
        "/api/agent/evolution/runs",
        headers=ADMIN,
        json={"window_days": 14, "force": False},
    )
    assert dup_resp.status_code == 409


def test_evolution_replay_store_exempts_source_is_current_and_input_key_collision(
    settings: Settings,
) -> None:
    """验证离线进化回放在历史 MR 被替代且基线已固定 input_key 时仍可正常 pin/记账/落终态。"""

    store = Store.from_settings(settings)
    _, job_id, attempt_id, baseline_id, _ = _seed_completed_dual_run(
        store,
        project_id=203,
        mr_iid=31,
        ocr_comments=[{"path": "svc/a.py", "start_line": 10, "content": "空指针"}],
        agent_findings=[],
    )
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        # 模拟历史 MR 已被新提交替代，且基线影子评审记录过不同的历史 input_key 与 context_digest。
        db.execute("UPDATE review_jobs SET superseded=1 WHERE id=?", (job_id,))
        db.execute(
            "UPDATE agent_reviews SET input_key='legacy-baseline-key', context_digest='abc' "
            "WHERE id=?",
            (baseline_id,),
        )
        replay_id = int(
            db.execute(
                """INSERT INTO agent_reviews(
                       job_id, source_attempt_id, source_attempt_number,
                       trigger_mode, previous_id, request_key,
                       base_sha, head_sha, ocr_config_hash, context_digest,
                       model_snapshot, status, started_at
                   ) VALUES (
                       ?,?,1,'evolution_replay',NULL,'evo:test:replay:1',
                       ?,?, 'cfg-hash', '', '{}', 'running', CURRENT_TIMESTAMP
                   )""",
                (job_id, attempt_id, "a" * 40, "b" * 40),
            ).lastrowid
            or 0
        )

    snapshot = ReviewInput(
        repository_id="1",
        base_sha="a" * 40,
        head_sha="b" * 40,
        rule_digest="cfg-hash",
        context_digest="replay-ctx",
        hunks=(DiffHunk(1, "svc/a.py", (DiffLine("+x = None", None, 10),)),),
        excluded_paths=(),
    )
    assert review_queue.pin_input(store, replay_id, snapshot) is True
    call_id = review_queue.reserve_call(
        store,
        replay_id,
        hunk_id=1,
        offset=0,
        tokens=1000,
        max_reads=10,
        max_tokens=10_000,
        max_source_tokens=500,  # evolution_replay 不受历史源尝试累计 max_source_tokens 阻断
    )
    assert call_id is not None
    review_queue.record_usage(store, call_id, prompt=400, completion=100)
    review_queue.finish(
        store,
        replay_id,
        reason="covered",
        result=ReviewResult(
            status="complete",
            reason="covered",
            findings=(),
            coverage=(HunkCoverage(hunk_id=1, delivered_end=1, reviewed_end=1, total=1),),
            steps=(),
        ),
    )

    # 对照组：普通 manual 任务在 superseded 状态下仍被拦截（在 replay 结束后插入）。
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        manual_id = int(
            db.execute(
                """INSERT INTO agent_reviews(
                       job_id, source_attempt_id, source_attempt_number,
                       trigger_mode, previous_id, request_key,
                       base_sha, head_sha, ocr_config_hash, context_digest,
                       model_snapshot, status, started_at
                   ) VALUES (
                       ?,?,1,'manual',NULL,'manual:test:superseded:1',
                       ?,?, 'cfg-hash', '', '{}', 'running', CURRENT_TIMESTAMP
                   )""",
                (job_id, attempt_id, "a" * 40, "b" * 40),
            ).lastrowid
            or 0
        )
    assert review_queue.reserve_call(
        store, manual_id, hunk_id=1, offset=0, tokens=100,
        max_reads=10, max_tokens=10_000, max_source_tokens=10_000,
    ) is None
    review_queue.finish(
        store,
        manual_id,
        reason="covered",
        result=ReviewResult(
            status="complete", reason="covered", findings=(), coverage=(), steps=()
        ),
    )

    with store.connection() as db:
        r_row = db.execute(
            "SELECT status, reason, input_key FROM agent_reviews WHERE id=?", (replay_id,)
        ).fetchone()
        m_row = db.execute(
            "SELECT status, reason FROM agent_reviews WHERE id=?", (manual_id,)
        ).fetchone()
    assert r_row is not None
    assert r_row["status"] == "complete"
    assert r_row["reason"] == "covered"
    assert r_row["input_key"] == snapshot.key
    assert m_row is not None
    assert m_row["status"] == "failed"
    assert m_row["reason"] == "source_changed"


def test_evolution_cycle_marks_all_failed_replays_as_failed_without_burning_judge(
    settings: Settings,
) -> None:
    """验证全部回放失败时应直接记为批次失败而非误报门禁拦截，且不浪费裁判调用。"""

    store = Store.from_settings(settings)
    for idx in range(3):
        _, _, _, _, fids = _seed_completed_dual_run(
            store,
            project_id=204,
            mr_iid=50 + idx,
            ocr_comments=[
                {"path": f"svc/f_{idx}.py", "start_line": 12, "content": f"缺少空判 #{idx}"}
            ],
            agent_findings=[],
        )
        _mark_feedback(store, fids[0], "helpful")

    judge_calls_during_replay = 0

    def ingest_judge[T: BaseModel](
        _system: str, _user_payload: str, schema: type[T]
    ) -> tuple[T, LlmUsage]:
        out = JudgeAlignmentOutput(
            match_verdict="missed",
            miss_category="missing_skill",
            abstracted_pattern="空值解引用未判空",
            judge_confidence=0.9,
        )
        return schema.model_validate(out.model_dump()), LlmUsage(50, 20, 1)

    ingest_evolution_samples(store, settings, judge_caller=ingest_judge)

    def replay_phase_judge[T: BaseModel](
        _system: str, _user_payload: str, schema: type[T]
    ) -> tuple[T, LlmUsage]:
        nonlocal judge_calls_during_replay
        judge_calls_during_replay += 1
        return ingest_judge(_system, _user_payload, schema)

    def evo_plan[T: BaseModel](
        _system: str, _user_payload: str, schema: type[T]
    ) -> tuple[T, LlmUsage]:
        plan = SkillEvolutionPlan(
            summary="新增空值检查",
            actions=[
                SkillAction(
                    action="add",
                    name="空值安全检查",
                    pattern="*.py",
                    body="触发条件：解引用前未判空。排除反例：上游保证非空。",
                    rationale="覆盖空值漏报",
                )
            ],
        )
        return schema.model_validate(plan.model_dump()), LlmUsage(100, 50, 1)

    def failing_replay_runner(
        _store: Store, _settings: Settings, _sample: dict[str, Any], _cand: int, _run_id: int
    ) -> ReplayExecution:
        return ReplayExecution(None, "failed", [], reason="input_unavailable")

    failed_run = run_evolution_cycle(
        store,
        settings,
        skip_ingest=True,
        judge_caller=replay_phase_judge,
        evolution_caller=evo_plan,
        replay_runner=failing_replay_runner,
    )
    assert failed_run.status == "failed"
    assert "input_unavailable" in (failed_run.reason or "")
    assert failed_run.gate_metrics.get("replay_failed_jobs") == 3
    assert failed_run.gate_metrics.get("missed_total") is None
    assert judge_calls_during_replay == 0

    # 部分回放失败（1/3 失败）不得放行，应在门禁中显式记录 replay_execution_failed
    seen = 0

    def partial_fail_replay_runner(
        _store: Store, _settings: Settings, sample: dict[str, Any], _cand: int, _run_id: int
    ) -> ReplayExecution:
        nonlocal seen
        seen += 1
        if seen == 1:
            return ReplayExecution(None, "failed", [], reason="model_unavailable")
        raw_payload = sample["training_payload"]
        payload = json.loads(raw_payload) if isinstance(raw_payload, str) else raw_payload
        return ReplayExecution(
            None,
            "complete",
            [{"index": 0, "path": payload.get("path", "svc/f.py"), "line": 12, "title": "空指针"}],
        )

    def match_judge[T: BaseModel](
        _system: str, _user_payload: str, schema: type[T]
    ) -> tuple[T, LlmUsage]:
        if schema is ExtraFindingsBatchOutput:
            data = json.loads(_user_payload)
            verdicts = [
                ExtraFindingVerdict(agent_index=item["index"], supported=True, confidence=0.95)
                for item in data["extra_findings"]
            ]
            parsed = schema.model_validate({"verdicts": [v.model_dump() for v in verdicts]})
            return parsed, LlmUsage(10, 10, 1)
        out = JudgeAlignmentOutput(
            match_verdict="matched", matched_agent_index=0, judge_confidence=0.95
        )
        return schema.model_validate(out.model_dump()), LlmUsage(10, 10, 1)

    partial_run = run_evolution_cycle(
        store,
        settings,
        skip_ingest=True,
        judge_caller=match_judge,
        evolution_caller=evo_plan,
        replay_runner=partial_fail_replay_runner,
    )
    assert partial_run.status == "rejected"
    assert "replay_execution_failed" in (partial_run.reason or "")
    assert partial_run.gate_metrics.get("replay_failed_jobs") == 1


def test_call_structured_llm_retries_tls_connect_and_429_but_not_500() -> None:
    """验证结构化模型调用仅对建连/TLS 握手瞬断与 429 限流执行有界退避重试，5xx 不补发。"""

    endpoint = ResolvedLlmEndpoint(
        profile_id=1,
        model="gpt-test",
        endpoint="https://llm.example.test/v1/chat/completions",
        api_key="dummy-key",
    )
    ok_body = {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {"summary": "ok", "actions": []}, ensure_ascii=False
                    )
                }
            }
        ],
        "usage": {"prompt_tokens": 10, "completion_tokens": 5},
    }

    # 1. 前 2 次 TLS 握手 EOF 断开，第 3 次成功
    attempts = 0
    sleeps: list[float] = []

    def ssl_flaky_handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        if attempts <= 2:
            raise httpx.ConnectError(
                "[SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol",
                request=request,
            )
        return httpx.Response(200, json=ok_body)

    with httpx.Client(transport=httpx.MockTransport(ssl_flaky_handler)) as client:
        plan, usage = call_structured_llm(
            endpoint,
            "sys",
            "usr",
            SkillEvolutionPlan,
            client=client,
            max_retries=3,
            retry_sleep=sleeps.append,
        )
    assert plan.summary == "ok"
    assert usage.total_tokens == 15
    assert attempts == 3
    assert sleeps == [1.5, 3.0]

    # 2. HTTP 429 遵循 Retry-After 重试后成功
    rl_attempts = 0
    rl_sleeps: list[float] = []

    def rate_limit_handler(request: httpx.Request) -> httpx.Response:
        nonlocal rl_attempts
        rl_attempts += 1
        if rl_attempts == 1:
            return httpx.Response(429, headers={"Retry-After": "2"}, request=request)
        return httpx.Response(200, json=ok_body, request=request)

    with httpx.Client(transport=httpx.MockTransport(rate_limit_handler)) as client:
        plan2, _ = call_structured_llm(
            endpoint,
            "sys",
            "usr",
            SkillEvolutionPlan,
            client=client,
            max_retries=2,
            retry_sleep=rl_sleeps.append,
        )
    assert plan2.summary == "ok"
    assert rl_attempts == 2
    assert rl_sleeps == [2.0]

    # 3. HTTP 500 可能已进入上游推理，不得自动重发
    err_attempts = 0

    def server_error_handler(request: httpx.Request) -> httpx.Response:
        nonlocal err_attempts
        err_attempts += 1
        return httpx.Response(500, text="internal error", request=request)

    with httpx.Client(transport=httpx.MockTransport(server_error_handler)) as client:
        with pytest.raises(httpx.HTTPStatusError):
            call_structured_llm(
                endpoint,
                "sys",
                "usr",
                SkillEvolutionPlan,
                client=client,
                max_retries=3,
                retry_sleep=lambda _: None,
            )
    assert err_attempts == 1
