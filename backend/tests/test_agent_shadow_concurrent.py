"""验证 M1 全量仓库物理并发影子双跑、独立通道租约、预算熔断与 Skill 预算路由。"""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from ocr_manager import agent_review_store as queue
from ocr_manager import worker
from ocr_manager.agent_review_worker import execute as execute_agent
from ocr_manager.config import Settings
from ocr_manager.multi_worker_leases import MultiWorkerLeaseStore
from ocr_manager.multi_worker_writeback import finish_job_fenced
from ocr_manager.postgres_schema import (
    AGENT_SHADOW_PG_SCHEMA_VERSION,
    BASE_PG_SCHEMA_VERSION,
    upgrade_to_v61,
)
from ocr_manager.postgres_store import PostgresStore
from ocr_manager.review_prototype.demo import create_fixture
from ocr_manager.secrets import SecretBox
from ocr_manager.shared_artifacts import SharedArtifactStore
from ocr_manager.storage import Store
from pg_test_support import temporary_test_database

ADMIN = {"X-Admin-Token": "test-admin-token"}


def _seed_running_job_with_git(
    store: Store, settings: Settings, project_id: int = 101
) -> tuple[int, int, str, str]:
    """构造带真实本地 Git 差异和已冻结 scope_json 的运行中 OCR 任务。"""

    repo_id = store.add_repository(
        {
            "name": f"并发项目-{project_id}",
            "gitlab_url": "https://gitlab.example.test",
            "project_id": project_id,
            "remote_url": f"https://gitlab.example.test/team/repo-{project_id}.git",
            "target_branch": "main",
            "auth_kind": "secret",
            "webhook_secret": "cipher",
            "feishu_webhook": "",
        }
    )
    repo_dir = settings.data_dir / "repositories" / str(repo_id)
    repo_dir.parent.mkdir(parents=True, exist_ok=True)
    snapshot = create_fixture(repo_dir, "unprotected")
    assert store.add_event(repo_id, 1, f"del-{project_id}", snapshot.head_sha, None)
    event = store.next_event()
    assert event is not None
    store.finish_event(
        event["id"],
        [snapshot.head_sha],
        {snapshot.head_sha: ("cfg-hash", "rule-digest")},
        None,
    )
    job = store.next_job()
    assert job is not None
    scope = {
        "base_sha": snapshot.base_sha,
        "head_sha": snapshot.head_sha,
        "original_count": 1,
        "excluded_count": 0,
    }
    with store.connection() as db:
        db.execute(
            "UPDATE review_jobs SET scope_json=?, base_sha=?, config_snapshot=? WHERE id=?",
            (
                json.dumps(scope, ensure_ascii=False),
                snapshot.base_sha,
                json.dumps({"model": "ocr-baseline"}),
                job["id"],
            ),
        )
    return repo_id, int(job["id"]), snapshot.base_sha, snapshot.head_sha


def _add_model(store: Store, settings: Settings, name: str, model: str) -> int:
    cipher = SecretBox(settings.master_key).encrypt(f"key-{model}")
    return store.add_model_profile(
        name, "openai", model, "https://models.example.invalid/v1", cipher
    )


def test_shadow_settings_api_and_project_override_and_exclusion(
    client: TestClient, settings: Settings
) -> None:
    """全局影子设置支持乐观锁、模型分工、项目覆盖与单仓排除。"""

    store = Store.from_settings(settings)
    default_model = _add_model(store, settings, "全局影子模型", "shadow-default")
    project_model = _add_model(store, settings, "项目覆盖模型", "shadow-project")
    judge_model = _add_model(store, settings, "强裁判模型", "judge-strong")
    assert store.activate_model_profile(default_model)

    initial = client.get("/api/agent/shadow-settings", headers=ADMIN)
    assert initial.status_code == 200
    body = initial.json()
    assert body["auto_shadow_enabled"] is False
    assert body["version"] == 1

    # 非法模型档案返回 422。
    assert (
        client.put(
            "/api/agent/shadow-settings",
            headers=ADMIN,
            json={
                "version": 1,
                "auto_shadow_enabled": True,
                "default_shadow_model_profile_id": 999,
            },
        ).status_code
        == 422
    )

    updated = client.put(
        "/api/agent/shadow-settings",
        headers=ADMIN,
        json={
            "version": 1,
            "auto_shadow_enabled": True,
            "shadow_concurrency": 3,
            "default_shadow_model_profile_id": default_model,
            "judge_model_profile_id": judge_model,
            "evolution_model_profile_id": judge_model,
            "page_lines": 80,
            "max_reads": 24,
            "max_output_tokens": 1536,
            "timeout_seconds": 180,
            "daily_shadow_token_limit": 500000,
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["version"] == 2
    assert updated.json()["shadow_concurrency"] == 3

    # 过期版本号返回 409。
    assert (
        client.put(
            "/api/agent/shadow-settings",
            headers=ADMIN,
            json={"version": 1, "auto_shadow_enabled": False},
        ).status_code
        == 409
    )

    # 项目 1 继承全局默认影子模型；项目 2 显式覆盖模型；项目 3 排除全量影子。
    repo1, job1, _, _ = _seed_running_job_with_git(store, settings, 201)
    repo2, job2, _, _ = _seed_running_job_with_git(store, settings, 202)
    repo3, job3, _, _ = _seed_running_job_with_git(store, settings, 203)
    assert (
        client.put(
            f"/api/repositories/{repo2}/agent-settings",
            headers=ADMIN,
            json={"version": 0, "enabled": False, "model_profile_id": project_model},
        ).status_code
        == 200
    )
    assert (
        client.put(
            f"/api/repositories/{repo3}/agent-settings",
            headers=ADMIN,
            json={"version": 0, "enabled": False, "shadow_excluded": True},
        ).status_code
        == 200
    )

    run1 = queue.enqueue_auto_shadow(store, settings, job1, 1)
    run2 = queue.enqueue_auto_shadow(store, settings, job2, 1)
    run3 = queue.enqueue_auto_shadow(store, settings, job3, 1)
    assert run1 is not None and run2 is not None and run3 is None
    # 幂等重入返回同一个 run_id。
    assert queue.enqueue_auto_shadow(store, settings, job1, 1) == run1

    r1 = queue.load_run(store, run1)
    r2 = queue.load_run(store, run2)
    assert r1 is not None and r2 is not None
    assert json.loads(r1["model_snapshot"])["model"] == "shadow-default"
    assert json.loads(r2["model_snapshot"])["model"] == "shadow-project"


def test_auto_shadow_runs_while_ocr_running_and_backfills_attempt_id(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """OCR 尚在 running 时影子 Agent 可并发执行落库，OCR 结束后自动回填 source_attempt_id。"""

    store = Store.from_settings(settings)
    model_id = _add_model(store, settings, "影子模型", "shadow-fast")
    assert store.activate_model_profile(model_id)
    assert (
        client.put(
            "/api/agent/shadow-settings",
            headers=ADMIN,
            json={
                "version": 1,
                "auto_shadow_enabled": True,
                "default_shadow_model_profile_id": model_id,
            },
        ).status_code
        == 200
    )
    _repo_id, job_id, _, _ = _seed_running_job_with_git(store, settings, 301)

    run_id = queue.enqueue_auto_shadow(store, settings, job_id, 1)
    assert run_id is not None
    assert queue.claim(store) == {"id": run_id, "repository_id": _repo_id}

    def fake_reply(request: httpx.Request) -> httpx.Response:
        body = {
            "model": "shadow-fast",
            "choices": [
                {"finish_reason": "stop", "message": {"content": json.dumps({"findings": []})}}
            ],
            "usage": {"prompt_tokens": 120, "completion_tokens": 20, "total_tokens": 140},
        }
        return httpx.Response(200, stream=httpx.ByteStream(json.dumps(body).encode()))

    monkeypatch.setattr(
        "ocr_manager.agent_review_worker.httpx.HTTPTransport",
        lambda **_: httpx.MockTransport(fake_reply),
    )
    # 此时 review_jobs 依然是 running，尚未写入 review_attempts！
    assert store.get_job(job_id)["status"] == "running"  # type: ignore[index]
    execute_agent(store, settings, run_id)

    mid = queue.load_run(store, run_id)
    assert mid is not None
    assert mid["status"] == "complete", f"unexpected reason={mid['reason']}"
    assert mid["source_attempt_id"] is None
    # OCR 未结束时查看对比接口不会报错。
    cmp_resp = client.get(f"/api/jobs/{job_id}/agent-comparisons/{run_id}", headers=ADMIN)
    assert cmp_resp.status_code == 200

    # OCR 完成后自动回填 source_attempt_id。
    store.finish_job(
        job_id,
        "complete",
        None,
        {
            "comments": [
                {"path": "orders.py", "start_line": 2, "severity": "high", "content": "OCR发现"}
            ]
        },
        None,
    )
    linked = queue.load_run(store, run_id)
    assert linked is not None and linked["source_attempt_id"] is not None
    detail = client.get(f"/api/jobs/{job_id}/agent-comparisons/{run_id}", headers=ADMIN).json()
    assert len(detail["ocr"]["findings"]) == 1


def test_daily_shadow_budget_circuit_breaker_skips_without_affecting_ocr(
    client: TestClient, settings: Settings
) -> None:
    """当日影子 Token 消耗达到上限后自动熔断跳过，不影响正式 OCR。"""

    store = Store.from_settings(settings)
    model_id = _add_model(store, settings, "预算测试模型", "shadow-budget")
    assert store.activate_model_profile(model_id)
    assert (
        client.put(
            "/api/agent/shadow-settings",
            headers=ADMIN,
            json={
                "version": 1,
                "auto_shadow_enabled": True,
                "default_shadow_model_profile_id": model_id,
                "daily_shadow_token_limit": 1000,
            },
        ).status_code
        == 200
    )
    _repo1, job1, _, _ = _seed_running_job_with_git(store, settings, 401)
    _repo2, job2, _, _ = _seed_running_job_with_git(store, settings, 402)
    run1 = queue.enqueue_auto_shadow(store, settings, job1, 1)
    assert run1 is not None
    with store.connection() as db:
        db.execute(
            """INSERT INTO agent_review_calls
               (id,agent_review_id,hunk_id,page_offset,reserved_tokens,
                prompt_tokens,completion_tokens,status)
               VALUES(?,?,1,0,1000,800,300,'recorded')""",
            (uuid4().hex, run1),
        )
    status = client.get("/api/agent/shadow-settings", headers=ADMIN).json()
    assert status["today_shadow_tokens"] == 1100
    assert status["shadow_budget_exhausted"] is True

    run2 = queue.enqueue_auto_shadow(store, settings, job2, 1)
    assert run2 is not None
    skipped = queue.load_run(store, run2)
    assert skipped is not None
    assert (skipped["status"], skipped["reason"]) == ("skipped", "daily_budget_exceeded")


def test_multi_worker_shadow_lane_runs_concurrently_with_same_repo_ocr(
    settings: Settings, tmp_path: Path
) -> None:
    """多 Worker 下同仓库正式 OCR 与影子 Agent 分别占用 model 与 agent_shadow 租约并发执行。"""

    store = Store.from_settings(settings)
    assert isinstance(store, PostgresStore)
    store.migrate()
    model_id = _add_model(store, settings, "多节点影子模型", "shadow-mw")
    assert store.activate_model_profile(model_id)
    with store.connection() as db:
        db.execute(
            "UPDATE agent_shadow_settings SET auto_shadow_enabled=1, shadow_concurrency=2, "
            "default_shadow_model_profile_id=? WHERE id=1",
            (model_id,),
        )
    repo_id, job_id, _, _ = _seed_running_job_with_git(store, settings, 501)
    run_id = queue.enqueue_auto_shadow(store, settings, job_id, 1)
    assert run_id is not None

    leases_a = MultiWorkerLeaseStore(store, "mw-ocr-1", lease_seconds=5)
    leases_b = MultiWorkerLeaseStore(store, "mw-shadow-2", lease_seconds=5)
    leases_a.register_worker()
    leases_b.register_worker()

    # 即使 repo_id 已有运行中的正式 OCR review_jobs，独立影子通道依然可以并发领取！
    shadow_lease = leases_b.claim_shadow_task()
    assert shadow_lease is not None
    assert (shadow_lease.task_kind, shadow_lease.task_id, shadow_lease.lane) == (
        "agent_review",
        run_id,
        "agent_shadow",
    )
    # 正式 OCR 写回后自动回填 source_attempt_id，实现双路结果自动关联。
    artifacts = SharedArtifactStore(tmp_path / "shared")
    with store.raw_connection() as raw, raw.transaction(), leases_a._dict_cursor(raw) as cur:
        gen = leases_a._upsert_active_lease(
            cur,
            task_kind="review",
            task_id=job_id,
            lane="model",
            repository_id=repo_id,
            lease_seconds=5,
        )
    finish_job_fenced(
        leases_a,
        artifacts,
        job_id,
        gen,
        "complete",
        {"comments": [{"path": "orders.py", "content": "发现", "severity": "high"}]},
        None,
    )
    linked = queue.load_run(store, run_id)
    assert linked is not None and linked["source_attempt_id"] is not None


def test_widened_skill_cap_and_single_page_budget_routing(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """方案可挂超 4 条 Skill；运行时优先注入专有后缀，超预算标为 budget_skipped。"""

    store = Store.from_settings(settings)
    model_id = _add_model(store, settings, "技能测试模型", "shadow-skills")
    assert store.activate_model_profile(model_id)
    repo_id, job_id, _, _ = _seed_running_job_with_git(store, settings, 601)
    store.finish_job(job_id, "complete", None, {"comments": []}, None)

    skill_ids: list[int] = []
    # 先加通用大 Skill（*），再加 5 条专有 *.py 大 Skill，总字节超过 12KB 单页预算。
    generic = client.post(
        "/api/agent-capabilities/skills",
        headers=ADMIN,
        json={"name": "通用大规则", "pattern": "*", "body": "通" * 1200},
    )
    assert generic.status_code == 201
    skill_ids.append(generic.json()["id"])
    for index in range(5):
        resp = client.post(
            "/api/agent-capabilities/skills",
            headers=ADMIN,
            json={"name": f"Python专有{index}", "pattern": "*.py", "body": f"规{index}" * 600},
        )
        assert resp.status_code == 201
        skill_ids.append(resp.json()["id"])

    scheme = client.post(
        "/api/agent-capabilities/schemes",
        headers=ADMIN,
        json={"name": "多技能方案", "steps": ["skills"], "skill_ids": skill_ids},
    )
    assert scheme.status_code == 201, scheme.text
    scheme_id = scheme.json()["id"]
    assert (
        client.put(
            f"/api/agent-capabilities/schemes/{scheme_id}/publication",
            headers=ADMIN,
            json={"enabled": True},
        ).status_code
        == 204
    )
    assert (
        client.put(
            f"/api/agent-capabilities/schemes/{scheme_id}/default",
            headers=ADMIN,
            json={"expected_id": 1},
        ).status_code
        == 204
    )
    assert (
        client.put(
            "/api/agent/shadow-settings",
            headers=ADMIN,
            json={
                "version": 1,
                "auto_shadow_enabled": True,
                "default_shadow_model_profile_id": model_id,
            },
        ).status_code
        == 200
    )

    run_id = queue.enqueue_auto_shadow(store, settings, job_id, 1)
    assert run_id is not None and queue.claim(store)

    def fake_reply(request: httpx.Request) -> httpx.Response:
        body = {
            "model": "shadow-skills",
            "choices": [
                {"finish_reason": "stop", "message": {"content": json.dumps({"findings": []})}}
            ],
            "usage": {"prompt_tokens": 200, "completion_tokens": 10, "total_tokens": 210},
        }
        return httpx.Response(200, stream=httpx.ByteStream(json.dumps(body).encode()))

    monkeypatch.setattr(
        "ocr_manager.agent_review_worker.httpx.HTTPTransport",
        lambda **_: httpx.MockTransport(fake_reply),
    )
    execute_agent(store, settings, run_id)
    with store.connection() as db:
        events = [
            (row["source"], row["status"])
            for row in db.execute(
                "SELECT source, status FROM agent_capability_events "
                "WHERE run_id=? AND step='skill' ORDER BY id",
                (run_id,),
            )
        ]
    matched_sources = [src for src, st in events if st == "matched"]
    budget_skipped = [src for src, st in events if st == "budget_skipped"]
    assert len(matched_sources) >= 3
    assert any(src.startswith("Python专有") for src in matched_sources)
    assert any(src.startswith("通用大规则") for src in budget_skipped)


def test_postgres_v59_upgrades_cleanly_to_v61() -> None:
    """从 v59 基线单事务升级到 v61，幂等且全部 M1/M2/M3 新表就绪。"""

    with temporary_test_database("upgrade61", target_version=BASE_PG_SCHEMA_VERSION) as dsn:
        upgrade_to_v61(dsn)
        upgrade_to_v61(dsn)
        with PostgresStore(Path("/tmp/unused-v61"), dsn) as store:
            store.migrate()
            assert store.schema_version == AGENT_SHADOW_PG_SCHEMA_VERSION
            with store.connection() as db:
                tables = {
                    str(row[0])
                    for row in db.execute(
                        "SELECT table_name FROM information_schema.tables "
                        "WHERE table_schema='public'"
                    )
                }
            assert {
                "agent_shadow_settings",
                "agent_evolution_samples",
                "agent_evolution_runs",
                "agent_evolution_replays",
            } <= tables


def test_worker_preflight_auto_enqueues_shadow_on_same_attempt(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """worker.review_job 在 save_preflight 后自动入队影子任务，且影子失败不阻断正式 OCR。"""

    store = Store.from_settings(settings)
    model_id = _add_model(store, settings, "预检模型", "shadow-preflight")
    assert store.activate_model_profile(model_id)
    assert (
        client.put(
            "/api/agent/shadow-settings",
            headers=ADMIN,
            json={
                "version": 1,
                "auto_shadow_enabled": True,
                "default_shadow_model_profile_id": model_id,
            },
        ).status_code
        == 200
    )
    repo_id, job_id, base_sha, head_sha = _seed_running_job_with_git(store, settings, 701)
    expected_hash = worker.config_hash(store, settings, "rule-digest", repo_id)
    with store.connection() as db:
        db.execute("UPDATE review_jobs SET config_hash=? WHERE id=?", (expected_hash, job_id))
    # 模拟 worker.py 中 preflight 刚保存完即触发影子入队并进入 OCR 执行。
    seen_shadow_during_ocr: list[int] = []
    ocr_finished = threading.Event()

    def fake_ocr(*_args: Any, **_kwargs: Any) -> tuple[str, dict[str, Any]]:
        with store.connection() as db:
            rows = db.execute(
                "SELECT id, status, trigger_mode FROM agent_reviews WHERE job_id=?", (job_id,)
            ).fetchall()
            seen_shadow_during_ocr.extend(
                int(r["id"]) for r in rows if r["trigger_mode"] == "auto_shadow"
            )
        ocr_finished.set()
        return "complete", {"comments": []}

    class FakeGit:
        def __init__(self, *_args: Any, **_kwargs: Any) -> None:
            self.path = settings.data_dir / "repositories" / str(repo_id)

        def fetch(self) -> None:
            pass

        def is_on_target(self, *_args: Any) -> bool:
            return True

        def is_range_base(self, *_args: Any) -> bool:
            return True

        def checkout(self, *_args: Any) -> None:
            pass

        def remove_checkout(self, *_args: Any) -> None:
            pass

        def range_changed_files(self, *_args: Any) -> list[dict[str, object]]:
            return [{"path": "orders.py"}]

        def commit_author(self, *_args: Any) -> str:
            return "Tester"

    monkeypatch.setattr(worker, "GitRepository", FakeGit)
    monkeypatch.setattr(
        worker,
        "inspect_range",
        lambda *_a, **_k: {
            "base_sha": base_sha,
            "head_sha": head_sha,
            "original_count": 1,
            "excluded_count": 0,
        },
    )
    monkeypatch.setattr(worker, "run_review", fake_ocr)
    job = store.get_job(job_id)
    assert job is not None
    # 模拟单机 next_job() 与多 Worker 调度器传入自增前 attempts=0（库中已自增为 1）的真实调用形态。
    pre_increment_job = {**replace_job_dict(job), "attempts": max(0, int(job["attempts"]) - 1)}
    (settings.data_dir / "runs" / str(job_id) / "worktree").mkdir(parents=True, exist_ok=True)
    worker.review_job(store, settings, pre_increment_job)
    assert ocr_finished.is_set(), f"job={store.get_job(job_id)}"
    assert len(seen_shadow_during_ocr) == 1
    linked = queue.load_run(store, seen_shadow_during_ocr[0])
    assert linked is not None
    assert linked["source_attempt_number"] == 1
    assert linked["source_attempt_id"] is not None


def replace_job_dict(job: dict[str, Any]) -> dict[str, Any]:
    """确保 review_job 接收到的任务字典包含最新字段。"""

    return dict(job)


def test_shadow_zero_budgets_mean_unlimited_for_non_zt_models(settings: Settings) -> None:
    """验证任意模型均可通过将 max_reads/max_output_tokens/timeout_seconds 设为 0 开启不限模式。"""

    from ocr_manager.agent_shadow_settings import resolve_shadow_agent_config
    from ocr_manager.api import create_app

    store = Store.from_settings(settings)
    repo_id, _, _, _ = _seed_running_job_with_git(store, settings, project_id=199)
    model_id = _add_model(store, settings, "普通模型", "deepseek-v4")
    client = TestClient(create_app(settings, store=store, migrate_store=False))

    # 非法中间值（如 output=100、timeout=10）应被 422 拦截。
    bad = client.put(
        "/api/agent/shadow-settings",
        headers=ADMIN,
        json={"version": 1, "max_output_tokens": 100},
    )
    assert bad.status_code == 422

    # 全部设为 0（不限）可正常保存并在解析非 zt 模型时生效。
    saved = client.put(
        "/api/agent/shadow-settings",
        headers=ADMIN,
        json={
            "version": 1,
            "auto_shadow_enabled": True,
            "default_shadow_model_profile_id": model_id,
            "page_lines": 120,
            "max_reads": 0,
            "max_output_tokens": 0,
            "timeout_seconds": 0,
        },
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["max_reads"] == 0
    assert body["max_output_tokens"] == 0
    assert body["timeout_seconds"] == 0

    with store.connection() as db:
        resolved = resolve_shadow_agent_config(
            db, store, settings, repo_id, master_key=settings.master_key
        )
    assert resolved is not None
    cfg, resolved_profile_id = resolved
    assert resolved_profile_id == model_id
    assert cfg.max_reads is None
    assert cfg.enforce_token_budget is False
    assert cfg.timeout_seconds is None
    assert cfg.read_timeout_seconds == 120
