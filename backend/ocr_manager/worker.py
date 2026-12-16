"""消费数据库中的合并事件、评审任务及飞书投递。"""

from __future__ import annotations

import fcntl
import hashlib
import json
import logging
import os
import signal
import sqlite3
import time
from collections.abc import Callable, Iterator
from contextlib import closing, contextmanager
from dataclasses import replace
from pathlib import Path
from typing import Any, Protocol

import httpx
import psycopg
from cryptography.fernet import InvalidToken
from psycopg_pool import PoolTimeout

from ocr_manager.artifact_lock import artifact_lock
from ocr_manager.attempt_history import save_snapshot
from ocr_manager.cancellation import ReviewCancelled, cancellation_scope, check_cancellation
from ocr_manager.checks import run_connection_check
from ocr_manager.config import Settings, load_settings
from ocr_manager.execution_guard import worker_fence
from ocr_manager.feishu import FeishuDeliveryError, send_review
from ocr_manager.finding_policy import VERSION as FINDING_POLICY_VERSION
from ocr_manager.git_repo import GitRepository
from ocr_manager.gitlab import GitLabClient, project_web_url
from ocr_manager.model_pricing import pricing_snapshot
from ocr_manager.ocr import check_rule, command_fingerprint, read_preview, run_review
from ocr_manager.premerge import (
    SHA,
    defer_premerge,
    description_digest,
    enqueue_premerge,
    finish_premerge,
    premerge_is_current,
    premerge_policy,
)
from ocr_manager.premerge_context import build_premerge_context
from ocr_manager.project_limits import apply_limits, get_limits
from ocr_manager.publications import next_publication, publish_one
from ocr_manager.range_preflight import input_policy, inspect_range, save_preflight
from ocr_manager.repository_branches import for_branch
from ocr_manager.review_failures import (
    REVIEW_POLICY,
    classify_review_error,
    result_failure,
    retry_delay,
)
from ocr_manager.secrets import SecretBox
from ocr_manager.storage import Store
from ocr_manager.task_control import cancellation_requested
from ocr_manager.tasks import set_job_stage

LOGGER = logging.getLogger(__name__)
TRANSIENT_DB_ERROR_MARKERS = ("（55P03）", "（40P01）", "（PoolTimeout）")
MAX_CONSECUTIVE_LOCK_ERRORS = 5
MAX_LOCK_BACKOFF_SECONDS = 5.0


class _TickScheduler(Protocol):
    """主循环所需的最小调度器契约，兼容单协调器与多 Worker 调度器。"""

    def tick(self) -> bool: ...


def _is_transient_db_lock_error(error: BaseException) -> bool:
    """仅识别数据库锁等待、死锁和连接池瞬态超时，不吞掉所有权丢失或结构错误。"""

    if isinstance(
        error,
        (psycopg.errors.LockNotAvailable, psycopg.errors.DeadlockDetected, PoolTimeout),
    ):
        return True
    if isinstance(error, sqlite3.OperationalError):
        message = str(error)
        return any(marker in message for marker in TRANSIENT_DB_ERROR_MARKERS)
    return False


def run_scheduler_loop(
    scheduler: _TickScheduler,
    *,
    poll_interval: float = 0.25,
    max_consecutive_lock_errors: int = MAX_CONSECUTIVE_LOCK_ERRORS,
    sleep: Callable[[float], None] = time.sleep,
) -> None:
    """持续驱动调度轮询；瞬态数据库锁超时做有限退避，连续超限时抛出重启。"""

    consecutive_lock_errors = 0
    while True:
        try:
            scheduler.tick()
            consecutive_lock_errors = 0
        except Exception as error:
            if not _is_transient_db_lock_error(error):
                raise
            consecutive_lock_errors += 1
            if consecutive_lock_errors > max_consecutive_lock_errors:
                LOGGER.error(
                    "调度轮询连续 %d 次遇到数据库锁/连接池超时，退出交由进程管理器重启：%s",
                    consecutive_lock_errors,
                    type(error).__name__,
                )
                raise
            delay = min(MAX_LOCK_BACKOFF_SECONDS, poll_interval * (2**consecutive_lock_errors))
            LOGGER.warning(
                "调度轮询遇到瞬态数据库锁/连接池超时（第 %d/%d 次），%.2f 秒后重试：%s",
                consecutive_lock_errors,
                max_consecutive_lock_errors,
                delay,
                type(error).__name__,
            )
            sleep(delay)
            continue
        sleep(poll_interval)


def stop_worker(_signal: int, _frame: Any) -> None:
    """把系统停止信号变为正常栈展开，以清理 OCR 进程组和 worktree。"""

    raise SystemExit(0)


@contextmanager
def worker_lock(data_dir: Path) -> Iterator[None]:
    """同一数据目录仅允许一个 Worker 领取队列；进程退出后系统自动释放锁。"""

    data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor = os.open(data_dir / "worker.lock", os.O_CREAT | os.O_RDWR, 0o600)
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise RuntimeError("已有 Worker 正在处理此数据目录") from error
        with worker_fence(descriptor):
            yield
    finally:
        os.close(descriptor)


def worker_is_running(data_dir: Path) -> bool:
    """通过单实例锁判断 Worker 进程是否仍在运行，包括 OCR 执行期间。"""

    try:
        descriptor = os.open(data_dir / "worker.lock", os.O_RDWR)
    except FileNotFoundError:
        return False
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
        fcntl.flock(descriptor, fcntl.LOCK_UN)
        return False
    finally:
        os.close(descriptor)


def worker_is_running_for_settings(store: Store, settings: Settings) -> bool:
    """单节点沿用本机进程锁；路线 B 多 Worker 通过 PostgreSQL 节点租约判定在线状态。"""

    if settings.worker_mode == "multi":
        from ocr_manager.multi_worker_leases import has_active_worker_nodes
        from ocr_manager.postgres_store import PostgresStore

        if not isinstance(store, PostgresStore):
            return False
        store.require_multi_worker_schema()
        return has_active_worker_nodes(store)
    return worker_is_running(settings.data_dir)


def review_settings(
    store: Store, settings: Settings, repository_id: int | None = None
) -> tuple[Settings, int]:
    """从启用的模型配置读取评审参数；测试注入的 Settings 只用于隔离验证。"""

    limits = get_limits(store, repository_id)
    profile = store.get_model_profile(repository_id)
    if profile is None:
        if settings.ocr_model and settings.ocr_api_key:
            return apply_limits(settings, limits), 0
        raise ValueError("请先在管理台启用 Agent 模型")
    key = (
        SecretBox(settings.master_key).decrypt(profile["api_key_ciphertext"])
        if profile["api_key_ciphertext"]
        else ""
    )
    return replace(
        apply_limits(settings, limits),
        ocr_provider=profile["provider"],
        ocr_model=profile["model"],
        ocr_api_key=key,
        ocr_base_url=profile["base_url"],
        ocr_reasoning_effort=profile.get("reasoning_effort") or "",
    ), int(profile["version"])


def configuration_snapshot(
    store: Store,
    settings: Settings,
    rule_digest: str = "",
    repository_id: int | None = None,
    premerge: bool = False,
    context_hint: str | None = None,
    premerge_version: int | None = None,
) -> dict[str, Any]:
    """按模型、OCR 安装文件及该提交规则记录配置事实，始终排除密钥。"""

    model_settings, model_version = review_settings(store, settings, repository_id)
    project_limits = get_limits(store, repository_id)
    profile_id = project_limits["model_profile_id"]
    profile = store.get_model_profile(repository_id)
    snapshot = {
        "provider": model_settings.ocr_provider,
        "model": model_settings.ocr_model,
        "base_url": model_settings.ocr_base_url,
        "model_version": model_version,
        "command": command_fingerprint(settings.ocr_command),
        "timeout_seconds": model_settings.ocr_timeout_seconds,
        "review_language": model_settings.review_language,
        "max_files": model_settings.ocr_max_files,
        "max_tokens_budget": model_settings.ocr_max_tokens_budget,
        "concurrency": model_settings.ocr_concurrency,
        "effort": model_settings.ocr_effort,
        **(
            {"reasoning_effort": model_settings.ocr_reasoning_effort}
            if model_settings.ocr_reasoning_effort
            else {}
        ),
        "review_policy": REVIEW_POLICY.copy(),
        "finding_policy_version": FINDING_POLICY_VERSION,
        "input_policy": input_policy(bool(project_limits["newline_filter_enabled"])),
        "model_profile_id": profile_id,
        "pricing": pricing_snapshot(profile),
        "rule_digest": rule_digest,
        "global_rule": store.get_review_rule(None),
        "project_rule": (
            store.get_review_rule(repository_id) if repository_id is not None else None
        ),
        "notification_min_severity": (
            store.get_project_policy(repository_id) if repository_id is not None else "medium"
        ),
    }

    if premerge:
        with store.connection() as db:
            context = db.execute(
                "SELECT include_description,context_paths FROM premerge_settings "
                "WHERE repository_id=?",
                (repository_id,),
            ).fetchone()
        snapshot["premerge_input"] = {
            **(dict(context) if context else {}),
            "context_hint": context_hint,
            "version_event_id": premerge_version,
        }
    return snapshot


def config_hash(
    store: Store,
    settings: Settings,
    rule_digest: str = "",
    repository_id: int | None = None,
    premerge: bool = False,
    context_hint: str | None = None,
    premerge_version: int | None = None,
) -> str:
    """对安全配置事实建立稳定摘要，仍作为任务去重与执行校验依据。"""

    return snapshot_hash(
        configuration_snapshot(
            store, settings, rule_digest, repository_id, premerge, context_hint, premerge_version
        )
    )


def snapshot_hash(snapshot: dict[str, Any]) -> str:
    """价格只影响费用展示，不改变 OCR 评审输入，也不生成重复评审任务。"""

    review_input = {key: value for key, value in snapshot.items() if key != "pricing"}
    return hashlib.sha256(json.dumps(review_input, sort_keys=True).encode()).hexdigest()


def is_temporary(error: Exception) -> bool:
    """网络与运行时故障可退避重试；提交范围冲突交给管理员确认。"""

    if isinstance(error, httpx.HTTPStatusError):
        return error.response.status_code == 429 or error.response.status_code >= 500
    return isinstance(error, (httpx.RequestError, TimeoutError, RuntimeError))


def expand_event(store: Store, settings: Settings, event: dict[str, Any]) -> None:
    """MR 按最终合并方式展开提交，默认分支 Push 固定为单个范围任务。"""

    repository = store.get_repository(event["repository_id"])
    if repository is None:
        store.finish_event(event["id"], None, {}, "仓库配置已删除")
        return
    try:
        repository = for_branch(repository, event.get("target_branch"))
        # 1. 从 GitLab 重新确认 MR，防止 webhook 内容或投递顺序决定审查范围。
        if repository["gitlab_token_ciphertext"]:
            repository["gitlab_token"] = SecretBox(settings.master_key).decrypt(
                repository["gitlab_token_ciphertext"]
            )
        gitlab = GitLabClient(
            repository["gitlab_url"], repository.get("gitlab_token") or settings.gitlab_api_token
        )
        if event["mr_iid"] > 0 and not event.get("target_branch"):
            # 手动补触发没有 webhook 分支证据，须读取 MR 后固定，不能默认为首选分支。
            actual = gitlab.get_merge_request(repository["project_id"], event["mr_iid"])
            repository = for_branch(repository, actual.get("target_branch"))
            with store.connection() as db:
                db.execute("UPDATE merge_events SET target_branch=? WHERE id=?",
                           (repository["target_branch"], event["id"]))
        gitlab.check_access(
            repository["project_id"], repository["target_branch"], repository["remote_url"]
        )
        if event["mr_iid"] < 0:
            # Push 不存在 MR；固定起止提交后只评审一次净差异，避免嵌套合并重复消耗模型。
            git = GitRepository(settings.data_dir, repository)
            git.fetch()
            before_sha, after_sha = git.push_range(event["squash_sha"], event["merge_sha"])
            from ocr_manager.merge_review_reuse import push_ranges

            ranges, reused = (
                ([(before_sha, after_sha)], [])
                if event.get("force_full_review")
                else push_ranges(store, event, repository, git, gitlab, before_sha, after_sha)
            )
            push_snapshots = {}
            for _, head in ranges:
                digest = git.rule_digest(head)
                push_snapshots[head] = (
                    config_hash(store, settings, digest, repository["id"]),
                    digest,
                )
            store.finish_event(
                event["id"],
                [head for _, head in ranges],
                push_snapshots,
                None,
                range_bases={head: base for base, head in ranges},
                reused_jobs=reused,
                reuse_evidence={"before": before_sha, "after": after_sha, "proof": "exact_diff"},
            )
            return
        mr = gitlab.get_merge_request(repository["project_id"], event["mr_iid"])
        if (
            mr.get("state") != "merged"
            or mr.get("target_branch") != repository["target_branch"]
            or mr.get("target_project_id") != repository["project_id"]
        ):
            raise ValueError("MR 未合并到配置项目的目标分支")
        git = GitRepository(settings.data_dir, repository)
        git.fetch()

        from ocr_manager.merge_review_reuse import reuse_merge

        if not event.get("force_full_review") and reuse_merge(
            store, event, repository, mr, git, gitlab
        ):
            return
        # 2. 按实际合并产物取提交，避免审查后来移动的目标分支 HEAD。
        merge_sha = mr.get("merge_commit_sha")
        squash_sha = mr.get("squash_commit_sha")
        if merge_sha:
            if not git.is_on_target(merge_sha):
                raise ValueError("合并 SHA 不在目标分支上")
            commits = [merge_sha] if squash_sha else git.merge_commits(merge_sha)
        elif squash_sha:
            if not git.is_on_target(squash_sha):
                raise ValueError("Squash SHA 不在目标分支上")
            commits = [squash_sha]
        else:
            listed = gitlab.list_commits(repository["project_id"], event["mr_iid"])
            if not listed or any(not git.is_on_target(sha) for sha in listed):
                raise ValueError("Fast-forward MR 提交列表与目标分支不符")
            commits = git.order_commits(listed)
            if len(commits) != len(set(listed)):
                raise ValueError("无法完整排序 Fast-forward 提交")

        # 3. 任务和事件末态同事务写入，配置快照保护重新评审语义。
        snapshots: dict[str, tuple[str, str]] = {}
        for sha in commits:
            digest = git.rule_digest(sha)
            snapshots[sha] = (config_hash(store, settings, digest, repository["id"]), digest)
        store.finish_event(event["id"], commits, snapshots, None)
    except sqlite3.Error:
        # 提交回执丢失时由独占重启核对状态，避免把已展开的事件改回待处理。
        raise
    except Exception as error:
        # 事件处理失败必须落库为待处理状态，不能因网络库的新异常类型丢失队列项。
        LOGGER.warning(
            "关联 %s 的合并事件 %s 需要处理：%s",
            event.get("correlation_id", ""),
            event["id"],
            type(error).__name__,
        )
        message = (
            str(error)
            if isinstance(error, ValueError)
            else "远程提交范围核验暂不可用，请稍后重试或检查连接"
        )
        if is_temporary(error):
            store.defer_event(event["id"], message)
        else:
            store.finish_event(event["id"], None, {}, message[:500])


def review_job(store: Store, settings: Settings, job: dict[str, Any]) -> None:
    """在隔离目录评审指定 SHA，保存失败诊断后继续处理其他任务。"""

    # 1. 比对入队快照后才能使用当前配置，旧策略任务不得被静默升级执行。
    set_job_stage(store, job["id"], "configuration")
    repository = store.get_repository(job["repository_id"])
    if repository is None:
        store.finish_job(job["id"], "failed", None, None, "仓库配置已删除")
        return
    try:
        repository = for_branch(repository, job.get("target_branch"))
        # 先冻结本次模型参数，再比对版本；保存模型不再被在途队列阻塞。
        model_settings, model_version = review_settings(store, settings, job["repository_id"])
        snapshot = configuration_snapshot(
            store,
            settings,
            job["rule_digest"],
            job["repository_id"],
            job.get("source") == "premerge",
            job.get("context_hint"),
            job.get("event_id") if job.get("source") == "premerge" else None,
        )
        current_hash = snapshot_hash(snapshot)
    except sqlite3.Error:
        raise
    except Exception:
        # 凭据不可解时不能退回旧环境变量继续评审，也不把密钥异常持久化。
        store.finish_job(job["id"], "failed", None, None, "评审配置无法读取")
        return
    if job.get("source") == "premerge":
        with store.connection() as db:
            policy = premerge_policy(db, job["repository_id"])
        if job.get("execution_policy") != policy:
            store.finish_job(
                job["id"], "failed", None, None, "合并前审查执行策略已变化，请重新评审"
            )
            return
    if job.get("source") == "premerge" and job["config_hash"].startswith(
        ("premerge-", "legacy-premerge-")
    ):
        with store.connection() as db:
            db.execute("UPDATE review_jobs SET config_hash=? WHERE id=?", (current_hash, job["id"]))
        job["config_hash"] = current_hash
    if current_hash != job["config_hash"] or model_version != snapshot["model_version"]:
        # 入队快照是不可变输入；管理员可用重评审创建当前配置的新任务。
        store.finish_job(job["id"], "failed", None, None, "评审配置已变化，请按当前配置重新评审")
        return
    save_snapshot(store, job["id"], snapshot)
    run_dir = settings.data_dir / "runs" / str(job["id"]) / str(job["attempts"] + 1)
    checkout = run_dir / "checkout"
    git: GitRepository | None = None
    try:
        # 2. 准备固定提交范围的隔离目录，进入 OCR 前保存可追溯的范围事实。
        set_job_stage(store, job["id"], "git")
        if repository["gitlab_token_ciphertext"]:
            repository["gitlab_token"] = SecretBox(settings.master_key).decrypt(
                repository["gitlab_token_ciphertext"]
            )
        git = GitRepository(settings.data_dir, repository)
        git.fetch()
        if cancellation_requested(store, job["id"]):
            raise ReviewCancelled("用户请求停止评审")
        base_sha = job.get("base_sha")
        background = None
        premerge_client = None
        if job.get("source") == "premerge":
            from ocr_manager.unified_premerge import prepare

            premerge_client = GitLabClient(repository["gitlab_url"], repository["gitlab_token"])
            base_sha, background = prepare(store, repository, job, git, premerge_client)
            digest = git.rule_digest(job["commit_sha"])
            if digest != job["rule_digest"]:
                if job["attempts"] > 0:
                    raise ValueError("固定提交规则摘要已变化")
                job["rule_digest"] = digest
                snapshot = configuration_snapshot(
                    store,
                    settings,
                    digest,
                    job["repository_id"],
                    True,
                    job.get("context_hint"),
                    job["event_id"],
                )
                with store.connection() as db:
                    db.execute(
                        "UPDATE review_jobs SET rule_digest=?,config_hash=? WHERE id=?",
                        (digest, snapshot_hash(snapshot), job["id"]),
                    )
                save_snapshot(store, job["id"], snapshot)
        if job.get("source") != "premerge" and not git.is_on_target(job["commit_sha"]):
            raise ValueError("待评审提交不再属于目标分支")
        if base_sha is not None and not git.is_range_base(base_sha, job["commit_sha"]):
            raise ValueError("待评审 Push 范围不再有效")
        git.checkout(
            base_sha or job["commit_sha"] if job.get("source") == "premerge" else job["commit_sha"],
            checkout,
        )
        changed_files = (
            git.range_changed_files(base_sha, job["commit_sha"])
            if base_sha is not None
            else git.changed_files(job["commit_sha"])
        )
        commit_author = git.commit_author(job["commit_sha"])
        with store.connection() as db:
            db.execute(
                "UPDATE review_jobs SET changed_files=?, commit_author=? WHERE id=?",
                (json.dumps(changed_files), commit_author, job["id"]),
            )
        set_job_stage(store, job["id"], "preflight")
        with cancellation_scope(lambda: cancellation_requested(store, job["id"])):
            scope = inspect_range(
                checkout,
                job["commit_sha"],
                base_sha,
                filter_enabled=model_settings.ocr_newline_filter_enabled,
            )
        save_preflight(run_dir, scope)
        with store.connection() as db:
            db.execute(
                "UPDATE review_jobs SET scope_json=? WHERE id=? AND status='running'",
                (json.dumps(scope, ensure_ascii=False), job["id"]),
            )
        # 提交范围刚冻结即可异步分叉入队影子 Agent，与阿里 OCR 主链路物理并发执行且互不干扰。
        try:
            from ocr_manager.agent_review_store import enqueue_auto_shadow

            enqueue_auto_shadow(store, settings, int(job["id"]))
        except Exception as error:
            LOGGER.warning(
                "任务 %s 自动入队影子 Agent 失败，继续执行正式 OCR：%s",
                job["id"],
                type(error).__name__,
                exc_info=True,
            )
        # 混合演进期可选旁路：配置 OCR_MASTRA_API_URL 时同步派发 Mastra v2 影子评审，故障完全隔离。
        try:
            from ocr_manager.mastra_shadow import dispatch_mastra_shadow

            merged_rules = "\n\n".join(
                part.strip()
                for part in (
                    store.get_review_rule(None),
                    store.get_review_rule(job["repository_id"]),
                )
                if part and part.strip()
            )
            dispatch_mastra_shadow(
                repository,
                job,
                checkout,
                base_sha,
                review_rules_text=merged_rules or None,
            )
        except Exception as error:
            LOGGER.warning(
                "任务 %s 旁路派发 Mastra v2 失败，继续执行正式 OCR：%s",
                job["id"],
                type(error).__name__,
            )

        def record_stage(stage: str) -> None:
            set_job_stage(store, job["id"], stage)
            if stage == "scope_validation":
                preview = read_preview(run_dir / "preview.json")
                scope["ocr_candidate_count"] = preview["reviewable_count"]
                scope["ocr_excluded_count"] = (
                    len(preview["files"]) - preview["reviewable_count"] - scope["excluded_count"]
                )
                save_preflight(run_dir, scope)
                with store.connection() as db:
                    db.execute(
                        "UPDATE review_jobs SET scope_json=? WHERE id=?",
                        (json.dumps(scope, ensure_ascii=False), job["id"]),
                    )

        # 3. OCR 结论与异常共用评审专用分类，持久化方法最终裁决取消和重试预算。
        set_job_stage(store, job["id"], "ocr_configuration")
        with cancellation_scope(lambda: cancellation_requested(store, job["id"])):
            status, result = run_review(
                model_settings,
                checkout,
                run_dir,
                job["commit_sha"],
                store.get_review_rule(None),
                store.get_review_rule(job["repository_id"]),
                record_stage,
                scope_analysis=scope,
                background=background,
                **({"base_sha": base_sha} if base_sha is not None else {}),
            )
            check_cancellation()
        if premerge_client:
            from ocr_manager.unified_premerge import verify_version

            verify_version(store, repository, job, premerge_client)
        failure = result_failure(status, result)
        if failure and failure.retryable:
            store.defer_job(
                job["id"],
                str(failure),
                result=result,
                result_path=str(run_dir / "result.json"),
                delay_seconds=retry_delay(
                    job["attempts"] + 1 - job["retry_start_attempts"], failure.retry_after
                ),
            )
        else:
            store.finish_job(
                job["id"],
                status,
                str(run_dir / "result.json"),
                result,
                str(failure) if failure else None,
            )
    except ReviewCancelled:
        store.finish_job(job["id"], "cancelled", None, None, "用户请求停止评审")
    except sqlite3.Error:
        # 保留可能已经提交的结果和投递，交给独占重启核对。
        raise
    except Exception as error:
        # 事件与评审使用不同分类；外部异常正文可能含凭据，只记录可信类别。
        failure = classify_review_error(error)
        LOGGER.warning(
            "关联 %s 的评审任务 %s 失败：%s（%s）",
            job.get("correlation_id", ""),
            job["id"],
            failure.category,
            type(error).__name__,
        )
        if failure.retryable:
            store.defer_job(
                job["id"],
                str(failure),
                delay_seconds=retry_delay(
                    job["attempts"] + 1 - job["retry_start_attempts"], failure.retry_after
                ),
            )
        else:
            store.finish_job(job["id"], "failed", None, None, str(failure))
    finally:
        if git is not None:
            try:
                git.remove_checkout(checkout)
            except (OSError, RuntimeError) as error:
                LOGGER.warning("评审工作目录清理失败：%s", error)


def deliver_notification(store: Store, settings: Settings, delivery: dict[str, Any]) -> None:
    """从已保存结论生成飞书通知，发送失败只重试投递。"""

    def finish(error: str | None, retryable: bool = True) -> None:
        if delivery.get("delivery_kind") == "recovery":
            from ocr_manager.review_recovery_notifications import finish_delivery

            finish_delivery(store, delivery, error, retryable)
        else:
            store.finish_delivery(delivery["id"], error, retryable)

    if delivery.get("delivery_kind") == "recovery":
        from ocr_manager.review_recovery_notifications import delivery_current

        if not delivery_current(store, delivery):
            return
    with store.connection() as db:
        current = db.execute(
            "SELECT superseded FROM review_jobs WHERE id=?", (delivery["job_id"],)
        ).fetchone()
    if current is None or current["superseded"]:
        finish("版本已被替代，停止投递", retryable=False)
        return
    repository = store.get_repository(delivery["repository_id"])
    if repository is None:
        finish("仓库配置已删除")
        return
    try:
        target = (
            store.get_notification_target(repository["feishu_target_id"])
            if repository["feishu_target_id"]
            else None
        )
        webhook_ciphertext = (
            target["webhook_ciphertext"] if target else repository["feishu_webhook"]
        )
        if not webhook_ciphertext:
            raise ValueError("飞书 Hook 尚未配置")
        box = SecretBox(settings.master_key)
        webhook = box.decrypt(webhook_ciphertext)
        signing_secret = (
            box.decrypt(target["signing_secret_ciphertext"])
            if target and target["signing_secret_ciphertext"]
            else ""
        )
        delivery["detail_url"] = f"{settings.management_base_url}/jobs/{delivery['job_id']}"
        project_url = project_web_url(repository["gitlab_url"], repository["remote_url"])
        if delivery["mr_iid"] > 0:
            delivery["mr_url"] = f"{project_url}/-/merge_requests/{delivery['mr_iid']}"
        delivery["commit_url"] = f"{project_url}/-/commit/{delivery['commit_sha']}"
        if signing_secret:
            send_review(webhook, delivery, signing_secret)
        else:
            send_review(webhook, delivery)
        finish(None)
    except FeishuDeliveryError as error:
        LOGGER.warning(
            "关联 %s 的飞书投递 %s 失败：%s",
            delivery.get("correlation_id", ""),
            delivery["id"],
            error,
        )
        finish(str(error), retryable=error.retryable)
    except (InvalidToken, ValueError):
        # 密文不可解或已保存结果损坏时，重复发送不会修复输入。
        LOGGER.warning(
            "关联 %s 的飞书投递 %s 本地配置或结果不可用",
            delivery.get("correlation_id", ""),
            delivery["id"],
        )
        finish("飞书投递配置或结果不可用", retryable=False)
    except sqlite3.Error:
        # 外部发送与数据库确认是两个边界，数据库异常不能被当作发送失败写回。
        raise
    except Exception as error:
        # 投递失败只改变通知状态，不重新消耗模型额度。
        # HTTP 客户端异常可能包含带令牌的 webhook URL，持久化时仅记录异常类别。
        LOGGER.warning(
            "关联 %s 的飞书投递 %s 失败：%s",
            delivery.get("correlation_id", ""),
            delivery["id"],
            type(error).__name__,
        )
        finish(f"飞书投递失败：{type(error).__name__}")


def preview_rule(store: Store, settings: Settings, preview: dict[str, Any]) -> None:
    """在目标分支的隔离提交上运行 OCR 规则查询，不生成正式评审任务。"""

    repository = store.get_repository(preview["repository_id"])
    if repository is None:
        store.finish_rule_preview(preview["id"], None, None, "仓库配置已删除")
        return
    git: GitRepository | None = None
    commit_sha: str | None = None
    run_dir = settings.data_dir / "rule-previews" / str(preview["id"])
    checkout = run_dir / "checkout"
    try:
        # 1. 固定目标分支提交并建立隔离 worktree，避免预览后来变化的仓库规则。
        if repository["gitlab_token_ciphertext"]:
            repository["gitlab_token"] = SecretBox(settings.master_key).decrypt(
                repository["gitlab_token_ciphertext"]
            )
        git = GitRepository(settings.data_dir, repository)
        git.fetch()
        commit_sha = git.target_head()
        git.checkout(commit_sha, checkout)

        # 2. 使用与正式评审相同的页面规则层级；CLI 只返回命中规则，不访问模型。
        output = check_rule(
            settings,
            checkout,
            run_dir,
            preview["file_path"],
            store.get_review_rule(None),
            store.get_review_rule(repository["id"]),
        )
        store.finish_rule_preview(preview["id"], commit_sha, output, None)
    except sqlite3.Error:
        raise
    except Exception as error:
        # Git stderr 可能包含远端 URL 或访问凭据；数据库只保存异常类别。
        LOGGER.warning("规则预览 %s 失败：%s", preview["id"], type(error).__name__)
        store.finish_rule_preview(
            preview["id"], commit_sha, None, f"规则预览失败（{type(error).__name__}）"
        )
    finally:
        if git is not None:
            try:
                git.remove_checkout(checkout)
            except (OSError, RuntimeError) as error:
                LOGGER.warning("规则预览目录清理失败：%s", type(error).__name__)


def run_once(
    store: Store, settings: Settings, last_repository_id: int | None = None
) -> tuple[bool, int | None]:
    """处理一个工作单元，并记住上次评审的仓库供下次轮转。"""

    from ocr_manager.agent_capability_checks import claim_check, execute_check
    from ocr_manager.repository_discovery import claim_discovery, execute_discovery

    if capability_check := claim_check(store):
        execute_check(store, settings, capability_check)
        return True, last_repository_id
    discovery = claim_discovery(store)
    if discovery:
        execute_discovery(store, settings, discovery)
        return True, last_repository_id
    if process_backfill(store, settings):
        return True, last_repository_id
    event = store.next_event()
    if event:
        expand_event(store, settings, event)
        return True, last_repository_id
    delivery = store.next_delivery()
    if delivery:
        deliver_notification(store, settings, delivery)
        return True, last_repository_id
    from ocr_manager.review_recovery_notifications import claim_delivery

    supplement = claim_delivery(store)
    if supplement:
        deliver_notification(store, settings, supplement)
        return True, last_repository_id
    from ocr_manager.gitlab_gate_sync import (
        next_gate_summary,
        next_gate_sync,
        sync_one_gate,
        sync_one_gate_summary,
    )

    gate_sync = next_gate_sync(store)
    if gate_sync:
        sync_one_gate(store, settings, gate_sync)
        return True, last_repository_id
    gate_summary = next_gate_summary(store)
    if gate_summary:
        sync_one_gate_summary(store, settings, gate_summary)
        return True, last_repository_id
    publication = next_publication(store)
    if publication:
        publish_one(store, settings, publication)
        return True, last_repository_id
    check = store.next_connection_check()
    if check:
        run_connection_check(store, settings, check)
        return True, last_repository_id
    preview = store.next_rule_preview()
    if preview:
        preview_rule(store, settings, preview)
        return True, last_repository_id
    from ocr_manager.review_recovery_store import claim as claim_recovery
    from ocr_manager.review_recovery_worker import execute_recovery

    recovery = claim_recovery(store)
    if recovery:
        execute_recovery(store, settings, recovery)
        return True, last_repository_id
    job = store.next_job(last_repository_id)
    if job:
        with store.connection() as db:
            db.execute("UPDATE review_recovery_fairness SET next_kind='recovery' WHERE id=1")
        with artifact_lock(settings.data_dir, job["id"], blocking=True):
            review_job(store, settings, job)
        return True, int(job["repository_id"])
    from ocr_manager.agent_review_store import claim as claim_agent
    from ocr_manager.agent_review_worker import execute as execute_agent

    if agent := claim_agent(store):
        execute_agent(store, settings, agent["id"])
        return True, agent["repository_id"]
    return False, last_repository_id


def review_premerge(store: Store, settings: Settings, review: dict[str, Any]) -> None:
    """复核当前 MR 头与 merge-base，以范围模式审查完整未合并差异。"""

    repository = store.get_repository(review["repository_id"])
    if repository is None:
        finish_premerge(store, review["id"], "failed", None, None, None, None, "项目已删除")
        return
    with store.connection() as db:
        current_policy = premerge_policy(db, review["repository_id"])
    if review.get("execution_policy") != current_policy:
        finish_premerge(
            store,
            review["id"],
            "failed",
            None,
            None,
            None,
            None,
            "合并前审查执行策略已变化，请重新审查当前版本",
        )
        return
    run_dir = settings.data_dir / "premerge-runs" / str(review["id"]) / str(review["attempts"])
    checkout = run_dir / "checkout"
    git: GitRepository | None = None
    base_sha: str | None = None
    try:
        # 1. Webhook 只提供待核验版本；GitLab 当前 MR 身份和 SHA 才能确定输入。
        token = SecretBox(settings.master_key).decrypt(repository["gitlab_token_ciphertext"])
        client = GitLabClient(repository["gitlab_url"], token)
        client.check_access(
            repository["project_id"], repository["target_branch"], repository["remote_url"]
        )
        mr = client.get_merge_request(repository["project_id"], review["mr_iid"])
        if (
            mr.get("state") != "opened"
            or mr.get("target_branch") != repository["target_branch"]
            or mr.get("target_project_id") != repository["project_id"]
            or mr.get("sha") != review["head_sha"]
        ):
            finish_premerge(
                store, review["id"], "superseded", None, None, None, None, "MR 状态或提交版本已变化"
            )
            # 乱序旧事件可能使更新版本失效；只用已复核的 GitLab 事实补回当前头。
            current_sha = mr.get("sha")
            if (
                mr.get("state") == "opened"
                and mr.get("target_branch") == repository["target_branch"]
                and mr.get("target_project_id") == repository["project_id"]
                and isinstance(current_sha, str)
                and SHA.fullmatch(current_sha)
            ):
                enqueue_premerge(store, repository["id"], review["mr_iid"], current_sha)
            return
        refs = mr.get("diff_refs")
        base_sha = refs.get("base_sha") if isinstance(refs, dict) else None
        if (
            not isinstance(base_sha, str)
            or not SHA.fullmatch(base_sha)
            or not isinstance(refs, dict)
            or refs.get("head_sha") != review["head_sha"]
        ):
            raise RuntimeError("GitLab 尚未生成 MR diff 基准")
        git = GitRepository(settings.data_dir, {**repository, "gitlab_token": token})
        git.fetch()
        git.fetch_mr_head(review["mr_iid"], review["head_sha"])
        if not git.is_range_base(base_sha, review["head_sha"]):
            raise ValueError("MR diff 基准与目标分支不符")
        if not premerge_is_current(store, review["id"]):
            return

        with store.connection() as db:
            context_setting = db.execute(
                """SELECT include_description,context_paths
                FROM premerge_settings WHERE repository_id=?""",
                (repository["id"],),
            ).fetchone()
        if context_setting is None:
            raise ValueError("合并前审查配置已删除")
        include_description = bool(context_setting["include_description"])
        current_hint = description_digest(mr.get("description"))
        if (
            include_description
            and review["context_hint"] is not None
            and review["context_hint"] != current_hint
        ):
            finish_premerge(
                store, review["id"], "superseded", base_sha, None, None, None, "MR 描述已更新"
            )
            enqueue_premerge(
                store, repository["id"], review["mr_iid"], review["head_sha"], current_hint
            )
            return
        background, context = build_premerge_context(
            git,
            review["head_sha"],
            mr,
            include_description,
            json.loads(context_setting["context_paths"]),
        )

        # 2. 工作区固定在可信目标分支基准；OCR 用已拉取的头对象计算完整 MR 差异。
        git.checkout(base_sha, checkout)
        model_settings, _ = review_settings(store, settings, repository["id"])
        changed_files = git.range_changed_files(base_sha, review["head_sha"])
        with cancellation_scope(lambda: not premerge_is_current(store, review["id"])):
            scope = inspect_range(
                checkout,
                review["head_sha"],
                base_sha,
                filter_enabled=model_settings.ocr_newline_filter_enabled,
            )
        save_preflight(run_dir, scope)
        with store.connection() as db:
            db.execute(
                "UPDATE premerge_reviews SET scope_json=? WHERE id=? AND status='running'",
                (json.dumps(scope, ensure_ascii=False), review["id"]),
            )
        with cancellation_scope(lambda: not premerge_is_current(store, review["id"])):

            def record_premerge_stage(stage: str) -> None:
                if stage == "scope_validation":
                    preview = read_preview(run_dir / "preview.json")
                    scope["ocr_candidate_count"] = preview["reviewable_count"]
                    scope["ocr_excluded_count"] = (
                        len(preview["files"])
                        - preview["reviewable_count"]
                        - scope["excluded_count"]
                    )
                    save_preflight(run_dir, scope)
                    with store.connection() as db:
                        db.execute(
                            "UPDATE premerge_reviews SET scope_json=? WHERE id=?",
                            (json.dumps(scope, ensure_ascii=False), review["id"]),
                        )

            status, result = run_review(
                model_settings,
                checkout,
                run_dir,
                review["head_sha"],
                store.get_review_rule(None),
                store.get_review_rule(repository["id"]),
                base_sha=base_sha,
                background=background,
                scope_analysis=scope,
                on_stage=record_premerge_stage,
            )
            check_cancellation()
        latest_mr = client.get_merge_request(repository["project_id"], review["mr_iid"])
        if (
            latest_mr.get("state") != "opened"
            or latest_mr.get("sha") != review["head_sha"]
            or latest_mr.get("target_branch") != repository["target_branch"]
            or latest_mr.get("target_project_id") != repository["project_id"]
        ):
            finish_premerge(
                store, review["id"], "superseded", base_sha, None, None, None, "GitLab MR 已更新"
            )
            current_sha = latest_mr.get("sha")
            if (
                latest_mr.get("state") == "opened"
                and latest_mr.get("target_branch") == repository["target_branch"]
                and latest_mr.get("target_project_id") == repository["project_id"]
                and isinstance(current_sha, str)
                and SHA.fullmatch(current_sha)
            ):
                enqueue_premerge(store, repository["id"], review["mr_iid"], current_sha)
            return
        latest_hint = description_digest(latest_mr.get("description"))
        if include_description and latest_hint != current_hint:
            finish_premerge(
                store,
                review["id"],
                "superseded",
                base_sha,
                None,
                None,
                None,
                "MR 描述在审查期间更新",
            )
            enqueue_premerge(
                store, repository["id"], review["mr_iid"], review["head_sha"], latest_hint
            )
            return
        # 3. 条件更新避免迟到结果覆盖新提交，原始工件仅供受控本机诊断。
        failure = result_failure(status, result)
        if failure and failure.retryable and review["attempts"] < REVIEW_POLICY["max_attempts"]:
            defer_premerge(
                store,
                review["id"],
                str(failure),
                retry_delay(review["attempts"], failure.retry_after),
                base_sha,
                result,
                str(run_dir / "result.json"),
                changed_files,
            )
        else:
            finish_premerge(
                store,
                review["id"],
                status,
                base_sha,
                result,
                str(run_dir / "result.json"),
                changed_files,
                str(failure) if failure else None,
                context,
            )
    except ReviewCancelled:
        finish_premerge(
            store, review["id"], "superseded", base_sha, None, None, None, "已有新的 MR 提交版本"
        )
    except sqlite3.Error:
        raise
    except Exception as error:
        failure = classify_review_error(error)
        LOGGER.warning(
            "合并前审查 %s 失败：%s（%s）", review["id"], failure.category, type(error).__name__
        )
        if failure.retryable and review["attempts"] < REVIEW_POLICY["max_attempts"]:
            defer_premerge(
                store,
                review["id"],
                str(failure),
                retry_delay(review["attempts"], failure.retry_after),
                base_sha,
            )
        else:
            finish_premerge(store, review["id"], "failed", base_sha, None, None, None, str(failure))
    finally:
        if git is not None:
            try:
                git.remove_checkout(checkout)
            except (OSError, RuntimeError) as error:
                LOGGER.warning("合并前工作目录清理失败：%s", type(error).__name__)


def process_backfill(store: Store, settings: Settings) -> bool:
    """先查询 GitLab，再把已核验时间范围的 IID 入队；失败保留诊断供重建申请。"""

    request = claim_backfill(store)
    if request is None:
        return False
    execute_backfill(store, settings, request)
    return True


def claim_backfill(store: Store) -> dict[str, Any] | None:
    """协调器原子领取补审申请，只返回稳定记录，不在事务中调用 GitLab。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM mr_backfills WHERE status='queued' ORDER BY id LIMIT 1")
        request = row.fetchone()
        if request is None:
            return None
        db.execute("UPDATE mr_backfills SET status='running' WHERE id=?", (request["id"],))
        return dict(request)


def execute_backfill(store: Store, settings: Settings, backfill: dict[str, Any]) -> None:
    """执行已领取申请，外部读取与最终落库保持原有幂等和失败语义。"""

    from datetime import datetime

    try:
        repository = store.get_repository(backfill["repository_id"])
        if repository is None:
            raise ValueError("项目已删除")
        token = SecretBox(settings.master_key).decrypt(repository["gitlab_token_ciphertext"])
        client = GitLabClient(repository["gitlab_url"], token)
        iids = client.list_merged_requests(
            repository["project_id"],
            datetime.fromisoformat(backfill["since"]),
            datetime.fromisoformat(backfill["until"]),
        )
        enqueued = sum(store.enqueue_mr(repository["id"], iid) for iid in iids)
        with store.connection() as db:
            db.execute(
                """UPDATE mr_backfills SET status='done', scanned=?, enqueued=?,
                       finished_at=CURRENT_TIMESTAMP WHERE id=?""",
                (len(iids), enqueued, backfill["id"]),
            )
    except sqlite3.Error:
        raise
    except Exception as error:
        # GitLab 异常可能携带请求地址或代理细节，数据库仅记录异常类别。
        LOGGER.warning("补审申请 %s 失败：%s", backfill["id"], type(error).__name__)
        with store.connection() as db:
            db.execute(
                """UPDATE mr_backfills SET status='failed', error=?,
                       finished_at=CURRENT_TIMESTAMP WHERE id=?""",
                (f"补审失败：{type(error).__name__}", backfill["id"]),
            )


def main() -> None:
    """按配置启动单协调器（路线 A）或多 Worker 租约调度器（路线 B）。"""

    logging.basicConfig(level=logging.INFO)
    # 飞书 Webhook 的完整 URL 含令牌，禁止 HTTP 客户端在 INFO 日志中记录请求地址。
    logging.getLogger("httpx").setLevel(logging.WARNING)
    signal.signal(signal.SIGTERM, stop_worker)
    signal.signal(signal.SIGINT, stop_worker)
    settings = load_settings()
    if settings.agent_review_error:
        LOGGER.warning("Agent 影子评审未启用：%s", settings.agent_review_error)
    with worker_lock(settings.data_dir), closing(Store.from_settings(settings)) as store:
        store.migrate()
        try:
            from ocr_manager.gitlab_gate import reconcile_blocked_gates

            reconciled = reconcile_blocked_gates(store)
            if reconciled:
                LOGGER.info("启动门禁反馈校准完成：自动更新 %d 条任务门禁状态", reconciled)
        except Exception:
            LOGGER.exception("启动门禁反馈校准失败，将继续正常启动 Worker")
        try:
            from ocr_manager.feedback_automation import recover_stale_feedback_runs

            recovered_feedback = recover_stale_feedback_runs(store)
            if recovered_feedback:
                LOGGER.info("启动恢复中断的优化反馈自动化任务：%d 条", recovered_feedback)
        except Exception:
            LOGGER.exception("恢复优化反馈自动化任务失败，将继续正常启动 Worker")
        if settings.worker_mode == "multi":
            from ocr_manager.multi_worker_scheduler import MultiWorkerScheduler
            from ocr_manager.postgres_store import PostgresStore

            if not isinstance(store, PostgresStore):
                raise RuntimeError("多 Worker 模式必须使用 PostgreSQL 存储")
            store.require_multi_worker_schema()
            with MultiWorkerScheduler(store, settings) as scheduler:
                run_scheduler_loop(scheduler)
        else:
            from ocr_manager.worker_scheduler import WorkerScheduler

            with store.worker_owner():
                store.recover()
                with WorkerScheduler(store, settings) as scheduler:
                    run_scheduler_loop(scheduler)


if __name__ == "__main__":
    main()
