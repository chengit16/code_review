"""验证 MR 强合并门禁配置、状态机、head_pipeline 绑定、管理员放行与 PostgreSQL v62 升级。"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import httpx
import psycopg
import pytest
from fastapi.testclient import TestClient
from ocr_manager.config import Settings
from ocr_manager.gitlab import GitLabClient
from ocr_manager.gitlab_gate import read_gate_state
from ocr_manager.gitlab_gate_sync import (
    next_gate_summary,
    next_gate_sync,
    sync_one_gate,
    sync_one_gate_summary,
)
from ocr_manager.multi_worker_leases import MultiWorkerLeaseStore
from ocr_manager.multi_worker_writeback import finish_job_fenced
from ocr_manager.postgres_schema import (
    AGENT_SHADOW_PG_SCHEMA_VERSION,
    MR_GATE_PG_SCHEMA_VERSION,
    upgrade_to_v62,
)
from ocr_manager.premerge import enqueue_premerge
from ocr_manager.secrets import SecretBox
from ocr_manager.shared_artifacts import SharedArtifactStore
from ocr_manager.storage import Store
from pg_test_support import temporary_test_database
from test_task_operations import populate

ADMIN = {"X-Admin-Token": "test-admin-token"}
SHA_1 = "1" * 40
SHA_2 = "2" * 40


def _setup_premerge_repo(
    client: TestClient, settings: Settings, *, block_severities: list[str] | None = None
) -> tuple[Store, int]:
    """初始化带合并前审查、门禁和行内评论的合成仓库。"""

    store, repository_id = populate(client, settings, 0)
    with store.connection() as db:
        db.execute(
            "UPDATE repositories SET gitlab_token_ciphertext=? WHERE id=?",
            (SecretBox(settings.master_key).encrypt("synthetic-token"), repository_id),
        )
    assert client.put(
        f"/api/repositories/{repository_id}/premerge",
        headers=ADMIN,
        json={"enabled": True, "include_description": False, "context_paths": []},
    ).status_code == 200
    assert client.put(
        f"/api/repositories/{repository_id}/gitlab-gate",
        headers=ADMIN,
        json={
            "enabled": True,
            "block_severities": block_severities or ["critical", "high", "medium"],
            "summary_comment_enabled": True,
        },
    ).status_code == 200
    assert client.put(
        f"/api/repositories/{repository_id}/gitlab-publication",
        headers=ADMIN,
        json={"enabled": True, "minimum_severity": "medium"},
    ).status_code == 200
    return store, repository_id


def test_v61_to_v62_upgrade_is_idempotent(settings: Settings) -> None:
    """隔离 PostgreSQL v61 库单事务升级至 v62 且重复执行幂等。"""

    with temporary_test_database("v62upg", target_version=AGENT_SHADOW_PG_SCHEMA_VERSION) as dsn:
        upgrade_to_v62(dsn)
        upgrade_to_v62(dsn)
        with psycopg.connect(dsn) as db:
            versions = [
                int(row[0])
                for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
            ]
            assert versions == [59, 60, 61, MR_GATE_PG_SCHEMA_VERSION]
            assert db.execute("SELECT to_regclass('public.gitlab_gate_settings')").fetchone()[0]
            assert db.execute("SELECT to_regclass('public.gitlab_gate_states')").fetchone()[0]
        with Store.from_settings(replace(settings, postgres_dsn=dsn)) as store:
            store.migrate()
            assert store.schema_version == MR_GATE_PG_SCHEMA_VERSION


def test_gate_setting_crud_and_validation(client: TestClient, settings: Settings) -> None:
    """门禁默认关闭，可自定义阻断严重度，空列表与非法级别被拒绝。"""

    _, repository_id = populate(client, settings, 0)
    default = client.get(f"/api/repositories/{repository_id}/gitlab-gate", headers=ADMIN)
    assert default.status_code == 200
    assert default.json()["enabled"] is False
    assert default.json()["block_severities"] == ["critical", "high", "medium"]
    assert default.json()["summary_comment_enabled"] is True
    assert default.json()["helpful_release_enabled"] is False
    assert default.json()["reviewer_release_enabled"] is True

    bad = client.put(
        f"/api/repositories/{repository_id}/gitlab-gate",
        headers=ADMIN,
        json={"enabled": True, "block_severities": [], "summary_comment_enabled": True},
    )
    assert bad.status_code == 422

    saved = client.put(
        f"/api/repositories/{repository_id}/gitlab-gate",
        headers=ADMIN,
        json={
            "enabled": True,
            "block_severities": ["high", "critical"],
            "summary_comment_enabled": False,
            "helpful_release_enabled": True,
            "reviewer_release_enabled": False,
        },
    )
    assert saved.status_code == 200
    assert saved.json()["enabled"] is True
    assert saved.json()["block_severities"] == ["critical", "high"]
    assert saved.json()["summary_comment_enabled"] is False
    assert saved.json()["helpful_release_enabled"] is True
    assert saved.json()["reviewer_release_enabled"] is False


def test_gate_lifecycle_pipeline_binding_summary_and_inline_filter(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """入队即锁 pending、执行写 running、高/中危阻断并绑定 head_pipeline，低危不发代码行。"""

    store, repository_id = _setup_premerge_repo(client, settings)
    assert enqueue_premerge(store, repository_id, 17, SHA_1) is True

    status_calls: list[dict[str, Any]] = []
    note_calls: list[dict[str, Any]] = []

    class FakeGitLab:
        """模拟带 .gitlab-ci.yml 的 MR head_pipeline 与原地更新评论。"""

        def __init__(self, _base: str, _token: str) -> None:
            pass

        def get_merge_request(self, _project: int, _iid: int) -> dict[str, Any]:
            return {
                "state": "opened",
                "sha": SHA_1,
                "source_branch": "feat/gate",
                "target_branch": "main",
                "target_project_id": 42,
                "head_pipeline": {"id": 9001, "sha": SHA_1},
            }

        def set_commit_status(
            self,
            project_id: int,
            sha: str,
            *,
            state: str,
            name: str,
            description: str,
            target_url: str | None = None,
            ref: str | None = None,
            pipeline_id: int | None = None,
        ) -> dict[str, Any]:
            status_calls.append(
                {
                    "project_id": project_id,
                    "sha": sha,
                    "state": state,
                    "name": name,
                    "description": description,
                    "target_url": target_url,
                    "ref": ref,
                    "pipeline_id": pipeline_id,
                }
            )
            return {"state": state, "pipeline_id": pipeline_id}

        def upsert_mr_note(
            self,
            project_id: int,
            mr_iid: int,
            body: str,
            marker: str,
            *,
            existing_note_id: int | None = None,
        ) -> int:
            note_calls.append(
                {
                    "project_id": project_id,
                    "mr_iid": mr_iid,
                    "body": body,
                    "marker": marker,
                    "existing_note_id": existing_note_id,
                }
            )
            return existing_note_id or 701

    monkeypatch.setattr("ocr_manager.gitlab_gate_sync.GitLabClient", FakeGitLab)

    # 1. 入队后同步 pending，准确挂到 head_pipeline #9001 且不携带冲突的源分支 ref。
    pending_item = next_gate_sync(store)
    assert pending_item is not None and pending_item["desired_state"] == "pending"
    sync_one_gate(store, settings, pending_item)
    assert status_calls[-1]["state"] == "pending"
    assert status_calls[-1]["pipeline_id"] == 9001
    assert status_calls[-1]["ref"] is None
    assert status_calls[-1]["name"] == "open-code-review/gate"
    assert next_gate_summary(store) is None

    # 2. 领取任务后切为 running。
    job = store.next_job()
    assert job is not None
    running_item = next_gate_sync(store)
    assert running_item is not None and running_item["desired_state"] == "running"
    sync_one_gate(store, settings, running_item)
    assert status_calls[-1]["state"] == "running"

    # 3. 完成评审发现 1 条高危与 1 条低危：门禁阻断，汇总评论发布，行内仅排高危。
    store.finish_job(
        job["id"],
        "complete",
        None,
        {
            "comments": [
                {"path": "app.py", "start_line": 12, "severity": "high", "content": "空指针风险"},
                {"path": "app.py", "start_line": 20, "severity": "low", "content": "命名建议"},
            ]
        },
        None,
    )
    final_item = next_gate_sync(store)
    assert final_item is not None and final_item["desired_state"] == "failed"
    sync_one_gate(store, settings, final_item)
    assert status_calls[-1]["state"] == "failed"
    assert "高危" in status_calls[-1]["description"]

    summary_item = next_gate_summary(store)
    assert summary_item is not None
    sync_one_gate_summary(store, settings, summary_item)
    assert len(note_calls) == 1
    assert "阻断合并" in note_calls[0]["body"]
    assert "空指针风险" in note_calls[0]["body"]
    assert "<details>" in note_calls[0]["body"]

    detail = store.get_job(job["id"])
    assert detail is not None
    assert detail["gitlab_gate"]["decision"] == "blocked_findings"
    assert detail["gitlab_gate"]["pipeline_id"] == 9001
    assert detail["gitlab_gate"]["summary_note_id"] == 701
    assert [item["comment_index"] for item in detail["publications"]] == [0]


def test_gate_custom_levels_partial_failed_override_and_new_commit(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """覆盖自定义阈值、部分完成阻断、管理员放行/撤销以及新提交自动失效。"""

    store, repository_id = _setup_premerge_repo(
        client, settings, block_severities=["critical", "high"]
    )

    # 1. 仅配置严重/高危阻断时，中危发现放行。
    assert enqueue_premerge(store, repository_id, 21, SHA_1) is True
    job1 = store.next_job()
    assert job1 is not None
    store.finish_job(
        job1["id"],
        "complete",
        None,
        {"comments": [{"path": "a.py", "start_line": 3, "severity": "medium", "content": "中危"}]},
        None,
    )
    with store.connection() as db:
        gate1 = read_gate_state(db, job1["id"])
    assert gate1 is not None and gate1["decision"] == "pass" and gate1["desired_state"] == "success"

    # 2. 部分完成无阻断级发现直接放行；失败（failed）仍阻断，支持管理员放行与撤销。
    assert enqueue_premerge(store, repository_id, 23, SHA_1) is True
    job_partial = store.next_job()
    assert job_partial is not None
    store.finish_job(job_partial["id"], "partial", None, {"comments": []}, "部分文件超时")
    with store.connection() as db:
        gate_partial = read_gate_state(db, job_partial["id"])
    assert gate_partial is not None and gate_partial["decision"] == "pass"
    assert gate_partial["desired_state"] == "success"

    assert enqueue_premerge(store, repository_id, 22, SHA_1) is True
    job2 = store.next_job()
    assert job2 is not None
    store.finish_job(job2["id"], "failed", None, None, "模型调用超时")
    with store.connection() as db:
        gate2 = read_gate_state(db, job2["id"])
    assert gate2 is not None and gate2["decision"] == "blocked_failed"
    assert gate2["desired_state"] == "failed"

    override_resp = client.post(
        f"/api/jobs/{job2['id']}/gitlab-gate/override",
        headers=ADMIN,
        json={"reason": "剩余文件仅静态配置，已人工复核放行"},
    )
    assert override_resp.status_code == 200
    overridden = override_resp.json()
    assert overridden["decision"] == "overridden"
    assert overridden["desired_state"] == "success"
    assert overridden["override_reason"] == "剩余文件仅静态配置，已人工复核放行"

    with store.connection() as db:
        audit = db.execute(
            "SELECT action, object_id FROM audit_log WHERE action='gitlab_gate_override'"
        ).fetchall()
    assert len(audit) == 1 and int(audit[0]["object_id"]) == job2["id"]

    # 3. 撤销放行恢复阻断状态。
    revoke_resp = client.post(
        f"/api/jobs/{job2['id']}/gitlab-gate/revoke-override",
        headers=ADMIN,
    )
    assert revoke_resp.status_code == 200
    assert revoke_resp.json()["decision"] == "blocked_failed"
    assert revoke_resp.json()["desired_state"] == "failed"

    # 4. 同一 MR 推送新提交后，旧版本门禁立即失效，新提交重新排队锁定 pending。
    assert enqueue_premerge(store, repository_id, 22, SHA_2) is True
    with store.connection() as db:
        old_gate = read_gate_state(db, job2["id"])
        new_job = db.execute(
            "SELECT id FROM review_jobs WHERE repository_id=? AND mr_iid=22 AND superseded=0",
            (repository_id,),
        ).fetchone()
        assert new_job is not None
        new_gate = read_gate_state(db, int(new_job["id"]))
    assert old_gate is not None and old_gate["decision"] == "superseded"
    assert old_gate["sync_status"] == "skipped"
    assert new_gate is not None and new_gate["decision"] == "pending"
    assert new_gate["head_sha"] == SHA_2


def test_gitlab_client_idempotent_status_and_role_check(monkeypatch: pytest.MonkeyPatch) -> None:
    """验证同态 400 幂等处理、Developer 权限校验以及 MR 汇总评论原地更新。"""

    def status_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith(f"/statuses/{SHA_1}"):
            return httpx.Response(
                400, json={"message": "Cannot transition status via :enqueue from :pending"}
            )
        if request.url.path.endswith("/projects/42"):
            return httpx.Response(
                200,
                json={
                    "id": 42,
                    "path_with_namespace": "team/repo",
                    "permissions": {"project_access": {"access_level": 20}},
                },
            )
        return httpx.Response(200, json={"name": "main"})

    real = httpx.Client
    monkeypatch.setattr(
        "ocr_manager.gitlab.httpx.Client",
        lambda **kwargs: real(transport=httpx.MockTransport(status_handler), **kwargs),
    )
    gitlab = GitLabClient("https://gitlab.example.test", "synthetic-token")
    res = gitlab.set_commit_status(
        42, SHA_1, state="pending", name="open-code-review/gate", description="排队中"
    )
    assert res["state"] == "pending"

    with pytest.raises(ValueError, match="Developer"):
        gitlab.check_access(
            42, "main", "https://gitlab.example.test/team/repo.git", require_gate_write=True
        )


def test_multi_worker_route_b_gate_transitions(client: TestClient, settings: Settings) -> None:
    """多 Worker 租约领取与代次栅栏写回同样驱动门禁状态与行内严重度过滤。"""

    store, repository_id = _setup_premerge_repo(client, settings)
    assert enqueue_premerge(store, repository_id, 33, SHA_1) is True

    leases = MultiWorkerLeaseStore(store, worker_id="worker-gate-test", lease_seconds=30)
    leases.register_worker()
    claimed = leases.claim_model_task(0, allowed_kinds=("review",))
    assert claimed is not None

    with store.connection() as db:
        running_gate = read_gate_state(db, claimed.task_id)
    assert running_gate is not None and running_gate["decision"] == "running"
    assert running_gate["desired_state"] == "running"

    artifacts = SharedArtifactStore(settings.data_dir / "shared-artifacts")
    finish_job_fenced(
        leases,
        artifacts,
        claimed.task_id,
        claimed.generation,
        "complete",
        {
            "comments": [
                {"path": "svc.py", "start_line": 8, "severity": "medium", "content": "边界越界"},
                {"path": "svc.py", "start_line": 9, "severity": "low", "content": "注释建议"},
            ]
        },
        None,
    )
    detail = store.get_job(claimed.task_id)
    assert detail is not None
    assert detail["gitlab_gate"]["decision"] == "blocked_findings"
    assert detail["gitlab_gate"]["desired_state"] == "failed"
    assert [item["comment_index"] for item in detail["publications"]] == [0]


def test_gate_sync_handles_mr_pipeline_ref_and_branch_fallback(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """MR 流水线命中 pipeline_id 时省略 ref 避免 404，无 head_pipeline 时回退源分支。"""

    store, repository_id = _setup_premerge_repo(client, settings)
    calls: list[dict[str, Any]] = []
    mr_payloads: dict[int, dict[str, Any]] = {
        41: {
            "state": "opened",
            "sha": SHA_1,
            "source_branch": "feature/mr-pipeline",
            "target_branch": "main",
            "target_project_id": 42,
            "head_pipeline": {
                "id": 94506,
                "sha": SHA_1,
                "ref": "refs/merge-requests/41/head",
                "project_id": 42,
            },
        },
        42: {
            "state": "opened",
            "sha": SHA_2,
            "source_branch": "feature/no-ci",
            "target_branch": "main",
            "target_project_id": 42,
            "head_pipeline": None,
        },
    }

    class FakeGitLab:
        """分别模拟 merge_request_event 流水线与无流水线两类 MR。"""

        def __init__(self, _base: str, _token: str) -> None:
            pass

        def get_merge_request(self, _project: int, iid: int) -> dict[str, Any]:
            return mr_payloads[iid]

        def set_commit_status(
            self,
            _project_id: int,
            sha: str,
            *,
            state: str,
            name: str,
            description: str,
            target_url: str | None = None,
            ref: str | None = None,
            pipeline_id: int | None = None,
        ) -> dict[str, Any]:
            calls.append({"sha": sha, "state": state, "ref": ref, "pipeline_id": pipeline_id})
            return {"state": state, "pipeline_id": pipeline_id or 8888}

    monkeypatch.setattr("ocr_manager.gitlab_gate_sync.GitLabClient", FakeGitLab)

    assert enqueue_premerge(store, repository_id, 41, SHA_1) is True
    first = next_gate_sync(store)
    assert first is not None
    sync_one_gate(store, settings, first)
    assert calls[-1]["pipeline_id"] == 94506
    assert calls[-1]["ref"] is None

    assert enqueue_premerge(store, repository_id, 42, SHA_2) is True
    second = next_gate_sync(store)
    assert second is not None
    sync_one_gate(store, settings, second)
    assert calls[-1]["pipeline_id"] is None
    assert calls[-1]["ref"] == "feature/no-ci"


def test_feedback_auto_passes_and_reblocks_mr_gate(
    client: TestClient, settings: Settings
) -> None:
    """阻断项全部标记有帮助/误报/忽略后自动放行门禁，撤销反馈后恢复阻断，不绕过部分完成阻断。"""

    store, repository_id = _setup_premerge_repo(client, settings)
    assert enqueue_premerge(store, repository_id, 44, SHA_1) is True
    job = store.next_job()
    assert job is not None
    store.finish_job(
        job["id"],
        "complete",
        None,
        {
            "comments": [
                {"path": "a.py", "start_line": 10, "severity": "high", "content": "空指针风险"},
                {"path": "b.py", "start_line": 20, "severity": "medium", "content": "缺少边界校验"},
                {"path": "c.py", "start_line": 30, "severity": "low", "content": "命名建议"},
            ]
        },
        None,
    )

    detail = client.get(f"/api/jobs/{job['id']}", headers=ADMIN).json()
    assert detail["gitlab_gate"]["decision"] == "blocked_findings"
    assert detail["gitlab_gate"]["desired_state"] == "failed"
    source_attempt = int(detail["attempts"])
    rev0 = detail["gitlab_gate"]["desired_revision"]
    fid0 = f"j{job['id']}:a{source_attempt}:c0"
    fid1 = f"j{job['id']}:a{source_attempt}:c1"

    # 1. 默认关闭“已采纳放行”：高危标已采纳、中危标暂不处理 -> 仍保持阻断（须修复重推）。
    r1 = client.put(
        f"/api/jobs/{job['id']}/finding-feedback/{fid0}",
        headers=ADMIN,
        json={"source_attempt": source_attempt, "revision": 0, "verdict": "helpful"},
    )
    assert r1.status_code == 200
    after1 = client.get(f"/api/jobs/{job['id']}", headers=ADMIN).json()["gitlab_gate"]
    assert after1["decision"] == "blocked_findings"
    assert after1["desired_state"] == "failed"

    r2 = client.put(
        f"/api/jobs/{job['id']}/finding-feedback/{fid1}",
        headers=ADMIN,
        json={"source_attempt": source_attempt, "revision": 0, "verdict": "ignored"},
    )
    assert r2.status_code == 200
    after_helpful_only = client.get(f"/api/jobs/{job['id']}", headers=ADMIN).json()["gitlab_gate"]
    assert after_helpful_only["decision"] == "blocked_findings"
    assert after_helpful_only["desired_state"] == "failed"
    assert "待修复" in after_helpful_only["desired_description"]

    # 2. 将第 1 条改为误报，全部阻断项满足放行条件（即使低危未反馈）-> 自动放行并待同步。
    r2b = client.put(
        f"/api/jobs/{job['id']}/finding-feedback/{fid0}",
        headers=ADMIN,
        json={"source_attempt": source_attempt, "revision": 0, "verdict": "false_positive"},
    )
    assert r2b.status_code == 200
    after2 = client.get(f"/api/jobs/{job['id']}", headers=ADMIN).json()["gitlab_gate"]
    assert after2["decision"] == "pass"
    assert after2["base_decision"] == "blocked_findings"
    assert after2["desired_state"] == "success"
    assert after2["sync_status"] == "pending"
    assert after2["summary_sync_status"] == "pending"
    assert after2["desired_revision"] == rev0 + 1

    # 3. 切换为误报仍保持放行；撤销第 2 条反馈后自动恢复阻断并重新同步。
    r3 = client.put(
        f"/api/jobs/{job['id']}/finding-feedback/{fid1}",
        headers=ADMIN,
        json={"source_attempt": source_attempt, "revision": 0, "verdict": "false_positive"},
    )
    assert r3.status_code == 200
    after3 = client.get(f"/api/jobs/{job['id']}", headers=ADMIN).json()["gitlab_gate"]
    assert after3["decision"] == "pass"

    r4 = client.delete(
        f"/api/jobs/{job['id']}/finding-feedback/{fid1}"
        f"?source_attempt={source_attempt}&revision=0",
        headers=ADMIN,
    )
    assert r4.status_code == 200
    after4 = client.get(f"/api/jobs/{job['id']}", headers=ADMIN).json()["gitlab_gate"]
    assert after4["decision"] == "blocked_findings"
    assert after4["desired_state"] == "failed"
    assert after4["sync_status"] == "pending"
    assert after4["desired_revision"] == rev0 + 2

    # 3b. 项目显式开启“已采纳放行”后，标记已采纳亦可触发自动放行。
    enable_helpful = client.put(
        f"/api/repositories/{repository_id}/gitlab-gate",
        headers=ADMIN,
        json={
            "enabled": True,
            "block_severities": ["critical", "high", "medium"],
            "summary_comment_enabled": True,
            "helpful_release_enabled": True,
            "reviewer_release_enabled": True,
        },
    )
    assert enable_helpful.status_code == 200
    r4b = client.put(
        f"/api/jobs/{job['id']}/finding-feedback/{fid1}",
        headers=ADMIN,
        json={"source_attempt": source_attempt, "revision": 0, "verdict": "helpful"},
    )
    assert r4b.status_code == 200
    after_helpful_enabled = client.get(
        f"/api/jobs/{job['id']}", headers=ADMIN
    ).json()["gitlab_gate"]
    assert after_helpful_enabled["decision"] == "pass"
    assert after_helpful_enabled["desired_state"] == "success"

    # 4. 部分完成（partial）命中阻断发现时先阻断，全部反馈完成后自动放行。
    assert enqueue_premerge(store, repository_id, 45, SHA_2) is True
    job2 = store.next_job()
    assert job2 is not None
    store.finish_job(
        job2["id"],
        "partial",
        None,
        {
            "comments": [
                {"path": "d.py", "start_line": 5, "severity": "high", "content": "未覆盖部分文件"},
            ]
        },
        "部分文件超时",
    )
    detail2 = client.get(f"/api/jobs/{job2['id']}", headers=ADMIN).json()
    assert detail2["gitlab_gate"]["decision"] == "blocked_findings"
    att2 = int(detail2["attempts"])
    r5 = client.put(
        f"/api/jobs/{job2['id']}/finding-feedback/j{job2['id']}:a{att2}:c0",
        headers=ADMIN,
        json={"source_attempt": att2, "revision": 0, "verdict": "ignored"},
    )
    assert r5.status_code == 200
    gate2 = client.get(f"/api/jobs/{job2['id']}", headers=ADMIN).json()["gitlab_gate"]
    assert gate2["decision"] == "pass"
    assert gate2["desired_state"] == "success"


def test_resync_and_startup_reconcile_unblock_historical_reviewer_feedback(
    client: TestClient, settings: Settings
) -> None:
    """历史已由普通研发完成反馈但仍停留在 blocked_findings 的任务，启动校准或重同步均应自动放行。"""

    from ocr_manager.gitlab_gate import reconcile_blocked_gates

    store, repository_id = _setup_premerge_repo(client, settings)
    for idx, (mr_iid, sha) in enumerate(((46, SHA_1), (47, SHA_2))):
        assert enqueue_premerge(store, repository_id, mr_iid, sha) is True
        job = store.next_job()
        assert job is not None
        store.finish_job(
            job["id"],
            "complete",
            None,
            {
                "comments": [
                    {"path": "x.py", "start_line": 9, "severity": "high", "content": "问题"}
                ]
            },
            None,
        )
        detail = client.get(f"/api/jobs/{job['id']}", headers=ADMIN).json()
        att = int(detail["attempts"])
        fid = f"j{job['id']}:a{att}:c0"
        # 模拟旧版本下普通研发已写反馈，但门禁仍停在 blocked_findings 且已同步 failed。
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute(
                """INSERT INTO review_finding_feedback(finding_id, verdict, actor, actor_role)
                VALUES (?, 'false_positive', 'dev1', 'reviewer')""",
                (fid,),
            )
            db.execute(
                """UPDATE gitlab_gate_states
                SET decision='blocked_findings', desired_state='failed',
                    synced_revision=desired_revision, sync_status='synced'
                WHERE job_id=?""",
                (job["id"],),
            )
        if idx == 0:
            # 第 1 条验证 resync 接口会先复核反馈再同步。
            resp = client.post(f"/api/jobs/{job['id']}/gitlab-gate/resync", headers=ADMIN)
            assert resp.status_code == 200
            assert resp.json()["decision"] == "pass"
            assert resp.json()["desired_state"] == "success"
            assert resp.json()["sync_status"] == "pending"
        else:
            # 第 2 条验证 Worker 启动批量校准自动放行。
            assert reconcile_blocked_gates(store) == 1
            after = client.get(f"/api/jobs/{job['id']}", headers=ADMIN).json()["gitlab_gate"]
            assert after["decision"] == "pass"
            assert after["desired_state"] == "success"
            assert after["sync_status"] == "pending"
            assert reconcile_blocked_gates(store) == 0


def test_v65_to_v66_upgrade_is_idempotent(settings: Settings) -> None:
    """隔离 PostgreSQL v65 库单事务升级至 v66 且重复执行幂等，默认列值符合约定。"""

    import psycopg
    from ocr_manager.postgres_schema import (
        FEEDBACK_REASON_PG_SCHEMA_VERSION,
        GATE_RELEASE_POLICY_PG_SCHEMA_VERSION,
        upgrade_to_v66,
    )
    from pg_test_support import temporary_test_database

    with temporary_test_database("v66upg", target_version=FEEDBACK_REASON_PG_SCHEMA_VERSION) as dsn:
        upgrade_to_v66(dsn)
        upgrade_to_v66(dsn)
        with psycopg.connect(dsn) as db:
            versions = [
                int(row[0])
                for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
            ]
            assert versions == [59, 60, 61, 62, 63, 64, 65, GATE_RELEASE_POLICY_PG_SCHEMA_VERSION]
        with Store.from_settings(replace(settings, postgres_dsn=dsn)) as store:
            store.migrate()
            assert store.schema_version == GATE_RELEASE_POLICY_PG_SCHEMA_VERSION
