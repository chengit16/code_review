"""方案 B（档位 2）优化反馈 AI 自动化引擎：根因分析、建 GitLab Issue、提开发分支与代码草稿 MR。"""

from __future__ import annotations

import base64
import json
import logging
import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

import httpx
from pydantic import BaseModel, ConfigDict, Field

from ocr_manager.agent_review_profile import API_ROOTS
from ocr_manager.config import Settings
from ocr_manager.feedback_issues import (
    FeedbackError,
    dispatch_feedback_notification,
    load_attachment_file,
)
from ocr_manager.postgres_store import PostgresStore
from ocr_manager.secrets import SecretBox
from ocr_manager.storage import Store

LOGGER = logging.getLogger(__name__)

MAX_TREE_PATHS = 240
MAX_CONTEXT_FILES = 4
MAX_FILE_BYTES = 32 * 1024
MAX_EDIT_FILES = 4
MAX_IMAGES_FOR_LLM = 3

IGNORED_PATH_PREFIXES = (
    ".git/",
    "node_modules/",
    "dist/",
    "build/",
    ".venv/",
    "__pycache__/",
    "output/",
)
FORBIDDEN_WRITE_SUFFIXES = (
    ".lock",
    ".env",
    ".pem",
    ".key",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".gif",
    ".pdf",
    ".docx",
)

MODULE_HINTS: dict[str, tuple[str, ...]] = {
    "评审任务": ("jobs", "worker", "tasks", "scheduler", "premerge"),
    "评审发现": ("finding", "issue", "review_findings", "review_issues"),
    "飞书通知": ("feishu", "notification", "delivery", "alerts"),
    "项目配置": ("repositor", "branch", "onboarding", "settings", "limit"),
    "其他": ("api", "app", "overview"),
}

KIND_LABELS: dict[str, str] = {
    "bug": "功能缺陷",
    "optimization": "体验优化",
    "feature": "新需求",
}


class AnalysisPlan(BaseModel):
    """阶段 1 结构化根因与改造方案输出。"""

    model_config = ConfigDict(extra="ignore")
    root_cause: str = Field(min_length=1, max_length=3000)
    affected_files: list[str] = Field(default_factory=list, max_length=10)
    solution_steps: list[str] = Field(default_factory=list, max_length=12)
    test_points: list[str] = Field(default_factory=list, max_length=10)
    branch_slug: str = Field(default="auto-draft", max_length=48)


class FileEditPatch(BaseModel):
    """档位 2 单处精确代码替换补丁；old_text 须在目标文件中唯一命中。"""

    model_config = ConfigDict(extra="ignore")
    path: str = Field(min_length=1, max_length=240)
    old_text: str = Field(min_length=1, max_length=16_000)
    new_text: str = Field(max_length=16_000)


class NewFileDraft(BaseModel):
    """档位 2 新增代码或文档草稿。"""

    model_config = ConfigDict(extra="ignore")
    path: str = Field(min_length=1, max_length=240)
    content: str = Field(min_length=1, max_length=24_000)


class DraftCodePatch(BaseModel):
    """阶段 4 档位 2 代码草稿结构化输出。"""

    model_config = ConfigDict(extra="ignore")
    summary: str = Field(default="", max_length=1000)
    edits: list[FileEditPatch] = Field(default_factory=list, max_length=12)
    new_files: list[NewFileDraft] = Field(default_factory=list, max_length=4)


@dataclass(frozen=True)
class FeedbackModelEndpoint:
    """优化反馈 AI 自动化解析后的模型连接参数；密钥仅存于内存。"""

    model: str
    endpoint: str
    api_key: str
    profile_id: int | None = None


def _is_safe_repo_path(path: str) -> bool:
    """严格拦截绝对路径、目录穿越、隐藏配置与二进制文件写入。"""

    normalized = path.strip().lstrip("./")
    if not normalized or normalized.startswith("/") or ".." in normalized.split("/"):
        return False
    lower = normalized.lower()
    if any(lower.startswith(prefix) for prefix in IGNORED_PATH_PREFIXES):
        return False
    if lower.startswith(".env") or "/.env" in lower:
        return False
    if any(lower.endswith(suffix) for suffix in FORBIDDEN_WRITE_SUFFIXES):
        return False
    return bool(re.fullmatch(r"[A-Za-z0-9._/-]{1,240}", normalized))


def _sanitize_branch_slug(slug: str) -> str:
    cleaned = re.sub(r"[^a-z0-9-]+", "-", slug.lower()).strip("-")
    cleaned = re.sub(r"-{2,}", "-", cleaned)
    return (cleaned or "auto-draft")[:36]


def _extract_json_text(raw: str) -> str:
    text = raw.strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if fenced:
        return fenced.group(1)
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        return text[start : end + 1]
    return text


def _pick_candidate_paths(
    tree_paths: list[str], *, module: str, title: str, description: str
) -> list[str]:
    """按模块映射与标题英文/路径关键词从仓库目录树挑选最相关源码文件。"""

    hints = list(MODULE_HINTS.get(module, ()))
    tokens = re.findall(r"[A-Za-z_][A-Za-z0-9_.-]{2,32}", f"{title} {description}")
    lower_tokens = [tok.lower() for tok in tokens]
    scored: list[tuple[int, str]] = []
    for path in tree_paths:
        if not _is_safe_repo_path(path):
            continue
        lower = path.lower()
        if not lower.endswith((".py", ".ts", ".tsx", ".sql", ".css")):
            continue
        score = 0
        for hint in hints:
            if hint in lower:
                score += 3
        for tok in lower_tokens:
            if tok in lower:
                score += 5
        if score > 0:
            scored.append((score, path))
    scored.sort(key=lambda item: (-item[0], len(item[1]), item[1]))
    return [path for _, path in scored[:MAX_CONTEXT_FILES]]


class FeedbackGitLabClient:
    """专用于本仓库优化反馈联动的 GitLab 可写客户端；与评审只读 Token 严格隔离。"""

    def __init__(self, base_url: str, token: str, timeout: float = 25.0) -> None:
        if not base_url or not token:
            raise FeedbackError("缺少本仓库 GitLab 地址或可写 Token 配置")
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout = timeout

    def _headers(self) -> dict[str, str]:
        return {"PRIVATE-TOKEN": self.token}

    def check_access(self, project_id: int, base_branch: str) -> dict[str, Any]:
        """校验项目存在、基线分支存在以及 Token 是否有效。"""

        base = f"{self.base_url}/api/v4/projects/{project_id}"
        branch_q = quote(base_branch, safe="")
        with httpx.Client(timeout=self.timeout, headers=self._headers()) as client:
            proj = client.get(base)
            proj.raise_for_status()
            branch = client.get(f"{base}/repository/branches/{branch_q}")
            branch.raise_for_status()
        proj_data = proj.json()
        branch_data = branch.json()
        proj_name = proj_data.get("path_with_namespace") or proj_data.get("name") or project_id
        return {
            "project_name": str(proj_name),
            "web_url": str(proj_data.get("web_url") or ""),
            "base_branch": str(branch_data.get("name") or base_branch),
            "head_sha": str((branch_data.get("commit") or {}).get("id") or "")[:12],
        }

    def list_tree(self, project_id: int, ref: str) -> list[str]:
        """读取仓库基线分支文件清单，供 AI 定位改造路径。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/repository/tree"
        paths: list[str] = []
        with httpx.Client(timeout=self.timeout, headers=self._headers()) as client:
            for page in range(1, 4):
                resp = client.get(
                    url,
                    params={"ref": ref, "recursive": "true", "per_page": 100, "page": page},
                )
                resp.raise_for_status()
                items = resp.json()
                if not isinstance(items, list):
                    break
                for item in items:
                    if isinstance(item, dict) and item.get("type") == "blob":
                        path = str(item.get("path") or "")
                        if path and not any(path.startswith(p) for p in IGNORED_PATH_PREFIXES):
                            paths.append(path)
                            if len(paths) >= MAX_TREE_PATHS:
                                return paths
                if not resp.headers.get("x-next-page"):
                    break
        return paths

    def get_file_text(self, project_id: int, file_path: str, ref: str) -> str | None:
        """按路径读取单文件文本；超大或非 UTF-8 文件跳过。"""

        if not _is_safe_repo_path(file_path):
            return None
        encoded = quote(file_path, safe="")
        url = f"{self.base_url}/api/v4/projects/{project_id}/repository/files/{encoded}/raw"
        with httpx.Client(timeout=self.timeout, headers=self._headers()) as client:
            resp = client.get(url, params={"ref": ref})
            if resp.status_code == 404:
                return None
            resp.raise_for_status()
            if len(resp.content) > MAX_FILE_BYTES:
                return None
            try:
                return resp.content.decode("utf-8")
            except UnicodeDecodeError:
                return None

    def create_issue(
        self,
        project_id: int,
        *,
        title: str,
        description: str,
        labels: list[str],
    ) -> tuple[int, str]:
        """在 GitLab 本仓库创建关联 Issue。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/issues"
        with httpx.Client(timeout=self.timeout, headers=self._headers()) as client:
            resp = client.post(
                url,
                json={
                    "title": title[:255],
                    "description": description,
                    "labels": ",".join(labels),
                },
            )
            resp.raise_for_status()
            data = resp.json()
        return int(data["iid"]), str(data["web_url"])

    def create_branch(
        self,
        project_id: int,
        *,
        branch_name: str,
        ref: str,
    ) -> tuple[str, str]:
        """基于基线分支创建新开发分支；若分支已存在则幂等复用。"""

        base = f"{self.base_url}/api/v4/projects/{project_id}/repository/branches"
        with httpx.Client(timeout=self.timeout, headers=self._headers()) as client:
            resp = client.post(base, json={"branch": branch_name, "ref": ref})
            if resp.status_code == 400 and "already exists" in resp.text.lower():
                existing = client.get(f"{base}/{quote(branch_name, safe='')}")
                existing.raise_for_status()
                data = existing.json()
            else:
                resp.raise_for_status()
                data = resp.json()
        fallback_url = f"{self.base_url}/-/tree/{quote(branch_name, safe='')}"
        web_url = str(data.get("web_url") or fallback_url)
        return str(data.get("name") or branch_name), web_url

    def commit_actions(
        self,
        project_id: int,
        *,
        branch: str,
        commit_message: str,
        actions: list[dict[str, str]],
    ) -> str:
        """通过 GitLab Commits API 原子提交方案文档与代码草稿至开发分支。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/repository/commits"
        with httpx.Client(timeout=self.timeout, headers=self._headers()) as client:
            resp = client.post(
                url,
                json={
                    "branch": branch,
                    "commit_message": commit_message,
                    "actions": actions,
                },
            )
            resp.raise_for_status()
            data = resp.json()
        return str(data["id"])

    def create_draft_mr(
        self,
        project_id: int,
        *,
        source_branch: str,
        target_branch: str,
        title: str,
        description: str,
    ) -> tuple[int, str]:
        """创建 Draft MR 供人工评审，严禁自动合并。"""

        url = f"{self.base_url}/api/v4/projects/{project_id}/merge_requests"
        draft_title = title if title.startswith("Draft:") else f"Draft: {title}"
        with httpx.Client(timeout=self.timeout, headers=self._headers()) as client:
            resp = client.post(
                url,
                json={
                    "source_branch": source_branch,
                    "target_branch": target_branch,
                    "title": draft_title[:255],
                    "description": description,
                    "remove_source_branch": False,
                },
            )
            resp.raise_for_status()
            data = resp.json()
        return int(data["iid"]), str(data["web_url"])


def resolve_feedback_model(
    store: Store,
    settings: Settings,
    preferred_profile_id: int | None = None,
) -> FeedbackModelEndpoint:
    """优先使用优化反馈指定模型档案，未指定时复用已启用的评审模型档案。"""

    with store.connection() as db:
        profile = db.execute(
            """SELECT * FROM model_profiles
               WHERE id = COALESCE(?, (SELECT id FROM model_profiles WHERE enabled=1 LIMIT 1))""",
            (preferred_profile_id,),
        ).fetchone()
    if profile is not None:
        provider = str(profile["provider"])
        base = str(profile["base_url"] or API_ROOTS.get(provider, "")).strip().rstrip("/")
        if not base:
            raise FeedbackError(f"模型供应商 {provider} 缺少可用端点地址")
        endpoint = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
        ciphertext = str(profile["api_key_ciphertext"] or "")
        api_key = SecretBox(settings.master_key).decrypt(ciphertext) if ciphertext else ""
        if not api_key:
            raise FeedbackError("所选模型配置缺少 API Key")
        return FeedbackModelEndpoint(
            model=str(profile["model"]),
            endpoint=endpoint,
            api_key=api_key,
            profile_id=int(profile["id"]),
        )
    if settings.ocr_model and settings.ocr_api_key:
        base = (settings.ocr_base_url or API_ROOTS.get(settings.ocr_provider, "")).rstrip("/")
        if not base:
            raise FeedbackError("未配置可用的 AI 模型端点")
        endpoint = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
        return FeedbackModelEndpoint(
            model=settings.ocr_model,
            endpoint=endpoint,
            api_key=settings.ocr_api_key,
            profile_id=None,
        )
    raise FeedbackError("请先在「系统设置 → 评审模型」启用可用 AI 模型")


def call_feedback_llm(
    endpoint: FeedbackModelEndpoint,
    *,
    system_prompt: str,
    user_text: str,
    image_data_urls: list[str] | None = None,
    timeout: float = 90.0,
) -> str:
    """调用 OpenAI 兼容 Chat Completions；若多模态模型拒绝图片则自动降级纯文本重试。"""

    headers = {"Authorization": f"Bearer {endpoint.api_key}", "Content-Type": "application/json"}

    def _send(with_images: bool) -> httpx.Response:
        if with_images and image_data_urls:
            content: Any = [{"type": "text", "text": user_text}] + [
                {"type": "image_url", "image_url": {"url": url}} for url in image_data_urls
            ]
        else:
            content = user_text
        payload = {
            "model": endpoint.model,
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": content},
            ],
        }
        with httpx.Client(timeout=timeout, headers=headers) as client:
            return client.post(endpoint.endpoint, json=payload)

    response = _send(with_images=bool(image_data_urls))
    if image_data_urls and response.status_code in (400, 415, 422):
        LOGGER.info("模型端点不支持图片输入，自动降级为纯文本推理")
        response = _send(with_images=False)
    response.raise_for_status()
    data = response.json()
    choices = data.get("choices") or []
    if not choices:
        raise ValueError("AI 模型未返回有效结果")
    message = choices[0].get("message") or {}
    content_text = message.get("content")
    if isinstance(content_text, list):
        return "".join(
            str(part.get("text") or "") for part in content_text if isinstance(part, dict)
        )
    if not isinstance(content_text, str) or not content_text.strip():
        raise ValueError("AI 模型返回内容为空")
    return content_text


def test_feedback_gitlab_connection(store: Store, settings: Settings) -> dict[str, Any]:
    """测试当前保存的优化反馈本仓库 GitLab 可写联动配置连通性。"""

    with store.connection() as db:
        cfg = db.execute("SELECT * FROM feedback_automation_config WHERE id=1").fetchone()
    if cfg is None or not cfg["gitlab_url"] or not cfg["gitlab_project_id"]:
        raise FeedbackError("请先填写并保存 GitLab 地址与项目 ID")
    ciphertext = str(cfg["gitlab_token_ciphertext"] or "")
    if not ciphertext:
        raise FeedbackError("请先配置并保存本仓库专用可写 GitLab Token")
    token = SecretBox(settings.master_key).decrypt(ciphertext)
    client = FeedbackGitLabClient(str(cfg["gitlab_url"]), token)
    try:
        info = client.check_access(int(cfg["gitlab_project_id"]), str(cfg["base_branch"] or "main"))
    except httpx.HTTPStatusError as exc:
        code = exc.response.status_code
        raise FeedbackError(
            f"GitLab 连通性校验失败（HTTP {code}），请核对项目 ID、分支与 Token 权限"
        ) from None
    except httpx.HTTPError as exc:
        raise FeedbackError(f"无法连接 GitLab 服务：{type(exc).__name__}") from None
    return {"ok": True, **info}


def claim_feedback_automation(store: Store, worker_id: str = "worker") -> dict[str, Any] | None:
    """原子领取一条待执行的优化反馈自动化任务；多 Worker 下基于行锁避免重复领取。"""

    if isinstance(store, PostgresStore):
        with store.raw_connection() as db, db.transaction():
            row = db.execute(
                """SELECT id, issue_id, model_profile_id, triggered_by
                   FROM public.feedback_automation_runs
                   WHERE status = 'queued'
                   ORDER BY id ASC
                   FOR UPDATE SKIP LOCKED
                   LIMIT 1"""
            ).fetchone()
            if row is None:
                return None
            run_id = int(row[0])
            db.execute(
                """UPDATE public.feedback_automation_runs
                   SET status = 'running',
                       worker_id = %s,
                       started_at = public.ocr_datetime('now'),
                       updated_at = public.ocr_datetime('now')
                   WHERE id = %s""",
                (worker_id, run_id),
            )
            return {
                "id": run_id,
                "issue_id": int(row[1]),
                "model_profile_id": int(row[2]) if row[2] is not None else None,
                "triggered_by": str(row[3]),
                "worker_id": worker_id,
            }

    with store.connection() as conn:
        conn.execute("BEGIN IMMEDIATE")
        item = conn.execute(
            """SELECT id, issue_id, model_profile_id, triggered_by
               FROM feedback_automation_runs
               WHERE status='queued'
               ORDER BY id ASC LIMIT 1"""
        ).fetchone()
        if item is None:
            return None
        conn.execute(
            """UPDATE feedback_automation_runs
               SET status='running', worker_id=?, started_at=CURRENT_TIMESTAMP,
                   updated_at=CURRENT_TIMESTAMP
               WHERE id=?""",
            (worker_id, item["id"]),
        )
        return {
            "id": int(item["id"]),
            "issue_id": int(item["issue_id"]),
            "model_profile_id": (
                int(item["model_profile_id"]) if item["model_profile_id"] is not None else None
            ),
            "triggered_by": str(item["triggered_by"]),
            "worker_id": worker_id,
        }


def _set_run_stage(
    store: Store,
    run_id: int,
    *,
    stage_column: str,
    stage_value: str,
    issue_id: int | None = None,
    progress_summary: str | None = None,
) -> None:
    if stage_column not in {
        "analysis_stage",
        "issue_stage",
        "branch_stage",
        "draft_code_stage",
        "mr_stage",
    }:
        raise ValueError(f"非法阶段列：{stage_column}")
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            f"""UPDATE feedback_automation_runs
                SET {stage_column}=?, updated_at=CURRENT_TIMESTAMP
                WHERE id=?""",
            (stage_value, run_id),
        )
        if issue_id is not None and progress_summary:
            db.execute(
                """UPDATE feedback_issues
                   SET progress_summary=?, updated_at=CURRENT_TIMESTAMP
                   WHERE id=?""",
                (progress_summary, issue_id),
            )


def _record_ai_event(
    store: Store,
    *,
    issue_id: int,
    worker_id: str,
    event_type: str,
    content: str,
    from_status: str | None = None,
    to_status: str | None = None,
    ref_label: str | None = None,
    ref_url: str | None = None,
) -> None:
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            """INSERT INTO feedback_events
               (issue_id, actor_kind, actor_name, event_type, from_status, to_status,
                content, ref_label, ref_url)
               VALUES (?, 'ai_worker', ?, ?, ?, ?, ?, ?, ?)""",
            (
                issue_id,
                f"AI Worker ({worker_id})",
                event_type,
                from_status,
                to_status,
                content,
                ref_label,
                ref_url,
            ),
        )


def _render_plan_markdown(issue: dict[str, Any], plan: AnalysisPlan) -> str:
    kind_cn = KIND_LABELS.get(str(issue["kind"]), str(issue["kind"]))
    files_md = "\n".join(f"- `{p}`" for p in plan.affected_files) or "- 待人工进一步确认"
    steps_md = (
        "\n".join(f"{idx}. {step}" for idx, step in enumerate(plan.solution_steps, 1))
        or "1. 待补充"
    )
    tests_md = "\n".join(f"- [ ] {pt}" for pt in plan.test_points) or "- [ ] 补齐核心回归测试"
    return (
        f"# 优化反馈 #{issue['id']}：{issue['title']}\n\n"
        f"- 优先级：`{issue['priority']}`\n"
        f"- 类型：{kind_cn}\n"
        f"- 模块：{issue['module']}\n"
        f"- 提单人：{issue['reporter_name']}\n\n"
        f"## 问题描述\n\n{issue['description']}\n\n"
        f"## AI 根因分析\n\n{plan.root_cause}\n\n"
        f"## 涉及文件\n\n{files_md}\n\n"
        f"## 改造方案草稿\n\n{steps_md}\n\n"
        f"## 验证要点\n\n{tests_md}\n"
    )


def _build_draft_commit_actions(
    gitlab: FeedbackGitLabClient,
    project_id: int,
    branch_name: str,
    issue: dict[str, Any],
    plan: AnalysisPlan,
    endpoint: FeedbackModelEndpoint,
    auto_draft_code: bool,
) -> tuple[list[dict[str, str]], list[str], str]:
    """生成分支提交动作：始终包含方案文档，档位 2 开启时尝试生成并校验精确代码补丁。"""

    doc_path = f"docs/feedback/issue-{issue['id']}.md"
    doc_content = _render_plan_markdown(issue, plan)
    existing_doc = gitlab.get_file_text(project_id, doc_path, branch_name)
    actions: list[dict[str, str]] = [
        {
            "action": "update" if existing_doc is not None else "create",
            "file_path": doc_path,
            "content": doc_content,
        }
    ]
    applied_files = [doc_path]
    summary_note = "已生成结构化分析与方案文档"

    if not auto_draft_code:
        return actions, applied_files, summary_note

    # 1. 读取 AI 定位到的目标源码（仅限安全文本文件，最多 4 个）。
    candidate_files: dict[str, str] = {}
    for rel_path in plan.affected_files:
        clean = rel_path.strip().lstrip("./")
        if not _is_safe_repo_path(clean) or clean in candidate_files:
            continue
        text = gitlab.get_file_text(project_id, clean, branch_name)
        if text is not None:
            candidate_files[clean] = text
        if len(candidate_files) >= MAX_EDIT_FILES:
            break

    if not candidate_files:
        return actions, applied_files, "未命中可直接修改的源码文件，已提交方案文档草稿"

    files_prompt = "\n\n".join(
        f"=== FILE: {path} ===\n{content}" for path, content in candidate_files.items()
    )
    sys_prompt = (
        "你是资深软件工程师，负责根据优化反馈与根因分析，为开发分支生成最小且安全的代码改动草稿。"
        "仅返回严格 JSON，格式："
        '{"summary":"简述改动","edits":[{"path":"相对路径","old_text":"文件中唯一存在的原始片段","new_text":"替换后的代码"}],"new_files":[]}。'
        "禁止修改密钥、锁文件或无关模块；若把握不足，可返回空 edits 数组。"
    )
    user_prompt = (
        f"议题 #{issue['id']}（{issue['priority']} / {issue['module']}）：{issue['title']}\n"
        f"描述：{issue['description']}\n"
        f"根因分析：{plan.root_cause}\n"
        f"方案步骤：{json.dumps(plan.solution_steps, ensure_ascii=False)}\n\n"
        f"当前相关文件内容：\n{files_prompt}"
    )

    try:
        raw = call_feedback_llm(endpoint, system_prompt=sys_prompt, user_text=user_prompt)
        patch = DraftCodePatch.model_validate_json(_extract_json_text(raw))
    except Exception as exc:
        err_name = type(exc).__name__
        LOGGER.warning(
            "议题 #%s 档位 2 代码草稿生成失败，降级仅提交方案文档：%s",
            issue["id"],
            err_name,
        )
        return actions, applied_files, f"代码草稿解析失败（{err_name}），已降级提交方案文档"

    # 2. 本地逐条严格校验 old_text 唯一命中，避免脏补丁破坏开发分支。
    working_contents = dict(candidate_files)
    touched: set[str] = set()
    skipped_count = 0
    for edit in patch.edits:
        path = edit.path.strip().lstrip("./")
        if path not in working_contents:
            skipped_count += 1
            continue
        current = working_contents[path]
        if current.count(edit.old_text) != 1:
            skipped_count += 1
            continue
        working_contents[path] = current.replace(edit.old_text, edit.new_text, 1)
        touched.add(path)

    for path in sorted(touched):
        actions.append(
            {"action": "update", "file_path": path, "content": working_contents[path]}
        )
        applied_files.append(path)

    for nf in patch.new_files:
        nf_path = nf.path.strip().lstrip("./")
        if not _is_safe_repo_path(nf_path) or nf_path in applied_files:
            continue
        if gitlab.get_file_text(project_id, nf_path, branch_name) is not None:
            continue
        actions.append({"action": "create", "file_path": nf_path, "content": nf.content})
        applied_files.append(nf_path)

    if len(applied_files) > 1:
        summary_note = (
            patch.summary.strip() or f"已生成 {len(applied_files) - 1} 个代码草稿文件与方案文档"
        )
        if skipped_count:
            summary_note += f"（另有 {skipped_count} 处未精确匹配的补丁已安全跳过）"
    else:
        summary_note = "AI 未产出可安全应用的精确代码补丁，已提交方案文档至开发分支"
    return actions, applied_files, summary_note


def execute_feedback_automation(
    store: Store,
    settings: Settings,
    run: dict[str, Any],
) -> None:
    """执行单条优化反馈自动化流水线：分析 → 建 Issue → 建分支 → 档位 2 代码草稿 → Draft MR。"""

    run_id = int(run["id"])
    issue_id = int(run["issue_id"])
    worker_id = str(run.get("worker_id") or "worker")
    current_stage = "analysis_stage"

    try:
        with store.connection() as db:
            issue_row = db.execute(
                "SELECT * FROM feedback_issues WHERE id=?", (issue_id,)
            ).fetchone()
            cfg_row = db.execute(
                "SELECT * FROM feedback_automation_config WHERE id=1"
            ).fetchone()
            att_rows = db.execute(
                """SELECT id, original_name, mime_type FROM feedback_attachments
                   WHERE issue_id=? ORDER BY id ASC""",
                (issue_id,),
            ).fetchall()

        if issue_row is None:
            raise FeedbackError("议题已不存在")
        if cfg_row is None or not bool(cfg_row["enabled"]):
            raise FeedbackError("优化反馈自动联动未启用")

        issue = dict(issue_row)
        cfg = dict(cfg_row)
        project_id = int(cfg["gitlab_project_id"] or 0)
        base_branch = str(cfg["base_branch"] or "main")
        gitlab_url = str(cfg["gitlab_url"] or "")
        ciphertext = str(cfg["gitlab_token_ciphertext"] or "")
        if not gitlab_url or not project_id or not ciphertext:
            raise FeedbackError("本仓库 GitLab 地址、项目 ID 或可写 Token 配置不完整")

        token = SecretBox(settings.master_key).decrypt(ciphertext)
        gitlab = FeedbackGitLabClient(gitlab_url, token)
        endpoint = resolve_feedback_model(
            store, settings, run.get("model_profile_id") or cfg.get("model_profile_id")
        )

        # 阶段 1：AI 根因分析与方案草稿（若已有结果则幂等跳过）。
        current_stage = "analysis_stage"
        existing_plan_raw = issue.get("analysis_result")
        if existing_plan_raw:
            parsed = (
                json.loads(existing_plan_raw)
                if isinstance(existing_plan_raw, str)
                else existing_plan_raw
            )
            plan = AnalysisPlan.model_validate(parsed)
            _set_run_stage(store, run_id, stage_column="analysis_stage", stage_value="done")
        else:
            _set_run_stage(
                store,
                run_id,
                stage_column="analysis_stage",
                stage_value="running",
                issue_id=issue_id,
                progress_summary="AI Worker 正在扫描仓库并分析根因…",
            )
            tree_paths = gitlab.list_tree(project_id, base_branch)
            candidates = _pick_candidate_paths(
                tree_paths,
                module=str(issue["module"]),
                title=str(issue["title"]),
                description=str(issue["description"]),
            )
            snippets: list[str] = []
            for path in candidates:
                body = gitlab.get_file_text(project_id, path, base_branch)
                if body is not None:
                    snippets.append(f"--- {path} ---\n{body[:6000]}")

            image_urls: list[str] = []
            for att in att_rows[:MAX_IMAGES_FOR_LLM]:
                try:
                    rec, raw_bytes = load_attachment_file(store, settings, int(att["id"]))
                    b64 = base64.b64encode(raw_bytes).decode("ascii")
                    image_urls.append(f"data:{rec['mime_type']};base64,{b64}")
                except Exception:
                    continue

            sys_prompt = (
                "你是资深全栈架构师，正在分析 Open Code Review 管理台的用户优化反馈。"
                "请结合问题描述、截图（如有）与仓库文件清单，输出严格 JSON 对象，包含："
                '{"root_cause":"根因定位","affected_files":["真实存在的相对路径"],"solution_steps":["步骤1"],"test_points":["验证点1"],"branch_slug":"english-kebab-slug"}。'
                "不要编造目录树之外的旧文件路径，不要输出 JSON 以外的解释。"
            )
            kind_cn = KIND_LABELS.get(str(issue["kind"]), issue["kind"])
            user_prompt = (
                f"议题 #{issue_id}\n"
                f"优先级：{issue['priority']} | 类型：{kind_cn} | 模块：{issue['module']}\n"
                f"标题：{issue['title']}\n"
                f"描述：{issue['description']}\n"
                f"附件数：{len(att_rows)}\n\n"
                "仓库文件清单（节选）：\n" + "\n".join(tree_paths[:160]) + "\n\n"
                "候选源码片段：\n" + ("\n\n".join(snippets) if snippets else "（无预取片段）")
            )
            raw_analysis = call_feedback_llm(
                endpoint,
                system_prompt=sys_prompt,
                user_text=user_prompt,
                image_data_urls=image_urls or None,
            )
            plan = AnalysisPlan.model_validate_json(_extract_json_text(raw_analysis))
            plan_json = json.dumps(plan.model_dump(), ensure_ascii=False)
            with store.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                db.execute(
                    """UPDATE feedback_issues
                       SET analysis_result=CAST(? AS jsonb),
                           progress_summary='AI 根因分析完成，正在创建 GitLab Issue…',
                           revision=revision+1, updated_at=CURRENT_TIMESTAMP
                       WHERE id=?""",
                    (plan_json, issue_id),
                )
            _set_run_stage(store, run_id, stage_column="analysis_stage", stage_value="done")
            _record_ai_event(
                store,
                issue_id=issue_id,
                worker_id=worker_id,
                event_type="automation_stage",
                content=(
                    f"AI 根因分析完成：定位到 {len(plan.affected_files)} 个相关文件并生成方案草稿。"
                ),
            )

        # 阶段 2：自动在 GitLab 建 Issue（幂等防重）。
        current_stage = "issue_stage"
        issue_iid = issue.get("gitlab_issue_iid")
        issue_url = issue.get("gitlab_issue_url")
        if issue_iid is not None and issue_url:
            _set_run_stage(store, run_id, stage_column="issue_stage", stage_value="done")
        else:
            _set_run_stage(
                store,
                run_id,
                stage_column="issue_stage",
                stage_value="running",
                issue_id=issue_id,
                progress_summary="正在自动创建 GitLab Issue…",
            )
            labels = [
                "feedback",
                str(issue["priority"]),
                KIND_LABELS.get(str(issue["kind"]), str(issue["kind"])),
                str(issue["module"]),
            ]
            gl_title = f"[{issue['priority']}][优化反馈 #{issue_id}] {issue['title']}"
            gl_desc = _render_plan_markdown(issue, plan)
            if settings.management_base_url:
                link = f"{settings.management_base_url}/feedback?issue={issue_id}"
                gl_desc += f"\n\n---\n来源管理台议题：{link}\n"
            issue_iid, issue_url = gitlab.create_issue(
                project_id, title=gl_title, description=gl_desc, labels=labels
            )
            with store.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                db.execute(
                    """UPDATE feedback_issues
                       SET gitlab_issue_iid=?, gitlab_issue_url=?,
                           progress_summary=?, revision=revision+1, updated_at=CURRENT_TIMESTAMP
                       WHERE id=?""",
                    (
                        issue_iid,
                        issue_url,
                        f"已建 GitLab #{issue_iid}，正在创建开发分支…",
                        issue_id,
                    ),
                )
            _set_run_stage(store, run_id, stage_column="issue_stage", stage_value="done")
            _record_ai_event(
                store,
                issue_id=issue_id,
                worker_id=worker_id,
                event_type="automation_stage",
                content=f"已自动创建 GitLab Issue #{issue_iid} 并写入 AI 分析方案。",
                ref_label=f"GitLab #{issue_iid}",
                ref_url=issue_url,
            )

        # 阶段 3：自动基于基线分支创建开发分支（严禁直推主干）。
        current_stage = "branch_stage"
        branch_name = issue.get("gitlab_branch_name")
        branch_url = issue.get("gitlab_branch_url")
        if branch_name and branch_url:
            _set_run_stage(store, run_id, stage_column="branch_stage", stage_value="done")
        else:
            _set_run_stage(
                store,
                run_id,
                stage_column="branch_stage",
                stage_value="running",
                issue_id=issue_id,
                progress_summary="正在自动创建开发分支…",
            )
            prefix = "fix" if issue["kind"] == "bug" else "feat"
            slug = _sanitize_branch_slug(plan.branch_slug)
            candidate_branch = f"{prefix}/feedback-{issue_id}-{slug}"
            branch_name, branch_url = gitlab.create_branch(
                project_id, branch_name=candidate_branch, ref=base_branch
            )
            with store.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                db.execute(
                    """UPDATE feedback_issues
                       SET gitlab_branch_name=?, gitlab_branch_url=?,
                           progress_summary=?, revision=revision+1, updated_at=CURRENT_TIMESTAMP
                       WHERE id=?""",
                    (
                        branch_name,
                        branch_url,
                        f"已创建分支 {branch_name}，正在生成代码草稿…",
                        issue_id,
                    ),
                )
            _set_run_stage(store, run_id, stage_column="branch_stage", stage_value="done")
            _record_ai_event(
                store,
                issue_id=issue_id,
                worker_id=worker_id,
                event_type="automation_stage",
                content=f"已基于 {base_branch} 创建开发分支 {branch_name}。",
                ref_label=f"分支 {branch_name}",
                ref_url=branch_url,
            )

        # 阶段 4：档位 2——在开发分支提交方案文档与 AI 代码改动草稿。
        current_stage = "draft_code_stage"
        _set_run_stage(
            store,
            run_id,
            stage_column="draft_code_stage",
            stage_value="running",
            issue_id=issue_id,
            progress_summary="AI 正在开发分支生成并提交代码草稿…",
        )
        actions, applied_files, draft_note = _build_draft_commit_actions(
            gitlab,
            project_id,
            str(branch_name),
            issue,
            plan,
            endpoint,
            bool(cfg.get("auto_draft_code", 1)),
        )
        commit_msg = f"feat(feedback): 自动生成优化反馈 #{issue_id} 方案与改动草稿"
        commit_sha = gitlab.commit_actions(
            project_id, branch=str(branch_name), commit_message=commit_msg, actions=actions
        )
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute(
                """UPDATE feedback_automation_runs
                   SET draft_code_stage='done', commit_sha=?, applied_files_json=?,
                       updated_at=CURRENT_TIMESTAMP
                   WHERE id=?""",
                (commit_sha, json.dumps(applied_files, ensure_ascii=False), run_id),
            )
        _record_ai_event(
            store,
            issue_id=issue_id,
            worker_id=worker_id,
            event_type="automation_stage",
            content=f"{draft_note}（提交 {commit_sha[:8]}，共 {len(applied_files)} 个文件）。",
            ref_label=f"commit {commit_sha[:8]}",
            ref_url=branch_url,
        )

        # 阶段 5：自动创建 Draft MR（绝不自动合并）。
        current_stage = "mr_stage"
        mr_iid = issue.get("gitlab_mr_iid")
        mr_url = issue.get("gitlab_mr_url")
        if not bool(cfg.get("auto_create_mr", 1)):
            _set_run_stage(store, run_id, stage_column="mr_stage", stage_value="skipped")
        elif mr_iid is not None and mr_url:
            _set_run_stage(store, run_id, stage_column="mr_stage", stage_value="done")
        else:
            _set_run_stage(
                store,
                run_id,
                stage_column="mr_stage",
                stage_value="running",
                issue_id=issue_id,
                progress_summary="正在创建 Draft MR 供人工评审…",
            )
            mr_desc = (
                f"Closes #{issue_iid}\n\n"
                f"由优化反馈 #{issue_id} 审核通过后自动创建（Draft 草案，需人工审查后合并）。\n\n"
                f"### 本次草稿提交说明\n{draft_note}\n\n"
                f"### 变更文件\n" + "\n".join(f"- `{p}`" for p in applied_files)
            )
            mr_iid, mr_url = gitlab.create_draft_mr(
                project_id,
                source_branch=str(branch_name),
                target_branch=base_branch,
                title=f"Draft: [优化反馈 #{issue_id}] {issue['title']}",
                description=mr_desc,
            )
            with store.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                db.execute(
                    """UPDATE feedback_issues
                       SET gitlab_mr_iid=?, gitlab_mr_url=?, revision=revision+1,
                           updated_at=CURRENT_TIMESTAMP
                       WHERE id=?""",
                    (mr_iid, mr_url, issue_id),
                )
            _set_run_stage(store, run_id, stage_column="mr_stage", stage_value="done")

        # 全部完成：推进议题状态至 developing（开发中），并落盘终态。
        final_summary = (
            f"AI 已建 Issue #{issue_iid}、分支 {branch_name} 与 Draft MR !{mr_iid}"
            if mr_iid
            else f"AI 已建 Issue #{issue_iid} 与开发分支 {branch_name}"
        )
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            current_row = db.execute(
                "SELECT status FROM feedback_issues WHERE id=?", (issue_id,)
            ).fetchone()
            prev_status = str(current_row["status"]) if current_row else "analyzing"
            next_status = "developing" if prev_status == "analyzing" else prev_status
            db.execute(
                """UPDATE feedback_issues
                   SET status=?, progress_summary=?, revision=revision+1,
                       updated_at=CURRENT_TIMESTAMP
                   WHERE id=?""",
                (next_status, final_summary, issue_id),
            )
            db.execute(
                """UPDATE feedback_automation_runs
                   SET status='succeeded', finished_at=CURRENT_TIMESTAMP,
                       updated_at=CURRENT_TIMESTAMP
                   WHERE id=?""",
                (run_id,),
            )
        _record_ai_event(
            store,
            issue_id=issue_id,
            worker_id=worker_id,
            event_type="automation_succeeded",
            from_status="analyzing" if prev_status == "analyzing" else None,
            to_status="developing" if prev_status == "analyzing" else None,
            content=f"方案 B 自动化流水线执行完成：{final_summary}。",
            ref_label=f"Draft MR !{mr_iid}" if mr_iid else f"分支 {branch_name}",
            ref_url=mr_url or branch_url,
        )
        dispatch_feedback_notification(
            store, event_type="automation_succeeded", issue_id=issue_id, summary=final_summary
        )
    except Exception as error:
        if isinstance(error, FeedbackError):
            safe_error = str(error)
        elif isinstance(error, httpx.HTTPStatusError):
            safe_error = f"外部接口调用失败（HTTP {error.response.status_code}）"
        else:
            safe_error = f"自动化执行失败：{type(error).__name__}"
        LOGGER.warning(
            "优化反馈 #%s 自动化任务 %s 在 %s 失败：%s",
            issue_id,
            run_id,
            current_stage,
            safe_error,
        )
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute(
                f"""UPDATE feedback_automation_runs
                    SET status='failed', {current_stage}='failed', error_message=?,
                        finished_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
                    WHERE id=?""",
                (safe_error, run_id),
            )
            db.execute(
                """UPDATE feedback_issues
                   SET progress_summary=?, revision=revision+1, updated_at=CURRENT_TIMESTAMP
                   WHERE id=?""",
                (f"AI 自动化失败：{safe_error[:60]}", issue_id),
            )
        _record_ai_event(
            store,
            issue_id=issue_id,
            worker_id=worker_id,
            event_type="automation_failed",
            content=f"{safe_error}（管理员可点击「重试自动化」从失败阶段断点续跑）",
        )


def recover_stale_feedback_runs(store: Store) -> int:
    """服务或单协调器重启时将中断的 running 自动化任务重置回 queued，避免永久卡死。"""

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        cursor = db.execute(
            """UPDATE feedback_automation_runs
               SET status='queued', updated_at=CURRENT_TIMESTAMP
               WHERE status='running'"""
        )
        return int(cursor.rowcount or 0)
