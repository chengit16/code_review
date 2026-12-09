"""验证打开中 MR 定时巡检补录、幂等去重、多 Worker 主节点选举与单仓故障隔离。"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from fastapi.testclient import TestClient
from ocr_manager.config import Settings
from ocr_manager.premerge_reconciler import reconcile_opened_premerge_mrs
from ocr_manager.secrets import SecretBox
from test_gitlab_gate import SHA_1, SHA_2, _setup_premerge_repo


class _FakeGitLab:
    """可控的合成 GitLab 客户端，避免测试访问真实外部网络。"""

    def __init__(self, responses: dict[tuple[int, str], list[dict[str, Any]] | Exception]) -> None:
        self._responses = responses
        self.calls: list[tuple[int, str, datetime | None]] = []

    def list_opened_merge_requests(
        self,
        project_id: int,
        target_branch: str,
        *,
        updated_after: datetime | None = None,
        per_page: int = 50,
    ) -> list[dict[str, Any]]:
        _ = per_page
        self.calls.append((project_id, target_branch, updated_after))
        result = self._responses.get((project_id, target_branch), [])
        if isinstance(result, Exception):
            raise result
        return result


def test_reconciler_enqueues_missed_mr_is_idempotent_and_tracks_new_sha(
    client: TestClient, settings: Settings
) -> None:
    """漏接 Webhook 的打开中 MR 应自动补建评审与待同步门禁，同 SHA 重复巡检幂等。"""

    store, repo_id = _setup_premerge_repo(client, settings)
    repo = store.get_repository(repo_id)
    assert repo is not None
    project_id = int(repo["project_id"])
    branch = str(repo["target_branch"])

    fake = _FakeGitLab(
        {
            (project_id, branch): [
                {
                    "iid": 901,
                    "sha": SHA_1,
                    "target_branch": branch,
                    "description": "修复金额显示",
                }
            ]
        }
    )

    first = reconcile_opened_premerge_mrs(
        store, settings, client_factory=lambda _u, _t: fake  # type: ignore[arg-type,return-value]
    )
    assert first == {"scanned_repos": 1, "scanned_mrs": 1, "enqueued": 1, "errors": 0}

    # 再次巡检同一 SHA 必须幂等，不重复建单。
    second = reconcile_opened_premerge_mrs(
        store, settings, client_factory=lambda _u, _t: fake  # type: ignore[arg-type,return-value]
    )
    assert second == {"scanned_repos": 1, "scanned_mrs": 1, "enqueued": 0, "errors": 0}

    with store.connection() as db:
        job = db.execute(
            "SELECT id, mr_iid, commit_sha, status FROM review_jobs "
            "WHERE repository_id=? AND mr_iid=901 AND superseded=0",
            (repo_id,),
        ).fetchone()
        assert job is not None
        assert job["commit_sha"] == SHA_1
        assert job["status"] == "queued"
        gate = db.execute(
            "SELECT decision, sync_status FROM gitlab_gate_states WHERE job_id=?",
            (job["id"],),
        ).fetchone()
        assert gate is not None
        assert gate["decision"] == "pending"
        assert gate["sync_status"] == "pending"

    # MR 推送新提交 SHA_2 后，巡检应作废旧任务并为新提交建立门禁任务。
    fake_v2 = _FakeGitLab(
        {
            (project_id, branch): [
                {
                    "iid": 901,
                    "sha": SHA_2,
                    "target_branch": branch,
                    "description": "修复金额显示",
                }
            ]
        }
    )
    third = reconcile_opened_premerge_mrs(
        store, settings, client_factory=lambda _u, _t: fake_v2  # type: ignore[arg-type,return-value]
    )
    assert third["enqueued"] == 1
    with store.connection() as db:
        rows = db.execute(
            "SELECT commit_sha, superseded FROM review_jobs "
            "WHERE repository_id=? AND mr_iid=901 ORDER BY id",
            (repo_id,),
        ).fetchall()
    assert [(r["commit_sha"], r["superseded"]) for r in rows] == [(SHA_1, 1), (SHA_2, 0)]


def test_reconciler_multi_worker_leader_election_and_error_isolation(
    client: TestClient, settings: Settings
) -> None:
    """多 Worker 下仅主节点执行巡检并在主节点停止后切换；单仓拉取失败不影响其他仓库。"""

    store, repo_id_1 = _setup_premerge_repo(client, settings)
    repo_1 = store.get_repository(repo_id_1)
    assert repo_1 is not None

    # 新增第二个开启合并前审查的仓库，验证单仓报错不阻断第二个仓库。
    repo_id_2 = store.add_repository(
        {
            "name": "repo-reconcile-2",
            "gitlab_url": "https://gitlab.example.com",
            "project_id": int(repo_1["project_id"]) + 99,
            "remote_url": "https://gitlab.example.com/team/repo-reconcile-2.git",
            "target_branch": "main",
            "auth_kind": "secret",
            "webhook_secret": SecretBox(settings.master_key).encrypt("sec-2"),
            "feishu_webhook": "",
            "feishu_target_id": None,
            "path_with_namespace": "team/repo-reconcile-2",
            "gitlab_token_ciphertext": SecretBox(settings.master_key).encrypt("tok-2"),
            "enable_merge_requests": 0,
            "enable_default_branch_pushes": 1,
        }
    )
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            """INSERT INTO premerge_settings
            (repository_id, enabled, include_description, context_paths)
            VALUES(?, 1, 0, '[]') ON CONFLICT(repository_id) DO UPDATE SET enabled=1""",
            (repo_id_2,),
        )
        expires = datetime.now(UTC) + timedelta(minutes=5)
        db.execute(
            """INSERT INTO worker_nodes(worker_id, host_label, pid, status, lease_expires_at)
            VALUES
              ('worker-1', 'h1', 1001, 'active', ?),
              ('worker-2', 'h1', 1002, 'active', ?)""",
            (expires, expires),
        )

    fake = _FakeGitLab(
        {
            (int(repo_1["project_id"]), str(repo_1["target_branch"])): httpx.ConnectError(
                "simulated network flap"
            ),
            (int(repo_1["project_id"]) + 99, "main"): [
                {"iid": 42, "sha": SHA_1, "target_branch": "main", "description": ""}
            ],
        }
    )

    # worker-2 不是主节点，不发起外部拉取。
    skipped = reconcile_opened_premerge_mrs(
        store,
        settings,
        worker_id="worker-2",
        client_factory=lambda _u, _t: fake,  # type: ignore[arg-type,return-value]
    )
    assert skipped == {"scanned_repos": 0, "scanned_mrs": 0, "enqueued": 0, "errors": 0}
    assert fake.calls == []

    # worker-1 停机后，worker-2 自动接管巡检，且 repo-1 报错不影响 repo-2 补录成功。
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("UPDATE worker_nodes SET status='stopped' WHERE worker_id='worker-1'")

    failover = reconcile_opened_premerge_mrs(
        store,
        settings,
        worker_id="worker-2",
        client_factory=lambda _u, _t: fake,  # type: ignore[arg-type,return-value]
    )
    assert failover == {"scanned_repos": 2, "scanned_mrs": 1, "enqueued": 1, "errors": 1}
