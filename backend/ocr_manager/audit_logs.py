"""操作日志语义翻译、客户端 IP 提取与多条件只读查询。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from fastapi import Request

if TYPE_CHECKING:
    from ocr_manager.storage import Store

CATEGORY_LABELS: dict[str, str] = {
    "auth": "登录认证",
    "gate": "门禁操作",
    "feedback": "评审反馈",
    "review": "评审任务",
    "config": "系统配置",
}

OBJECT_TYPE_LABELS: dict[str, str] = {
    "auth": "账号认证",
    "review_job": "评审任务",
    "repository": "项目仓库",
    "merge_event": "合并事件",
    "review_rule": "评审规则",
    "review_finding": "评审发现",
    "review_issue": "历史问题",
    "review_recovery": "补审任务",
    "recovery_delivery": "补审通知",
    "notification_target": "飞书通道",
    "model_profile": "模型配置",
    "connection_check": "连接检查",
    "repository_discovery": "仓库发现",
    "management": "系统管理",
}

# 路由或业务动作到中文操作名的映射，便于管理员直接阅读审计流水。
ACTION_LABELS: dict[str, str] = {
    "POST /api/auth/login": "登录系统",
    "POST /api/auth/logout": "退出登录",
    "PUT /api/auth/mode": "切换鉴权模式",
    "POST /api/auth/users": "新增账号",
    "POST /api/auth/users/{user_id}": "修改账号",
    "PATCH /api/auth/users/{user_id}": "修改账号",
    "DELETE /api/auth/users/{user_id}": "删除账号",
    "PUT /api/auth/ldap": "更新 LDAP 配置",
    "POST /api/auth/ldap/test": "测试 LDAP 连接",
    "gitlab_gate_override": "强制放行门禁",
    "POST /api/jobs/{job_id}/gitlab-gate/override": "强制放行门禁",
    "gitlab_gate_revoke_override": "撤销强制放行",
    "POST /api/jobs/{job_id}/gitlab-gate/revoke-override": "撤销强制放行",
    "POST /api/jobs/{job_id}/gitlab-gate/resync": "重新同步门禁",
    "PUT /api/repositories/{repository_id}/gitlab-gate": "修改仓库门禁配置",
    "PUT /api/jobs/{job_id}/feedback/{comment_index}": "提交评审反馈",
    "DELETE /api/jobs/{job_id}/feedback/{comment_index}": "撤销评审反馈",
    "PUT /api/jobs/{job_id}/finding-feedback/{finding_id}": "提交发现反馈",
    "DELETE /api/jobs/{job_id}/finding-feedback/{finding_id}": "撤销发现反馈",
    "POST /api/review-findings/batch-feedback": "批量提交反馈",
    "GET /api/jobs/{job_id}/report": "下载评审报告",
    "POST /api/jobs/{job_id}/retry": "重新评审任务",
    "POST /api/jobs/batch-retry": "批量重新评审",
    "POST /api/jobs/{job_id}/cancel": "取消评审任务",
    "delete_review_job": "删除评审任务",
    "DELETE /api/jobs/{job_id}": "删除评审任务",
    "POST /api/jobs/{job_id}/notification/retry": "重发飞书通知",
    "POST /api/jobs/{job_id}/recoveries": "发起补审任务",
    "PUT /api/jobs/{job_id}/recovery-budget": "调整补审预算",
    "POST /api/review-recoveries/{recovery_id}/cancel": "取消补审任务",
    "POST /api/recovery-deliveries/{delivery_id}/retry": "重发补审通知",
    "POST /api/jobs/{job_id}/gitlab-publications/prepare": "发布评审到 GitLab",
    "POST /api/gitlab-publications/{publication_id}/retry": "重试发布到 GitLab",
    "POST /api/jobs/{job_id}/agent-comparisons": "发起双评审对比",
    "PUT /api/jobs/{job_id}/agent-comparisons/{comparison_id}/curation": "标记对比精选",
    "POST /api/repositories/{repository_id}/mrs/{mr_iid}/enqueue": "手动入队 MR 评审",
    "POST /api/repositories/{repository_id}/mrs/backfill": "补录 MR 评审",
    "POST /api/events/{event_id}/retry": "重试合并事件",
    "POST /api/events/{event_id}/requeue": "重新入队事件",
    "POST /api/events/batch-requeue": "批量重新入队事件",
    "POST /api/events/{event_id}/ignore": "忽略合并事件",
    "POST /api/events/batch-ignore": "批量忽略事件",
    "POST /api/issues/{issue_id}/disposition": "更新问题处置",
    "PUT /api/issues/{issue_id}/disposition": "更新问题处置",
    "POST /api/repositories": "新增项目仓库",
    "POST /api/repositories/{repository_id}": "修改项目配置",
    "PATCH /api/repositories/{repository_id}": "修改项目配置",
    "DELETE /api/repositories/{repository_id}": "删除项目仓库",
    "GET /api/repositories/{repository_id}/webhook-token": "查看 Webhook Token",
    "POST /api/repositories/{repository_id}/webhook-token/rotate": "轮换 Webhook Token",
    "PUT /api/repositories/{repository_id}/notification-policy": "修改仓库通知策略",
    "DELETE /api/repositories/{repository_id}/feishu-hook": "解绑仓库飞书地址",
    "POST /api/repositories/preflight": "校验仓库接入配置",
    "PUT /api/review-rules/global": "修改全局评审规则",
    "DELETE /api/review-rules/global": "重置全局评审规则",
    "PUT /api/review-rules/repositories/{repository_id}": "修改仓库评审规则",
    "DELETE /api/review-rules/repositories/{repository_id}": "重置仓库评审规则",
    "POST /api/review-rules/global/revisions/{revision_id}/restore": "恢复全局规则版本",
    "POST /api/review-rules/repositories/{repository_id}/revisions/{revision_id}/restore": (
        "恢复仓库规则版本"
    ),
    "POST /api/notification-targets": "新增飞书通道",
    "POST /api/notification-targets/{target_id}": "修改飞书通道",
    "PATCH /api/notification-targets/{target_id}": "修改飞书通道",
    "DELETE /api/notification-targets/{target_id}": "删除飞书通道",
    "POST /api/model-profiles": "新增模型配置",
    "POST /api/model-profiles/{profile_id}": "修改模型配置",
    "PATCH /api/model-profiles/{profile_id}": "修改模型配置",
    "DELETE /api/model-profiles/{profile_id}": "删除模型配置",
    "PUT /api/alerts/config": "修改告警配置",
    "POST /api/alerts/{delivery_id}/retry": "重试告警通知",
    "PUT /api/scheduler/settings": "修改调度配置",
    "PUT /api/agent/shadow-settings": "修改影子评审配置",
}

AUTH_ACTIONS = ("POST /api/auth/login", "POST /api/auth/logout")
REVIEW_OBJECT_TYPES = (
    "review_job",
    "merge_event",
    "review_issue",
    "review_recovery",
    "recovery_delivery",
)
REVIEW_EXTRA_ACTIONS = (
    "delete_review_job",
    "POST /api/repositories/{repository_id}/mrs/{mr_iid}/enqueue",
    "POST /api/repositories/{repository_id}/mrs/backfill",
)


def extract_client_ip(request: Request) -> str:
    """提取操作来源 IP，优先兼容反向代理透传头。"""

    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        first = forwarded.split(",", 1)[0].strip()
        if first:
            return first[:64]
    real_ip = request.headers.get("x-real-ip", "").strip()
    if real_ip:
        return real_ip[:64]
    if request.client and request.client.host:
        return str(request.client.host).strip()[:64]
    return ""


def classify_audit_category(action: str, object_type: str) -> str:
    """按统一口径归类操作日志，与 SQL 筛选条件保持一致。"""

    lowered = action.lower()
    if action in AUTH_ACTIONS:
        return "auth"
    if "gitlab-gate" in lowered or action in {
        "gitlab_gate_override",
        "gitlab_gate_revoke_override",
    }:
        return "gate"
    if "feedback" in lowered:
        return "feedback"
    if object_type in REVIEW_OBJECT_TYPES or action in REVIEW_EXTRA_ACTIONS:
        return "review"
    return "config"


ROLE_LABELS: dict[str, str] = {
    "admin": "管理员",
    "reviewer": "普通研发",
    "reader": "只读",
}


def format_role_label(role: str) -> str:
    """将内部角色键转为可读中文名称，未知值保留原文。"""

    return ROLE_LABELS.get(role, role)


def _localize_summary_roles(summary: str) -> str:
    """将历史摘要中的英文角色键统一替换为中文，提升可读性。"""

    localized = summary
    for key, label in ROLE_LABELS.items():
        localized = localized.replace(f"角色：{key}", f"角色：{label}")
    return localized


def resolve_target_path(action: str, object_type: str, object_id: int | None) -> str | None:
    """生成前端可直达的目标页面路径；已删除任务与登录/登出动作不返回冗余链接。"""

    if action in {"delete_review_job", "DELETE /api/jobs/{job_id}", *AUTH_ACTIONS}:
        return None
    if object_type == "review_job" and object_id is not None:
        return f"/jobs/{object_id}"
    if object_type == "repository":
        return "/repositories"
    if object_type == "merge_event":
        return "/events"
    if object_type == "review_rule":
        return "/review-rules"
    if object_type == "auth":
        return "/settings?tab=users"
    if object_type == "notification_target":
        return "/settings?tab=feishu"
    if object_type == "model_profile":
        return "/settings?tab=models"
    if object_type == "review_finding":
        return "/findings"
    if object_type == "review_issue":
        return "/issues"
    if object_type in {"review_recovery", "recovery_delivery"}:
        return "/jobs"
    return None


def _resolve_object_type_label(action: str, object_type: str, object_id: int | None) -> str:
    """按动作语义精简对象名称；无具体对象的登录或历史泛化管理记录留空，由摘要或占位符呈现。"""

    if action in AUTH_ACTIONS:
        return ""
    if object_type == "auth" and object_id is not None:
        return "账号"
    if object_type == "management" and object_id is None:
        return ""
    return OBJECT_TYPE_LABELS.get(object_type, object_type)


def describe_audit_entry(row: dict[str, Any]) -> dict[str, Any]:
    """补充可读的中文操作名、分类、对象名称与跳转链接，不暴露敏感信息。"""

    action = str(row.get("action") or "")
    object_type = str(row.get("object_type") or "")
    object_id = row.get("object_id")
    category = classify_audit_category(action, object_type)
    return {
        **row,
        "actor_role": str(row.get("actor_role") or ""),
        "client_ip": str(row.get("client_ip") or ""),
        "summary": _localize_summary_roles(str(row.get("summary") or "")),
        "action_label": ACTION_LABELS.get(action, action),
        "category": category,
        "category_label": CATEGORY_LABELS[category],
        "object_type_label": _resolve_object_type_label(action, object_type, object_id),
        "target_path": resolve_target_path(action, object_type, object_id),
    }


def _normalize_boundary(raw: str, *, end_of_day: bool) -> str:
    value = raw.strip().replace("T", " ")
    if not value:
        return ""
    if value.endswith("Z"):
        value = value[:-1]
    if len(value) == 10:
        return f"{value} {'23:59:59' if end_of_day else '00:00:00'}"
    return value[:19]


def _category_sql_clause(category: str) -> str:
    auth_sql = "action IN ('POST /api/auth/login', 'POST /api/auth/logout')"
    gate_sql = (
        "(instr(lower(action), 'gitlab-gate') > 0 "
        "OR action IN ('gitlab_gate_override', 'gitlab_gate_revoke_override'))"
    )
    feedback_sql = "instr(lower(action), 'feedback') > 0"
    review_core = (
        "(object_type IN ('review_job','merge_event','review_issue',"
        "'review_recovery','recovery_delivery') "
        "OR action IN ('delete_review_job',"
        "'POST /api/repositories/{repository_id}/mrs/{mr_iid}/enqueue',"
        "'POST /api/repositories/{repository_id}/mrs/backfill'))"
    )
    if category == "auth":
        return auth_sql
    if category == "gate":
        return f"(NOT ({auth_sql}) AND {gate_sql})"
    if category == "feedback":
        return f"(NOT ({auth_sql}) AND NOT ({gate_sql}) AND {feedback_sql})"
    if category == "review":
        return (
            f"(NOT ({auth_sql}) AND NOT ({gate_sql}) AND NOT ({feedback_sql}) AND {review_core})"
        )
    if category == "config":
        return (
            f"(NOT ({auth_sql}) AND NOT ({gate_sql}) AND NOT ({feedback_sql}) "
            f"AND NOT ({review_core}))"
        )
    return ""


def query_audit_logs(
    store: Store,
    *,
    page: int,
    page_size: int,
    q: str = "",
    actor: str = "",
    category: str = "",
    outcome: str = "",
    since: str = "",
    until: str = "",
) -> dict[str, Any]:
    """多条件只读检索操作日志，分页、总数与可选操作人列表共享快照。"""

    clauses: list[str] = []
    args: list[Any] = []

    keyword = q.strip().lower()
    if keyword:
        matched_actions = [
            action for action, label in ACTION_LABELS.items() if keyword in label.lower()
        ]
        keyword_parts = [
            "instr(lower(action), ?) > 0",
            "instr(lower(COALESCE(actor_name, '')), ?) > 0",
            "instr(lower(object_type), ?) > 0",
            "CAST(object_id AS TEXT) = ?",
            "instr(lower(COALESCE(summary, '')), ?) > 0",
            "instr(lower(COALESCE(client_ip, '')), ?) > 0",
        ]
        args.extend([keyword] * 6)
        if matched_actions:
            placeholders = ",".join("?" for _ in matched_actions)
            keyword_parts.append(f"action IN ({placeholders})")
            args.extend(matched_actions)
        clauses.append(f"({' OR '.join(keyword_parts)})")

    actor_clean = actor.strip()
    if actor_clean:
        clauses.append("lower(COALESCE(actor_name, '')) = lower(?)")
        args.append(actor_clean)

    category_clean = category.strip().lower()
    if category_clean in CATEGORY_LABELS:
        cat_sql = _category_sql_clause(category_clean)
        if cat_sql:
            clauses.append(cat_sql)

    outcome_clean = outcome.strip().lower()
    if outcome_clean == "success":
        clauses.append("outcome = 'success'")
    elif outcome_clean == "failed":
        clauses.append("outcome <> 'success'")
    elif outcome_clean:
        clauses.append("lower(outcome) = ?")
        args.append(outcome_clean)

    since_bound = _normalize_boundary(since, end_of_day=False)
    if since_bound:
        clauses.append("created_at >= ?")
        args.append(since_bound)

    until_bound = _normalize_boundary(until, end_of_day=True)
    if until_bound:
        clauses.append("created_at <= ?")
        args.append(until_bound)

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with store.connection() as db:
        db.execute("BEGIN")
        total = db.execute(f"SELECT COUNT(*) FROM audit_log {where}", tuple(args)).fetchone()[0]
        rows = db.execute(
            f"SELECT * FROM audit_log {where} ORDER BY id DESC LIMIT ? OFFSET ?",
            (*args, page_size, (page - 1) * page_size),
        ).fetchall()
        actor_rows = db.execute(
            """SELECT actor_name FROM audit_log
            WHERE actor_name IS NOT NULL AND trim(actor_name) <> ''
            GROUP BY actor_name
            ORDER BY lower(actor_name) ASC, actor_name ASC LIMIT 200"""
        ).fetchall()
    return {
        "items": [describe_audit_entry(dict(row)) for row in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "actors": [str(row["actor_name"]) for row in actor_rows],
    }
