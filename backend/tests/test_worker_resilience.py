"""验证 Worker 高负载抗压加固：失租即停、瞬态锁退避与执行栅栏超时归类。"""

from __future__ import annotations

import io
import os
import sqlite3
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, cast

import psycopg
import pytest
from ocr_manager import execution_guard
from ocr_manager.artifact_lock import artifact_lock
from ocr_manager.config import Settings
from ocr_manager.execution_guard import (
    FENCE_READY_TIMEOUT_SECONDS,
    ExecutionFenceError,
    ExecutionFenceTimeoutError,
    WorkerStopping,
    execution_group,
    stopping_scope,
)
from ocr_manager.multi_worker_leases import ClaimedLease, StaleLeaseError
from ocr_manager.multi_worker_scheduler import MultiWorkerScheduler, _ActiveSlot
from ocr_manager.ocr_commands import execute_ocr_command
from ocr_manager.review_dashboard import FAILURE_REASONS
from ocr_manager.review_failures import classify_review_error
from ocr_manager.review_observability import REASONS, reason_code
from ocr_manager.worker import run_scheduler_loop, worker_lock
from psycopg_pool import PoolTimeout


def _wait_until(condition: Callable[[], bool], timeout: float = 8.0) -> None:
    """等待明确的合成进程或锁状态变化，超时直接暴露测试失败。"""

    deadline = time.monotonic() + timeout
    while not condition():
        assert time.monotonic() < deadline, "等待条件在限时内未满足"
        time.sleep(0.02)


def _alive(pid: int) -> bool:
    """过滤僵尸进程，仅判断目标子进程是否仍在活跃执行。"""

    result = subprocess.run(
        ["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True, check=False
    )
    return bool(result.stdout.strip()) and not result.stdout.strip().startswith("Z")


def test_stale_lease_terminates_in_flight_subprocess_and_releases_lock(tmp_path: Path) -> None:
    """任务失去租约后应立即强杀在途子进程并释放本机文件锁，不再阻塞后续重试。"""

    ready_file = tmp_path / "ocr-child.pid"
    child_code = (
        "import os, sys, time; "
        "open(sys.argv[1], 'w').write(str(os.getpid())); "
        "time.sleep(60)"
    )

    class _FakeLeases:
        lease_seconds = 1.0
        worker_id = "worker-test"

        def __init__(self) -> None:
            self.renew_calls = 0

        def heartbeat_worker(self) -> None:
            return None

        def renew_lease(self, _kind: str, _task_id: int, _generation: int) -> None:
            self.renew_calls += 1
            raise StaleLeaseError("租约已被接管")

    def _run_review(_leases: Any, _artifacts: Any, _settings: Any, _claimed: ClaimedLease) -> None:
        with artifact_lock(tmp_path, 1370, blocking=True):
            execute_ocr_command(
                [sys.executable, "-c", child_code, str(ready_file)],
                dict(os.environ),
                tmp_path,
                60,
            )

    leases = _FakeLeases()
    scheduler = object.__new__(MultiWorkerScheduler)
    scheduler.leases = cast(Any, leases)
    scheduler.artifacts = cast(Any, None)
    scheduler.settings = cast(Settings, None)
    scheduler.stopping = threading.Event()
    scheduler._last_heartbeat = 0.0
    scheduler._handlers = {"review": _run_review}

    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="test-stale-lease")
    claimed = ClaimedLease("review", 1370, "model", 2, 1, {"id": 1370})
    cancel_event = threading.Event()
    slot = _ActiveSlot("model:1", "model", executor, None, claimed, cancel_event)
    scheduler._slots = [slot]

    try:
        with worker_lock(tmp_path):
            slot.future = executor.submit(scheduler._run_task, claimed, cancel_event)
            _wait_until(lambda: ready_file.exists() and ready_file.stat().st_size > 0)
            child_pid = int(ready_file.read_text(encoding="utf-8"))
            assert _alive(child_pid)
            with artifact_lock(tmp_path, 1370) as acquired:
                assert not acquired

            # 1. 心跳检测到失租后标记 cancel_event，且不会重复续租刷屏。
            scheduler._renew_in_flight(10.0)
            assert cancel_event.is_set()
            assert leases.renew_calls == 1
            scheduler._renew_in_flight(20.0)
            assert leases.renew_calls == 1

            # 2. 在途子进程被强制终止，转换为 StaleLeaseError，且本机工件锁立即释放。
            with pytest.raises(StaleLeaseError, match="失去租约"):
                slot.future.result(timeout=8.0)
            _wait_until(lambda: not _alive(child_pid))
            with artifact_lock(tmp_path, 1370) as acquired:
                assert acquired
            assert not scheduler.stopping.is_set()
    finally:
        cancel_event.set()
        executor.shutdown(wait=True, cancel_futures=False)


def test_run_scheduler_loop_retries_transient_db_lock_and_resets_counter() -> None:
    """瞬态数据库锁/池超时应执行指数退避重试，并在恢复成功后重置连续计数。"""

    outcomes: list[BaseException | bool] = [
        psycopg.errors.LockNotAvailable("lock timeout"),
        sqlite3.OperationalError("PostgreSQL 操作失败（55P03）"),
        True,
        PoolTimeout("pool busy"),
        psycopg.errors.DeadlockDetected("deadlock"),
        sqlite3.OperationalError("PostgreSQL 操作失败（PoolTimeout）"),
        SystemExit(0),
    ]
    sleeps: list[float] = []

    class _FakeScheduler:
        def __init__(self) -> None:
            self.index = 0

        def tick(self) -> bool:
            outcome = outcomes[self.index]
            self.index += 1
            if isinstance(outcome, BaseException):
                raise outcome
            return outcome

    with pytest.raises(SystemExit):
        run_scheduler_loop(
            _FakeScheduler(),
            poll_interval=0.25,
            max_consecutive_lock_errors=3,
            sleep=sleeps.append,
        )

    assert sleeps == [0.5, 1.0, 0.25, 0.5, 1.0, 2.0]


def test_run_scheduler_loop_raises_after_consecutive_lock_limit() -> None:
    """连续瞬态锁超时超出上限后必须向上抛出，不得无限静默吞错。"""

    sleeps: list[float] = []

    class _AlwaysLocked:
        def tick(self) -> bool:
            raise psycopg.errors.LockNotAvailable("lock timeout")

    with pytest.raises(psycopg.errors.LockNotAvailable):
        run_scheduler_loop(
            _AlwaysLocked(),
            poll_interval=0.25,
            max_consecutive_lock_errors=2,
            sleep=sleeps.append,
        )

    assert sleeps == [0.5, 1.0]


@pytest.mark.parametrize(
    "fatal_error",
    [
        sqlite3.OperationalError("Worker 已失去 PostgreSQL 所有权"),
        RuntimeError("unexpected fatal error"),
    ],
)
def test_run_scheduler_loop_does_not_swallow_fatal_errors(fatal_error: BaseException) -> None:
    """所有权丢失或非瞬态异常必须立即抛出，不进入退避重试。"""

    sleeps: list[float] = []

    class _FatalScheduler:
        def tick(self) -> bool:
            raise fatal_error

    with pytest.raises(type(fatal_error)):
        run_scheduler_loop(
            _FatalScheduler(),
            poll_interval=0.25,
            max_consecutive_lock_errors=3,
            sleep=sleeps.append,
        )

    assert sleeps == []


def test_execution_fence_timeout_and_failure_are_explicitly_classified(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """执行栅栏就绪等待放宽后仍超时或异常退出时，应给出明确错误类别而非 unknown。"""

    assert FENCE_READY_TIMEOUT_SECONDS >= 15.0

    # 1. 模拟栅栏进程在限时内未输出 ready，应抛出 ExecutionFenceTimeoutError 并归为 timeout。
    monkeypatch.setattr(execution_guard, "FENCE_READY_TIMEOUT_SECONDS", 0.15)
    silent_read, silent_write = os.pipe()
    silent_stdin = io.BytesIO()
    silent_stdout = os.fdopen(silent_read, "rb", buffering=0)

    class _SilentGuardian:
        pid = 999999
        stdin = silent_stdin
        stdout = silent_stdout

        def __enter__(self) -> _SilentGuardian:
            return self

        def __exit__(self, *_args: object) -> None:
            return None

        def wait(self, timeout: float | None = None) -> int:
            return 0

    monkeypatch.setattr(subprocess, "Popen", lambda *_a, **_kw: _SilentGuardian())
    try:
        with worker_lock(tmp_path), pytest.raises(ExecutionFenceTimeoutError) as timeout_info:
            with execution_group():
                pytest.fail("栅栏未就绪时不得进入命令执行")
    finally:
        silent_stdout.close()
        os.close(silent_write)

    timeout_failure = classify_review_error(timeout_info.value)
    assert timeout_failure.category == "timeout"
    assert not timeout_failure.retryable
    assert "执行栅栏" in str(timeout_failure)
    assert reason_code("failed", None, str(timeout_failure)) == "timeout"

    # 2. 模拟等待栅栏就绪期间触发停止/失租信号，应立即中断而非等待完整超时。
    monkeypatch.setattr(execution_guard, "FENCE_READY_TIMEOUT_SECONDS", 20.0)
    stop_event = threading.Event()
    stop_event.set()
    stop_read, stop_write = os.pipe()
    stop_stdout = os.fdopen(stop_read, "rb", buffering=0)

    class _StopGuardian(_SilentGuardian):
        stdin = io.BytesIO()
        stdout = stop_stdout

    monkeypatch.setattr(subprocess, "Popen", lambda *_a, **_kw: _StopGuardian())
    try:
        started = time.monotonic()
        with worker_lock(tmp_path), stopping_scope(stop_event), pytest.raises(WorkerStopping):
            with execution_group():
                pytest.fail("已触发停止信号时不得进入命令执行")
        assert time.monotonic() - started < 1.0
    finally:
        stop_stdout.close()
        os.close(stop_write)

    # 3. 模拟栅栏进程异常退出（EOF），应抛出 ExecutionFenceError 并归为 execution_fence。
    eof_read, eof_write = os.pipe()
    os.close(eof_write)
    eof_stdout = os.fdopen(eof_read, "rb", buffering=0)

    class _EofGuardian(_SilentGuardian):
        stdin = io.BytesIO()
        stdout = eof_stdout

    monkeypatch.setattr(subprocess, "Popen", lambda *_a, **_kw: _EofGuardian())
    try:
        with worker_lock(tmp_path), pytest.raises(ExecutionFenceError) as fence_info:
            with execution_group():
                pytest.fail("栅栏异常退出时不得进入命令执行")
    finally:
        eof_stdout.close()

    assert not isinstance(fence_info.value, ExecutionFenceTimeoutError)
    fence_failure = classify_review_error(fence_info.value)
    assert fence_failure.category == "execution_fence"
    assert not fence_failure.retryable
    assert reason_code("failed", None, str(fence_failure)) == "execution_fence"
    assert "execution_fence" in REASONS
    assert "execution_fence" in FAILURE_REASONS
