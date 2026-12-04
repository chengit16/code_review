"""在显式指定的 PostgreSQL 演练库验证真实领取、回滚和独占恢复。"""

from __future__ import annotations

import os
import select
import sqlite3
import subprocess
import sys
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from threading import Barrier, Event
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from ocr_manager import worker
from ocr_manager.config import Settings
from ocr_manager.postgres_store import Parameters, PostgresConnection, PostgresCursor
from ocr_manager.scheduler_config import read_scheduler_config, save_scheduler_config
from ocr_manager.secrets import SecretBox
from ocr_manager.storage import Store
from ocr_manager.worker_scheduler import WorkerScheduler
from psycopg.conninfo import conninfo_to_dict

SYNTHETIC_RESULT = {"comments": [{"path": "fixture.py", "content": "合成发现", "severity": "high"}]}


@pytest.fixture
def pg_store(settings: Settings) -> Iterator[tuple[Store, Settings]]:
    """仅测试专用数据库可接收合成记录，旧项目在该副本中暂停领取。"""

    dsn = os.environ.get("OCR_APP_PG_TEST_DSN")
    if not dsn:
        pytest.skip("未配置隔离 PostgreSQL 验证库")
    database = conninfo_to_dict(dsn).get("dbname")
    if not isinstance(database, str) or not database.startswith("ocr_pg_test_"):
        pytest.fail("PostgreSQL 集成测试只接受 ocr_pg_test_ 前缀的专用数据库")
    config = replace(settings, postgres_dsn=dsn)
    with closing(Store.from_settings(config)) as store:
        store.migrate()
        assert store.backend == "postgresql" and not store.path.exists()
        with store.connection() as db:
            db.execute("UPDATE repositories SET enabled=0 WHERE enabled=1")
        yield store, config


def _repository(store: Store) -> int:
    key = uuid4()
    return store.add_repository({"name": "合成项目", "gitlab_url": "https://gitlab.example.test",
        "project_id": key.int % 10**12 + 1, "target_branch": "main",
        "remote_url": f"https://gitlab.example.test/fixtures/{key.hex}.git",
        "auth_kind": "secret", "webhook_secret": "", "feishu_webhook": "",
        "feishu_target_id": None, "path_with_namespace": f"fixtures/{key.hex}",
        "gitlab_token_ciphertext": ""})


def _race[T](action: Callable[[], T]) -> list[T]:
    gate = Barrier(8, timeout=10)

    def contend() -> T:
        gate.wait()
        return action()

    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = [executor.submit(contend) for _ in range(8)]
        return [future.result(timeout=15) for future in futures]


def _expand(store: Store, event_id: int, *commits: str) -> None:
    store.finish_event(event_id, list(commits), {sha: ("fixture", "") for sha in commits}, None)


def test_concurrent_claims_preserve_deduplication_and_repository_order(
    pg_store: tuple[Store, Settings],
) -> None:
    """八个连接并发写入及领取，同仓库按事件和 MR 提交顺序，不同仓库可同时在途。"""

    store, _ = pg_store
    left, right = _repository(store), _repository(store)
    # 1. 重投只新增一个事件，且同仓库后续事件在首条领取后必须等待。
    assert sum(_race(lambda: store.add_event(left, 1, "same", "1" * 40, None))) == 1
    assert store.add_event(left, 2, "later", "2" * 40, None)
    assert store.add_event(right, 1, "first", "3" * 40, None)
    events = [event for event in _race(store.next_event) if event is not None]
    assert sorted((event["repository_id"], event["mr_iid"]) for event in events) == [
        (left, 1), (right, 1)]
    for event in events:
        _expand(store, event["id"], event["merge_sha"], "4" * 40)
    later = store.next_event()
    assert later is not None and later["mr_iid"] == 2
    _expand(store, later["id"], "2" * 40)

    # 2. 两仓库首个评审可同时领取，后继任务只在前序评审提交终态后可见。
    jobs = [job for job in _race(store.next_job) if job is not None]
    assert sorted((job["repository_id"], job["ordinal"]) for job in jobs) == [(left, 0), (right, 0)]
    for job in jobs:
        store.finish_job(job["id"], "complete", None, SYNTHETIC_RESULT, None)
    second = [job for job in _race(store.next_job) if job is not None]
    assert sorted((job["repository_id"], job["ordinal"]) for job in second) == [
        (left, 1), (right, 1)]
    for job in second:
        store.finish_job(job["id"], "skipped", None, None, None)
    last = store.next_job()
    assert last is not None and (last["repository_id"], last["mr_iid"]) == (left, 2)
    store.finish_job(last["id"], "skipped", None, None, None)

    # 3. 两条独立投递各被领取一次，重复领取也不触发重新评审。
    deliveries = [item for item in _race(store.next_delivery) if item is not None]
    assert sorted(item["job_id"] for item in deliveries) == sorted(job["id"] for job in jobs)
    for item in deliveries:
        store.finish_delivery(item["id"], None)
    assert store.next_job() is None and store.next_delivery() is None


def test_disconnect_before_claim_commit_rolls_back(
    pg_store: tuple[Store, Settings], monkeypatch: pytest.MonkeyPatch,
) -> None:
    """事务内终止 PostgreSQL 会话，下一连接只领取已回滚的原始事件一次。"""

    store, settings = pg_store
    repo = _repository(store)
    assert store.add_event(repo, 1, "disconnect", None, None)
    original = PostgresConnection.execute

    def terminate_before_commit(
        connection: PostgresConnection, command: str, parameters: Parameters = (),
    ) -> PostgresCursor:
        result = original(connection, command, parameters)
        if command.startswith("UPDATE merge_events SET status='running'"):
            row = original(connection, "SELECT pg_backend_pid()").fetchone()
            assert row is not None
            with psycopg.connect(settings.postgres_dsn, autocommit=True) as administrator:
                assert administrator.execute(
                    "SELECT pg_terminate_backend(%s,5000)", (row[0],)).fetchone() == (True,)
        return result

    with monkeypatch.context() as scoped:
        scoped.setattr(PostgresConnection, "execute", terminate_before_commit)
        with pytest.raises(sqlite3.OperationalError, match="PostgreSQL 操作失败"):
            store.next_event()
    events = [event for event in _race(store.next_event) if event is not None]
    assert [(event["repository_id"], event["attempts"]) for event in events] == [(repo, 0)]
    store.finish_event(events[0]["id"], [], {}, None)


def test_scheduler_applies_model_capacity(pg_store: tuple[Store, Settings],
                                          monkeypatch: pytest.MonkeyPatch) -> None:
    """实际调度器同时运行两仓库的评审槽，使用替身保持在途并核对持久化槽位。"""

    store, settings = pg_store
    repositories = [_repository(store) for _ in range(2)]
    for repository_id in repositories:
        assert store.add_event(repository_id, 1, "schedule", "1" * 40, None)
        event = store.next_event()
        assert event is not None
        _expand(store, event["id"], "1" * 40, "2" * 40)
    original = read_scheduler_config(store)
    saved = save_scheduler_config(store, 2, original["version"], "合成演练")
    entered = Barrier(3, timeout=10)
    release = Event()

    def hold_review(_store: Store, _settings: Settings, task: dict[str, Any]) -> None:
        entered.wait()
        assert release.wait(timeout=10)
        _store.finish_job(task["id"], "skipped", None, None, None)

    monkeypatch.setattr(worker, "review_job", hold_review)
    try:
        with store.worker_owner(), WorkerScheduler(store, settings) as scheduler:
            # 入站和投递仍由正常调度器持有，演练只打开合成评审槽的入口。
            for lane in scheduler.lanes:
                lane.actions = lane.actions[:2] if lane.name.startswith("model") else []
            try:
                assert scheduler.tick()
                entered.wait()
                with store.connection() as db:
                    slots = [tuple(row) for row in db.execute("""SELECT repository_id,task_kind
                        FROM worker_execution_slots WHERE lane='model' AND state='running'
                        ORDER BY repository_id""")]
                assert slots == [(repository_id, "review") for repository_id in repositories]
                assert not scheduler.tick()
            finally:
                release.set()
    finally:
        save_scheduler_config(
            store, original["model_task_concurrency"], saved["version"], "合成演练"
        )


CLAIM_PROCESS = """
import os
import sys
import time
from contextlib import closing
from pathlib import Path
from ocr_manager.postgres_store import PostgresStore
from ocr_manager.worker import worker_lock
path = Path(sys.argv[1])
dsn = os.environ['OCR_APP_PG_TEST_DSN']
with worker_lock(path), closing(PostgresStore(path / 'app.db', dsn)) as store:
    store.migrate()
    with store.worker_owner():
        event, job, delivery = store.next_event(), store.next_job(), store.next_delivery()
        assert event and job and delivery
        print(event['id'], job['id'], delivery['id'], flush=True)
        time.sleep(120)
"""


def test_worker_termination_recovers_committed_claims_once(
    pg_store: tuple[Store, Settings],
) -> None:
    """强制结束已提交领取的进程，重启逐项恢复事件、评审证据和独立飞书投递。"""

    # 1. 三类任务分属不同项目，原事件顺序不会阻塞在途评审和飞书领取。
    store, settings = pg_store
    delivery_repo, job_repo, event_repo = (_repository(store) for _ in range(3))
    for repo in (delivery_repo, job_repo):
        assert store.add_event(repo, 1, "seed", "1" * 40, None)
        event = store.next_event()
        assert event is not None and event["repository_id"] == repo
        _expand(store, event["id"], "1" * 40)
        if repo == delivery_repo:
            job = store.next_job()
            assert job is not None and job["repository_id"] == delivery_repo
            store.finish_job(job["id"], "complete", None, SYNTHETIC_RESULT, None)
    assert store.add_event(event_repo, 1, "waiting", None, None)

    # 2. 同时核对数据库锁拒绝第二协调器；等子进程确认已提交后发 SIGKILL。
    with subprocess.Popen([sys.executable, "-c", CLAIM_PROCESS, str(settings.data_dir)],
                          stdout=subprocess.PIPE, text=True) as process:
        try:
            assert process.stdout is not None and select.select([process.stdout], [], [], 15)[0]
            event_id, job_id, delivery_id = map(int, process.stdout.readline().split())
            with pytest.raises(RuntimeError, match="已有 Worker"):
                with store.worker_owner():
                    pytest.fail("第二协调器取得了所有权")
        finally:
            process.kill()
            process.wait(timeout=10)
    assert process.returncode == -9

    # 3. 恢复可重复调用，已完成的评审及历史通知不受影响；同一尝试只有一条中断证据。
    with store.worker_owner():
        store.recover()
        store.recover()
        with store.connection() as db:
            assert tuple(db.execute("SELECT status,attempts FROM merge_events WHERE id=?",
                                    (event_id,)).fetchone()) == ("queued", 1)
            job_state = db.execute(
                "SELECT status,attempts,reason_code FROM review_jobs WHERE id=?", (job_id,)
            ).fetchone()
            assert tuple(job_state) == ("queued", 1, "interrupted")
            assert [tuple(row) for row in db.execute("""SELECT attempt_number,status,reason_code,
                retry_ready_at IS NOT NULL FROM review_attempts WHERE job_id=?""", (job_id,))] == [
                    (1, "failed", "interrupted", True)]
            delivery_state = db.execute(
                "SELECT status,attempts FROM notification_deliveries WHERE id=?", (delivery_id,)
            ).fetchone()
            assert tuple(delivery_state) == ("pending", 1)
        event = store.next_event()
        job = store.next_job()
        delivery = store.next_delivery()
        assert event is not None and (event["id"], event["attempts"]) == (event_id, 1)
        assert job is not None and (job["id"], job["attempts"]) == (job_id, 1)
        assert delivery is not None and (delivery["id"], delivery["attempts"]) == (delivery_id, 1)
        store.finish_event(event_id, [], {}, None)
        store.finish_job(job_id, "skipped", None, None, None)
        store.finish_delivery(delivery_id, None)


def test_disconnected_worker_cannot_keep_claiming(pg_store: tuple[Store, Settings]) -> None:
    """服务器主动断开所有权会话后，旧协调器的其他数据库连接也不能领取。"""

    store, settings = pg_store
    repository_id = _repository(store)
    assert store.add_event(repository_id, 1, "owner-disconnect", None, None)
    with store.worker_owner():
        with psycopg.connect(settings.postgres_dsn, autocommit=True) as db:
            assert db.execute("""SELECT pg_terminate_backend(pid,5000) FROM pg_locks
                WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database
                    WHERE datname=current_database()) AND classid=59160 AND objid=2
                    AND objsubid=2 AND granted""").fetchall() == [(True,)]
        with pytest.raises(sqlite3.OperationalError, match="失去 PostgreSQL 所有权"):
            store.next_event()
    with store.worker_owner():
        store.recover()
        event = store.next_event()
        assert event is not None
        assert (event["repository_id"], event["attempts"]) == (repository_id, 0)
        store.finish_event(event["id"], [], {}, None)


def test_unknown_external_receipts_do_not_replay_paid_calls(
    pg_store: tuple[Store, Settings],
) -> None:
    """补审、补充飞书和 Agent 请求回执不明时，恢复只提交业务中断状态。"""

    store, _ = pg_store
    repository_id = _repository(store)
    assert store.add_event(repository_id, 1, "uncertain", "1" * 40, None)
    event = store.next_event()
    assert event is not None
    _expand(store, event["id"], "1" * 40)
    job = store.next_job()
    assert job is not None
    job_id = job["id"]
    store.finish_job(job_id, "partial", None, SYNTHETIC_RESULT, None)

    # 三条记录模拟各自跨过了外部请求边界，但在保存外部回执前中断。
    with store.connection() as db:
        recovery_id = db.execute("""INSERT INTO review_recoveries
            (job_id,source_attempt,source_revision,client_key,source_digest,source_result_json,
             config_snapshot,approved_json,token_budget,timeout_seconds,status)
            VALUES(?,1,0,?,'fixture','{}','{}','{}',100,30,'complete')""",
            (job_id, uuid4().hex)).lastrowid
        db.execute("""INSERT INTO review_recovery_deliveries
            (job_id,source_attempt,revision,recovery_id,document_json,status,attempts)
            VALUES(?,1,1,?,'{}','sending',1)""", (job_id, recovery_id))
        active_recovery_id = db.execute("""INSERT INTO review_recoveries
            (job_id,source_attempt,source_revision,client_key,source_digest,source_result_json,
             config_snapshot,approved_json,token_budget,timeout_seconds,status)
            VALUES(?,1,0,?,'fixture','{}','{}','{}',100,30,'running')""",
            (job_id, uuid4().hex)).lastrowid
        attempt_id = db.execute(
            "SELECT id FROM review_attempts WHERE job_id=?", (job_id,)
        ).fetchone()[0]
        agent_id = db.execute("""INSERT INTO agent_reviews (job_id,source_attempt_id,request_key,
            base_sha,head_sha,ocr_config_hash,context_digest,model_snapshot,status)
            VALUES(?,?,?,?,?,'fixture','fixture','{}','running')""",
            (job_id, attempt_id, uuid4().hex, '0' * 40, '1' * 40)).lastrowid
        db.execute("""INSERT INTO agent_review_calls
            (id,agent_review_id,hunk_id,page_offset,reserved_tokens)
            VALUES(?,?,0,0,100)""", (uuid4().hex, agent_id))

    with store.worker_owner():
        store.recover()
        store.recover()
        with store.connection() as db:
            recovery = db.execute("SELECT status,error_code FROM review_recoveries WHERE id=?",
                                  (active_recovery_id,)).fetchone()
            assert tuple(recovery) == ("failed", "worker_interrupted")
            supplement = db.execute("""SELECT status,attempts,error FROM review_recovery_deliveries
                WHERE recovery_id=?""", (recovery_id,)).fetchone()
            assert tuple(supplement) == ("failed", 1, "发送中断，外部结果未知，请核对后重试")
            assert tuple(db.execute("SELECT status,reason FROM agent_reviews WHERE id=?",
                                    (agent_id,)).fetchone()) == ("failed", "worker_interrupted")
            call = db.execute(
                "SELECT status,reserved_tokens FROM agent_review_calls WHERE agent_review_id=?",
                (agent_id,),
            ).fetchone()
            assert tuple(call) == ("unknown", 100)


def test_lost_success_receipt_does_not_resend_notification(
    pg_store: tuple[Store, Settings], monkeypatch: pytest.MonkeyPatch,
) -> None:
    """投递提交成功但上层收到数据库错误时，重启从已提交事实恢复。"""

    store, settings = pg_store
    repository_id = _repository(store)
    target = "https://open.feishu.cn/open-apis/bot/v2/hook/synthetic"
    with store.connection() as db:
        db.execute("UPDATE repositories SET feishu_webhook=? WHERE id=?",
                   (SecretBox(settings.master_key).encrypt(target), repository_id))
    assert store.add_event(repository_id, 1, "lost-ack", "1" * 40, None)
    event = store.next_event()
    assert event is not None
    _expand(store, event["id"], "1" * 40)
    job = store.next_job()
    assert job is not None
    store.finish_job(job["id"], "complete", None, SYNTHETIC_RESULT, None)
    delivery = store.next_delivery()
    assert delivery is not None and delivery["job_id"] == job["id"]
    finish = store.finish_delivery
    sends = []

    def send(url: str, item: dict[str, Any]) -> None:
        assert url == target
        sends.append(item["id"])

    def lose_post_commit_receipt(delivery_id: int, error: str | None,
                                 retryable: bool = True) -> None:
        finish(delivery_id, error, retryable)
        if error is None:
            raise sqlite3.OperationalError("合成投递提交回执丢失")

    monkeypatch.setattr(worker, "send_review", send)
    monkeypatch.setattr(store, "finish_delivery", lose_post_commit_receipt)
    with pytest.raises(sqlite3.OperationalError, match="合成投递提交回执丢失"):
        worker.deliver_notification(store, settings, delivery)
    with store.worker_owner():
        store.recover()
        assert store.next_delivery() is None
    assert sends == [delivery["id"]]
