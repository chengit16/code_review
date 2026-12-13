"""优化反馈 REST API：支持全员提单/传图/跟进进度，以及管理员审核、推进与联动配置。"""

from __future__ import annotations

import base64
from typing import Any, Literal
from urllib.parse import unquote

from fastapi import FastAPI, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ocr_manager.config import Settings
from ocr_manager.feedback_automation import (
    test_feedback_gitlab_connection,
    test_feedback_local_repo,
)
from ocr_manager.feedback_issues import (
    MAX_ATTACHMENT_BYTES,
    FeedbackError,
    add_feedback_comment,
    create_feedback_issue,
    enqueue_feedback_automation,
    get_feedback_config,
    get_feedback_detail,
    list_feedback_issues,
    list_feedback_targets,
    load_attachment_file,
    review_feedback_issue,
    save_attachment,
    update_feedback_config,
    update_feedback_progress,
)
from ocr_manager.storage import Store


class FeedbackCreateRequest(BaseModel):
    """提交优化反馈的请求体。"""

    model_config = ConfigDict(extra="forbid")
    target_scope: Literal["platform", "repository"] = "platform"
    repository_id: int | None = Field(default=None, ge=1)
    priority: Literal["P0", "P1", "P2", "P3"] = "P2"
    kind: Literal["bug", "optimization", "feature"]
    module: Literal["评审任务", "评审发现", "飞书通知", "项目配置", "其他"]
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=10_000)
    attachment_ids: list[int] = Field(default_factory=list, max_length=5)


class FeedbackCommentRequest(BaseModel):
    """补充议题讨论或进展说明。"""

    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=4000)


class FeedbackReviewRequest(BaseModel):
    """管理员审核议题请求体。"""

    model_config = ConfigDict(extra="forbid")
    decision: Literal["approve", "reject"]
    note: str = Field(default="", max_length=4000)
    priority: Literal["P0", "P1", "P2", "P3"] | None = None
    expected_revision: int | None = Field(default=None, ge=1)


class FeedbackProgressRequest(BaseModel):
    """管理员推进/回退阶段或更新进度动态。"""

    model_config = ConfigDict(extra="forbid")
    status: Literal["analyzing", "developing", "verifying", "resolved"] | None = None
    note: str = Field(default="", max_length=4000)
    priority: Literal["P0", "P1", "P2", "P3"] | None = None
    ref_label: str | None = Field(default=None, max_length=120)
    ref_url: str | None = Field(default=None, max_length=500)
    expected_revision: int | None = Field(default=None, ge=1)


class FeedbackConfigUpdateRequest(BaseModel):
    """优化反馈方案 B 双模式自动化联动配置保存请求体。"""

    model_config = ConfigDict(extra="forbid")
    platform_enabled: bool = True
    local_repo_path: str = Field(default="", max_length=500)
    local_base_branch: str = Field(default="master", min_length=1, max_length=128)
    local_auto_push: bool = False
    repository_enabled: bool = True
    enabled: bool = False
    gitlab_url: str = Field(default="", max_length=500)
    gitlab_project_id: int | None = Field(default=None, ge=1)
    base_branch: str = Field(default="main", min_length=1, max_length=128)
    gitlab_token: str | None = Field(default=None, max_length=512)
    clear_gitlab_token: bool = False
    model_profile_id: int | None = Field(default=None, ge=1)
    auto_draft_code: bool = True
    auto_create_mr: bool = True
    expected_version: int | None = Field(default=None, ge=1)


def _require_admin_role(identity: dict[str, Any]) -> None:
    if identity.get("role") != "admin":
        raise HTTPException(status_code=403, detail="仅管理员可执行此操作")


def _actor_name(identity: dict[str, Any]) -> str:
    name = str(identity.get("username") or "").strip()
    return name or "管理员"


def _actor_id(identity: dict[str, Any]) -> int | None:
    raw = identity.get("id")
    return int(raw) if isinstance(raw, int) else None


def register_feedback_issues_api(
    app: FastAPI,
    store: Store,
    settings: Settings,
    admin: Any,
) -> None:
    """挂载优化反馈管理与自动化联动接口；鉴权依赖统一复用服务端会话。"""

    @app.get("/api/feedback")
    def list_issues(
        status: str | None = Query(default=None),
        priority: str | None = Query(default=None),
        kind: str | None = Query(default=None),
        module: str | None = Query(default=None),
        target_scope: str | None = Query(default=None),
        repository_id: int | None = Query(default=None, ge=1),
        q: str | None = Query(default=None),
        mine: bool = Query(default=False),
        page: int = Query(default=1, ge=1),
        page_size: int = Query(default=20, ge=1, le=100),
        identity: dict[str, Any] = admin,
    ) -> dict[str, Any]:
        """所有登录角色均可查看全部优化反馈列表及实时进度。"""

        return list_feedback_issues(
            store,
            status=status,
            priority=priority,
            kind=kind,
            module=module,
            target_scope=target_scope,
            repository_id=repository_id,
            keyword=q,
            mine_username=_actor_name(identity) if mine else None,
            page=page,
            page_size=page_size,
        )

    @app.get("/api/feedback/targets")
    def list_targets(_identity: dict[str, Any] = admin) -> list[dict[str, Any]]:
        """所有登录用户均可读取可关联的业务项目名称清单，不暴露仓库凭据。"""

        return list_feedback_targets(store)

    @app.get("/api/feedback/config")
    def read_config(identity: dict[str, Any] = admin) -> dict[str, Any]:
        """仅管理员读取优化反馈 GitLab 联动配置（Token 不回显明文）。"""

        _require_admin_role(identity)
        return get_feedback_config(store)

    @app.put("/api/feedback/config")
    def save_config(
        payload: FeedbackConfigUpdateRequest,
        identity: dict[str, Any] = admin,
    ) -> dict[str, Any]:
        """仅管理员更新本仓库可写 GitLab 联动与档位 2 自动草稿配置。"""

        _require_admin_role(identity)
        try:
            return update_feedback_config(
                store,
                settings,
                platform_enabled=payload.platform_enabled,
                local_repo_path=payload.local_repo_path,
                local_base_branch=payload.local_base_branch,
                local_auto_push=payload.local_auto_push,
                repository_enabled=payload.repository_enabled,
                enabled=payload.enabled,
                gitlab_url=payload.gitlab_url,
                gitlab_project_id=payload.gitlab_project_id,
                base_branch=payload.base_branch,
                gitlab_token=payload.gitlab_token,
                clear_gitlab_token=payload.clear_gitlab_token,
                model_profile_id=payload.model_profile_id,
                auto_draft_code=payload.auto_draft_code,
                auto_create_mr=payload.auto_create_mr,
                expected_version=payload.expected_version,
            )
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None

    @app.post("/api/feedback/config/test-local")
    def test_local_config(identity: dict[str, Any] = admin) -> dict[str, Any]:
        """仅管理员校验本平台本地 Git 仓库路径可读可写与基线分支状态。"""

        _require_admin_role(identity)
        try:
            return test_feedback_local_repo(store, settings)
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None

    @app.post("/api/feedback/config/test")
    def test_config(identity: dict[str, Any] = admin) -> dict[str, Any]:
        """仅管理员校验当前已保存的 GitLab 地址、项目与基线分支连通性。"""

        _require_admin_role(identity)
        try:
            return test_feedback_gitlab_connection(store, settings)
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None

    @app.post("/api/feedback/attachments", status_code=201)
    async def upload_attachment(
        request: Request,
        identity: dict[str, Any] = admin,
    ) -> dict[str, Any]:
        """上传单张截图附件：支持原始二进制流或 JSON base64，服务端校验魔数与 5MB 上限。"""

        content_type = (request.headers.get("content-type") or "").lower()
        original_name = unquote(request.headers.get("x-filename") or "screenshot.png")
        if content_type.startswith("application/json"):
            try:
                body = await request.json()
            except ValueError:
                raise HTTPException(status_code=400, detail="上传请求 JSON 无效") from None
            if not isinstance(body, dict) or not isinstance(body.get("content_base64"), str):
                raise HTTPException(status_code=400, detail="缺少图片数据")
            original_name = str(body.get("filename") or original_name)
            try:
                raw_bytes = base64.b64decode(body["content_base64"], validate=True)
            except ValueError:
                raise HTTPException(status_code=400, detail="图片 base64 编码无效") from None
        else:
            raw_bytes = await request.body()

        if len(raw_bytes) > MAX_ATTACHMENT_BYTES:
            raise HTTPException(status_code=413, detail="单张图片大小不能超过 5MB")
        try:
            return save_attachment(
                store,
                settings,
                uploader_name=_actor_name(identity),
                original_name=original_name,
                content=raw_bytes,
            )
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None

    @app.get("/api/feedback/attachments/{attachment_id:int}")
    def read_attachment(
        attachment_id: int,
        _identity: dict[str, Any] = admin,
    ) -> Response:
        """鉴权读取已上传截图，禁止内容嗅探。"""

        try:
            record, content = load_attachment_file(store, settings, attachment_id)
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None
        return Response(
            content=content,
            media_type=str(record["mime_type"]),
            headers={
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "private, max-age=300",
            },
        )

    @app.post("/api/feedback", status_code=201)
    def create_issue(
        payload: FeedbackCreateRequest,
        identity: dict[str, Any] = admin,
    ) -> dict[str, Any]:
        """所有登录用户均可提交优化反馈并绑定自己上传的截图。"""

        try:
            return create_feedback_issue(
                store,
                target_scope=payload.target_scope,
                repository_id=payload.repository_id,
                priority=payload.priority,
                kind=payload.kind,
                module=payload.module,
                title=payload.title,
                description=payload.description,
                attachment_ids=payload.attachment_ids,
                reporter_id=_actor_id(identity),
                reporter_name=_actor_name(identity),
            )
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None

    @app.get("/api/feedback/{issue_id:int}")
    def read_issue(
        issue_id: int,
        _identity: dict[str, Any] = admin,
    ) -> dict[str, Any]:
        """查看议题详情、截图、AI 分析方案草稿及处理时间线。"""

        try:
            return get_feedback_detail(store, issue_id)
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None

    @app.post("/api/feedback/{issue_id:int}/comments")
    def post_comment(
        issue_id: int,
        payload: FeedbackCommentRequest,
        identity: dict[str, Any] = admin,
    ) -> dict[str, Any]:
        """在议题时间线中补充说明或讨论。"""

        try:
            return add_feedback_comment(
                store,
                issue_id=issue_id,
                actor_name=_actor_name(identity),
                actor_role=str(identity.get("role") or "reader"),
                content=payload.content,
            )
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None

    @app.post("/api/feedback/{issue_id:int}/review")
    def review_issue(
        issue_id: int,
        payload: FeedbackReviewRequest,
        identity: dict[str, Any] = admin,
    ) -> dict[str, Any]:
        """仅管理员执行审核通过或驳回；通过时自动触发方案 B 异步分析队列。"""

        _require_admin_role(identity)
        try:
            return review_feedback_issue(
                store,
                issue_id=issue_id,
                decision=payload.decision,
                reviewer_name=_actor_name(identity),
                note=payload.note,
                priority=payload.priority,
                expected_revision=payload.expected_revision,
            )
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None

    @app.post("/api/feedback/{issue_id:int}/progress")
    def advance_progress(
        issue_id: int,
        payload: FeedbackProgressRequest,
        identity: dict[str, Any] = admin,
    ) -> dict[str, Any]:
        """仅管理员手动推进/回退研发与验证阶段或更新进度动态。"""

        _require_admin_role(identity)
        try:
            return update_feedback_progress(
                store,
                issue_id=issue_id,
                actor_name=_actor_name(identity),
                target_status=payload.status,
                note=payload.note,
                priority=payload.priority,
                ref_label=payload.ref_label,
                ref_url=payload.ref_url,
                expected_revision=payload.expected_revision,
            )
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None

    @app.post("/api/feedback/{issue_id:int}/automation/retry")
    def retry_automation(
        issue_id: int,
        identity: dict[str, Any] = admin,
    ) -> dict[str, Any]:
        """仅管理员补触发或断点重试方案 B AI 自动化流水线。"""

        _require_admin_role(identity)
        try:
            return enqueue_feedback_automation(
                store,
                issue_id=issue_id,
                triggered_by=_actor_name(identity),
            )
        except FeedbackError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from None
