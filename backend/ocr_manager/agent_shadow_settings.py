"""管理全量影子双跑、独立并发、模型分工与每日预算熔断配置。"""

from __future__ import annotations

import json
import sqlite3
from typing import Annotated, Any

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from ocr_manager.agent_capabilities import audit, project_selection
from ocr_manager.agent_review_config import AgentReviewConfig
from ocr_manager.agent_review_profile import resolve_model
from ocr_manager.config import Settings
from ocr_manager.storage import Store

Id = Annotated[int, Field(ge=1, le=2**63 - 1)]
ScheduleTime = Annotated[
    str,
    StringConstraints(strip_whitespace=True, pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$"),
]


class ShadowSettingsInput(BaseModel):
    """全局影子双跑与自动进化配置写模型，使用乐观锁版本防止并发覆盖。"""

    model_config = ConfigDict(strict=True, extra="forbid")
    version: Annotated[int, Field(ge=1)]
    auto_shadow_enabled: bool = False
    shadow_concurrency: Annotated[int, Field(ge=1, le=10)] = 2
    default_shadow_model_profile_id: Id | None = None
    evolution_model_profile_id: Id | None = None
    judge_model_profile_id: Id | None = None
    page_lines: Annotated[int, Field(ge=20, le=200)] = 80
    max_reads: Annotated[int, Field(ge=0, le=1000)] = 32
    max_output_tokens: Annotated[int, Field(ge=0, le=65536)] = 1536
    timeout_seconds: Annotated[int, Field(ge=0, le=3600)] = 180
    daily_shadow_token_limit: Annotated[int, Field(ge=0, le=1_000_000_000)] = 0
    daily_evolution_token_limit: Annotated[int, Field(ge=0, le=1_000_000_000)] = 0
    evolution_schedule_time: ScheduleTime = "02:00"
    auto_publish_enabled: bool = True
    auto_rollback_enabled: bool = True

    @field_validator("max_output_tokens")
    @classmethod
    def _validate_max_output_tokens(cls, value: int) -> int:
        if value != 0 and value < 256:
            raise ValueError("单页输出 Token 上限需为 0（不限）或 256～65536")
        return value

    @field_validator("timeout_seconds")
    @classmethod
    def _validate_timeout_seconds(cls, value: int) -> int:
        if value != 0 and value < 30:
            raise ValueError("单次超时需为 0（不限）或 30～3600 秒")
        return value


class ShadowSettings(ShadowSettingsInput):
    """全局影子双跑配置读模型，附加当日用量和熔断状态。"""

    updated_at: str = ""
    today_shadow_tokens: int = 0
    shadow_budget_exhausted: bool = False


class ShadowSettingsConflict(ValueError):
    """配置版本冲突或依赖模型档案缺失。"""


def _default_settings() -> ShadowSettings:
    return ShadowSettings(version=1)


def _has_shadow_table(db: sqlite3.Connection) -> bool:
    row = db.execute("SELECT to_regclass('public.agent_shadow_settings')").fetchone()
    return bool(row and row[0])


def daily_shadow_token_usage(db: sqlite3.Connection) -> int:
    """统计当前 UTC 自然日所有影子评审已登记或已记账的 Token 消耗。"""

    row = db.execute(
        """SELECT COALESCE(SUM(
               CASE WHEN c.status='recorded'
                 THEN COALESCE(c.prompt_tokens,0) + COALESCE(c.completion_tokens,0)
                 ELSE c.reserved_tokens END
           ), 0)
           FROM agent_review_calls c
           JOIN agent_reviews a ON a.id=c.agent_review_id
           WHERE a.trigger_mode='auto_shadow'
             AND c.started_at >= date('now')"""
    ).fetchone()
    return int(row[0]) if row and row[0] is not None else 0


def read_shadow_settings_db(db: sqlite3.Connection) -> ShadowSettings:
    """在既有事务中读取全局影子配置；未升级到 v61 时回退默认关闭。"""

    if not _has_shadow_table(db):
        return _default_settings()
    row = db.execute("SELECT * FROM agent_shadow_settings WHERE id=1").fetchone()
    if row is None:
        return _default_settings()
    used = daily_shadow_token_usage(db)
    limit = int(row["daily_shadow_token_limit"])
    return ShadowSettings(
        version=int(row["version"]),
        auto_shadow_enabled=bool(row["auto_shadow_enabled"]),
        shadow_concurrency=int(row["shadow_concurrency"]),
        default_shadow_model_profile_id=row["default_shadow_model_profile_id"],
        evolution_model_profile_id=row["evolution_model_profile_id"],
        judge_model_profile_id=row["judge_model_profile_id"],
        page_lines=int(row["page_lines"]),
        max_reads=int(row["max_reads"]),
        max_output_tokens=int(row["max_output_tokens"]),
        timeout_seconds=int(row["timeout_seconds"]),
        daily_shadow_token_limit=limit,
        daily_evolution_token_limit=int(row["daily_evolution_token_limit"]),
        evolution_schedule_time=str(row["evolution_schedule_time"]),
        auto_publish_enabled=bool(row["auto_publish_enabled"]),
        auto_rollback_enabled=bool(row["auto_rollback_enabled"]),
        updated_at=str(row["updated_at"]),
        today_shadow_tokens=used,
        shadow_budget_exhausted=limit > 0 and used >= limit,
    )


def read_shadow_settings(store: Store) -> ShadowSettings:
    """读取全局影子双跑与自动进化配置。"""

    with store.connection() as db:
        return read_shadow_settings_db(db)


def save_shadow_settings(
    store: Store, body: ShadowSettingsInput, actor: str
) -> ShadowSettings:
    """短事务校验版本和引用模型后更新全局影子配置，并写入能力审计。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        before = read_shadow_settings_db(db)
        if before.version != body.version:
            raise ShadowSettingsConflict("影子配置已更新，请刷新后重试")
        for label, profile_id in (
            ("影子默认模型", body.default_shadow_model_profile_id),
            ("进化模型", body.evolution_model_profile_id),
            ("语义裁判模型", body.judge_model_profile_id),
        ):
            if profile_id is not None and not db.execute(
                "SELECT 1 FROM model_profiles WHERE id=?", (profile_id,)
            ).fetchone():
                raise ValueError(f"{label}档案不存在")
        db.execute(
            """UPDATE agent_shadow_settings SET
               auto_shadow_enabled=?, shadow_concurrency=?,
               default_shadow_model_profile_id=?, evolution_model_profile_id=?,
               judge_model_profile_id=?, page_lines=?, max_reads=?,
               max_output_tokens=?, timeout_seconds=?, daily_shadow_token_limit=?,
               daily_evolution_token_limit=?, evolution_schedule_time=?,
               auto_publish_enabled=?, auto_rollback_enabled=?,
               version=version+1, updated_at=CURRENT_TIMESTAMP
               WHERE id=1 AND version=?""",
            (
                int(body.auto_shadow_enabled),
                body.shadow_concurrency,
                body.default_shadow_model_profile_id,
                body.evolution_model_profile_id,
                body.judge_model_profile_id,
                body.page_lines,
                body.max_reads,
                body.max_output_tokens,
                body.timeout_seconds,
                body.daily_shadow_token_limit,
                body.daily_evolution_token_limit,
                body.evolution_schedule_time,
                int(body.auto_publish_enabled),
                int(body.auto_rollback_enabled),
                body.version,
            ),
        )
        audit(
            db,
            actor,
            "shadow_settings",
            1,
            previous=before.version,
            version=body.version + 1,
            auto_shadow_enabled=body.auto_shadow_enabled,
            shadow_concurrency=body.shadow_concurrency,
            default_shadow_model_profile_id=body.default_shadow_model_profile_id,
            daily_shadow_token_limit=body.daily_shadow_token_limit,
        )
        return read_shadow_settings_db(db)


def is_repository_shadow_excluded(db: sqlite3.Connection, repository_id: int) -> bool:
    """检查单个仓库是否显式排除了全量自动影子双跑。"""

    selected = project_selection(db, repository_id)
    if selected is None:
        return False
    return bool(selected["shadow_excluded"]) if "shadow_excluded" in selected.keys() else False


def resolve_shadow_agent_config(
    db: sqlite3.Connection,
    store: Store,
    settings: Settings,
    repository_id: int,
    *,
    require_auto_enabled: bool = True,
    master_key: str | None = None,
) -> tuple[AgentReviewConfig, int | None] | None:
    """为全量影子评审解析有效模型与有界预算（项目模型覆盖优先于全局影子默认模型）。"""

    shadow = read_shadow_settings_db(db)
    if require_auto_enabled and not shadow.auto_shadow_enabled:
        return None
    if is_repository_shadow_excluded(db, repository_id):
        return None
    repo = db.execute("SELECT enabled FROM repositories WHERE id=?", (repository_id,)).fetchone()
    if repo is None or not repo["enabled"]:
        return None
    selected = project_selection(db, repository_id)
    project_model_id = selected["model_profile_id"] if selected else None
    profile_id = (
        int(project_model_id)
        if project_model_id is not None
        else shadow.default_shadow_model_profile_id
    )
    unlimited_output = shadow.max_output_tokens == 0
    resolved_max_reads = None if shadow.max_reads == 0 else shadow.max_reads
    resolved_timeout = None if shadow.timeout_seconds == 0 else shadow.timeout_seconds
    base_config = AgentReviewConfig(
        "",
        "",
        frozenset({repository_id}),
        "",
        max_reads=resolved_max_reads,
        max_output_tokens=1536 if unlimited_output else shadow.max_output_tokens,
        max_total_tokens=max(256_000, (shadow.max_reads or 64) * 8_000),
        max_source_tokens=max(512_000, (shadow.max_reads or 64) * 16_000),
        timeout_seconds=resolved_timeout,
        page_lines=shadow.page_lines,
        model_source="project",
        managed_pilot=False,
        enforce_token_budget=not unlimited_output,
        read_timeout_seconds=120 if resolved_timeout is None else min(60, resolved_timeout),
    )
    try:
        resolved = resolve_model(
            store,
            base_config,
            repository_id,
            master_key=master_key,
            profile_id=profile_id,
            db=db,
        )
    except ValueError:
        return None
    return resolved, profile_id


def shadow_budget_exceeded(db: sqlite3.Connection) -> bool:
    """判断当日全量影子 Token 消耗是否已触发日熔断上限。"""

    shadow = read_shadow_settings_db(db)
    if shadow.daily_shadow_token_limit <= 0:
        return False
    return shadow.today_shadow_tokens >= shadow.daily_shadow_token_limit


def register_agent_shadow_api(
    app: FastAPI, store: Store, settings: Settings, admin: Any
) -> None:
    """暴露全局影子双跑与自动进化配置接口，复用服务端管理鉴权。"""

    def actor(request: Request) -> str:
        identity = getattr(request.state, "identity", None)
        if isinstance(identity, dict):
            if identity.get("role") != "admin":
                raise HTTPException(403, "只有管理员可以查看和管理影子评审配置")
            return str(identity.get("username") or "共享管理员")
        return "共享管理员"

    @app.get("/api/agent/shadow-settings", dependencies=[admin])
    def get_shadow_settings() -> ShadowSettings:
        """读取全局影子双跑设置、模型分工及当日 Token 用量。"""

        return read_shadow_settings(store)

    @app.put("/api/agent/shadow-settings", dependencies=[admin])
    def put_shadow_settings(body: ShadowSettingsInput, request: Request) -> ShadowSettings:
        """更新全局影子双跑设置，版本冲突返回 409，参数错误返回 422。"""

        try:
            return save_shadow_settings(store, body, actor(request))
        except ShadowSettingsConflict as error:
            raise HTTPException(409, str(error)) from None
        except ValueError as error:
            raise HTTPException(422, str(error)) from None


def shadow_snapshot_metadata(shadow: ShadowSettings) -> str:
    """保留给审计和诊断的精简快照文本，不包含任何密钥。"""

    return json.dumps(
        {
            "auto_shadow_enabled": shadow.auto_shadow_enabled,
            "shadow_concurrency": shadow.shadow_concurrency,
            "page_lines": shadow.page_lines,
            "max_reads": shadow.max_reads,
            "max_output_tokens": shadow.max_output_tokens,
            "timeout_seconds": shadow.timeout_seconds,
            "daily_shadow_token_limit": shadow.daily_shadow_token_limit,
        },
        ensure_ascii=False,
        sort_keys=True,
    )
