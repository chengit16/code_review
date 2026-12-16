"""存量 Python Worker 向新底座 Mastra API 旁路派发影子评审（故障完全隔离）。"""

from __future__ import annotations

import logging
import os
import subprocess
from pathlib import Path
from typing import Any

import httpx

LOGGER = logging.getLogger(__name__)
MAX_DIFF_CHARS = 180_000
MAX_CONTEXT_FILES = 8
MAX_CONTEXT_FILE_CHARS = 16_000
DEFAULT_TIMEOUT_SECONDS = 3.0


def _collect_context_files(
    checkout: Path,
    diff_content: str,
    *,
    max_files: int = MAX_CONTEXT_FILES,
    max_chars: int = MAX_CONTEXT_FILE_CHARS,
) -> list[dict[str, str]]:
    """从临时 worktree 采集变更文件的有界文本快照，供 Mastra readContextFile 工具调用。"""

    root = checkout.resolve()
    paths: list[str] = []
    seen: set[str] = set()
    for line in diff_content.splitlines():
        if not line.startswith("+++ "):
            continue
        raw = line[4:].strip()
        if raw == "/dev/null":
            continue
        rel = raw[2:] if raw.startswith("b/") else raw
        rel = rel.lstrip("/")
        if not rel or rel in seen:
            continue
        seen.add(rel)
        paths.append(rel)
        if len(paths) >= max_files:
            break

    snapshots: list[dict[str, str]] = []
    for rel in paths:
        target = (root / rel).resolve()
        try:
            target.relative_to(root)
        except ValueError:
            continue
        if not target.is_file():
            continue
        try:
            raw_bytes = target.read_bytes()
        except OSError:
            continue
        if b"\x00" in raw_bytes[:1024]:
            continue
        content = raw_bytes.decode("utf-8", errors="replace")
        if len(content) > max_chars:
            content = content[:max_chars] + "\n# [truncated]"
        snapshots.append({"path": rel, "content": content})
    return snapshots


def _extract_unified_diff(checkout: Path, commit_sha: str, base_sha: str | None) -> str:
    """从已准备好的临时 worktree 提取有界 unified diff，供 Mastra 影子评审异步消费。"""

    args = (
        ["git", "-C", str(checkout), "diff", "--no-color", f"{base_sha}..{commit_sha}"]
        if base_sha
        else ["git", "-C", str(checkout), "show", "--no-color", "--format=", commit_sha]
    )
    completed = subprocess.run(
        args,
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=10,
    )
    if completed.returncode != 0:
        return ""
    diff = completed.stdout.strip()
    if len(diff) > MAX_DIFF_CHARS:
        return diff[:MAX_DIFF_CHARS] + "\n# [truncated by mastra shadow dispatcher]"
    return diff


def dispatch_mastra_shadow(
    repository: dict[str, Any],
    job: dict[str, Any],
    checkout: Path,
    base_sha: str | None,
    *,
    review_rules_text: str | None = None,
    post: Any | None = None,
) -> bool:
    """
    当配置 OCR_MASTRA_API_URL 时，向 NestJS v2 入队一条 SHADOW 评审任务。
    任何配置缺失、提取失败或网络超时都只记录告警，严禁阻断存量主评审链路。
    """

    api_url = os.environ.get("OCR_MASTRA_API_URL", "").strip().rstrip("/")
    if not api_url:
        return False

    commit_sha = str(job.get("commit_sha") or "").strip()
    if len(commit_sha) < 7:
        return False

    diff_content = _extract_unified_diff(checkout, commit_sha, base_sha)
    if not diff_content:
        return False

    repo_path = str(
        repository.get("gitlab_project_path")
        or repository.get("name")
        or repository.get("id")
        or "unknown"
    ).strip()
    mr_iid_raw = job.get("mr_iid")
    mr_iid = int(mr_iid_raw) if isinstance(mr_iid_raw, int) and mr_iid_raw > 0 else None

    payload: dict[str, Any] = {
        "repositoryPath": repo_path,
        "mrIid": mr_iid,
        "commitSha": commit_sha,
        "sourceBranch": job.get("source_branch") or None,
        "targetBranch": job.get("target_branch") or None,
        "diffContent": diff_content,
        "mode": "SHADOW",
        "legacyJobId": str(job["id"]),
    }
    if review_rules_text and review_rules_text.strip():
        payload["reviewRulesText"] = review_rules_text.strip()[:20_000]
    context_files = _collect_context_files(checkout, diff_content)
    if context_files:
        payload["contextFiles"] = context_files
    scheme_id = os.environ.get("OCR_MASTRA_SCHEME_ID", "").strip()
    if scheme_id:
        payload["schemeId"] = scheme_id

    headers: dict[str, str] = {"Content-Type": "application/json"}
    internal_token = os.environ.get("OCR_MASTRA_INTERNAL_TOKEN", "").strip()
    if internal_token:
        headers["X-Internal-Token"] = internal_token

    raw_timeout = os.environ.get("OCR_MASTRA_TIMEOUT_SECONDS", "").strip()
    try:
        timeout = float(raw_timeout) if raw_timeout else DEFAULT_TIMEOUT_SECONDS
    except ValueError:
        timeout = DEFAULT_TIMEOUT_SECONDS

    sender = post or httpx.post
    try:
        response = sender(
            f"{api_url}/api/v1/agent-reviews",
            json=payload,
            headers=headers,
            timeout=timeout,
        )
        if getattr(response, "status_code", 0) not in {200, 201}:
            LOGGER.warning(
                "任务 %s 旁路入队 Mastra Shadow 返回非预期状态码：%s",
                job.get("id"),
                getattr(response, "status_code", "unknown"),
            )
            return False
        return True
    except Exception as error:
        LOGGER.warning(
            "任务 %s 旁路入队 Mastra Shadow 失败，不影响主链路：%s",
            job.get("id"),
            type(error).__name__,
        )
        return False
