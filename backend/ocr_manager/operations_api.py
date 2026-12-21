"""装配运维管理接口；继承管理鉴权，不执行评审或外部网络操作。"""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from cryptography.fernet import InvalidToken
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from starlette.responses import Response

from ocr_manager.attempt_history import attempt_job, compare_results
from ocr_manager.config import Settings
from ocr_manager.config_history import list_config_history, restore_config, search_config_history
from ocr_manager.diagnostics import create_diagnostic_bundle
from ocr_manager.monitoring import (
    eligible_artifacts,
    operations_snapshot,
    prune_artifacts,
    prune_orphan_artifacts,
)
from ocr_manager.performance_analytics import PerformanceWindow, performance_analytics_snapshot
from ocr_manager.reconciliation import reconcile
from ocr_manager.review_conclusions import read_conclusion
from ocr_manager.review_contracts import TaskSearchResponse
from ocr_manager.review_recovery_domain import RecoveryConflict
from ocr_manager.secrets import SecretBox
from ocr_manager.storage import Store
from ocr_manager.tasks import job_neighbors, list_review_authors, report_projection, search_jobs
from ocr_manager.workspace_queries import overview_snapshot, search_premerge


def task_filters(
    repository_id: int | None = Query(None, gt=0),
    event_id: int | None = Query(None, gt=0),
    status: Literal[
        "queued", "running", "complete", "partial", "failed", "skipped", "cancelled"
    ] | None = None,
    target_branch: str | None = Query(None, max_length=200),
    mr_iid: int | None = Query(None, gt=0),
    sha: str | None = Query(None, pattern=r"^[0-9a-fA-F]{4,40}$"),
    since: datetime | None = None,
    until: datetime | None = None,
    view: Literal["active", "attention", "notification_failed", "gate_blocked"] | None = None,
    issue_state: Literal["open", "resolved", "none", "unknown"] | None = None,
    feedback_state: Literal["pending", "handled"] | None = None,
    notification_failed: bool = False,
    source: Literal["premerge","mr","push"] | None = None,
    commit_author: str | None = Query(None, max_length=200, description="Git 提交人姓名片段"),
    author: str | None = Query(None, min_length=1, description="Git 提交人全名"),
    include_superseded: bool = False,
) -> dict[str, Any]:
    """列表和相邻任务统一校验条件；时间按 UTC 比较，无时区输入默认 UTC。"""

    def utc(value: datetime | None) -> str | None:
        if value is None:
            return None
        return value.replace(tzinfo=value.tzinfo or UTC).astimezone(
            UTC
        ).strftime("%Y-%m-%d %H:%M:%S")

    start, end = utc(since), utc(until)
    if start and end and start > end:
        raise HTTPException(422, "起始时间不能晚于结束时间")
    return {
        "repository_id": repository_id, "status": status, "target_branch": target_branch,
        "mr_iid": mr_iid, "event_id": event_id, "sha": sha.lower() if sha else None, "since": start, "until": end,
        "view": view,
        "issue_state": issue_state,
        "feedback_state": feedback_state,
        "notification_failed": notification_failed, "source": source,
        "commit_author": commit_author,
        "author": author,
        "include_superseded": include_superseded,
    }


def register_operations(app: FastAPI, store: Store, settings: Settings, admin: Any) -> None:
    """注册独立运维资源，所有接口由既有服务端管理权限保护。"""

    @app.get("/api/overview", dependencies=[admin])
    def overview() -> dict[str, Any]:
        """返回全量聚合与最近八条任务，不以截断列表推断队列。"""

        return overview_snapshot(store)

    @app.get("/api/operations/performance", dependencies=[admin])
    def operations_performance(
        request: Request,
        window: Annotated[PerformanceWindow, Query()] = "7d",
    ) -> dict[str, Any]:
        """仅管理员可查看端到端耗时、阶段拆解、最慢任务榜与系统健康快照。"""

        if request.state.identity["role"] != "admin":
            raise HTTPException(status_code=403, detail="只有管理员可以查看性能分析")
        return performance_analytics_snapshot(store, window=window)

    @app.get("/api/premerge-search", dependencies=[admin])
    def premerge_search(
        repository_id: int | None = Query(None, gt=0),
        mr_iid: int | None = Query(None, gt=0),
        status: Literal["queued", "running", "complete", "partial", "failed",
                        "skipped", "cancelled", "superseded"] | None = None,
        latest_only: bool = True, summary_only: bool = False, actionable_only: bool = False,
        page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
    ) -> dict[str, Any]:
        """按项目和 MR 查询版本；最新指最新接收版本，不把旧结果当成当前结论。"""

        return search_premerge(store, repository_id, mr_iid, status, latest_only,
                               page, page_size, summary_only, actionable_only)

    @app.get("/api/service-addresses", dependencies=[admin])
    def service_addresses() -> dict[str, str]:
        """只返回入口地址，不读取或回显部署凭据。"""

        return {"webhook_url": f"{settings.webhook_base_url}/api/webhooks/gitlab",
                "management_url": settings.management_base_url}

    @app.get("/api/operations", dependencies=[admin])
    def operations() -> dict[str, Any]:
        """展示队列、失败、磁盘和同目录约定下的成对备份状态。"""

        return operations_snapshot(
            store, settings.data_dir, settings.backup_path, worker_mode=settings.worker_mode
        )

    @app.get("/api/reconciliation", dependencies=[admin])
    def reconciliation_report() -> dict[str, Any]:
        """只报告事件、任务、投递和工件差异，不自动更改业务事实。"""

        return reconcile(store, settings.data_dir)

    @app.get("/api/diagnostics/export", dependencies=[admin])
    def diagnostics_export() -> Response:
        """下载脱敏运行元数据；不包含凭据、原始代码、评审发现或模型推理。"""

        content = json.dumps(
            create_diagnostic_bundle(store, settings.data_dir), ensure_ascii=False, indent=2,
        )
        return Response(
            content=content,
            media_type="application/json",
            headers={
                "Content-Disposition":
                    'attachment; filename="open-code-review-diagnostics.json"',
            },
        )

    @app.get("/api/maintenance/preview", dependencies=[admin])
    def maintenance_preview(days: int = Query(90, ge=7, le=3650)) -> dict[str, int]:
        """预览终态任务旧工件；不触碰任务、结果摘要或未发送通知。"""

        candidates = eligible_artifacts(store, settings.data_dir, days)
        return {"count": len(candidates), "bytes": sum(row[2] for row in candidates)}

    @app.post("/api/maintenance/prune", dependencies=[admin])
    def maintenance_prune(days: int = Query(90, ge=7, le=3650)) -> dict[str, int]:
        """人工确认后清理；每日备份及数据库历史不由此接口删除。"""

        return prune_artifacts(store, settings.data_dir, days)

    @app.post("/api/maintenance/orphans/prune", dependencies=[admin])
    def prune_orphans() -> dict[str, int]:
        """只移除已删除项目的历史目录，当前任务和符号链接都不触碰。"""

        return prune_orphan_artifacts(store, settings.data_dir)

    @app.get("/api/repository-readiness", dependencies=[admin])
    def repository_readiness() -> list[dict[str, Any]]:
        """按保存版本与测试时间计算接入状态，旧测试不会冒充新配置已验证。"""

        checks = store.list_connection_checks()
        with store.connection() as db:
            versions = {row["object_id"]: row["id"] for row in db.execute(
                """SELECT object_id, MAX(id) AS id
                FROM config_revisions WHERE object_type='repository' GROUP BY object_id"""
            )}
        result = []
        for repository in store.list_repositories():
            relevant = [check for check in checks if check["repository_id"] == repository["id"]]
            git = next((check for check in relevant if check["kind"] == "git"), None)
            gitlab = next((check for check in relevant if check["kind"] == "gitlab"), None)
            version_id = versions.get(repository["id"])
            tested = all(check and check["status"] == "passed"
                         and check["config_current"] for check in (git, gitlab))
            result.append({"repository_id": repository["id"],
                           "config_revision_id": version_id,
                           "git": git["status"] if git else "untested",
                           "gitlab": gitlab["status"] if gitlab else "untested",
                           "status": "paused" if not repository["enabled"] else
                           "ready" if tested else "needs_check",
                           "last_webhook_at": repository["last_webhook_at"]})
        return result

    @app.get("/api/config-history-search", dependencies=[admin])
    def config_history_search(
        kind: Literal["repository", "notification_target", "model_profile"],
        object_id: int | None = Query(None, gt=0),
        action: Literal["baseline", "created", "updated", "deleted"] | None = None,
        since: datetime | None = None, until: datetime | None = None,
        page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
    ) -> dict[str, Any]:
        """完整历史分页；兼容保留原最近记录接口，拒绝无时区或反向区间。"""

        try:
            return search_config_history(store, kind, object_id, action, since, until,
                                         page, page_size)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error

    @app.get("/api/config-history/{kind}", dependencies=[admin])
    def config_history(
        kind: Literal["repository", "notification_target", "model_profile"],
        object_id: int | None = Query(None, gt=0),
    ) -> list[dict[str, Any]]:
        """查看对象配置差异；共享口令只能标识共享管理会话。"""

        return list_config_history(store, kind, object_id)

    @app.post("/api/config-history/{kind}/{object_id}/{revision_id}/restore", dependencies=[admin])
    def restore_configuration(
        kind: Literal["repository", "notification_target", "model_profile"],
        object_id: int, revision_id: int,
    ) -> dict[str, str]:
        """恢复历史内容；密文失效或当前队列不允许恢复时返回冲突。"""

        try:
            if not restore_config(
                store, SecretBox(settings.master_key), kind, object_id, revision_id,
            ):
                raise HTTPException(404, "配置对象已删除")
        except InvalidToken as error:
            raise HTTPException(409, "历史凭据无法解密") from error
        except (ValueError, sqlite3.IntegrityError) as error:
            raise HTTPException(
                409, "版本恢复被拒绝，请核对关联配置、项目身份及待处理队列",
            ) from error
        return {"status": "restored"}

    @app.get("/api/review-authors", dependencies=[admin])
    def review_authors(
        scope: Literal["tasks", "findings"],
        repository_id: int | None = Query(None, gt=0),
    ) -> list[str]:
        """从当前项目的完整任务或有效发现集合读取提交人姓名。"""

        return list_review_authors(store, repository_id, scope)

    @app.get("/api/task-search", dependencies=[admin], response_model=TaskSearchResponse)
    def task_search(
        filters: Annotated[dict[str, Any], Depends(task_filters)],
        page: int = Query(1, ge=1, le=1000000),
        page_size: int = Query(25, ge=1, le=100),
    ) -> dict[str, Any]:
        """查询所有历史任务，以稳定降序返回分页数据。"""

        return search_jobs(store, filters, page, page_size)

    @app.get("/api/jobs/{job_id}/neighbors", dependencies=[admin])
    def task_neighbors(
        job_id: int, filters: Annotated[dict[str, Any], Depends(task_filters)],
    ) -> dict[str, int | None]:
        """只返回相邻任务编号，沿用详情页的只读访问权限。"""

        try:
            return job_neighbors(store, job_id, filters)
        except LookupError as error:
            raise HTTPException(404, "任务不存在") from error

    @app.get("/api/jobs/{job_id}/report", dependencies=[admin])
    def download_report(
        job_id: int,
        request: Request,
        attempt: int | None = Query(None, ge=1),
        recovery_revision: int | None = Query(None, ge=0),
    ) -> Response:
        """下载白名单报告；补审需显式版本，原报告保留初审，额外移除当前已知凭据。"""

        job = store.get_job(job_id)
        if job is None:
            raise HTTPException(404, "任务不存在")
        if attempt is not None:
            try:
                job = attempt_job(job, attempt)
            except ValueError as error:
                raise HTTPException(404, "尝试不存在") from error
        report = report_projection(job)
        if recovery_revision is not None:
            try:
                with store.connection() as db:
                    db.execute("BEGIN")
                    document = read_conclusion(
                        db, job_id, source_attempt=attempt or job["attempts"],
                        revision=recovery_revision)
                # 显式请求的不可变版本和初审并列，不把后来的候选塞进历史尝试报告。
                report["requested_conclusion"] = document.model_dump()
            except RecoveryConflict as error:
                raise HTTPException(409, {"code": str(error)}) from error
            except LookupError as error:
                raise HTTPException(404, {"code": "conclusion_not_found"}) from error
        content = json.dumps(report, ensure_ascii=False, indent=2)
        box = SecretBox(settings.master_key)
        secret_values = [settings.master_key, settings.admin_token]
        repository = store.get_repository(job["repository_id"]) or {}
        target = store.get_notification_target(repository.get("feishu_target_id", 0)) or {}
        for row, keys in (
            (repository, ("gitlab_token_ciphertext", "webhook_secret", "feishu_webhook")),
            (target, ("webhook_ciphertext", "signing_secret_ciphertext")),
            *((profile, ("api_key_ciphertext",)) for profile in store.list_model_profiles()),
        ):
            for key in keys:
                if row.get(key):
                    try:
                        secret_values.append(box.decrypt(row[key]))
                    except InvalidToken:
                        pass  # 已失效密文不会作为明文出现在报告中。
        for secret in sorted(filter(None, secret_values), key=len, reverse=True):
            content = content.replace(json.dumps(secret, ensure_ascii=False)[1:-1], "[REDACTED]")
        suffix = f"（第 {attempt} 次尝试）" if attempt is not None else ""
        request.state.audit_summary = f"下载任务 #{job_id} 评审报告{suffix}"
        return Response(content, media_type="application/json", headers={
            "Content-Disposition": f'attachment; filename="review-{job_id}.json"',
            "Cache-Control": "no-store",
        })

    @app.get("/api/jobs/{job_id}/comparison", dependencies=[admin])
    def comparison(job_id: int, before: int = Query(ge=1), after: int = Query(ge=1),
                   other_job_id: int | None = Query(None, ge=1)) -> dict[str, Any]:
        """可跨配置版本比较同一项目同一提交；不读取其他提交或原始工件。"""

        job = store.get_job(job_id)
        other = store.get_job(other_job_id) if other_job_id else job
        if job is None or other is None:
            raise HTTPException(404, "任务不存在")
        if (job["repository_id"], job["commit_sha"]) != (
            other["repository_id"], other["commit_sha"]
        ):
            raise HTTPException(409, "仅能比较同一项目同一提交")
        try:
            return compare_results(attempt_job(job, before), attempt_job(other, after))
        except ValueError as error:
            raise HTTPException(404, "尝试不存在") from error
