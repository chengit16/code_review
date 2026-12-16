"""路线 B 多 Worker 调度器：按 PostgreSQL 租约并发领取、独立续租、过期接管与代次栅栏写回。"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from types import TracebackType
from typing import Any, cast

from ocr_manager.artifact_lock import artifact_lock
from ocr_manager.config import Settings
from ocr_manager.execution_guard import WorkerStopping, check_stopping, stopping_scope
from ocr_manager.multi_worker_leases import (
    ClaimedLease,
    MultiWorkerLeaseStore,
    StaleLeaseError,
    TaskKind,
)
from ocr_manager.multi_worker_writeback import (
    defer_event_fenced,
    defer_job_fenced,
    finish_delivery_fenced,
    finish_event_fenced,
    finish_job_fenced,
)
from ocr_manager.postgres_store import PostgresStore
from ocr_manager.scheduler_config import read_scheduler_config
from ocr_manager.shared_artifacts import SharedArtifactStore
from ocr_manager.storage import Store

LOGGER = logging.getLogger(__name__)

TaskHandler = Callable[[MultiWorkerLeaseStore, SharedArtifactStore, Settings, ClaimedLease], None]


class _FencedStoreProxy:
    """将既有业务执行函数的最终写回重定向至方案 B 代次栅栏事务与跨机共享工件。"""

    def __init__(
        self,
        leases: MultiWorkerLeaseStore,
        artifacts: SharedArtifactStore,
        generation: int,
    ) -> None:
        self._leases = leases
        self._artifacts = artifacts
        self._generation = generation
        self._store = leases.store

    def __getattr__(self, name: str) -> Any:
        return getattr(self._store, name)

    def finish_event(
        self,
        event_id: int,
        commits: list[str] | None,
        snapshots: dict[str, tuple[str, str]],
        error: str | None,
        base_sha: str | None = None,
        range_bases: dict[str, str] | None = None,
        reused_jobs: list[int] | None = None,
        reuse_evidence: dict[str, Any] | None = None,
    ) -> None:
        finish_event_fenced(
            self._leases,
            event_id,
            self._generation,
            commits,
            snapshots,
            error,
            base_sha=base_sha,
            range_bases=range_bases,
            reused_jobs=reused_jobs,
            reuse_evidence=reuse_evidence,
        )

    def defer_event(self, event_id: int, error: str) -> None:
        defer_event_fenced(self._leases, event_id, self._generation, error)

    def finish_job(
        self,
        job_id: int,
        status: str,
        _result_path: str | None,
        result: dict[str, Any] | None,
        error: str | None,
    ) -> None:
        finish_job_fenced(
            self._leases, self._artifacts, job_id, self._generation, status, result, error
        )

    def defer_job(
        self,
        job_id: int,
        error: str,
        *,
        delay_seconds: int | None = None,
        result_path: str | None = None,
        result: dict[str, Any] | None = None,
    ) -> None:
        _ = result_path, result
        defer_job_fenced(
            self._leases, job_id, self._generation, error, delay_seconds=delay_seconds
        )

    def finish_delivery(
        self, delivery_id: int, error: str | None, retryable: bool = True
    ) -> None:
        finish_delivery_fenced(
            self._leases, delivery_id, self._generation, error, retryable=retryable
        )


@dataclass
class _ActiveSlot:
    """记录单个本机执行槽的在途任务与续租状态；不替代 PostgreSQL 租约事实。"""

    slot_name: str
    lane: str
    executor: ThreadPoolExecutor
    future: Future[None] | None = None
    claimed: ClaimedLease | None = None
    cancel_event: threading.Event | None = None


def _default_expand_event(
    leases: MultiWorkerLeaseStore,
    artifacts: SharedArtifactStore,
    settings: Settings,
    claimed: ClaimedLease,
) -> None:
    """复用既有事件展开逻辑（含 MR/Push 范围与复用校验），最终写回走代次栅栏。"""

    from ocr_manager.worker import expand_event

    proxy = cast(Store, _FencedStoreProxy(leases, artifacts, claimed.generation))
    event = {**claimed.payload, "attempts": max(0, int(claimed.payload.get("attempts", 1)) - 1)}
    expand_event(proxy, settings, event)


def _default_review_job(
    leases: MultiWorkerLeaseStore,
    artifacts: SharedArtifactStore,
    settings: Settings,
    claimed: ClaimedLease,
) -> None:
    """复用既有评审与预检流程，结果通过代次栅栏写入共享工件与 PostgreSQL。"""

    from ocr_manager.worker import review_job

    proxy = cast(Store, _FencedStoreProxy(leases, artifacts, claimed.generation))
    job = {**claimed.payload, "attempts": max(0, int(claimed.payload.get("attempts", 1)) - 1)}
    with artifact_lock(settings.data_dir, claimed.task_id, blocking=True):
        review_job(proxy, settings, job)


def _default_deliver_notification(
    leases: MultiWorkerLeaseStore,
    artifacts: SharedArtifactStore,
    settings: Settings,
    claimed: ClaimedLease,
) -> None:
    """跨机校验共享工件摘要（若存在）后复用既有飞书投递逻辑并通过代次栅栏落库。"""

    from ocr_manager.worker import deliver_notification

    job_id = int(claimed.payload["job_id"])
    try:
        artifacts.read_job_artifact(leases.store, job_id)
    except LookupError:
        pass
    proxy = cast(Store, _FencedStoreProxy(leases, artifacts, claimed.generation))
    delivery = {
        **claimed.payload,
        "attempts": max(0, int(claimed.payload.get("attempts", 1)) - 1),
    }
    with artifact_lock(settings.data_dir, job_id, blocking=True):
        deliver_notification(proxy, settings, delivery)


def _default_recovery_job(
    leases: MultiWorkerLeaseStore,
    _artifacts: SharedArtifactStore,
    settings: Settings,
    claimed: ClaimedLease,
) -> None:
    """执行受租约保护的失败子集补审，并在结束后推进租约至 completed。"""

    from ocr_manager.review_recovery_worker import execute_recovery

    execute_recovery(leases.store, settings, claimed.payload)
    with leases.fenced_transaction("review_recovery", claimed.task_id, claimed.generation) as cur:
        leases.complete_lease(cur, "review_recovery", claimed.task_id, claimed.generation)


def _default_agent_review(
    leases: MultiWorkerLeaseStore,
    _artifacts: SharedArtifactStore,
    settings: Settings,
    claimed: ClaimedLease,
) -> None:
    """执行受租约保护的自建 Agent 评审，并在结束后推进租约至 completed。"""

    from ocr_manager.agent_review_worker import execute as execute_agent

    execute_agent(leases.store, settings, claimed.task_id)
    with leases.fenced_transaction("agent_review", claimed.task_id, claimed.generation) as cur:
        leases.complete_lease(cur, "agent_review", claimed.task_id, claimed.generation)


def _default_recovery_delivery(
    leases: MultiWorkerLeaseStore,
    _artifacts: SharedArtifactStore,
    settings: Settings,
    claimed: ClaimedLease,
) -> None:
    """执行受租约保护的补审补充通知，并在结束后推进租约至 completed。"""

    from ocr_manager.worker import deliver_notification

    task = {**claimed.payload, "delivery_kind": "recovery"}
    with artifact_lock(settings.data_dir, int(task["job_id"]), blocking=True):
        deliver_notification(leases.store, settings, task)
    with leases.fenced_transaction(
        "recovery_notification", claimed.task_id, claimed.generation
    ) as cur:
        leases.complete_lease(cur, "recovery_notification", claimed.task_id, claimed.generation)


class MultiWorkerScheduler:
    """无全局单实例锁的多 Worker 调度器；与同机其他 Worker 或跨机 Worker 协同消费队列。"""

    def __init__(
        self,
        store: PostgresStore,
        settings: Settings,
        *,
        expand_event_fn: TaskHandler | None = None,
        review_job_fn: TaskHandler | None = None,
        deliver_notification_fn: TaskHandler | None = None,
        lease_seconds: float | None = None,
    ) -> None:
        if settings.shared_artifact_dir is None:
            raise RuntimeError("多 Worker 调度器必须配置共享工件目录")
        self.store = store
        self.settings = settings
        self.artifacts = SharedArtifactStore(settings.shared_artifact_dir)
        self.leases = MultiWorkerLeaseStore(
            store,
            settings.worker_id or None,
            lease_seconds=float(
                settings.worker_lease_seconds if lease_seconds is None else lease_seconds
            ),
        )
        self._handlers: dict[TaskKind, TaskHandler] = {
            "event": expand_event_fn or _default_expand_event,
            "review": review_job_fn or _default_review_job,
            "review_recovery": _default_recovery_job,
            "agent_review": _default_agent_review,
            "notification": deliver_notification_fn or _default_deliver_notification,
            "recovery_notification": _default_recovery_delivery,
        }
        self.stopping = threading.Event()
        self.closed = False
        self.last_event_repository_id = 0
        self.last_model_repository_id = 0
        self.last_shadow_repository_id = 0
        self._last_heartbeat = 0.0
        self._last_reclaim = 0.0
        self._last_evolution_check = time.monotonic()
        self._evolution_thread: threading.Thread | None = None
        self._last_premerge_reconcile = time.monotonic()
        self._premerge_reconcile_thread: threading.Thread | None = None
        self._slots: list[_ActiveSlot] = [
            _ActiveSlot(
                "ingress",
                "ingress",
                ThreadPoolExecutor(max_workers=1, thread_name_prefix="ocr-mw-ingress"),
            ),
            _ActiveSlot(
                "delivery",
                "delivery",
                ThreadPoolExecutor(max_workers=1, thread_name_prefix="ocr-mw-delivery"),
            ),
            _ActiveSlot(
                "model:1",
                "model",
                ThreadPoolExecutor(max_workers=1, thread_name_prefix="ocr-mw-model-1"),
            ),
            _ActiveSlot(
                "agent_shadow:1",
                "agent_shadow",
                ThreadPoolExecutor(max_workers=1, thread_name_prefix="ocr-mw-shadow-1"),
            ),
        ]
        self.leases.register_worker()
        self._sync_local_model_slots()
        self._sync_local_shadow_slots()

    @property
    def worker_id(self) -> str:
        """返回当前调度器在集群中的唯一执行人标识。"""

        return self.leases.worker_id

    def _sync_local_model_slots(self) -> int:
        capacity = int(read_scheduler_config(self.store)["model_task_concurrency"])
        existing = sum(slot.lane == "model" for slot in self._slots)
        for index in range(existing + 1, capacity + 1):
            self._slots.append(
                _ActiveSlot(
                    f"model:{index}",
                    "model",
                    ThreadPoolExecutor(max_workers=1, thread_name_prefix=f"ocr-mw-model-{index}"),
                )
            )
        return capacity

    def _sync_local_shadow_slots(self) -> int:
        from ocr_manager.agent_shadow_settings import read_shadow_settings

        capacity = read_shadow_settings(self.store).shadow_concurrency
        existing = sum(slot.lane == "agent_shadow" for slot in self._slots)
        for index in range(existing + 1, capacity + 1):
            self._slots.append(
                _ActiveSlot(
                    f"agent_shadow:{index}",
                    "agent_shadow",
                    ThreadPoolExecutor(max_workers=1, thread_name_prefix=f"ocr-mw-shadow-{index}"),
                )
            )
        return capacity

    def _run_task(self, claimed: ClaimedLease, cancel_event: threading.Event) -> None:
        handler = self._handlers[claimed.task_kind]
        # 绑定进程停止与单任务失租事件；失租时立即中止在途子进程并释放本机文件锁。
        with stopping_scope(self.stopping, cancel_event):
            try:
                check_stopping()
                handler(self.leases, self.artifacts, self.settings, claimed)
            except WorkerStopping:
                if cancel_event.is_set() and not self.stopping.is_set():
                    raise StaleLeaseError(
                        f"执行期间失去租约，已中止本机任务："
                        f"{claimed.task_kind}#{claimed.task_id} gen={claimed.generation}"
                    ) from None
                raise

    def _renew_in_flight(self, now: float) -> None:
        interval = max(0.25, self.leases.lease_seconds / 3.0)
        if now - self._last_heartbeat < interval:
            return
        self.leases.heartbeat_worker()
        for slot in self._slots:
            if slot.future is not None and not slot.future.done() and slot.claimed is not None:
                if slot.cancel_event is not None and slot.cancel_event.is_set():
                    continue
                try:
                    self.leases.renew_lease(
                        slot.claimed.task_kind, slot.claimed.task_id, slot.claimed.generation
                    )
                except StaleLeaseError:
                    LOGGER.warning(
                        "Worker %s 失去租约：%s#%s gen=%s",
                        self.worker_id,
                        slot.claimed.task_kind,
                        slot.claimed.task_id,
                        slot.claimed.generation,
                    )
                    if slot.cancel_event is not None:
                        slot.cancel_event.set()
        self._last_heartbeat = now

    def _run_auxiliary(self, runner: Callable[[], None]) -> None:
        with stopping_scope(self.stopping):
            check_stopping()
            runner()

    def _claim_auxiliary(self, lane: str) -> Callable[[], None] | None:
        """兼容领取尚未单独租约化的辅助任务（发布、连接测试、发现、回溯与规则预览）。"""

        from ocr_manager import worker
        from ocr_manager.agent_capability_checks import claim_check, execute_check
        from ocr_manager.checks import run_connection_check
        from ocr_manager.feedback_automation import (
            claim_feedback_automation,
            execute_feedback_automation,
        )
        from ocr_manager.gitlab_gate_sync import (
            next_gate_summary,
            next_gate_sync,
            sync_one_gate,
            sync_one_gate_summary,
        )
        from ocr_manager.publications import next_publication, publish_one
        from ocr_manager.repository_discovery import claim_discovery, execute_discovery

        if lane == "ingress":
            if (disc := claim_discovery(self.store)) is not None:
                return lambda: execute_discovery(self.store, self.settings, disc)
            if (backfill := worker.claim_backfill(self.store)) is not None:
                return lambda: worker.execute_backfill(self.store, self.settings, backfill)
            if (git_check := self.store.next_connection_check(("git", "gitlab"))) is not None:
                return lambda: run_connection_check(self.store, self.settings, git_check)
            if (preview := self.store.next_rule_preview()) is not None:
                return lambda: worker.preview_rule(self.store, self.settings, preview)
            if (cap := claim_check(self.store)) is not None:
                return lambda: execute_check(self.store, self.settings, cap)
            return None
        if lane == "delivery":
            if (gate_sync := next_gate_sync(self.store)) is not None:
                return lambda: sync_one_gate(self.store, self.settings, gate_sync)
            if (gate_summary := next_gate_summary(self.store)) is not None:
                return lambda: sync_one_gate_summary(self.store, self.settings, gate_summary)
            if (pub := next_publication(self.store)) is not None:
                return lambda: publish_one(self.store, self.settings, pub)
            if (feishu_check := self.store.next_connection_check(("feishu",))) is not None:
                return lambda: run_connection_check(self.store, self.settings, feishu_check)
            return None
        if lane == "model":
            if (model_check := self.store.next_connection_check(("model",))) is not None:
                return lambda: run_connection_check(self.store, self.settings, model_check)
            if (fb_run := claim_feedback_automation(self.store, self.worker_id)) is not None:
                return lambda: execute_feedback_automation(self.store, self.settings, fb_run)
        return None

    def tick(self) -> bool:
        """执行一轮续租、过期租约接管回收、结果回收与按配额并发领取。"""

        if self.closed:
            raise RuntimeError("多 Worker 调度器已停止")
        now = time.monotonic()
        # 1. 定期刷新节点心跳与在途任务租约，避免健康长任务被误接管。
        self._renew_in_flight(now)

        # 2. 扫描并原子回收已过期租约，为失联 Worker 的任务建立接管入口。
        reclaim_interval = max(0.25, self.leases.lease_seconds / 3.0)
        reclaimed_any = False
        if now - self._last_reclaim >= reclaim_interval:
            reclaimed_any = bool(self.leases.reclaim_expired_leases())
            self._last_reclaim = now

        # 3. 回收已完成本机槽位；StaleLeaseError 已被数据库栅栏安全拦截，记录告警后释放槽位。
        for slot in self._slots:
            if slot.future is not None and slot.future.done():
                try:
                    slot.future.result()
                except StaleLeaseError as error:
                    LOGGER.warning("忽略已被代次栅栏拦截的过期任务执行：%s", error)
                finally:
                    slot.future = None
                    slot.claimed = None
                    slot.cancel_event = None

        # 4. 按数据库全局配额同步正式模型槽与影子 Agent 槽，两池物理并发、互不抢占。
        if time.monotonic() - self._last_evolution_check >= 60:
            self._last_evolution_check = time.monotonic()
            self._maybe_start_evolution_thread()
        if time.monotonic() - self._last_premerge_reconcile >= 30:
            self._last_premerge_reconcile = time.monotonic()
            self._maybe_start_premerge_reconcile_thread()
        capacity = self._sync_local_model_slots()
        shadow_capacity = self._sync_local_shadow_slots()
        handled = reclaimed_any
        local_model_running = sum(
            slot.lane == "model" and slot.future is not None for slot in self._slots
        )
        local_shadow_running = sum(
            slot.lane == "agent_shadow" and slot.future is not None for slot in self._slots
        )
        for slot in self._slots:
            if slot.future is not None:
                continue
            claimed: ClaimedLease | None = None
            if slot.lane == "ingress":
                claimed = self.leases.claim_event(self.last_event_repository_id)
                if claimed and claimed.repository_id is not None:
                    self.last_event_repository_id = claimed.repository_id
            elif slot.lane == "delivery":
                claimed = self.leases.claim_delivery() or self.leases.claim_recovery_delivery()
            elif slot.lane == "model" and local_model_running < capacity:
                claimed = self.leases.claim_model_task(
                    self.last_model_repository_id,
                    allowed_kinds=("review", "review_recovery"),
                )
                if claimed and claimed.repository_id is not None:
                    self.last_model_repository_id = claimed.repository_id
                    local_model_running += 1
            elif slot.lane == "agent_shadow" and local_shadow_running < shadow_capacity:
                claimed = self.leases.claim_shadow_task(self.last_shadow_repository_id)
                if claimed and claimed.repository_id is not None:
                    self.last_shadow_repository_id = claimed.repository_id
                    local_shadow_running += 1
            if claimed is not None:
                cancel_event = threading.Event()
                slot.claimed = claimed
                slot.cancel_event = cancel_event
                slot.future = slot.executor.submit(self._run_task, claimed, cancel_event)
                handled = True
                continue
            if slot.lane not in {"model", "agent_shadow"} or (
                slot.lane == "model" and local_model_running < capacity
            ):
                auxiliary = self._claim_auxiliary(slot.lane)
                if auxiliary is not None:
                    slot.claimed = None
                    slot.cancel_event = None
                    slot.future = slot.executor.submit(self._run_auxiliary, auxiliary)
                    if slot.lane == "model":
                        local_model_running += 1
                    handled = True
        return handled

    def _maybe_start_evolution_thread(self) -> None:
        if self._evolution_thread is not None and self._evolution_thread.is_alive():
            return
        from ocr_manager.agent_evolution_worker import maybe_run_scheduled_evolution

        def _run() -> None:
            try:
                maybe_run_scheduled_evolution(self.store, self.settings)
            except Exception:
                LOGGER.exception("周期自动进化与线上回滚守护执行异常")

        self._evolution_thread = threading.Thread(
            target=_run, name="ocr-mw-evolution-guard", daemon=True
        )
        self._evolution_thread.start()

    def _maybe_start_premerge_reconcile_thread(self) -> None:
        if (
            self._premerge_reconcile_thread is not None
            and self._premerge_reconcile_thread.is_alive()
        ):
            return
        from ocr_manager.premerge_reconciler import reconcile_opened_premerge_mrs

        def _run() -> None:
            try:
                reconcile_opened_premerge_mrs(
                    self.store, self.settings, worker_id=self.leases.worker_id
                )
            except Exception:
                LOGGER.exception("打开中 MR 定时巡检补录执行异常")

        self._premerge_reconcile_thread = threading.Thread(
            target=_run, name="ocr-mw-premerge-reconcile", daemon=True
        )
        self._premerge_reconcile_thread.start()

    def close(self) -> None:
        """停止领取、等待在途线程与子进程组退出，再标记本节点停止。"""

        if self.closed:
            return
        self.closed = True
        self.stopping.set()
        for slot in self._slots:
            slot.executor.shutdown(wait=True, cancel_futures=False)
            if slot.future is not None:
                try:
                    slot.future.result()
                except (WorkerStopping, StaleLeaseError):
                    pass
                except BaseException:
                    LOGGER.exception("关闭多 Worker 槽位 %s 时捕获未处理异常", slot.slot_name)
                slot.future = None
                slot.claimed = None
                slot.cancel_event = None
        self.leases.stop_worker()

    def __enter__(self) -> MultiWorkerScheduler:
        return self

    def __exit__(
        self,
        _type: type[BaseException] | None,
        _error: BaseException | None,
        _traceback: TracebackType | None,
    ) -> None:
        self.close()
