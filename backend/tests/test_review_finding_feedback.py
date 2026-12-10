"""用隔离 PostgreSQL 验证稳定反馈、出现记录与版本竞争；不调用真实模型或业务库。"""

from __future__ import annotations

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient
from ocr_manager.api import create_app
from ocr_manager.config import Settings
from ocr_manager.postgres_schema import (
    AUDIT_LOGS_PG_SCHEMA_VERSION,
    FEEDBACK_REASON_PG_SCHEMA_VERSION,
    upgrade_to_v65,
)
from ocr_manager.review_finding_feedback import FindingFeedbackVersion, write_feedback
from ocr_manager.review_recovery_domain import RecoveryConflict
from ocr_manager.review_recovery_store import cancel, claim, enqueue, finish
from ocr_manager.storage import Store
from pg_test_support import pg_fault_trigger, temporary_test_database
from test_auth import create_user, enable_users, login
from test_review_conclusions import recovered as recovered
from test_review_recovery import ADMIN, child_result, command, make_source

BASE = "/api/jobs/1/finding-feedback"
CHILD = "j1:a1:r1:c0"
VERSION = {"source_attempt": 1, "revision": 2}


def insert_legacy_fixed_feedback(store: Store, job_id: int, index: int, actor: str) -> None:
    """仅为兼容测试注入旧修复值，不通过新反馈接口生成历史数据。"""

    with store.connection() as db:
        attempt = db.execute("SELECT attempts FROM review_jobs WHERE id=?", (job_id,)).fetchone()[0]
        db.execute("INSERT INTO review_feedback(job_id,comment_index,verdict) VALUES(?,?,'fixed')",
                   (job_id, index))
        db.execute("INSERT INTO review_finding_feedback(finding_id,verdict,actor) "
                   "VALUES(?,'fixed',?)", (f"j{job_id}:a{attempt}:c{index}", actor))


def test_stable_feedback_isolated_from_initial_indices_and_publications(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """同下标来自不同批次不互相覆盖；初审发现数量、映射与发布统计不误认补审。"""

    store, settings, _ = recovered
    with store.connection() as db:
        db.execute("""INSERT INTO gitlab_publications(job_id,attempt_number,comment_index,status)
            VALUES(1,1,0,'sent')""")
    with TestClient(create_app(settings)) as api:
        assert api.put(f"{BASE}/{CHILD}", headers=ADMIN,
                       json=VERSION | {"verdict": "false_positive"}).status_code == 200
        detail = api.get("/api/jobs/1", headers=ADMIN).json()
        assert detail["feedback"] == {} and detail["issue_ids"] == {"0": 1}
        listing = api.get("/api/task-search", headers=ADMIN).json()["items"][0]
        assert listing["finding_count"] == 3
        assert listing["issue_summary"]["open_count"] == 3
        assert listing["issue_summary"]["ignored_count"] == 0
        assert listing["issue_summary"]["open_count"] == 3
        assert listing["issue_summary"]["fixed_count"] == 0
        assert api.get("/api/task-search?issue_state=open", headers=ADMIN).json()["total"] == 1
        assert api.get("/api/task-search?issue_state=resolved", headers=ADMIN).json()["total"] == 0
        assert api.get("/api/task-search", headers=ADMIN).json()["status_counts"]["complete"] == 1
        issues = api.get("/api/review-issues/2", headers=ADMIN).json()
        assert issues["status"] == "open"
        assert issues["occurrences"][0]["finding_id"] == CHILD
        assert issues["occurrences"][0]["recovery_id"] == 1
        effect = api.get("/api/review-effectiveness?days=7", headers=ADMIN).json()
        assert effect["summary"]["generated"] == 3
        assert effect["summary"]["published"] == 1
        assert sum(p["published"] for p in effect["projects"]) == 1
        history = api.get(BASE, headers=ADMIN, params=VERSION)
        assert history.headers["cache-control"] == "no-store"
        assert [(item["finding_id"], item["verdict"]) for item in history.json()] == [
            (CHILD, "false_positive")]
        assert api.put(f"{BASE}/j1:a1:r2:c0", headers=ADMIN,
                       json=VERSION | {"verdict": "ignored"}).status_code == 200
        # 价值反馈不得替代跟进问题的独立处置状态。
        assert api.get("/api/review-issues/3", headers=ADMIN).json()["status"] == "open"
        assert api.get("/api/review-issues/1", headers=ADMIN).json()["status"] == "open"
    with store.connection() as db:
        assert db.execute("SELECT COUNT(*) FROM notification_deliveries").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM gitlab_publications").fetchone()[0] == 1


def test_authenticated_reader_cannot_change_finding_feedback(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """真实会话的只读角色可以查历史，但不能借新反馈路由修改或撤销问题决策。"""

    _, settings, _ = recovered
    with TestClient(create_app(settings)) as api:
        create_user(api, "administrator", "admin")
        create_user(api, "reader", "reader")
        enable_users(api)
        reader = login(api, "reader")
        headers = {"Authorization": f"Bearer {reader['token']}"}
        assert api.get(BASE, headers=headers, params=VERSION).status_code == 200
        assert api.put(f"{BASE}/{CHILD}", headers=headers,
                       json=VERSION | {"verdict": "fixed"}).status_code == 403
        assert api.delete(f"{BASE}/{CHILD}", headers=headers, params=VERSION).status_code == 403


def test_old_and_stable_root_feedback_share_one_decision(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """根发现双向兼容旧反馈接口，不生成第二份计数；重审只清旧投影，保留历史审计。"""

    store, settings, raw = recovered
    with TestClient(create_app(settings)) as api:
        assert api.put("/api/jobs/1/feedback/0", headers=ADMIN,
                       json={"verdict": "helpful"}).status_code == 200
        assert api.get(BASE, headers=ADMIN, params=VERSION).json()[0]["verdict"] == "helpful"
        assert api.put(f"{BASE}/j1:a1:c0", headers=ADMIN,
                       json=VERSION | {"verdict": "ignored"}).status_code == 200
        assert api.get("/api/jobs/1", headers=ADMIN).json()["feedback"] == {"0": "ignored"}
        assert api.get("/api/review-feedback/summary", headers=ADMIN).json()[0]["total"] == 1
        assert api.delete("/api/jobs/1/feedback/0", headers=ADMIN).status_code == 200
        assert api.get(BASE, headers=ADMIN, params=VERSION).json() == []
        assert api.put(f"{BASE}/j1:a1:c0", headers=ADMIN,
                       json=VERSION | {"verdict": "helpful"}).status_code == 200
        assert store.retry_job(1) == 1
        assert api.put(f"{BASE}/j1:a1:c0", headers=ADMIN,
                       json=VERSION | {"verdict": "ignored"}).status_code == 409
        assert api.get(BASE, headers=ADMIN, params=VERSION).json()[0]["verdict"] == "helpful"
        assert store.next_job()
        store.finish_job(1, "partial", None, raw, None)
        assert api.get(BASE, headers=ADMIN,
                       params={"source_attempt": 2, "revision": 0}).json() == []
        assert api.get("/api/jobs/1", headers=ADMIN).json()["feedback"] == {}


@pytest.mark.parametrize("fault,expected", [
    ("unauthorized", 401), ("stale_revision", 409),
    ("stale_attempt", 409), ("missing_version", 422), ("bool_version", 422),
    ("unknown_field", 422), ("invalid_verdict", 422), ("legacy_fixed_write", 422),
    ("foreign_id", 404),
    ("unknown_id", 404), ("cancelled_source", 409), ("corrupt_origin", 409),
])
def test_feedback_fail_closed(
    recovered: tuple[Store, Settings, dict[str, Any]], fault: str, expected: int,
) -> None:
    """写入必须有管理员身份、显式最新版本和可信主来源；失败不留下反馈或问题决策。"""

    store, settings, _ = recovered
    payload: dict[str, Any] = VERSION | {"verdict": "ignored"}
    identifier = CHILD
    if fault == "stale_revision":
        payload["revision"] = 1
    elif fault == "stale_attempt":
        payload["source_attempt"] = 2
    elif fault == "missing_version":
        del payload["revision"]
    elif fault == "bool_version":
        payload["source_attempt"] = True
    elif fault == "unknown_field":
        payload["actor"] = "伪造作者"
    elif fault == "invalid_verdict":
        payload["verdict"] = "not_valid"
    elif fault == "legacy_fixed_write":
        payload["verdict"] = "fixed"
    elif fault == "foreign_id":
        identifier = "j2:a1:r1:c0"
    elif fault == "unknown_id":
        identifier = "j1:a1:r999:c0"
    elif fault == "cancelled_source":
        with store.connection() as db:
            db.execute("UPDATE review_jobs SET cancel_requested=1 WHERE id=1")
    elif fault == "corrupt_origin":
        with store.connection() as db:
            db.execute("UPDATE review_recovery_aggregates SET origins_json='[]' WHERE revision=2")
    with TestClient(create_app(settings)) as api:
        response = api.put(f"{BASE}/{identifier}", json=payload,
                           headers={} if fault == "unauthorized" else ADMIN)
        assert response.status_code == expected, response.text
    with store.connection() as db:
        assert db.execute("SELECT COUNT(*) FROM review_finding_feedback").fetchone()[0] == 0
        assert db.execute(
            "SELECT COUNT(*) FROM review_issues WHERE status!='open'").fetchone()[0] == 0


def test_feedback_retraction_respects_later_manual_decisions(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """撤销只清除价值反馈，不改变跟进问题人工处理；重复删除返回缺失。"""

    store, settings, _ = recovered
    with TestClient(create_app(settings)) as api:
        assert api.put(f"{BASE}/{CHILD}", headers=ADMIN,
                       json=VERSION | {"verdict": "ignored"}).status_code == 200
        assert api.delete(f"{BASE}/{CHILD}", headers=ADMIN, params=VERSION).status_code == 200
        assert api.delete(f"{BASE}/{CHILD}", headers=ADMIN, params=VERSION).status_code == 404
        assert api.put(f"{BASE}/{CHILD}", headers=ADMIN,
                       json=VERSION | {"verdict": "ignored"}).status_code == 200
        assert api.patch("/api/review-issues/2", headers=ADMIN,
                         json={"status": "ignored", "note": "独立人工判断"}).status_code == 200
        assert api.delete(f"{BASE}/{CHILD}", headers=ADMIN, params=VERSION).status_code == 200
        assert api.get("/api/review-issues/2", headers=ADMIN).json()["status"] == "ignored"


def test_concurrent_feedback_does_not_duplicate_occurrences_or_events(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """多次同 verdict 写入由 SQLite 唯一键与事务串行化；不生成问题处理审计。"""

    store, _, _ = recovered
    def apply(_: int) -> None:
        write_feedback(store, 1, CHILD, FindingFeedbackVersion(**VERSION), "ignored", "合成管理员")

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(apply, range(8)))
    with store.connection() as db:
        assert db.execute("SELECT COUNT(*) FROM review_finding_feedback").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM review_issue_occurrences").fetchone()[0] == 3
        assert db.execute(
            "SELECT COUNT(*) FROM review_issue_events WHERE issue_id=2").fetchone()[0] == 1


def test_feedback_write_does_not_write_issue_audit(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """价值反馈不写问题审计；审计表不可写不影响独立反馈事务。"""

    store, _, _ = recovered
    with pg_fault_trigger(store, "reject_feedback_audit", "review_issue_events"):
        write_feedback(store, 1, CHILD, FindingFeedbackVersion(**VERSION), "ignored", "合成管理员")
    with store.connection() as db:
        assert db.execute("SELECT COUNT(*) FROM review_finding_feedback").fetchone()[0] == 1
        assert db.execute("SELECT status FROM review_issues WHERE id=2").fetchone()[0] == "open"


def test_capture_deduplicates_primary_origin_and_is_atomic(
    client: TestClient, settings: Settings,
) -> None:
    """新发现与聚合同事务，重复附加来源不新建出现记录；落库失败可安全重新终结。"""

    store, enabled, raw = make_source(client, settings)
    enqueue(store, enabled, 1, command())
    task = claim(store)
    assert task
    child = child_result(raw)
    child["comments"] *= 2
    with pg_fault_trigger(store, "reject_capture", "review_issue_occurrences"):
        with pytest.raises(sqlite3.IntegrityError):
            finish(store, task, child)
    with store.connection() as db:
        assert db.execute("SELECT COUNT(*) FROM review_recovery_aggregates").fetchone()[0] == 0
        assert db.execute("SELECT status FROM review_recoveries").fetchone()[0] == "running"
    assert finish(store, task, child)
    assert not finish(store, task, child)
    with store.connection() as db:
        rows = db.execute("SELECT finding_id FROM review_issue_occurrences ORDER BY id").fetchall()
        assert [row[0] for row in rows] == ["j1:a1:c0", CHILD]
    with TestClient(create_app(enabled)) as api:
        duplicate = api.put(f"{BASE}/j1:a1:r1:c1", headers=ADMIN,
                            json={"source_attempt": 1, "revision": 1, "verdict": "ignored"})
        assert duplicate.status_code == 404


@pytest.mark.parametrize("state", ["cancelled", "failed", "stale"])
def test_unaccepted_batch_does_not_capture_candidate_findings(
    client: TestClient, settings: Settings, state: str,
) -> None:
    """取消、失败或失效批次保留用量，但不把未采纳的新发现录成平台问题。"""

    store, enabled, raw = make_source(client, settings)
    batch = enqueue(store, enabled, 1, command())
    task = claim(store)
    assert task
    if state == "cancelled":
        assert cancel(store, batch)
    elif state == "stale":
        # 活动补审会阻止全量重审入队；直接模拟执行期间父来源被取消的失效事实。
        assert store.retry_job(1) is None
        with store.connection() as db:
            db.execute("UPDATE review_jobs SET cancel_requested=1 WHERE id=1")
    assert finish(store, task, child_result(raw),
                  error_code="synthetic_failure" if state == "failed" else None)
    with store.connection() as db:
        assert db.execute("SELECT COUNT(*) FROM review_issue_occurrences").fetchone()[0] == 1
        assert db.execute("SELECT status FROM review_recoveries").fetchone()[0] == state


def test_legacy_candidate_without_occurrence_is_not_silently_backfilled(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """旧候选缺少出现记录时反馈显式冲突，不靠评论下标猜测问题或后台历史回填。"""

    store, _, _ = recovered
    with store.connection() as db:
        db.execute("DELETE FROM review_issue_occurrences WHERE finding_id=?", (CHILD,))
    with pytest.raises(RecoveryConflict, match="finding_occurrence_missing"):
        write_feedback(store, 1, CHILD, FindingFeedbackVersion(**VERSION), "ignored", "合成管理员")


def test_occurrence_foreign_key_binds_recovery_to_original_attempt(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """数据库约束拒绝把补审来源挂到其他根尝试；不能只靠接口校验防错。"""

    store, _, _ = recovered
    with pytest.raises(sqlite3.IntegrityError), store.connection() as db:
        db.execute("UPDATE review_issue_occurrences SET attempt_number=2 WHERE recovery_id=1")
    with pytest.raises(RecoveryConflict, match="feedback_version_changed"):
        write_feedback(store, 1, CHILD, FindingFeedbackVersion(source_attempt=1, revision=1),
                       "ignored", "合成管理员")


def test_v64_to_v65_upgrade_is_idempotent(settings: Settings) -> None:
    """隔离 PostgreSQL v64 库单事务升级至 v65 且重复执行幂等。"""

    with temporary_test_database("v65upg", target_version=AUDIT_LOGS_PG_SCHEMA_VERSION) as dsn:
        upgrade_to_v65(dsn)
        upgrade_to_v65(dsn)
        with psycopg.connect(dsn) as db:
            versions = [
                int(row[0])
                for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
            ]
            assert versions == [59, 60, 61, 62, 63, 64, FEEDBACK_REASON_PG_SCHEMA_VERSION]
            for table in ("review_finding_feedback", "review_feedback"):
                cols = {
                    row[0]
                    for row in db.execute(
                        """SELECT column_name FROM information_schema.columns
                        WHERE table_schema='public' AND table_name=%s""",
                        (table,),
                    )
                }
                assert "reason" in cols
        with Store.from_settings(replace(settings, postgres_dsn=dsn)) as store:
            store.migrate()
            assert store.schema_version == FEEDBACK_REASON_PG_SCHEMA_VERSION


def test_false_positive_reason_persists_returns_and_clears_on_verdict_change(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """误报理由随反馈持久化并在任务详情、发现列表与审计日志中返回；切换为已采纳后清空理由。"""

    _, settings, _ = recovered
    with TestClient(create_app(settings)) as api:
        # 1. 补审发现与根发现分别带理由标记误报
        assert api.put(
            f"{BASE}/{CHILD}",
            headers=ADMIN,
            json=VERSION | {"verdict": "false_positive", "reason": "  业务兜底已拦截  "},
        ).status_code == 200
        assert api.put(
            f"{BASE}/j1:a1:c0",
            headers=ADMIN,
            json=VERSION | {"verdict": "false_positive", "reason": "框架自动判空"},
        ).status_code == 200

        detail = api.get("/api/jobs/1", headers=ADMIN).json()
        assert detail["feedback_reasons"] == {"0": "框架自动判空"}
        assert detail["finding_feedback_reasons"][CHILD] == "业务兜底已拦截"

        history = api.get(BASE, headers=ADMIN, params=VERSION).json()
        by_id = {item["finding_id"]: item for item in history}
        assert by_id[CHILD]["reason"] == "业务兜底已拦截"
        assert by_id["j1:a1:c0"]["reason"] == "框架自动判空"

        finding_detail = api.get(f"/api/review-findings/{CHILD}", headers=ADMIN).json()
        assert finding_detail["feedback_reason"] == "业务兜底已拦截"

        # 2. 审计日志使用新文案并记录误报理由
        logs = api.get("/api/audit-logs", headers=ADMIN).json()["items"]
        summaries = [item["summary"] for item in logs]
        assert any("标记为误报（理由：业务兜底已拦截）" in text for text in summaries)

        # 3. 改标为已采纳后自动清空旧误报理由
        assert api.put(
            f"{BASE}/j1:a1:c0",
            headers=ADMIN,
            json=VERSION | {"verdict": "helpful", "reason": "不应保留"},
        ).status_code == 200
        detail_after = api.get("/api/jobs/1", headers=ADMIN).json()
        assert detail_after["feedback_reasons"] == {}
        logs_after = api.get("/api/audit-logs", headers=ADMIN).json()["items"]
        assert any("标记为已采纳" in item["summary"] for item in logs_after)
