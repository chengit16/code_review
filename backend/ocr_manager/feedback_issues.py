"""优化反馈议题仓储、截图附件安全存储、状态流转与通知预留口子。"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import uuid
from pathlib import Path
from typing import Any, Literal

from ocr_manager.config import Settings, validate_service_url
from ocr_manager.secrets import SecretBox
from ocr_manager.storage import Store

LOGGER = logging.getLogger(__name__)

FeedbackPriority = Literal["P0", "P1", "P2", "P3"]
FeedbackKind = Literal["bug", "optimization", "feature"]
FeedbackModule = Literal["评审任务", "评审发现", "飞书通知", "项目配置", "其他"]
FeedbackTargetScope = Literal["platform", "repository"]
FeedbackStatus = Literal[
    "pending_review",
    "analyzing",
    "developing",
    "verifying",
    "resolved",
    "rejected",
]

PRIORITIES: tuple[FeedbackPriority, ...] = ("P0", "P1", "P2", "P3")
KINDS: tuple[FeedbackKind, ...] = ("bug", "optimization", "feature")
MODULES: tuple[FeedbackModule, ...] = ("评审任务", "评审发现", "飞书通知", "项目配置", "其他")
TARGET_SCOPES: tuple[FeedbackTargetScope, ...] = ("platform", "repository")
STATUSES: tuple[FeedbackStatus, ...] = (
    "pending_review",
    "analyzing",
    "developing",
    "verifying",
    "resolved",
    "rejected",
)

MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
MAX_ATTACHMENTS_PER_ISSUE = 5
SAFE_BRANCH_PATTERN = re.compile(r"^[A-Za-z0-9._/-]{1,128}$")

# 通过魔数核验真实图片格式，禁止信任客户端传入的 Content-Type 或后缀。
IMAGE_SIGNATURES: tuple[tuple[str, str], ...] = (
    ("image/png", ".png"),
    ("image/jpeg", ".jpg"),
    ("image/webp", ".webp"),
    ("image/gif", ".gif"),
)


class FeedbackError(ValueError):
    """优化反馈业务校验或状态流转错误；携带稳定 HTTP 状态码供接口映射。"""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


def detect_image_type(data: bytes) -> tuple[str, str] | None:
    """校验二进制魔数，返回 (mime_type, ext)；非允许图片格式返回 None。"""

    if len(data) < 12:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ("image/png", ".png")
    if data.startswith(b"\xff\xd8\xff"):
        return ("image/jpeg", ".jpg")
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ("image/webp", ".webp")
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ("image/gif", ".gif")
    return None


def attachments_root(settings: Settings) -> Path:
    """多 Worker 优先写入共享工件目录，单机环境回退到数据目录。"""

    base = settings.shared_artifact_dir or settings.data_dir
    root = (base / "feedback_attachments").resolve()
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    return root


def _sanitize_filename(name: str, fallback_ext: str) -> str:
    cleaned = Path(name or "").name.strip()
    cleaned = re.sub(r"[\x00-\x1f/\\]+", "_", cleaned)
    if not cleaned:
        return f"screenshot{fallback_ext}"
    return cleaned[:120]


def _parse_json_field(raw: Any) -> Any:
    if raw is None or isinstance(raw, (dict, list)):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return None
    return None


def _clip_summary(text: str, limit: int = 80) -> str:
    compact = " ".join(text.split()).strip()
    if len(compact) <= limit:
        return compact
    return compact[: limit - 1] + "…"


def dispatch_feedback_notification(
    store: Store,
    *,
    event_type: str,
    issue_id: int,
    summary: str,
) -> None:
    """飞书通知预留口子：默认关闭，后续开启时按配置异步投递，不阻塞主事务。"""

    try:
        with store.connection() as db:
            row = db.execute(
                "SELECT feishu_notify_enabled FROM feedback_automation_config WHERE id=1"
            ).fetchone()
        if not row or not bool(row["feishu_notify_enabled"]):
            return
        LOGGER.info(
            "优化反馈通知口子已触发（预留未接入卡片发送）：event=%s issue=%s summary=%s",
            event_type,
            issue_id,
            _clip_summary(summary, 60),
        )
    except Exception:
        LOGGER.debug("读取优化反馈通知开关失败，跳过预留通知", exc_info=True)


def save_attachment(
    store: Store,
    settings: Settings,
    *,
    uploader_name: str,
    original_name: str,
    content: bytes,
) -> dict[str, Any]:
    """校验并持久化单张截图，返回附件元数据供提交表单绑定。"""

    if not content:
        raise FeedbackError("上传图片不能为空")
    if len(content) > MAX_ATTACHMENT_BYTES:
        raise FeedbackError("单张图片大小不能超过 5MB", status_code=413)
    detected = detect_image_type(content)
    if detected is None:
        raise FeedbackError("仅支持 PNG、JPG、WebP 或 GIF 图片格式", status_code=415)
    mime_type, ext = detected
    storage_key = f"{uuid.uuid4().hex}{ext}"
    root = attachments_root(settings)
    target = (root / storage_key).resolve()
    if target.parent != root:
        raise FeedbackError("非法附件存储路径")
    target.write_bytes(content)
    digest = hashlib.sha256(content).hexdigest()
    safe_name = _sanitize_filename(original_name, ext)
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        cursor = db.execute(
            """INSERT INTO feedback_attachments
               (issue_id, uploader_name, storage_key, original_name, mime_type, size_bytes, sha256)
               VALUES (NULL, ?, ?, ?, ?, ?, ?)""",
            (uploader_name, storage_key, safe_name, mime_type, len(content), digest),
        )
        attachment_id = int(cursor.lastrowid or 0)
        row = db.execute(
            "SELECT * FROM feedback_attachments WHERE id=?",
            (attachment_id,),
        ).fetchone()
    assert row is not None
    return _public_attachment(dict(row))


def load_attachment_file(
    store: Store,
    settings: Settings,
    attachment_id: int,
) -> tuple[dict[str, Any], bytes]:
    """鉴权读取附件二进制，严格校验路径仍在附件根目录内。"""

    with store.connection() as db:
        row = db.execute(
            "SELECT * FROM feedback_attachments WHERE id=?",
            (attachment_id,),
        ).fetchone()
    if row is None:
        raise FeedbackError("附件不存在", status_code=404)
    record = dict(row)
    root = attachments_root(settings)
    target = (root / str(record["storage_key"])).resolve()
    if target.parent != root or not target.is_file():
        raise FeedbackError("附件文件不存在或已清理", status_code=404)
    return record, target.read_bytes()


def _public_attachment(row: dict[str, Any]) -> dict[str, Any]:
    att_id = int(row["id"])
    return {
        "id": att_id,
        "issue_id": int(row["issue_id"]) if row.get("issue_id") is not None else None,
        "original_name": str(row["original_name"]),
        "mime_type": str(row["mime_type"]),
        "size_bytes": int(row["size_bytes"]),
        "url": f"/api/feedback/attachments/{att_id}",
        "created_at": str(row["created_at"]),
    }


def _public_event(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "issue_id": int(row["issue_id"]),
        "actor_kind": str(row["actor_kind"]),
        "actor_name": str(row["actor_name"]),
        "event_type": str(row["event_type"]),
        "from_status": row.get("from_status"),
        "to_status": row.get("to_status"),
        "content": str(row["content"]),
        "ref_label": row.get("ref_label"),
        "ref_url": row.get("ref_url"),
        "created_at": str(row["created_at"]),
    }


def _public_run(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if row is None:
        return None
    applied_files = _parse_json_field(row.get("applied_files_json"))
    return {
        "id": int(row["id"]),
        "issue_id": int(row["issue_id"]),
        "status": str(row["status"]),
        "analysis_stage": str(row["analysis_stage"]),
        "issue_stage": str(row["issue_stage"]),
        "branch_stage": str(row["branch_stage"]),
        "draft_code_stage": str(row["draft_code_stage"]),
        "mr_stage": str(row["mr_stage"]),
        "worker_id": row.get("worker_id"),
        "model_profile_id": (
            int(row["model_profile_id"]) if row.get("model_profile_id") is not None else None
        ),
        "commit_sha": row.get("commit_sha"),
        "applied_files": applied_files if isinstance(applied_files, list) else [],
        "error_message": row.get("error_message"),
        "triggered_by": str(row["triggered_by"]),
        "created_at": str(row["created_at"]),
        "started_at": row.get("started_at"),
        "finished_at": row.get("finished_at"),
        "updated_at": str(row["updated_at"]),
    }


def _public_issue(
    row: dict[str, Any],
    *,
    attachment_count: int = 0,
    latest_run: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "target_scope": str(row.get("target_scope") or "platform"),
        "repository_id": (
            int(row["repository_id"]) if row.get("repository_id") is not None else None
        ),
        "repository_name": row.get("repository_name"),
        "priority": str(row["priority"]),
        "kind": str(row["kind"]),
        "module": str(row["module"]),
        "title": str(row["title"]),
        "description": str(row["description"]),
        "status": str(row["status"]),
        "progress_summary": str(row["progress_summary"]),
        "reporter_id": int(row["reporter_id"]) if row.get("reporter_id") is not None else None,
        "reporter_name": str(row["reporter_name"]),
        "reviewer_name": row.get("reviewer_name"),
        "review_note": row.get("review_note"),
        "analysis_result": _parse_json_field(row.get("analysis_result")),
        "gitlab_issue_iid": (
            int(row["gitlab_issue_iid"]) if row.get("gitlab_issue_iid") is not None else None
        ),
        "gitlab_issue_url": row.get("gitlab_issue_url"),
        "gitlab_branch_name": row.get("gitlab_branch_name"),
        "gitlab_branch_url": row.get("gitlab_branch_url"),
        "gitlab_mr_iid": (
            int(row["gitlab_mr_iid"]) if row.get("gitlab_mr_iid") is not None else None
        ),
        "gitlab_mr_url": row.get("gitlab_mr_url"),
        "revision": int(row["revision"]),
        "attachment_count": attachment_count,
        "latest_run": _public_run(latest_run),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
        "resolved_at": row.get("resolved_at"),
    }


def list_feedback_targets(store: Store) -> list[dict[str, Any]]:
    """返回可关联优化反馈的已接入项目最小清单；当业务项目开关关闭时返回空列表。"""

    with store.connection() as db:
        cfg = db.execute(
            "SELECT repository_enabled FROM feedback_automation_config WHERE id=1"
        ).fetchone()
        if cfg is not None and not bool(cfg["repository_enabled"]):
            return []
        rows = db.execute(
            "SELECT id, name, target_branch FROM repositories ORDER BY name ASC, id ASC"
        ).fetchall()
    return [
        {
            "id": int(row["id"]),
            "name": str(row["name"]),
            "target_branch": str(row["target_branch"] or ""),
        }
        for row in rows
    ]


def _automation_ready_for_target(cfg: Any, target_scope: str) -> bool:
    if cfg is None:
        return target_scope == "platform"
    if target_scope == "platform":
        return bool(cfg["platform_enabled"]) or bool(cfg["enabled"])
    return bool(cfg["repository_enabled"])


def create_feedback_issue(
    store: Store,
    *,
    priority: str,
    kind: str,
    module: str,
    title: str,
    description: str,
    attachment_ids: list[int],
    reporter_id: int | None,
    reporter_name: str,
    target_scope: str = "platform",
    repository_id: int | None = None,
) -> dict[str, Any]:
    """创建优化反馈议题并绑定已上传截图；支持平台本身或已接入业务项目。"""

    if target_scope not in TARGET_SCOPES:
        raise FeedbackError("目标项目范围无效")
    if priority not in PRIORITIES:
        raise FeedbackError("优先级必须是 P0、P1、P2 或 P3")
    if kind not in KINDS:
        raise FeedbackError("反馈类型无效")
    if module not in MODULES:
        raise FeedbackError("所属模块无效")
    clean_title = title.strip()
    clean_desc = description.strip()
    if not clean_title or len(clean_title) > 200:
        raise FeedbackError("标题须为 1 至 200 个字符")
    if not clean_desc or len(clean_desc) > 10_000:
        raise FeedbackError("详细描述须为 1 至 10000 个字符")
    unique_att_ids = list(dict.fromkeys(attachment_ids))
    if len(unique_att_ids) > MAX_ATTACHMENTS_PER_ISSUE:
        raise FeedbackError(f"单个议题最多附带 {MAX_ATTACHMENTS_PER_ISSUE} 张截图")

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        resolved_repo_id: int | None = None
        resolved_repo_name: str | None = None
        if target_scope == "repository":
            cfg_row = db.execute(
                "SELECT repository_enabled FROM feedback_automation_config WHERE id=1"
            ).fetchone()
            if cfg_row is not None and not bool(cfg_row["repository_enabled"]):
                raise FeedbackError("当前未开启业务项目优化反馈，请提交至平台本身", status_code=409)
            if repository_id is None:
                raise FeedbackError("选择业务项目时必须指定具体项目")
            repo_row = db.execute(
                "SELECT id, name FROM repositories WHERE id=?",
                (repository_id,),
            ).fetchone()
            if repo_row is None:
                raise FeedbackError("所选业务项目不存在")
            resolved_repo_id = int(repo_row["id"])
            resolved_repo_name = str(repo_row["name"])

        # 1. 校验附件归属且未被其他议题占用，防止越权挂载他人截图。
        if unique_att_ids:
            placeholders = ",".join("?" for _ in unique_att_ids)
            rows = db.execute(
                f"""SELECT id, issue_id, uploader_name FROM feedback_attachments
                    WHERE id IN ({placeholders})""",
                tuple(unique_att_ids),
            ).fetchall()
            if len(rows) != len(unique_att_ids):
                raise FeedbackError("部分截图附件不存在，请重新上传")
            for att in rows:
                if att["issue_id"] is not None:
                    raise FeedbackError("截图附件已绑定至其他议题", status_code=409)
                if str(att["uploader_name"]) != reporter_name:
                    raise FeedbackError("无权绑定他人上传的截图附件", status_code=403)

        # 2. 创建议题记录与首条提交时间线。
        cursor = db.execute(
            """INSERT INTO feedback_issues
               (target_scope, repository_id, repository_name,
                priority, kind, module, title, description, status, progress_summary,
                reporter_id, reporter_name)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', '等待管理员审核', ?, ?)""",
            (
                target_scope,
                resolved_repo_id,
                resolved_repo_name,
                priority,
                kind,
                module,
                clean_title,
                clean_desc,
                reporter_id,
                reporter_name,
            ),
        )
        issue_id = int(cursor.lastrowid or 0)
        if unique_att_ids:
            placeholders = ",".join("?" for _ in unique_att_ids)
            db.execute(
                f"UPDATE feedback_attachments SET issue_id=? WHERE id IN ({placeholders})",
                (issue_id, *unique_att_ids),
            )
        submit_note = (
            f"提交议题并附带 {len(unique_att_ids)} 张截图" if unique_att_ids else "提交议题"
        )
        db.execute(
            """INSERT INTO feedback_events
               (issue_id, actor_kind, actor_name, event_type, to_status, content)
               VALUES (?, 'user', ?, 'submitted', 'pending_review', ?)""",
            (issue_id, reporter_name, submit_note),
        )

    dispatch_feedback_notification(
        store, event_type="submitted", issue_id=issue_id, summary=clean_title
    )
    return get_feedback_detail(store, issue_id)


def list_feedback_issues(
    store: Store,
    *,
    status: str | None = None,
    priority: str | None = None,
    kind: str | None = None,
    module: str | None = None,
    target_scope: str | None = None,
    repository_id: int | None = None,
    keyword: str | None = None,
    mine_username: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> dict[str, Any]:
    """查询优化反馈列表与状态计数；所有登录角色均可查看全部议题。"""

    page = max(1, page)
    page_size = max(1, min(100, page_size))
    clauses: list[str] = []
    params: list[Any] = []
    if target_scope and target_scope in TARGET_SCOPES:
        clauses.append("target_scope=?")
        params.append(target_scope)
    if repository_id is not None:
        clauses.append("repository_id=?")
        params.append(repository_id)
    if priority and priority in PRIORITIES:
        clauses.append("priority=?")
        params.append(priority)
    if kind and kind in KINDS:
        clauses.append("kind=?")
        params.append(kind)
    if module and module in MODULES:
        clauses.append("module=?")
        params.append(module)
    if mine_username:
        clauses.append("reporter_name=?")
        params.append(mine_username)
    if keyword and keyword.strip():
        needle = f"%{keyword.strip().lower()}%"
        clauses.append(
            "(lower(title) LIKE ? OR lower(description) LIKE ? OR CAST(id AS TEXT)=?)"
        )
        params.extend([needle, needle, keyword.strip().lstrip("#")])

    base_where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    list_clauses = list(clauses)
    list_params = list(params)
    if status and status != "all" and status in STATUSES:
        list_clauses.append("status=?")
        list_params.append(status)
    list_where = f"WHERE {' AND '.join(list_clauses)}" if list_clauses else ""

    with store.connection() as db:
        status_counts: dict[str, int] = {key: 0 for key in STATUSES}
        for row in db.execute(
            f"SELECT status, COUNT(*) AS cnt FROM feedback_issues {base_where} GROUP BY status",
            tuple(params),
        ).fetchall():
            status_counts[str(row["status"])] = int(row["cnt"])
        status_counts["all"] = sum(status_counts.values())

        total_row = db.execute(
            f"SELECT COUNT(*) AS cnt FROM feedback_issues {list_where}",
            tuple(list_params),
        ).fetchone()
        total = int(total_row["cnt"]) if total_row else 0
        offset = (page - 1) * page_size
        rows = db.execute(
            f"""SELECT * FROM feedback_issues {list_where}
                ORDER BY
                  CASE status
                    WHEN 'pending_review' THEN 0
                    WHEN 'analyzing' THEN 1
                    WHEN 'developing' THEN 2
                    WHEN 'verifying' THEN 3
                    WHEN 'resolved' THEN 4
                    ELSE 5
                  END,
                  CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 ELSE 3 END,
                  id DESC
                LIMIT ? OFFSET ?""",
            (*list_params, page_size, offset),
        ).fetchall()

        issue_ids = [int(r["id"]) for r in rows]
        att_counts: dict[int, int] = {}
        latest_runs: dict[int, dict[str, Any]] = {}
        if issue_ids:
            placeholders = ",".join("?" for _ in issue_ids)
            for att_row in db.execute(
                f"""SELECT issue_id, COUNT(*) AS cnt FROM feedback_attachments
                    WHERE issue_id IN ({placeholders}) GROUP BY issue_id""",
                tuple(issue_ids),
            ).fetchall():
                att_counts[int(att_row["issue_id"])] = int(att_row["cnt"])
            for run_row in db.execute(
                f"""SELECT r.* FROM feedback_automation_runs r
                    JOIN (
                      SELECT issue_id, MAX(id) AS max_id
                      FROM feedback_automation_runs
                      WHERE issue_id IN ({placeholders})
                      GROUP BY issue_id
                    ) latest ON latest.max_id = r.id""",
                tuple(issue_ids),
            ).fetchall():
                latest_runs[int(run_row["issue_id"])] = dict(run_row)

    items = [
        _public_issue(
            dict(row),
            attachment_count=att_counts.get(int(row["id"]), 0),
            latest_run=latest_runs.get(int(row["id"])),
        )
        for row in rows
    ]
    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "status_counts": status_counts,
    }


def get_feedback_detail(store: Store, issue_id: int) -> dict[str, Any]:
    """读取单条议题详情、附件清单、进展时间线及最近自动化执行状态。"""

    with store.connection() as db:
        row = db.execute("SELECT * FROM feedback_issues WHERE id=?", (issue_id,)).fetchone()
        if row is None:
            raise FeedbackError("议题不存在", status_code=404)
        attachments = db.execute(
            "SELECT * FROM feedback_attachments WHERE issue_id=? ORDER BY id ASC",
            (issue_id,),
        ).fetchall()
        events = db.execute(
            "SELECT * FROM feedback_events WHERE issue_id=? ORDER BY id DESC",
            (issue_id,),
        ).fetchall()
        run_row = db.execute(
            "SELECT * FROM feedback_automation_runs WHERE issue_id=? ORDER BY id DESC LIMIT 1",
            (issue_id,),
        ).fetchone()

    detail = _public_issue(
        dict(row),
        attachment_count=len(attachments),
        latest_run=dict(run_row) if run_row else None,
    )
    detail["attachments"] = [_public_attachment(dict(a)) for a in attachments]
    detail["events"] = [_public_event(dict(e)) for e in events]
    return detail


def add_feedback_comment(
    store: Store,
    *,
    issue_id: int,
    actor_name: str,
    actor_role: str,
    content: str,
) -> dict[str, Any]:
    """追加讨论或补充说明；管理员与所有登录用户均可补充，记入时间线。"""

    clean = content.strip()
    if not clean or len(clean) > 4000:
        raise FeedbackError("补充内容须为 1 至 4000 个字符")
    actor_kind = "admin" if actor_role == "admin" else "user"
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT id, status FROM feedback_issues WHERE id=?", (issue_id,)
        ).fetchone()
        if row is None:
            raise FeedbackError("议题不存在", status_code=404)
        db.execute(
            """INSERT INTO feedback_events
               (issue_id, actor_kind, actor_name, event_type, content)
               VALUES (?, ?, ?, 'comment', ?)""",
            (issue_id, actor_kind, actor_name, clean),
        )
        db.execute(
            "UPDATE feedback_issues SET updated_at=CURRENT_TIMESTAMP WHERE id=?",
            (issue_id,),
        )
    return get_feedback_detail(store, issue_id)


def review_feedback_issue(
    store: Store,
    *,
    issue_id: int,
    decision: Literal["approve", "reject"],
    reviewer_name: str,
    note: str = "",
    priority: str | None = None,
    expected_revision: int | None = None,
) -> dict[str, Any]:
    """管理员审核议题：通过则进入 analyzing 并自动入队方案 B 自动化任务；驳回须填原因。"""

    clean_note = note.strip()
    if decision == "reject" and not clean_note:
        raise FeedbackError("驳回议题时必须填写原因说明")
    if priority is not None and priority not in PRIORITIES:
        raise FeedbackError("优先级必须是 P0、P1、P2 或 P3")

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM feedback_issues WHERE id=?", (issue_id,)).fetchone()
        if row is None:
            raise FeedbackError("议题不存在", status_code=404)
        if expected_revision is not None and int(row["revision"]) != expected_revision:
            raise FeedbackError("议题已被他人更新，请刷新后重试", status_code=409)
        if str(row["status"]) != "pending_review":
            raise FeedbackError("仅「待审核」状态的议题可执行审核操作", status_code=409)

        next_priority = priority or str(row["priority"])
        if decision == "reject":
            summary = _clip_summary(f"已驳回：{clean_note}")
            db.execute(
                """UPDATE feedback_issues
                   SET status='rejected', priority=?, reviewer_name=?, review_note=?,
                       progress_summary=?, revision=revision+1, updated_at=CURRENT_TIMESTAMP
                   WHERE id=?""",
                (next_priority, reviewer_name, clean_note, summary, issue_id),
            )
            db.execute(
                """INSERT INTO feedback_events
                   (issue_id, actor_kind, actor_name, event_type, from_status, to_status, content)
                   VALUES (?, 'admin', ?, 'rejected', 'pending_review', 'rejected', ?)""",
                (issue_id, reviewer_name, clean_note),
            )
            event_type = "rejected"
        else:
            cfg = db.execute(
                """SELECT enabled, platform_enabled, repository_enabled, model_profile_id
                   FROM feedback_automation_config WHERE id=1"""
            ).fetchone()
            target_scope = str(row["target_scope"] or "platform")
            automation_enabled = _automation_ready_for_target(cfg, target_scope)
            summary = (
                "审核通过，已入队等待 AI Worker 执行根因分析"
                if automation_enabled
                else "审核通过，进入需求与根因分析（自动联动未启用）"
            )
            approve_note = clean_note or (
                f"定级 {next_priority}，审核通过并派发后台 AI 自动化分析与研发分支联动。"
                if automation_enabled
                else f"定级 {next_priority}，审核通过进入分析阶段。"
            )
            db.execute(
                """UPDATE feedback_issues
                   SET status='analyzing', priority=?, reviewer_name=?, review_note=?,
                       progress_summary=?, revision=revision+1, updated_at=CURRENT_TIMESTAMP
                   WHERE id=?""",
                (next_priority, reviewer_name, clean_note or None, summary, issue_id),
            )
            db.execute(
                """INSERT INTO feedback_events
                   (issue_id, actor_kind, actor_name, event_type, from_status, to_status, content)
                   VALUES (?, 'admin', ?, 'approved', 'pending_review', 'analyzing', ?)""",
                (issue_id, reviewer_name, approve_note),
            )
            # 只要开启自动联动就立即入队，由独立 Worker 异步执行 AI 分析/建 Issue/建分支。
            if automation_enabled:
                db.execute(
                    """INSERT INTO feedback_automation_runs
                       (issue_id, status, model_profile_id, triggered_by)
                       VALUES (?, 'queued', ?, ?)""",
                    (issue_id, cfg["model_profile_id"] if cfg else None, reviewer_name),
                )
            event_type = "approved"

    dispatch_feedback_notification(
        store, event_type=event_type, issue_id=issue_id, summary=summary
    )
    return get_feedback_detail(store, issue_id)


def update_feedback_progress(
    store: Store,
    *,
    issue_id: int,
    actor_name: str,
    target_status: str | None = None,
    note: str = "",
    priority: str | None = None,
    ref_label: str | None = None,
    ref_url: str | None = None,
    expected_revision: int | None = None,
) -> dict[str, Any]:
    """管理员推进/回退阶段（analyzing/developing/verifying/resolved）或补充进度动态。"""

    clean_note = note.strip()
    if target_status is not None and target_status not in (
        "analyzing",
        "developing",
        "verifying",
        "resolved",
    ):
        raise FeedbackError("目标状态仅支持分析中、开发中、待验证或已上线")
    if priority is not None and priority not in PRIORITIES:
        raise FeedbackError("优先级必须是 P0、P1、P2 或 P3")
    if target_status is None and not clean_note and priority is None:
        raise FeedbackError("请至少填写进度说明或变更状态/优先级")

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM feedback_issues WHERE id=?", (issue_id,)).fetchone()
        if row is None:
            raise FeedbackError("议题不存在", status_code=404)
        if expected_revision is not None and int(row["revision"]) != expected_revision:
            raise FeedbackError("议题已被他人更新，请刷新后重试", status_code=409)
        current_status = str(row["status"])
        if current_status in ("pending_review", "rejected"):
            raise FeedbackError("请先完成审核后再更新研发进度", status_code=409)

        next_status = target_status or current_status
        next_priority = priority or str(row["priority"])
        default_notes = {
            "analyzing": "调整为分析中。",
            "developing": "进入开发实现阶段。",
            "verifying": "开发已完成，进入待验证阶段。",
            "resolved": "验证通过，已正式上线解决。",
        }
        event_text = clean_note or default_notes.get(next_status, "更新进度")
        summary = _clip_summary(event_text)
        resolved_sql = (
            ", resolved_at=CURRENT_TIMESTAMP"
            if next_status == "resolved"
            else (", resolved_at=NULL" if current_status == "resolved" else "")
        )
        db.execute(
            f"""UPDATE feedback_issues
                SET status=?, priority=?, progress_summary=?, revision=revision+1,
                    updated_at=CURRENT_TIMESTAMP{resolved_sql}
                WHERE id=?""",
            (next_status, next_priority, summary, issue_id),
        )
        db.execute(
            """INSERT INTO feedback_events
               (issue_id, actor_kind, actor_name, event_type, from_status, to_status,
                content, ref_label, ref_url)
               VALUES (?, 'admin', ?, ?, ?, ?, ?, ?, ?)""",
            (
                issue_id,
                actor_name,
                "stage_changed" if target_status and target_status != current_status else "comment",
                current_status if target_status else None,
                next_status if target_status else None,
                event_text,
                (ref_label or "").strip()[:120] or None,
                (ref_url or "").strip()[:500] or None,
            ),
        )

    dispatch_feedback_notification(
        store, event_type="stage_changed", issue_id=issue_id, summary=summary
    )
    return get_feedback_detail(store, issue_id)


def enqueue_feedback_automation(
    store: Store,
    *,
    issue_id: int,
    triggered_by: str,
) -> dict[str, Any]:
    """管理员手动触发或重试 AI 自动化流水线；同一议题同时仅允许一个在途任务。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM feedback_issues WHERE id=?", (issue_id,)).fetchone()
        if row is None:
            raise FeedbackError("议题不存在", status_code=404)
        if str(row["status"]) in ("pending_review", "rejected"):
            raise FeedbackError("仅审核通过的议题可触发 AI 自动化", status_code=409)
        cfg = db.execute("SELECT * FROM feedback_automation_config WHERE id=1").fetchone()
        target_scope = str(row["target_scope"] or "platform")
        if not _automation_ready_for_target(cfg, target_scope):
            raise FeedbackError(
                "请先在「系统设置 → 优化反馈联动」中启用对应目标的 AI 自动化开关",
                status_code=409,
            )
        active = db.execute(
            """SELECT id FROM feedback_automation_runs
               WHERE issue_id=? AND status IN ('queued', 'running') LIMIT 1""",
            (issue_id,),
        ).fetchone()
        if active is not None:
            raise FeedbackError("当前议题已有正在排队或执行中的 AI 自动化任务", status_code=409)

        db.execute(
            """INSERT INTO feedback_automation_runs
               (issue_id, status, model_profile_id, triggered_by)
               VALUES (?, 'queued', ?, ?)""",
            (issue_id, cfg["model_profile_id"], triggered_by),
        )
        db.execute(
            """UPDATE feedback_issues
               SET progress_summary='已重新入队等待 AI Worker 执行',
                   revision=revision+1, updated_at=CURRENT_TIMESTAMP
               WHERE id=?""",
            (issue_id,),
        )
        db.execute(
            """INSERT INTO feedback_events
               (issue_id, actor_kind, actor_name, event_type, content)
               VALUES (?, 'admin', ?, 'automation_started',
                       '手动触发/重试方案 B AI 自动化流水线')""",
            (issue_id, triggered_by),
        )
    return get_feedback_detail(store, issue_id)


def get_feedback_config(store: Store) -> dict[str, Any]:
    """读取优化反馈自动化联动配置；绝不回显 GitLab 或飞书密钥明文。"""

    with store.connection() as db:
        row = db.execute("SELECT * FROM feedback_automation_config WHERE id=1").fetchone()
    if row is None:
        return {
            "platform_enabled": True,
            "local_repo_path": "",
            "local_base_branch": "master",
            "local_auto_push": False,
            "repository_enabled": True,
            "enabled": False,
            "gitlab_url": "",
            "gitlab_project_id": None,
            "base_branch": "main",
            "has_gitlab_token": False,
            "model_profile_id": None,
            "auto_draft_code": True,
            "auto_create_mr": True,
            "feishu_notify_enabled": False,
            "has_feishu_webhook": False,
            "version": 1,
            "updated_at": "",
        }
    return {
        "platform_enabled": bool(row["platform_enabled"]),
        "local_repo_path": str(row["local_repo_path"] or ""),
        "local_base_branch": str(row["local_base_branch"] or "master"),
        "local_auto_push": bool(row["local_auto_push"]),
        "repository_enabled": bool(row["repository_enabled"]),
        "enabled": bool(row["enabled"]),
        "gitlab_url": str(row["gitlab_url"] or ""),
        "gitlab_project_id": (
            int(row["gitlab_project_id"]) if row["gitlab_project_id"] is not None else None
        ),
        "base_branch": str(row["base_branch"] or "main"),
        "has_gitlab_token": bool(row["gitlab_token_ciphertext"]),
        "model_profile_id": (
            int(row["model_profile_id"]) if row["model_profile_id"] is not None else None
        ),
        "auto_draft_code": bool(row["auto_draft_code"]),
        "auto_create_mr": bool(row["auto_create_mr"]),
        "feishu_notify_enabled": bool(row["feishu_notify_enabled"]),
        "has_feishu_webhook": bool(row["feishu_webhook_ciphertext"]),
        "version": int(row["version"]),
        "updated_at": str(row["updated_at"]),
    }


def update_feedback_config(
    store: Store,
    settings: Settings,
    *,
    platform_enabled: bool = True,
    local_repo_path: str = "",
    local_base_branch: str = "master",
    local_auto_push: bool = False,
    repository_enabled: bool = True,
    enabled: bool = False,
    gitlab_url: str = "",
    gitlab_project_id: int | None = None,
    base_branch: str = "main",
    gitlab_token: str | None = None,
    clear_gitlab_token: bool = False,
    model_profile_id: int | None = None,
    auto_draft_code: bool = True,
    auto_create_mr: bool = True,
    expected_version: int | None = None,
) -> dict[str, Any]:
    """保存本平台本地仓库与业务项目 GitLab 双模式联动配置；Token 单向加密存储。"""

    clean_local_path = local_repo_path.strip()
    clean_local_branch = local_base_branch.strip() or "master"
    clean_url = gitlab_url.strip().rstrip("/")
    clean_branch = base_branch.strip() or "main"
    if not SAFE_BRANCH_PATTERN.fullmatch(clean_local_branch):
        raise FeedbackError("本地仓库基线分支名称格式无效")
    if not SAFE_BRANCH_PATTERN.fullmatch(clean_branch):
        raise FeedbackError("GitLab 基线分支名称格式无效")
    if clean_url:
        try:
            clean_url = validate_service_url(clean_url, "GitLab 地址", allow_insecure_http=True)
        except RuntimeError as exc:
            raise FeedbackError(str(exc)) from None

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        current = db.execute("SELECT * FROM feedback_automation_config WHERE id=1").fetchone()
        if current is None:
            db.execute("INSERT INTO feedback_automation_config(id) VALUES (1)")
            current = db.execute("SELECT * FROM feedback_automation_config WHERE id=1").fetchone()
        assert current is not None
        if expected_version is not None and int(current["version"]) != expected_version:
            raise FeedbackError("配置已被他人修改，请刷新后重试", status_code=409)

        if model_profile_id is not None:
            exists = db.execute(
                "SELECT id FROM model_profiles WHERE id=?",
                (model_profile_id,),
            ).fetchone()
            if exists is None:
                raise FeedbackError("所选模型配置不存在")

        ciphertext = str(current["gitlab_token_ciphertext"] or "")
        if clear_gitlab_token:
            ciphertext = ""
        elif gitlab_token is not None and gitlab_token.strip():
            ciphertext = SecretBox(settings.master_key).encrypt(gitlab_token.strip())

        if enabled:
            if not clean_url or not gitlab_project_id:
                raise FeedbackError("启用本平台远程 GitLab 模式前请填写 GitLab 地址与项目 ID")
            if not ciphertext:
                raise FeedbackError("启用本平台远程 GitLab 模式前请配置可写 GitLab Token")

        db.execute(
            """UPDATE feedback_automation_config
               SET platform_enabled=?, local_repo_path=?, local_base_branch=?, local_auto_push=?,
                   repository_enabled=?, enabled=?, gitlab_url=?, gitlab_project_id=?,
                   base_branch=?, gitlab_token_ciphertext=?, model_profile_id=?,
                   auto_draft_code=?, auto_create_mr=?,
                   version=version+1, updated_at=CURRENT_TIMESTAMP
               WHERE id=1""",
            (
                int(platform_enabled),
                clean_local_path,
                clean_local_branch,
                int(local_auto_push),
                int(repository_enabled),
                int(enabled),
                clean_url,
                gitlab_project_id,
                clean_branch,
                ciphertext,
                model_profile_id,
                int(auto_draft_code),
                int(auto_create_mr),
            ),
        )
    return get_feedback_config(store)
