"""打开中 MR 定时巡检补录：防止服务重启或网络抖动丢弃 Webhook 导致绕过 MR 门禁。"""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import httpx
from cryptography.fernet import InvalidToken

from ocr_manager.config import Settings
from ocr_manager.gitlab import GitLabClient
from ocr_manager.premerge import SHA, description_digest, enqueue_premerge
from ocr_manager.repository_branches import branches
from ocr_manager.secrets import SecretBox
from ocr_manager.storage import Store

LOGGER = logging.getLogger("ocr_manager.premerge_reconciler")

PREMERGE_RECONCILE_INTERVAL_SECONDS = 30.0
PREMERGE_RECONCILE_LOOKBACK_HOURS = 24


def _is_reconcile_leader(store: Store, worker_id: str | None) -> bool:
    """多 Worker 模式下仅由字典序最小的活跃节点执行 GitLab 巡检，故障时自动切换。"""

    if not worker_id:
        return True
    try:
        with store.connection() as db:
            row = db.execute(
                """SELECT worker_id FROM worker_nodes
                WHERE status='active' AND lease_expires_at > ?
                ORDER BY worker_id ASC LIMIT 1""",
                (datetime.now(UTC),),
            ).fetchone()
    except Exception:
        return True
    if row is None:
        return True
    return str(row["worker_id"]) == worker_id


def reconcile_opened_premerge_mrs(
    store: Store,
    settings: Settings,
    *,
    worker_id: str | None = None,
    lookback_hours: int = PREMERGE_RECONCILE_LOOKBACK_HOURS,
    client_factory: Callable[[str, str], GitLabClient] | None = None,
) -> dict[str, int]:
    """巡检已开启合并前审查的仓库，为漏接 Webhook 的打开中 MR 自动补建任务与门禁。"""

    summary = {"scanned_repos": 0, "scanned_mrs": 0, "enqueued": 0, "errors": 0}
    if not _is_reconcile_leader(store, worker_id):
        return summary

    with store.connection() as db:
        repos = [
            dict(row)
            for row in db.execute(
                """SELECT r.id, r.name, r.gitlab_url, r.project_id,
                          r.target_branch, r.target_branches,
                          r.gitlab_token_ciphertext, s.include_description
                   FROM repositories r
                   JOIN premerge_settings s ON s.repository_id = r.id
                   WHERE r.enabled = 1 AND s.enabled = 1
                     AND COALESCE(r.gitlab_token_ciphertext, '') <> ''
                   ORDER BY r.id"""
            ).fetchall()
        ]
    if not repos:
        return summary

    box = SecretBox(settings.master_key)
    build_client = client_factory or (lambda url, token: GitLabClient(url, token))
    updated_after = datetime.now(UTC) - timedelta(hours=max(1, lookback_hours))

    for repo in repos:
        summary["scanned_repos"] += 1
        try:
            token = box.decrypt(str(repo["gitlab_token_ciphertext"]))
        except (InvalidToken, ValueError):
            summary["errors"] += 1
            LOGGER.warning("打开中 MR 巡检跳过仓库 %s：GitLab 凭据不可用", repo["name"])
            continue
        client = build_client(str(repo["gitlab_url"]), token)
        include_description = bool(repo["include_description"])
        repo_id = int(repo["id"])
        project_id = int(repo["project_id"])

        for target_branch in branches(repo):
            try:
                opened_mrs = client.list_opened_merge_requests(
                    project_id,
                    target_branch,
                    updated_after=updated_after,
                )
            except (httpx.HTTPError, ValueError, RuntimeError) as error:
                summary["errors"] += 1
                LOGGER.warning(
                    "打开中 MR 巡检拉取失败：repo=%s branch=%s error=%s",
                    repo["name"],
                    target_branch,
                    type(error).__name__,
                )
                continue

            for mr in opened_mrs:
                summary["scanned_mrs"] += 1
                iid = mr.get("iid")
                head_sha = mr.get("sha")
                mr_target = mr.get("target_branch") or target_branch
                if (
                    type(iid) is not int
                    or iid <= 0
                    or not isinstance(head_sha, str)
                    or not SHA.fullmatch(head_sha)
                    or mr_target != target_branch
                ):
                    continue
                context_hint = (
                    description_digest(mr.get("description")) if include_description else None
                )
                try:
                    created = enqueue_premerge(
                        store,
                        repo_id,
                        iid,
                        head_sha.lower(),
                        context_hint,
                        target_branch=target_branch,
                    )
                except Exception as error:
                    summary["errors"] += 1
                    LOGGER.warning(
                        "打开中 MR 巡检补录失败：repo=%s mr=!%s error=%s",
                        repo["name"],
                        iid,
                        type(error).__name__,
                    )
                    continue
                if created:
                    summary["enqueued"] += 1
                    LOGGER.info(
                        "打开中 MR 巡检补录成功：repo=%s mr=!%s branch=%s sha=%s",
                        repo["name"],
                        iid,
                        target_branch,
                        head_sha[:8].lower(),
                    )
    return summary
