"""验证路线 B 配置边界、跨机共享工件存储与 PostgreSQL v60 双 Worker 并发/接管/代次栅栏。"""

from __future__ import annotations

import json
import os
import select
import shutil
import signal
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from threading import Barrier, Event
from uuid import uuid4

import psycopg
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from ocr_manager.api import create_app
from ocr_manager.config import Settings, load_settings
from ocr_manager.multi_worker_leases import (
    ClaimedLease,
    MultiWorkerLeaseStore,
)
from ocr_manager.multi_worker_scheduler import MultiWorkerScheduler
from ocr_manager.multi_worker_writeback import (
    finish_delivery_fenced,
    finish_event_fenced,
    finish_job_fenced,
)
from ocr_manager.postgres_schema import ROUTE_B_PG_SCHEMA_VERSION, upgrade_to_v60
from ocr_manager.postgres_store import PostgresStore
from ocr_manager.scheduler_config import read_scheduler_config, save_scheduler_config
from ocr_manager.shared_artifacts import SharedArtifactStore
from psycopg.conninfo import conninfo_to_dict

SYNTHETIC_RESULT = {
    "comments": [
        {
            "path": "service.py",
            "content": "路线 B 合成评审发现",
            "severity": "high",
            "category": "correctness",
            "start_line": 12,
        }
    ],
    "manifest": {"source": "route-b-test"},
}


def test_load_settings_validates_multi_worker_requirements(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """校验多 Worker 模式的必填项、租约边界与默认向后兼容行为。"""

    key = Fernet.generate_key().decode()
    base_env = {
        "OCR_APP_DATA_DIR": str(tmp_path / "data"),
        "OCR_APP_MASTER_KEY": key,
        "OCR_APP_ADMIN_TOKEN": "test-admin-token",
        "OCR_APP_DEV_MODE": "0",
    }
    for env_key in (
        "OCR_APP_CONFIG_FILE",
        "OCR_APP_POSTGRES_DSN",
        "OCR_APP_WORKER_MODE",
        "OCR_APP_WORKER_ID",
        "OCR_APP_WORKER_LEASE_SECONDS",
        "OCR_APP_SHARED_ARTIFACT_DIR",
    ):
        monkeypatch.delenv(env_key, raising=False)
    for env_key, value in base_env.items():
        monkeypatch.setenv(env_key, value)

    with pytest.raises(RuntimeError, match="OCR_APP_POSTGRES_DSN"):
        load_settings()

    monkeypatch.setenv("OCR_APP_POSTGRES_DSN", "dbname=ocr_pg_test_cfg")
    single = load_settings()
    assert single.worker_mode == "single"
    assert single.worker_lease_seconds == 30
    assert single.shared_artifact_dir is None

    monkeypatch.setenv("OCR_APP_WORKER_MODE", "cluster")
    with pytest.raises(RuntimeError, match="single 或 multi"):
        load_settings()

    monkeypatch.setenv("OCR_APP_WORKER_MODE", "multi")
    with pytest.raises(RuntimeError, match="OCR_APP_SHARED_ARTIFACT_DIR"):
        load_settings()

    monkeypatch.setenv("OCR_APP_SHARED_ARTIFACT_DIR", str(tmp_path / "shared"))
    monkeypatch.setenv("OCR_APP_WORKER_LEASE_SECONDS", "1")
    with pytest.raises(RuntimeError, match="2 到 600"):
        load_settings()

    monkeypatch.setenv("OCR_APP_WORKER_LEASE_SECONDS", "15")
    monkeypatch.setenv("OCR_APP_WORKER_ID", "bad worker/id")
    with pytest.raises(RuntimeError, match="OCR_APP_WORKER_ID"):
        load_settings()

    monkeypatch.setenv("OCR_APP_WORKER_ID", "worker-node.01")
    multi = load_settings()
    assert multi.worker_mode == "multi"
    assert multi.worker_id == "worker-node.01"
    assert multi.worker_lease_seconds == 15
    assert multi.shared_artifact_dir == (tmp_path / "shared").resolve()


def test_shared_artifact_store_stage_publish_verify_and_guard(tmp_path: Path) -> None:
    """校验共享工件原子发布、SHA-256 篡改检测、暂存清理与路径穿越拦截。"""

    artifacts = SharedArtifactStore(tmp_path / "shared")
    staged = artifacts.stage_json(101, 1, 2, SYNTHETIC_RESULT)
    assert staged.staged_path.is_file()
    published = artifacts.publish_staged(staged)
    assert published.is_file() and not staged.staged_path.exists()
    assert artifacts.read_verified(staged.storage_key, staged.sha256) == SYNTHETIC_RESULT

    # 篡改已发布文件内容必须被摘要校验拒绝。
    published.write_text('{"comments": []}', encoding="utf-8")
    with pytest.raises(ValueError, match="SHA-256"):
        artifacts.read_verified(staged.storage_key, staged.sha256)

    # 非法键与路径穿越必须被拒绝。
    for invalid_key in ("../escape.json", "jobs/0/attempt-1-gen-1/result.json", "/etc/passwd"):
        with pytest.raises(ValueError, match="相对键格式无效"):
            artifacts.read_verified(invalid_key, staged.sha256)

    discarded = artifacts.stage_json(102, 1, 1, SYNTHETIC_RESULT)
    assert discarded.staged_path.is_file()
    artifacts.discard_staged(discarded)
    assert not discarded.staged_path.exists()


@pytest.fixture
def pg_v60_store(settings: Settings, tmp_path: Path) -> Iterator[tuple[PostgresStore, Settings]]:
    """在显式指定的 ocr_pg_test_ 隔离库升级至 v60 并提供共享工件目录。"""

    dsn = os.environ.get("OCR_APP_PG_TEST_DSN")
    if not dsn:
        pytest.skip("未配置隔离 PostgreSQL 验证库")
    database = conninfo_to_dict(dsn).get("dbname")
    if not isinstance(database, str) or not database.startswith("ocr_pg_test_"):
        pytest.fail("PostgreSQL 集成测试只接受 ocr_pg_test_ 前缀的专用数据库")
    upgrade_to_v60(dsn)
    upgrade_to_v60(dsn)
    shared_dir = tmp_path / "shared-artifacts"
    config = replace(
        settings,
        postgres_dsn=dsn,
        worker_mode="multi",
        worker_lease_seconds=2,
        shared_artifact_dir=shared_dir,
    )
    with closing(PostgresStore(config.data_dir / "app.db", dsn)) as store:
        store.migrate()
        assert (store.schema_version or 0) >= ROUTE_B_PG_SCHEMA_VERSION
        store.require_multi_worker_schema()
        with store.connection() as db:
            db.execute("UPDATE repositories SET enabled=0 WHERE enabled=1")
        with store.raw_connection() as raw, raw.transaction():
            raw.execute("UPDATE worker_nodes SET status='stopped' WHERE status='active'")
        yield store, config


def _add_repo(store: PostgresStore) -> int:
    key = uuid4()
    return store.add_repository(
        {
            "name": f"路线B测试-{key.hex[:6]}",
            "gitlab_url": "https://gitlab.example.test",
            "project_id": key.int % 10**12 + 1,
            "target_branch": "main",
            "remote_url": f"https://gitlab.example.test/fixtures/{key.hex}.git",
            "auth_kind": "secret",
            "webhook_secret": "",
            "feishu_webhook": "",
            "feishu_target_id": None,
            "path_with_namespace": f"fixtures/{key.hex}",
            "gitlab_token_ciphertext": "",
        }
    )


def test_multi_worker_dual_concurrency_quota_fifo_and_partial_unique(
    pg_v60_store: tuple[PostgresStore, Settings], tmp_path: Path
) -> None:
    """验证双调度器并行受全局配额约束、同仓库 FIFO、跨类型互斥及数据库部分唯一索引。"""

    store, base_settings = pg_v60_store
    repo_a, repo_b, repo_c = _add_repo(store), _add_repo(store), _add_repo(store)
    assert store.add_event(repo_a, 10, "s1-a1", "a" * 40, None)
    assert store.add_event(repo_a, 11, "s1-a2", "b" * 40, None)
    assert store.add_event(repo_b, 20, "s1-b1", "c" * 40, None)
    assert store.add_event(repo_c, 30, "s1-c1", "d" * 40, None)

    # 先展开事件生成待评审任务（repo_a 两个 MR 共 3 个提交，repo_b/c 各 1 个提交）。
    seed_leases = MultiWorkerLeaseStore(store, "seed-worker", lease_seconds=5)
    seed_leases.register_worker()
    while (ev := seed_leases.claim_event()) is not None:
        if ev.repository_id == repo_a and int(ev.payload["mr_iid"]) == 10:
            commits = ["1" * 40, "2" * 40]
        else:
            commits = [str(ev.payload["merge_sha"])]
        finish_event_fenced(
            seed_leases,
            ev.task_id,
            ev.generation,
            commits,
            {sha: (f"cfg-{sha[:4]}", "") for sha in commits},
        )
    seed_leases.stop_worker()

    original_cfg = read_scheduler_config(store)
    saved_cfg = save_scheduler_config(store, 2, original_cfg["version"], "路线B集成测试")
    entered_parallel = Barrier(2, timeout=10)
    release_parallel = Event()
    parallel_seen = False
    completed_order: list[tuple[int, int, int, str]] = []

    def review_stub(
        leases: MultiWorkerLeaseStore,
        artifacts: SharedArtifactStore,
        _settings: Settings,
        claimed: ClaimedLease,
    ) -> None:
        nonlocal parallel_seen
        if not parallel_seen and claimed.repository_id in {repo_a, repo_b, repo_c}:
            try:
                entered_parallel.wait(timeout=3)
                parallel_seen = True
                release_parallel.set()
            except Exception:
                pass
        if parallel_seen:
            release_parallel.wait(timeout=5)
        finish_job_fenced(
            leases,
            artifacts,
            claimed.task_id,
            claimed.generation,
            "complete",
            SYNTHETIC_RESULT,
            None,
        )
        completed_order.append(
            (
                int(claimed.payload["repository_id"]),
                int(claimed.payload["mr_iid"]),
                int(claimed.payload["ordinal"]),
                leases.worker_id,
            )
        )

    def delivery_stub(
        leases: MultiWorkerLeaseStore,
        artifacts: SharedArtifactStore,
        _settings: Settings,
        claimed: ClaimedLease,
    ) -> None:
        artifacts.read_job_artifact(leases.store, int(claimed.payload["job_id"]))
        finish_delivery_fenced(leases, claimed.task_id, claimed.generation, None)

    cfg_a = replace(base_settings, data_dir=tmp_path / "host-a", worker_id="worker-a")
    cfg_b = replace(base_settings, data_dir=tmp_path / "host-b", worker_id="worker-b")
    try:
        with (
            MultiWorkerScheduler(
                store, cfg_a, review_job_fn=review_stub, deliver_notification_fn=delivery_stub
            ) as sched_a,
            MultiWorkerScheduler(
                store, cfg_b, review_job_fn=review_stub, deliver_notification_fn=delivery_stub
            ) as sched_b,
        ):
            deadline = time.monotonic() + 15
            while len(completed_order) < 5 and time.monotonic() < deadline:
                sched_a.tick()
                sched_b.tick()
                time.sleep(0.05)
            # 确认所有通知也完成。
            for _ in range(15):
                sched_a.tick()
                sched_b.tick()
                time.sleep(0.05)

        assert parallel_seen, "两台 Worker 应实际并行持有模型槽"
        assert len(completed_order) == 5
        repo_a_order = [(mr, ord_) for repo, mr, ord_, _ in completed_order if repo == repo_a]
        assert repo_a_order == [(10, 0), (10, 1), (11, 0)]

        # 验证数据库部分唯一索引 uq_task_leases_active_model_repo 硬约束 + 全局配额=1。
        leases_a = MultiWorkerLeaseStore(store, "worker-a", lease_seconds=5)
        leases_b = MultiWorkerLeaseStore(store, "worker-b", lease_seconds=5)
        leases_a.register_worker()
        leases_b.register_worker()
        assert store.add_event(repo_a, 12, "s1-a3", "e" * 40, None)
        ev_a3 = leases_a.claim_event()
        assert ev_a3 is not None
        finish_event_fenced(
            leases_a, ev_a3.task_id, ev_a3.generation, ["e" * 40], {"e" * 40: ("cfg-e", "")}
        )
        claimed_a = leases_a.claim_model_task(allowed_kinds=("review",))
        assert claimed_a is not None and claimed_a.repository_id == repo_a
        with pytest.raises(psycopg.errors.UniqueViolation):
            with store.raw_connection() as db, db.transaction():
                db.execute(
                    """
                    INSERT INTO task_leases
                        (task_kind, task_id, lane, repository_id, owner_worker_id,
                         generation, state, lease_expires_at)
                    VALUES ('agent_review', 999999, 'model', %s, 'worker-b', 1, 'active',
                            statement_timestamp() + interval '10 seconds')
                    """,
                    (repo_a,),
                )
        saved_one = save_scheduler_config(store, 1, saved_cfg["version"], "路线B集成测试")
        saved_cfg = saved_one
        assert store.add_event(repo_b, 21, "s1-b2", "f" * 40, None)
        ev_b2 = leases_b.claim_event()
        assert ev_b2 is not None
        finish_event_fenced(
            leases_b, ev_b2.task_id, ev_b2.generation, ["f" * 40], {"f" * 40: ("cfg-f", "")}
        )
        assert leases_b.claim_model_task(allowed_kinds=("review",)) is None
        assert base_settings.shared_artifact_dir is not None
        finish_job_fenced(
            leases_a,
            SharedArtifactStore(base_settings.shared_artifact_dir),
            claimed_a.task_id,
            claimed_a.generation,
            "skipped",
            None,
            None,
        )
    finally:
        save_scheduler_config(
            store, original_cfg["model_task_concurrency"], saved_cfg["version"], "路线B集成测试"
        )


HOLD_AND_DIE_SCRIPT = """
import json, os, sys, time
from contextlib import closing
from pathlib import Path
from ocr_manager.multi_worker_leases import MultiWorkerLeaseStore
from ocr_manager.postgres_store import PostgresStore
dsn, worker_id = os.environ["OCR_APP_PG_TEST_DSN"], sys.argv[1]
with closing(PostgresStore(Path(sys.argv[2]) / "app.db", dsn)) as store:
    store.migrate()
    leases = MultiWorkerLeaseStore(store, worker_id, lease_seconds=1.5)
    leases.register_worker()
    ev = leases.claim_event()
    rev = leases.claim_model_task(allowed_kinds=("review",))
    dlv = leases.claim_delivery()
    assert ev and rev and dlv
    print(json.dumps({
        "event": [ev.task_id, ev.generation],
        "review": [rev.task_id, rev.generation],
        "delivery": [dlv.task_id, dlv.generation],
    }), flush=True)
    time.sleep(60)
"""


def test_multi_worker_sigkill_takeover_and_pre_expiry_protection(
    pg_v60_store: tuple[PostgresStore, Settings], tmp_path: Path
) -> None:
    """真实子进程 SIGKILL 失联，租约到期前不得抢占，过期后由另一 Worker 以代次 2 接管。"""

    store, base_settings = pg_v60_store
    repo_dlv, repo_rev, repo_ev = _add_repo(store), _add_repo(store), _add_repo(store)
    seed = MultiWorkerLeaseStore(store, "seed-s2", lease_seconds=5)
    seed.register_worker()
    assert base_settings.shared_artifact_dir is not None
    artifacts = SharedArtifactStore(base_settings.shared_artifact_dir)
    # 依次准备：repo_dlv 待发通知、repo_rev 待评审任务、repo_ev 待展开事件。
    assert store.add_event(repo_dlv, 103, "k-dlv", "3" * 40, None)
    ev_dlv = seed.claim_event()
    assert ev_dlv is not None and ev_dlv.repository_id == repo_dlv
    finish_event_fenced(
        seed, ev_dlv.task_id, ev_dlv.generation, ["3" * 40], {"3" * 40: (f"cfg-{repo_dlv}", "")}
    )
    rev_dlv = seed.claim_model_task(allowed_kinds=("review",))
    assert rev_dlv is not None and rev_dlv.repository_id == repo_dlv
    finish_job_fenced(
        seed, artifacts, rev_dlv.task_id, rev_dlv.generation, "complete", SYNTHETIC_RESULT, None
    )
    assert store.add_event(repo_rev, 102, "k-rev", "2" * 40, None)
    ev_rev = seed.claim_event()
    assert ev_rev is not None and ev_rev.repository_id == repo_rev
    finish_event_fenced(
        seed, ev_rev.task_id, ev_rev.generation, ["2" * 40], {"2" * 40: (f"cfg-{repo_rev}", "")}
    )
    assert store.add_event(repo_ev, 101, "k-ev", "1" * 40, None)
    seed.stop_worker()

    env = os.environ.copy()
    env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
    with subprocess.Popen(
        [sys.executable, "-c", HOLD_AND_DIE_SCRIPT, "worker-kill-a", str(tmp_path / "kill-a")],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
    ) as proc:
        try:
            assert proc.stdout is not None and select.select([proc.stdout], [], [], 15)[0]
            claimed = json.loads(proc.stdout.readline())
            worker_b = MultiWorkerLeaseStore(store, "worker-kill-b", lease_seconds=5)
            worker_b.register_worker()
            assert worker_b.reclaim_expired_leases() == []
            assert worker_b.claim_event() is None
            assert worker_b.claim_model_task() is None
            assert worker_b.claim_delivery() is None
        finally:
            proc.kill()
            proc.wait(timeout=10)
    assert proc.returncode == -9

    time.sleep(1.8)
    reclaimed = worker_b.reclaim_expired_leases()
    assert len(reclaimed) == 3
    ev_take = worker_b.claim_event()
    rev_take = worker_b.claim_model_task(allowed_kinds=("review",))
    dlv_take = worker_b.claim_delivery()
    assert ev_take is not None and (ev_take.task_id, ev_take.generation) == (
        claimed["event"][0],
        2,
    )
    assert rev_take is not None and (rev_take.task_id, rev_take.generation) == (
        claimed["review"][0],
        2,
    )
    assert dlv_take is not None and (dlv_take.task_id, dlv_take.generation) == (
        claimed["delivery"][0],
        2,
    )
    finish_event_fenced(worker_b, ev_take.task_id, ev_take.generation, [], {})
    finish_job_fenced(
        worker_b,
        artifacts,
        rev_take.task_id,
        rev_take.generation,
        "complete",
        SYNTHETIC_RESULT,
        None,
    )
    finish_delivery_fenced(worker_b, dlv_take.task_id, dlv_take.generation, None)
    with store.connection() as db:
        attempts = [
            tuple(row)
            for row in db.execute(
                "SELECT attempt_number, status, reason_code FROM review_attempts "
                "WHERE job_id=? ORDER BY attempt_number",
                (rev_take.task_id,),
            )
        ]
    assert attempts == [(1, "failed", "interrupted"), (2, "complete", "complete")]


SPLIT_BRAIN_SCRIPT = """
import json, os, sys, time
from contextlib import closing
from pathlib import Path
from ocr_manager.multi_worker_leases import MultiWorkerLeaseStore, StaleLeaseError
from ocr_manager.multi_worker_writeback import (
    finish_delivery_fenced, finish_job_fenced, publish_artifact_fenced
)
from ocr_manager.postgres_store import PostgresStore
from ocr_manager.shared_artifacts import SharedArtifactStore
dsn = os.environ["OCR_APP_PG_TEST_DSN"]
wake_flag = Path(sys.argv[1])
shared_dir = Path(sys.argv[2])
with closing(PostgresStore(Path(sys.argv[3]) / "app.db", dsn)) as store:
    store.migrate()
    leases = MultiWorkerLeaseStore(store, "worker-sb-a", lease_seconds=1.5)
    artifacts = SharedArtifactStore(shared_dir)
    leases.register_worker()
    rev = leases.claim_model_task(allowed_kinds=("review",))
    dlv = leases.claim_delivery()
    assert rev and dlv
    print(json.dumps({"review": [rev.task_id, rev.generation, rev.payload["attempts"]],
                      "delivery": [dlv.task_id, dlv.generation]}), flush=True)
    while not wake_flag.exists():
        time.sleep(0.05)
    tampered = {"comments": [{"path": "bad.py", "content": "旧Worker污染", "severity": "high"}]}
    outcome = {}
    for name, fn in (
        ("renew", lambda: leases.renew_lease("review", rev.task_id, rev.generation)),
        (
            "artifact",
            lambda: publish_artifact_fenced(
                leases, artifacts, rev.task_id, int(rev.payload["attempts"]),
                rev.generation, tampered,
            ),
        ),
        (
            "review",
            lambda: finish_job_fenced(
                leases, artifacts, rev.task_id, rev.generation, "complete", tampered, None
            ),
        ),
        (
            "delivery",
            lambda: finish_delivery_fenced(
                leases, dlv.task_id, dlv.generation, "旧Worker失败", retryable=False
            ),
        ),
    ):
        try:
            fn()
            outcome[name] = False
        except StaleLeaseError:
            outcome[name] = True
    print(json.dumps({"stale_rejected": outcome}), flush=True)
"""


def test_multi_worker_sigstop_split_brain_fencing_and_independent_audit(
    pg_v60_store: tuple[PostgresStore, Settings], tmp_path: Path
) -> None:
    """SIGSTOP 冻结旧 Worker -> 过期接管完成 -> SIGCONT 唤醒后 4 类迟到写回全部拒绝并持久化审计。"""

    store, base_settings = pg_v60_store
    assert base_settings.shared_artifact_dir is not None
    artifacts = SharedArtifactStore(base_settings.shared_artifact_dir)
    repo_dlv, repo_rev = _add_repo(store), _add_repo(store)
    seed = MultiWorkerLeaseStore(store, "seed-sb", lease_seconds=5)
    seed.register_worker()
    assert store.add_event(repo_dlv, 202, "sb-dlv", "5" * 40, None)
    ev_dlv = seed.claim_event()
    assert ev_dlv is not None and ev_dlv.repository_id == repo_dlv
    finish_event_fenced(
        seed, ev_dlv.task_id, ev_dlv.generation, ["5" * 40], {"5" * 40: (f"cfg-sb-{repo_dlv}", "")}
    )
    rev_dlv = seed.claim_model_task(allowed_kinds=("review",))
    assert rev_dlv is not None and rev_dlv.repository_id == repo_dlv
    finish_job_fenced(
        seed, artifacts, rev_dlv.task_id, rev_dlv.generation, "complete", SYNTHETIC_RESULT, None
    )
    assert store.add_event(repo_rev, 201, "sb-rev", "4" * 40, None)
    ev_rev = seed.claim_event()
    assert ev_rev is not None and ev_rev.repository_id == repo_rev
    finish_event_fenced(
        seed, ev_rev.task_id, ev_rev.generation, ["4" * 40], {"4" * 40: (f"cfg-sb-{repo_rev}", "")}
    )
    seed.stop_worker()

    wake_flag = tmp_path / "wake.flag"
    env = os.environ.copy()
    env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
    proc = subprocess.Popen(
        [
            sys.executable,
            "-c",
            SPLIT_BRAIN_SCRIPT,
            str(wake_flag),
            str(base_settings.shared_artifact_dir),
            str(tmp_path / "sb-a"),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
    )
    try:
        assert proc.stdout is not None and select.select([proc.stdout], [], [], 15)[0]
        claimed = json.loads(proc.stdout.readline())
        os.kill(proc.pid, signal.SIGSTOP)
        time.sleep(1.8)

        worker_b = MultiWorkerLeaseStore(store, "worker-sb-b", lease_seconds=5)
        worker_b.register_worker()
        assert len(worker_b.reclaim_expired_leases()) == 2
        rev_b = worker_b.claim_model_task(allowed_kinds=("review",))
        dlv_b = worker_b.claim_delivery()
        assert rev_b is not None and rev_b.generation == 2
        assert dlv_b is not None and dlv_b.generation == 2
        winner_doc = {
            "comments": [
                {"path": "winner.py", "content": "Worker B 正式接管结果", "severity": "high"}
            ]
        }
        finish_job_fenced(
            worker_b, artifacts, rev_b.task_id, rev_b.generation, "complete", winner_doc, None
        )
        finish_delivery_fenced(worker_b, dlv_b.task_id, dlv_b.generation, None)

        wake_flag.write_text("go\n", encoding="utf-8")
        os.kill(proc.pid, signal.SIGCONT)
        stdout, stderr = proc.communicate(timeout=15)
        assert proc.returncode == 0, stderr
        stale_result = json.loads(stdout.strip())["stale_rejected"]
    finally:
        if proc.poll() is None:
            try:
                os.kill(proc.pid, signal.SIGCONT)
            except ProcessLookupError:
                pass
            proc.kill()
            proc.wait(timeout=5)

    assert stale_result == {"renew": True, "artifact": True, "review": True, "delivery": True}
    record, doc = artifacts.read_job_artifact(store, claimed["review"][0])
    assert record.owner_worker_id == "worker-sb-b" and record.generation == 2
    assert doc["comments"][0]["content"] == "Worker B 正式接管结果"
    with store.raw_connection() as db:
        audit_map = dict(
            db.execute(
                """
                SELECT action, count(*) FROM task_takeover_audit
                WHERE task_id IN (%s, %s) AND action LIKE 'stale_%%'
                GROUP BY action
                """,
                (claimed["review"][0], claimed["delivery"][0]),
            ).fetchall()
        )
    assert audit_map == {
        "stale_artifact_rejected": 1,
        "stale_renew_rejected": 1,
        "stale_write_rejected": 2,
    }


def test_multi_worker_cross_host_artifact_uncertain_paid_and_health_api(
    pg_v60_store: tuple[PostgresStore, Settings], tmp_path: Path
) -> None:
    """验证跨机工件读取、付费外部任务不自动重放以及多 Worker 健康检查与监控快照。"""

    store, base_settings = pg_v60_store
    assert base_settings.shared_artifact_dir is not None
    artifacts = SharedArtifactStore(base_settings.shared_artifact_dir)

    # 1. 跨机工件：Worker A 写共享工件并删除本机目录，Worker B 仍可校验 SHA-256 读取。
    repo_id = _add_repo(store)
    assert store.add_event(repo_id, 301, "ch-1", "6" * 40, None)
    host_a_dir = tmp_path / "host-only-a"
    host_a_dir.mkdir()
    leases_a = MultiWorkerLeaseStore(store, "worker-ch-a", lease_seconds=1.5)
    leases_a.register_worker()
    ev = leases_a.claim_event()
    assert ev is not None
    finish_event_fenced(leases_a, ev.task_id, ev.generation, ["6" * 40], {"6" * 40: ("cfg-ch", "")})
    rev = leases_a.claim_model_task(allowed_kinds=("review",))
    assert rev is not None
    saved = finish_job_fenced(
        leases_a, artifacts, rev.task_id, rev.generation, "partial", SYNTHETIC_RESULT, None
    )
    shutil.rmtree(host_a_dir)
    assert not host_a_dir.exists()

    leases_b = MultiWorkerLeaseStore(store, "worker-ch-b", lease_seconds=5)
    leases_b.register_worker()
    record, doc = artifacts.read_job_artifact(store, rev.task_id)
    assert record.owner_worker_id == "worker-ch-a" and record.sha256 == saved["sha256"]
    assert doc == SYNTHETIC_RESULT

    # 2. 付费补审、Agent 与补充通知租约过期只落终态并留审计，绝不自动重放。
    repo_agent = _add_repo(store)
    assert store.add_event(repo_agent, 302, "ch-2", "7" * 40, None)
    ev2 = leases_a.claim_event()
    assert ev2 is not None
    finish_event_fenced(
        leases_a, ev2.task_id, ev2.generation, ["7" * 40], {"7" * 40: ("cfg-ag", "")}
    )
    rev2 = leases_a.claim_model_task(allowed_kinds=("review",))
    assert rev2 is not None
    finish_job_fenced(
        leases_a, artifacts, rev2.task_id, rev2.generation, "complete", SYNTHETIC_RESULT, None
    )
    with store.raw_connection() as raw, raw.transaction():
        rec_row = raw.execute(
            """INSERT INTO review_recoveries
            (job_id,source_attempt,source_revision,client_key,source_digest,source_result_json,
             config_snapshot,approved_json,token_budget,timeout_seconds,status)
            VALUES(%s,1,0,%s,'d','{}','{}','{}',100,30,'queued') RETURNING id""",
            (rev.task_id, uuid4().hex),
        ).fetchone()
        done_rec_row = raw.execute(
            """INSERT INTO review_recoveries
            (job_id,source_attempt,source_revision,client_key,source_digest,source_result_json,
             config_snapshot,approved_json,token_budget,timeout_seconds,status)
            VALUES(%s,1,0,%s,'d','{}','{}','{}',100,30,'complete') RETURNING id""",
            (rev.task_id, uuid4().hex),
        ).fetchone()
        assert rec_row is not None and done_rec_row is not None
        rec_id, done_rec_id = int(rec_row[0]), int(done_rec_row[0])
        supp_row = raw.execute(
            """INSERT INTO review_recovery_deliveries
            (job_id,source_attempt,revision,recovery_id,document_json,status)
            VALUES(%s,1,1,%s,'{}','pending') RETURNING id""",
            (rev.task_id, done_rec_id),
        ).fetchone()
        attempt_row = raw.execute(
            "SELECT id FROM review_attempts WHERE job_id=%s", (rev2.task_id,)
        ).fetchone()
        assert supp_row is not None and attempt_row is not None
        supp_id, attempt_id = int(supp_row[0]), int(attempt_row[0])
        agent_row = raw.execute(
            """INSERT INTO agent_reviews
            (job_id,source_attempt_id,request_key,base_sha,head_sha,
             ocr_config_hash,context_digest,model_snapshot,status)
            VALUES(%s,%s,%s,%s,%s,'cfg','ctx','{}','queued') RETURNING id""",
            (rev2.task_id, attempt_id, uuid4().hex, "0" * 40, "7" * 40),
        ).fetchone()
        assert agent_row is not None
        agent_id = int(agent_row[0])

    with store.connection() as db:
        db.execute("UPDATE worker_scheduler_settings SET model_task_concurrency=2 WHERE id=1")
    c_rec = leases_a.claim_model_task(allowed_kinds=("review_recovery",))
    c_agent = leases_a.claim_model_task(allowed_kinds=("agent_review",))
    c_supp = leases_a.claim_recovery_delivery()
    assert c_rec and c_agent and c_supp
    with store.connection() as db:
        db.execute(
            "INSERT INTO agent_review_calls"
            "(id,agent_review_id,hunk_id,page_offset,reserved_tokens) VALUES(?,?,0,0,100)",
            (uuid4().hex, agent_id),
        )
    time.sleep(1.8)
    reclaimed = leases_b.reclaim_expired_leases()
    assert len(reclaimed) == 3
    assert all(item["action"] == "finalize_uncertain_external" for item in reclaimed)
    assert leases_b.claim_model_task(allowed_kinds=("review_recovery", "agent_review")) is None
    assert leases_b.claim_recovery_delivery() is None
    with store.connection() as db:
        rec_row = db.execute(
            "SELECT status,error_code FROM review_recoveries WHERE id=?", (rec_id,)
        ).fetchone()
        assert tuple(rec_row) == ("failed", "worker_interrupted")
        assert tuple(
            db.execute("SELECT status,reason FROM agent_reviews WHERE id=?", (agent_id,)).fetchone()
        ) == ("failed", "worker_interrupted")
        assert tuple(
            db.execute(
                "SELECT status,reserved_tokens FROM agent_review_calls WHERE agent_review_id=?",
                (agent_id,),
            ).fetchone()
        ) == ("unknown", 100)
        assert db.execute(
            "SELECT status FROM review_recovery_deliveries WHERE id=?", (supp_id,)
        ).fetchone()[0] == "failed"

    # 3. API 健康检查与运维快照准确反映多 Worker 在线节点与租约策略。
    with TestClient(create_app(base_settings)) as client:
        health_active = client.get("/api/health")
        assert health_active.status_code == 200
        assert health_active.json()["worker"] == "running"
        ops = client.get("/api/operations", headers={"X-Admin-Token": base_settings.admin_token})
        assert ops.status_code == 200
        sched = ops.json()["scheduler"]
        assert sched["recovery_policy"] == "multi_worker_lease_fence"
        assert sched["active_worker_count"] >= 1

        leases_a.stop_worker()
        leases_b.stop_worker()
        health_stopped = client.get("/api/health")
        assert health_stopped.status_code == 200
        assert health_stopped.json()["worker"] == "stopped"
