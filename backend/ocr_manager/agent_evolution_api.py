"""暴露自建 Agent 语义追平度看板、待观察样本池、进化批次与手动回滚管理接口。"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ocr_manager.agent_evolution_store import (
    EvolutionRunDetail,
    EvolutionRunSummary,
    EvolutionSampleItem,
    ParityDashboard,
    get_evolution_run,
    list_evolution_runs,
    list_evolution_samples,
    read_parity_dashboard,
    update_sample_status,
)
from ocr_manager.agent_evolution_worker import (
    enqueue_manual_evolution_run,
    rollback_evolution_run,
)
from ocr_manager.config import Settings
from ocr_manager.storage import Store


class SampleStatusUpdate(BaseModel):
    """待观察池样本人工处理状态变更。"""

    model_config = ConfigDict(strict=True, extra="forbid")
    status: Literal["generalizable", "pending_observation", "ignored"]


class ManualEvolutionTrigger(BaseModel):
    """管理员手工入队一次进化与回放检查（实际执行由后台 Worker 异步消费）。"""

    model_config = ConfigDict(strict=True, extra="forbid")
    window_days: int = Field(default=30, ge=1, le=90)
    force: bool = False


class RollbackEvolutionInput(BaseModel):
    """管理员一键回滚已自动发布进化方案的原因说明。"""

    model_config = ConfigDict(strict=True, extra="forbid")
    reason: str = Field(default="管理员手动回滚", min_length=1, max_length=300)
    pause_auto_publish: bool = True


def _require_admin_actor(request: Request) -> str:
    identity = getattr(request.state, "identity", None)
    if isinstance(identity, dict):
        if identity.get("role") != "admin":
            raise HTTPException(403, "只有管理员可以查看和管理自动进化配置")
        return str(identity.get("username") or "admin")
    return "admin"


def register_agent_evolution_api(
    app: FastAPI, store: Store, settings: Settings, admin: Any
) -> None:
    """注册追平度看板、待观察池和进化台账接口；HTTP 层绝不直接执行 Git 或模型调用。"""

    del settings

    @app.get("/api/agent/evolution/dashboard", dependencies=[admin])
    def get_evolution_dashboard(
        request: Request,
        response: Response,
        days: int = Query(default=30, ge=1, le=90),
    ) -> ParityDashboard:
        _require_admin_actor(request)
        response.headers["Cache-Control"] = "no-store"
        return read_parity_dashboard(store, days=days)

    @app.get("/api/agent/evolution/samples", dependencies=[admin])
    def get_evolution_samples(
        request: Request,
        response: Response,
        sample_role: Literal[
            "matched_positive", "missed_positive", "negative_guard", "clean_silent"
        ]
        | None = None,
        generalization_status: Literal[
            "generalizable", "pending_observation", "digested", "ignored"
        ]
        | None = None,
        miss_category: Literal[
            "missing_skill",
            "truncated_budget",
            "missing_cross_file_context",
            "project_specific",
        ]
        | None = None,
        limit: int = Query(default=50, ge=1, le=200),
        offset: int = Query(default=0, ge=0),
    ) -> list[EvolutionSampleItem]:
        _require_admin_actor(request)
        response.headers["Cache-Control"] = "no-store"
        return list_evolution_samples(
            store,
            sample_role=sample_role,
            generalization_status=generalization_status,
            miss_category=miss_category,
            limit=limit,
            offset=offset,
        )

    @app.put("/api/agent/evolution/samples/{sample_id}/status", dependencies=[admin])
    def put_evolution_sample_status(
        sample_id: int,
        body: SampleStatusUpdate,
        request: Request,
    ) -> EvolutionSampleItem:
        actor = _require_admin_actor(request)
        try:
            return update_sample_status(store, sample_id, body.status, actor)
        except LookupError as error:
            raise HTTPException(404, str(error)) from error

    @app.get("/api/agent/evolution/runs", dependencies=[admin])
    def get_evolution_runs(
        request: Request,
        response: Response,
        limit: int = Query(default=20, ge=1, le=100),
    ) -> list[EvolutionRunSummary]:
        _require_admin_actor(request)
        response.headers["Cache-Control"] = "no-store"
        return list_evolution_runs(store, limit=limit)

    @app.get("/api/agent/evolution/runs/{run_id}", dependencies=[admin])
    def get_evolution_run_detail(
        run_id: int,
        request: Request,
        response: Response,
    ) -> EvolutionRunDetail:
        _require_admin_actor(request)
        response.headers["Cache-Control"] = "no-store"
        try:
            return get_evolution_run(store, run_id)
        except LookupError as error:
            raise HTTPException(404, str(error)) from error

    @app.post("/api/agent/evolution/runs", dependencies=[admin], status_code=202)
    def post_manual_evolution_run(
        body: ManualEvolutionTrigger,
        request: Request,
    ) -> EvolutionRunDetail:
        actor = _require_admin_actor(request)
        try:
            return enqueue_manual_evolution_run(
                store, actor=actor, window_days=body.window_days, force=body.force
            )
        except ValueError as error:
            raise HTTPException(409, str(error)) from error

    @app.post("/api/agent/evolution/runs/{run_id}/rollback", dependencies=[admin])
    def post_rollback_evolution_run(
        run_id: int,
        body: RollbackEvolutionInput,
        request: Request,
    ) -> EvolutionRunDetail:
        actor = _require_admin_actor(request)
        try:
            return rollback_evolution_run(
                store,
                run_id,
                actor=actor,
                reason=body.reason,
                pause_auto_publish=body.pause_auto_publish,
            )
        except LookupError as error:
            raise HTTPException(404, str(error)) from error
        except ValueError as error:
            raise HTTPException(409, str(error)) from error
