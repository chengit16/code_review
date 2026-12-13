"""MR 合并门禁异步同步 Worker 与管理接口；HTTP 端绝不直接调用 GitLab。"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any

import httpx
from cryptography.fernet import InvalidToken
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ocr_manager.config import Settings
from ocr_manager.gitlab import GitLabClient
from ocr_manager.gitlab_gate import (
    BLOCKING_DECISIONS,
    DEFAULT_BLOCK_SEVERITIES,
    GATE_STATUS_NAME,
    Severity,
    evaluate_gate_decision,
    normalize_block_severities,
    parse_block_severities,
    read_gate_setting,
    read_gate_state,
    reconcile_gate_after_feedback,
    render_summary_markdown,
)
from ocr_manager.secrets import SecretBox

if TYPE_CHECKING:
    from ocr_manager.storage import Store


def _detail_url(settings: Settings, job_id: int) -> str | None:
    base = settings.management_base_url.rstrip("/")
    if base.startswith(("http://", "https://")):
        return f"{base}/jobs/{job_id}"
    return None


def next_gate_sync(store: Store) -> dict[str, Any] | None:
    """原子领取一条待同步到 GitLab Commit Status 的门禁记录。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            """SELECT g.*, j.target_branch, j.superseded AS job_superseded
            FROM gitlab_gate_states g
            JOIN review_jobs j ON j.id=g.job_id
            JOIN repositories r ON r.id=g.repository_id
            WHERE g.sync_status='pending'
              AND g.next_sync_at<=CURRENT_TIMESTAMP
              AND g.synced_revision<g.desired_revision
              AND g.decision<>'superseded'
              AND j.superseded=0
              AND r.enabled=1
            ORDER BY g.updated_at, g.job_id LIMIT 1"""
        ).fetchone()
        if row:
            db.execute(
                """UPDATE gitlab_gate_states
                SET sync_status='sending', sync_attempts=sync_attempts+1,
                    updated_at=CURRENT_TIMESTAMP
                WHERE job_id=?""",
                (row["job_id"],),
            )
            return {
                **dict(row),
                "id": int(row["job_id"]),
                "sync_attempts": int(row["sync_attempts"]) + 1,
            }
        return None


def _finish_gate_sync(
    store: Store,
    job_id: int,
    claimed_revision: int,
    status: str,
    *,
    synced_state: str | None = None,
    pipeline_id: int | None = None,
    error: str | None = None,
    retryable: bool = False,
) -> None:
    """按 Revision 单调性写回 Commit Status 同步结果；期间有新目标态时立即续发。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        if status == "synced":
            db.execute(
                """UPDATE gitlab_gate_states
                SET synced_revision=CASE WHEN synced_revision<? THEN ? ELSE synced_revision END,
                    synced_state=?,
                    pipeline_id=COALESCE(?, pipeline_id),
                    sync_error=NULL,
                    synced_at=CURRENT_TIMESTAMP,
                    sync_status=CASE WHEN desired_revision>? AND decision<>'superseded'
                        THEN 'pending' ELSE 'synced' END,
                    sync_attempts=CASE WHEN desired_revision>? THEN 0 ELSE sync_attempts END,
                    next_sync_at=CURRENT_TIMESTAMP,
                    updated_at=CURRENT_TIMESTAMP
                WHERE job_id=?""",
                (claimed_revision, claimed_revision, synced_state, pipeline_id,
                 claimed_revision, claimed_revision, job_id),
            )
            return
        db.execute(
            """UPDATE gitlab_gate_states
            SET sync_status=CASE
                    WHEN decision='superseded' THEN 'skipped'
                    WHEN desired_revision>? THEN 'pending'
                    WHEN ?='failed' AND ?=1 AND sync_attempts<5 THEN 'pending'
                    ELSE ? END,
                sync_error=?,
                sync_attempts=CASE WHEN desired_revision>? THEN 0 ELSE sync_attempts END,
                next_sync_at=CASE WHEN desired_revision>? THEN CURRENT_TIMESTAMP
                    ELSE datetime(
                        'now', printf('+%d seconds', min(300, sync_attempts*sync_attempts*10))
                    )
                END,
                updated_at=CURRENT_TIMESTAMP
            WHERE job_id=?""",
            (claimed_revision, status, 1 if retryable else 0, status, error,
             claimed_revision, claimed_revision, job_id),
        )


def sync_one_gate(store: Store, settings: Settings, item: dict[str, Any]) -> None:
    """核对 MR 当前版本与 head_pipeline 后向 GitLab 回写 Commit Status。"""

    job_id = int(item["job_id"])
    claimed_revision = int(item["desired_revision"])
    try:
        # 1. 加载项目凭据并核对 GitLab 当前 MR 身份、分支与提交 SHA。
        repository = store.get_repository(int(item["repository_id"]))
        if not repository:
            _finish_gate_sync(store, job_id, claimed_revision, "skipped", error="项目已删除")
            return
        token = (
            SecretBox(settings.master_key).decrypt(repository["gitlab_token_ciphertext"])
            if repository["gitlab_token_ciphertext"]
            else settings.gitlab_api_token
        )
        gitlab = GitLabClient(repository["gitlab_url"], token)
        mr = gitlab.get_merge_request(int(repository["project_id"]), int(item["mr_iid"]))
        if (
            mr.get("target_project_id") != repository["project_id"]
            or mr.get("target_branch") != item["target_branch"]
        ):
            _finish_gate_sync(
                store, job_id, claimed_revision, "skipped", error="MR 目标项目或分支已变化"
            )
            return
        if mr.get("state") == "merged":
            _finish_gate_sync(
                store, job_id, claimed_revision, "skipped", error="MR 已合并，停止同步门禁"
            )
            return
        if mr.get("state") != "opened" or mr.get("sha") != item["head_sha"]:
            _finish_gate_sync(
                store, job_id, claimed_revision, "skipped", error="MR 状态或提交版本已变化"
            )
            return

        # 2. 优先绑定 MR 当前生效的 head_pipeline，避免与项目 .gitlab-ci.yml 冲突。
        # 已确定 pipeline_id 时不再同时传 source_branch 作为 ref：
        # merge_request_event 流水线的 ref 为 refs/merge-requests/<iid>/head，
        # 同时传源分支名会导致 GitLab 按 sha + ref + pipeline_id 交集查询返回 404。
        head_pipeline = mr.get("head_pipeline")
        pipeline_id: int | None = None
        if (
            isinstance(head_pipeline, dict)
            and head_pipeline.get("sha") == item["head_sha"]
            and isinstance(head_pipeline.get("id"), int)
            and head_pipeline.get("project_id") in (None, repository["project_id"])
        ):
            pipeline_id = int(head_pipeline["id"])
        source_branch = mr.get("source_branch")
        ref = (
            None
            if pipeline_id is not None
            else (source_branch if isinstance(source_branch, str) and source_branch else None)
        )

        # 3. 写入外部流水线状态并记录已确认的流水线 ID。
        response = gitlab.set_commit_status(
            int(repository["project_id"]),
            str(item["head_sha"]),
            state=str(item["desired_state"]),
            name=GATE_STATUS_NAME,
            description=str(item["desired_description"]),
            target_url=_detail_url(settings, job_id),
            ref=ref,
            pipeline_id=pipeline_id,
        )
        returned_pid = response.get("pipeline_id")
        final_pid = int(returned_pid) if isinstance(returned_pid, int) else pipeline_id
        _finish_gate_sync(
            store,
            job_id,
            claimed_revision,
            "synced",
            synced_state=str(item["desired_state"]),
            pipeline_id=final_pid,
        )
    except httpx.HTTPStatusError as error:
        code = error.response.status_code
        detail = (
            "GitLab HTTP 403：项目令牌缺少写 Commit Status 权限"
            "（需 api scope 且角色为 Developer 及以上）"
            if code == 403
            else f"GitLab HTTP {code}"
        )
        _finish_gate_sync(
            store,
            job_id,
            claimed_revision,
            "failed",
            error=detail,
            retryable=code == 429 or code >= 500,
        )
    except httpx.RequestError:
        _finish_gate_sync(
            store, job_id, claimed_revision, "failed", error="GitLab 网络连接失败", retryable=True
        )
    except (InvalidToken, RuntimeError, ValueError, TypeError, KeyError):
        _finish_gate_sync(
            store, job_id, claimed_revision, "failed", error="GitLab 门禁凭据或响应无效"
        )


def next_gate_summary(store: Store) -> dict[str, Any] | None:
    """原子领取一条待写入或原地更新的 MR 顶层汇总评论任务。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            """SELECT g.*, j.target_branch, j.result_json
            FROM gitlab_gate_states g
            JOIN review_jobs j ON j.id=g.job_id
            JOIN repositories r ON r.id=g.repository_id
            WHERE g.summary_sync_status='pending'
              AND g.summary_next_sync_at<=CURRENT_TIMESTAMP
              AND g.summary_enabled=1
              AND g.summary_synced_revision<g.summary_desired_revision
              AND g.decision<>'superseded'
              AND j.superseded=0
              AND r.enabled=1
            ORDER BY g.updated_at, g.job_id LIMIT 1"""
        ).fetchone()
        if row:
            db.execute(
                """UPDATE gitlab_gate_states
                SET summary_sync_status='sending', summary_attempts=summary_attempts+1,
                    updated_at=CURRENT_TIMESTAMP
                WHERE job_id=?""",
                (row["job_id"],),
            )
            return {
                **dict(row),
                "id": int(row["job_id"]),
                "summary_attempts": int(row["summary_attempts"]) + 1,
            }
        return None


def _finish_gate_summary(
    store: Store,
    job_id: int,
    claimed_revision: int,
    status: str,
    *,
    note_id: int | None = None,
    error: str | None = None,
    retryable: bool = False,
) -> None:
    """独立写回汇总评论同步状态，失败不干扰 Commit Status 门禁。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        if status == "synced":
            db.execute(
                """UPDATE gitlab_gate_states
                SET summary_synced_revision=CASE WHEN summary_synced_revision<? THEN ?
                        ELSE summary_synced_revision END,
                    summary_note_id=COALESCE(?, summary_note_id),
                    summary_error=NULL,
                    summary_synced_at=CURRENT_TIMESTAMP,
                    summary_sync_status=CASE
                        WHEN summary_desired_revision>?
                             AND decision<>'superseded'
                             AND summary_enabled=1
                        THEN 'pending' ELSE 'synced' END,
                    summary_attempts=CASE WHEN summary_desired_revision>?
                        THEN 0 ELSE summary_attempts END,
                    summary_next_sync_at=CURRENT_TIMESTAMP,
                    updated_at=CURRENT_TIMESTAMP
                WHERE job_id=?""",
                (claimed_revision, claimed_revision, note_id,
                 claimed_revision, claimed_revision, job_id),
            )
            return
        db.execute(
            """UPDATE gitlab_gate_states
            SET summary_sync_status=CASE
                    WHEN decision='superseded' OR summary_enabled=0 THEN 'skipped'
                    WHEN summary_desired_revision>? THEN 'pending'
                    WHEN ?='failed' AND ?=1 AND summary_attempts<5 THEN 'pending'
                    ELSE ? END,
                summary_error=?,
                summary_attempts=CASE WHEN summary_desired_revision>?
                    THEN 0 ELSE summary_attempts END,
                summary_next_sync_at=CASE WHEN summary_desired_revision>? THEN CURRENT_TIMESTAMP
                    ELSE datetime('now', printf('+%d seconds',
                        min(300, summary_attempts*summary_attempts*10)))
                END,
                updated_at=CURRENT_TIMESTAMP
            WHERE job_id=?""",
            (claimed_revision, status, 1 if retryable else 0, status, error,
             claimed_revision, claimed_revision, job_id),
        )


def sync_one_gate_summary(store: Store, settings: Settings, item: dict[str, Any]) -> None:
    """向 MR 原地更新单条汇总评论，按隐藏标记保证每个 MR 只保留一条。"""

    job_id = int(item["job_id"])
    claimed_revision = int(item["summary_desired_revision"])
    try:
        repository = store.get_repository(int(item["repository_id"]))
        if not repository:
            _finish_gate_summary(store, job_id, claimed_revision, "skipped", error="项目已删除")
            return
        token = (
            SecretBox(settings.master_key).decrypt(repository["gitlab_token_ciphertext"])
            if repository["gitlab_token_ciphertext"]
            else settings.gitlab_api_token
        )
        gitlab = GitLabClient(repository["gitlab_url"], token)
        mr = gitlab.get_merge_request(int(repository["project_id"]), int(item["mr_iid"]))
        if (
            mr.get("state") not in {"opened", "merged"}
            or mr.get("target_project_id") != repository["project_id"]
            or mr.get("target_branch") != item["target_branch"]
            or (mr.get("state") == "opened" and mr.get("sha") != item["head_sha"])
        ):
            _finish_gate_summary(
                store, job_id, claimed_revision, "skipped", error="MR 状态或提交版本已变化"
            )
            return
        parsed = json.loads(item["result_json"] or "{}") if item.get("result_json") else {}
        findings = parsed.get("comments", []) if isinstance(parsed, dict) else []
        body = render_summary_markdown(
            item,
            findings if isinstance(findings, list) else [],
            _detail_url(settings, job_id),
        )
        marker = f"<!-- open-code-review:mr-summary:{item['repository_id']}:{item['mr_iid']} -->"
        raw_note = item.get("summary_note_id")
        existing_note = int(raw_note) if raw_note is not None else None
        note_id = gitlab.upsert_mr_note(
            int(repository["project_id"]),
            int(item["mr_iid"]),
            body,
            marker,
            existing_note_id=existing_note,
        )
        _finish_gate_summary(store, job_id, claimed_revision, "synced", note_id=note_id)
    except httpx.HTTPStatusError as error:
        code = error.response.status_code
        _finish_gate_summary(
            store, job_id, claimed_revision, "failed", error=f"GitLab HTTP {code}",
            retryable=code == 429 or code >= 500,
        )
    except httpx.RequestError:
        _finish_gate_summary(
            store, job_id, claimed_revision, "failed", error="GitLab 网络连接失败", retryable=True
        )
    except (InvalidToken, RuntimeError, ValueError, TypeError, KeyError):
        _finish_gate_summary(
            store, job_id, claimed_revision, "failed", error="GitLab 汇总评论配置或响应无效"
        )


def override_gate(
    store: Store,
    job_id: int,
    *,
    actor_id: int | None,
    actor_name: str,
    reason: str,
    correlation_id: str,
    actor_role: str = "",
    client_ip: str = "",
) -> dict[str, Any]:
    """管理员填写原因后强制放行当前 MR 提交，仅绑定该 head_sha 并写审计日志。"""

    clean_reason = reason.strip()
    if not 2 <= len(clean_reason) <= 500:
        raise HTTPException(422, "放行原因须填写 2 至 500 个字符")
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        job = db.execute("SELECT * FROM review_jobs WHERE id=?", (job_id,)).fetchone()
        if job is None:
            raise HTTPException(404, "任务不存在")
        if job["source"] != "premerge" or job["superseded"]:
            raise HTTPException(409, "仅当前有效的合并前 MR 任务支持管理员放行")
        gate = db.execute("SELECT * FROM gitlab_gate_states WHERE job_id=?", (job_id,)).fetchone()
        if gate is None:
            raise HTTPException(409, "当前任务未开启 MR 合并门禁")
        if gate["decision"] not in BLOCKING_DECISIONS:
            raise HTTPException(409, "当前门禁状态不需要强制放行")
        description = f"已由管理员 {actor_name} 放行：{clean_reason}"[:240]
        db.execute(
            """UPDATE gitlab_gate_states
            SET decision='overridden',
                desired_state='success',
                desired_description=?,
                desired_revision=desired_revision + 1,
                sync_status='pending',
                sync_attempts=0,
                next_sync_at=CURRENT_TIMESTAMP,
                sync_error=NULL,
                summary_desired_revision=CASE WHEN summary_enabled=1
                    THEN summary_desired_revision + 1 ELSE summary_desired_revision END,
                summary_sync_status=CASE WHEN summary_enabled=1 THEN 'pending' ELSE 'skipped' END,
                summary_attempts=0,
                summary_next_sync_at=CURRENT_TIMESTAMP,
                summary_error=NULL,
                override_by=?,
                override_reason=?,
                override_at=CURRENT_TIMESTAMP,
                updated_at=CURRENT_TIMESTAMP
            WHERE job_id=?""",
            (description, actor_name, clean_reason, job_id),
        )
        db.execute(
            """INSERT INTO audit_log
            (action, object_type, object_id, outcome, actor_id, actor_name, correlation_id,
             actor_role, client_ip, summary)
            VALUES ('gitlab_gate_override', 'review_job', ?, 'success', ?, ?, ?, ?, ?, ?)""",
            (
                job_id,
                actor_id,
                actor_name,
                correlation_id,
                actor_role[:32],
                client_ip[:64],
                f"强制放行任务 #{job_id}（原因：{clean_reason}）"[:300],
            ),
        )
        result = read_gate_state(db, job_id)
    assert result is not None
    return result


def revoke_gate_override(
    store: Store,
    job_id: int,
    *,
    actor_id: int | None,
    actor_name: str,
    correlation_id: str,
    actor_role: str = "",
    client_ip: str = "",
) -> dict[str, Any]:
    """撤销当前提交的管理员放行并恢复原阻断门禁状态，写入审计日志。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        job = db.execute("SELECT * FROM review_jobs WHERE id=?", (job_id,)).fetchone()
        if job is None:
            raise HTTPException(404, "任务不存在")
        if job["source"] != "premerge" or job["superseded"]:
            raise HTTPException(409, "仅当前有效的合并前 MR 任务支持撤销放行")
        gate = db.execute("SELECT * FROM gitlab_gate_states WHERE job_id=?", (job_id,)).fetchone()
        if gate is None or gate["decision"] != "overridden":
            raise HTTPException(409, "当前任务不处于管理员放行状态")
        parsed = json.loads(job["result_json"] or "{}") if job["result_json"] else {}
        findings = parsed.get("comments", []) if isinstance(parsed, dict) else []
        evaluation = evaluate_gate_decision(
            str(job["status"]),
            findings if isinstance(findings, list) else [],
            parse_block_severities(gate["block_severities"]),
            job["error"],
        )
        db.execute(
            """UPDATE gitlab_gate_states
            SET decision=?,
                base_decision=?,
                desired_state=?,
                desired_description=?,
                desired_revision=desired_revision + 1,
                sync_status='pending',
                sync_attempts=0,
                next_sync_at=CURRENT_TIMESTAMP,
                sync_error=NULL,
                summary_desired_revision=CASE WHEN summary_enabled=1
                    THEN summary_desired_revision + 1 ELSE summary_desired_revision END,
                summary_sync_status=CASE WHEN summary_enabled=1 THEN 'pending' ELSE 'skipped' END,
                summary_attempts=0,
                summary_next_sync_at=CURRENT_TIMESTAMP,
                summary_error=NULL,
                override_by=NULL,
                override_reason=NULL,
                override_at=NULL,
                updated_at=CURRENT_TIMESTAMP
            WHERE job_id=?""",
            (evaluation.decision, evaluation.decision, evaluation.desired_state,
             evaluation.description, job_id),
        )
        db.execute(
            """INSERT INTO audit_log
            (action, object_type, object_id, outcome, actor_id, actor_name, correlation_id,
             actor_role, client_ip, summary)
            VALUES ('gitlab_gate_revoke_override', 'review_job', ?, 'success', ?, ?, ?, ?, ?, ?)""",
            (
                job_id,
                actor_id,
                actor_name,
                correlation_id,
                actor_role[:32],
                client_ip[:64],
                f"撤销任务 #{job_id} 的管理员强制放行",
            ),
        )
        result = read_gate_state(db, job_id)
    assert result is not None
    return result


def resync_gate(store: Store, job_id: int) -> dict[str, Any]:
    """手动重新排队同步当前 MR 版本的门禁状态与汇总评论。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        job = db.execute(
            "SELECT id, source, superseded FROM review_jobs WHERE id=?",
            (job_id,),
        ).fetchone()
        if job is None:
            raise HTTPException(404, "任务不存在")
        if job["source"] != "premerge" or job["superseded"]:
            raise HTTPException(409, "仅当前有效的合并前 MR 任务支持重新同步门禁")
        gate = db.execute("SELECT * FROM gitlab_gate_states WHERE job_id=?", (job_id,)).fetchone()
        if gate is None:
            raise HTTPException(409, "当前任务暂无门禁记录")
        # 重新同步前先按最新有效反馈复核一次门禁决策，避免旧阻断态被重复推送。
        reconcile_gate_after_feedback(db, job_id)
        db.execute(
            """UPDATE gitlab_gate_states
            SET desired_revision=CASE WHEN desired_revision<=synced_revision
                    THEN synced_revision + 1 ELSE desired_revision END,
                sync_status='pending',
                sync_attempts=0,
                next_sync_at=CURRENT_TIMESTAMP,
                sync_error=NULL,
                summary_desired_revision=CASE
                    WHEN summary_enabled=1 AND summary_desired_revision>0
                         AND summary_desired_revision<=summary_synced_revision
                    THEN summary_synced_revision + 1
                    ELSE summary_desired_revision END,
                summary_sync_status=CASE
                    WHEN summary_enabled=1 AND summary_desired_revision>0 THEN 'pending'
                    ELSE summary_sync_status END,
                summary_attempts=0,
                summary_next_sync_at=CURRENT_TIMESTAMP,
                summary_error=NULL,
                updated_at=CURRENT_TIMESTAMP
            WHERE job_id=?""",
            (job_id,),
        )
        result = read_gate_state(db, job_id)
    assert result is not None
    return result


class GateSettingPayload(BaseModel):
    """项目级 MR 合并门禁设置；严格禁止未知字段。"""

    model_config = ConfigDict(extra="forbid")
    enabled: bool
    block_severities: list[Severity] = Field(default_factory=lambda: list(DEFAULT_BLOCK_SEVERITIES))
    summary_comment_enabled: bool = True
    helpful_release_enabled: bool = False
    reviewer_release_enabled: bool = True


class GateOverridePayload(BaseModel):
    """管理员强制放行请求；必须提供清晰原因以便审计追溯。"""

    model_config = ConfigDict(extra="forbid")
    reason: str = Field(min_length=2, max_length=500)


def register_gitlab_gate(app: FastAPI, store: Store, admin: Any) -> None:
    """注册 MR 合并门禁配置与管理员放行/重同步接口。"""

    @app.get("/api/repositories/{repository_id}/gitlab-gate", dependencies=[admin])
    def get_gate_setting(repository_id: int) -> dict[str, Any]:
        """读取项目 MR 合并门禁配置。"""

        if store.get_repository(repository_id) is None:
            raise HTTPException(404, "项目不存在")
        with store.connection() as db:
            return read_gate_setting(db, repository_id)

    @app.put("/api/repositories/{repository_id}/gitlab-gate", dependencies=[admin])
    def save_gate_setting(repository_id: int, payload: GateSettingPayload) -> dict[str, Any]:
        """保存项目 MR 合并门禁配置；后续任务生效，不篡改历史结果。"""

        try:
            levels = normalize_block_severities(payload.block_severities)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM repositories WHERE id=?", (repository_id,)).fetchone():
                raise HTTPException(404, "项目不存在")
            db.execute(
                """INSERT INTO gitlab_gate_settings
                (repository_id, enabled, block_severities, summary_comment_enabled,
                 helpful_release_enabled, reviewer_release_enabled, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(repository_id) DO UPDATE SET
                    enabled=excluded.enabled,
                    block_severities=excluded.block_severities,
                    summary_comment_enabled=excluded.summary_comment_enabled,
                    helpful_release_enabled=excluded.helpful_release_enabled,
                    reviewer_release_enabled=excluded.reviewer_release_enabled,
                    updated_at=CURRENT_TIMESTAMP""",
                (
                    repository_id,
                    1 if payload.enabled else 0,
                    json.dumps(levels),
                    1 if payload.summary_comment_enabled else 0,
                    1 if payload.helpful_release_enabled else 0,
                    1 if payload.reviewer_release_enabled else 0,
                ),
            )
            return read_gate_setting(db, repository_id)

    @app.post("/api/jobs/{job_id}/gitlab-gate/override", dependencies=[admin])
    def post_override(
        job_id: int, payload: GateOverridePayload, request: Request
    ) -> dict[str, Any]:
        """管理员填写原因强制放行当前 MR 提交；仅对该提交 SHA 生效。"""

        from ocr_manager.audit_logs import extract_client_ip

        identity = (
            getattr(request.state, "identity", None)
            or getattr(request.state, "auth", None)
            or {}
        )
        raw_id = identity.get("id", identity.get("user_id")) if isinstance(identity, dict) else None
        actor_name = (
            str(identity.get("username") or "管理员") if isinstance(identity, dict) else "管理员"
        )
        actor_role = str(identity.get("role") or "") if isinstance(identity, dict) else ""
        result = override_gate(
            store,
            job_id,
            actor_id=int(raw_id) if isinstance(raw_id, int) else None,
            actor_name=actor_name,
            reason=payload.reason,
            correlation_id=getattr(request.state, "request_id", ""),
            actor_role=actor_role,
            client_ip=extract_client_ip(request),
        )
        request.state.audit_recorded = True
        return result

    @app.post("/api/jobs/{job_id}/gitlab-gate/revoke-override", dependencies=[admin])
    def post_revoke_override(job_id: int, request: Request) -> dict[str, Any]:
        """撤销管理员强制放行并恢复阻断门禁。"""

        from ocr_manager.audit_logs import extract_client_ip

        identity = (
            getattr(request.state, "identity", None)
            or getattr(request.state, "auth", None)
            or {}
        )
        raw_id = identity.get("id", identity.get("user_id")) if isinstance(identity, dict) else None
        actor_name = (
            str(identity.get("username") or "管理员") if isinstance(identity, dict) else "管理员"
        )
        actor_role = str(identity.get("role") or "") if isinstance(identity, dict) else ""
        result = revoke_gate_override(
            store,
            job_id,
            actor_id=int(raw_id) if isinstance(raw_id, int) else None,
            actor_name=actor_name,
            correlation_id=getattr(request.state, "request_id", ""),
            actor_role=actor_role,
            client_ip=extract_client_ip(request),
        )
        request.state.audit_recorded = True
        return result

    @app.post("/api/jobs/{job_id}/gitlab-gate/resync", dependencies=[admin])
    def post_resync(job_id: int, request: Request) -> dict[str, Any]:
        """重新排队同步当前 MR 版本的 Commit Status 与汇总评论。"""

        result = resync_gate(store, job_id)
        request.state.audit_summary = f"重新同步任务 #{job_id} 门禁状态"
        return result
