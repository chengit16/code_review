"""验证合并前版本队列、Webhook 鉴权及旧结果失效边界。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from ocr_manager import worker
from ocr_manager.config import Settings
from ocr_manager.premerge import (
    description_digest,
    enqueue_premerge,
    finish_premerge,
    next_premerge,
    premerge_is_current,
    retry_premerge,
)
from ocr_manager.storage import Store

ADMIN = {"X-Admin-Token": "test-admin-token"}
WEBHOOK = {"X-Gitlab-Token": "webhook-secret-123456", "X-Gitlab-Event": "Merge Request Hook"}


def create_repository(client: TestClient) -> int:
    """测试项目只保存在临时 SQLite，不访问外部 GitLab。"""

    response = client.post("/api/repositories", headers=ADMIN, json={
        "name": "合并前项目", "gitlab_url": "https://gitlab.example.test",
        "project_id": 42, "remote_url": "git@gitlab.example.test:team/repo.git",
        "target_branch": "main", "auth_kind": "secret",
        "webhook_token": "webhook-secret-123456",
    })
    assert response.status_code == 201, response.text
    return int(response.json()["id"])


def payload(head: str, action: str = "update") -> dict[str, Any]:
    """构造 GitLab MR 更新所需的最小可信字段。"""

    return {"object_kind": "merge_request", "project": {"id": 42},
            "object_attributes": {"action": action, "iid": 7,
                                  "target_project_id": 42, "target_branch": "main",
                                  "last_commit": {"id": head}}}


@pytest.mark.parametrize("action", ["open", "reopen", "update"])
def test_unmerged_mr_triggers_independently_of_postmerge_switch(
    client: TestClient, action: str,
) -> None:
    """合并后开关关闭时，目标分支匹配的 MR 事件仍可独立触发合并前审查。"""

    repo_id = create_repository(client)
    assert client.post(f"/api/repositories/{repo_id}", headers=ADMIN, json={
        "enable_merge_requests": False,
    }).status_code == 200
    assert client.put(f"/api/repositories/{repo_id}/premerge", headers=ADMIN,
                      json={"enabled": True}).status_code == 200
    # 开启配置不扫描 GitLab 现有 MR；仅接收符合项目与目标分支的事件。
    assert client.get("/api/premerge-reviews", headers=ADMIN).json() == []
    body = payload("a" * 40, action)
    body["object_attributes"]["target_branch"] = "other"
    url = f"/api/webhooks/gitlab/{repo_id}"
    assert client.post(url, headers=WEBHOOK, json=body).json() == {"status": "ignored"}
    assert client.get("/api/premerge-reviews", headers=ADMIN).json() == []
    body["object_attributes"]["target_branch"] = "main"
    assert client.post(url, headers=WEBHOOK, json=body).json() == {"status": "queued"}
    assert client.post(url, headers=WEBHOOK, json=body).json() == {"status": "duplicate"}
    reviews = client.get("/api/premerge-reviews", headers=ADMIN).json()
    assert len(reviews) == 1
    assert reviews[0]["mr_iid"] == 7 and reviews[0]["status"] == "queued"


def test_premerge_is_opt_in_and_versions_supersede(client: TestClient,
                                                    settings: Settings) -> None:
    """默认关闭；新 SHA 使运行中的旧版本失效，迟到结果不能复活。"""

    repo_id = create_repository(client)
    url = f"/api/webhooks/gitlab/{repo_id}"
    first = "a" * 40
    assert client.post(url, headers=WEBHOOK, json=payload(first)).json() == {
        "status": "ignored"}
    assert client.put(f"/api/repositories/{repo_id}/premerge", headers=ADMIN,
                      json={"enabled": True}).status_code == 200
    assert client.post(url, headers=WEBHOOK, json=payload(first)).json() == {
        "status": "queued"}
    assert client.post(url, headers=WEBHOOK, json=payload(first)).json() == {
        "status": "duplicate"}
    store = Store.from_settings(settings)
    claimed = next_premerge(store)
    assert claimed is not None and claimed["attempts"] == 1
    assert premerge_is_current(store, claimed["id"])
    assert client.post(url, headers=WEBHOOK, json=payload("b" * 40)).json() == {
        "status": "queued"}
    assert not premerge_is_current(store, claimed["id"])
    finish_premerge(store, claimed["id"], "complete", first, {"comments": []},
                    "old/result.json", [], None)
    rows = client.get("/api/premerge-reviews", headers=ADMIN).json()
    assert [(row["head_sha"], row["status"]) for row in rows] == [
        ("b" * 40, "queued"), (first, "superseded")]
    assert rows[1]["result_json"] is None
    assert client.get(f"/api/premerge-reviews/{claimed['id']}", headers=ADMIN).json()[
        "status"] == "superseded"


def test_premerge_webhook_rejects_wrong_project_and_bad_sha(client: TestClient) -> None:
    """未鉴权载荷及错误项目/版本均不能生成合并前任务。"""

    repo_id = create_repository(client)
    client.put(f"/api/repositories/{repo_id}/premerge", headers=ADMIN,
               json={"enabled": True})
    url = f"/api/webhooks/gitlab/{repo_id}"
    assert client.post(url, headers={"X-Gitlab-Token": "wrong",
                                     "X-Gitlab-Event": "Merge Request Hook"},
                       json=payload("a" * 40)).status_code == 401
    wrong = payload("a" * 40)
    wrong["project"] = {"id": 999}
    assert client.post(url, headers=WEBHOOK, json=wrong).status_code == 403
    assert client.post(url, headers=WEBHOOK, json=payload("bad")).status_code == 422
    assert client.get("/api/premerge-reviews", headers=ADMIN).json() == []


def test_premerge_recover_and_current_result(client: TestClient, settings: Settings) -> None:
    """Worker 中断后只恢复当前版本，并保存可供页面读取的安全投影。"""

    repo_id = create_repository(client)
    client.put(f"/api/repositories/{repo_id}/premerge", headers=ADMIN,
               json={"enabled": True})
    store = Store.from_settings(settings)
    assert enqueue_premerge(store, repo_id, 7, "a" * 40)
    claimed = next_premerge(store)
    assert claimed is not None
    with store.worker_owner():
        store.recover()
    claimed = next_premerge(store)
    assert claimed is not None and claimed["attempts"] == 2
    result = {"comments": [{"path": "src/a.py", "content": "检查边界",
                            "severity": "high", "start_line": 2, "secret": "excluded"}],
              "manifest": {"terminal_state": "complete", "coverage": {}},
              "preview": {"reviewable_count": 1}}
    finish_premerge(store, claimed["id"], "complete", "b" * 40, result,
                    "runs/result.json", [{"path": "src/a.py"}], None)
    detail = client.get(f"/api/premerge-reviews/{claimed['id']}", headers=ADMIN).json()
    assert detail["status"] == "complete"
    assert json.loads(detail["result_json"])["comments"][0] == {
        "path": "src/a.py", "content": "检查边界", "severity": "high", "start_line": 2}


def test_premerge_cancel_and_retry_latest_version(client: TestClient,
                                                   settings: Settings) -> None:
    """停止会使运行版本失效，只有最新终态版本可以建立新的审查记录。"""

    repo_id = create_repository(client)
    client.put(f"/api/repositories/{repo_id}/premerge", headers=ADMIN,
               json={"enabled": True})
    store = Store.from_settings(settings)
    assert enqueue_premerge(store, repo_id, 7, "a" * 40)
    claimed = next_premerge(store)
    assert claimed is not None
    cancelled = client.post(f"/api/premerge-reviews/{claimed['id']}/cancel", headers=ADMIN)
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "stopping"
    unified_id = client.get(f"/api/premerge-reviews/{claimed['id']}",headers=ADMIN).json()["job_id"]
    store.finish_job(unified_id,"cancelled",None,None,"用户请求停止评审")
    assert not premerge_is_current(store, claimed["id"])

    retried = client.post(f"/api/premerge-reviews/{claimed['id']}/retry", headers=ADMIN)
    assert retried.status_code == 200
    queued_id = retried.json()["review_id"]
    assert queued_id == claimed["id"]
    assert retry_premerge(store, claimed["id"]) is None
    rows = client.get("/api/premerge-reviews", headers=ADMIN).json()
    assert [(row["id"], row["status"]) for row in rows] == [(queued_id, "queued")]


def test_closed_mr_invalidates_without_postmerge_enabled(client: TestClient) -> None:
    """关闭 MR 时不依赖合并后开关，已有预审必须失效且不新建复核任务；重新打开可再次入队。"""

    repo_id = create_repository(client)
    client.put(f"/api/repositories/{repo_id}/premerge", headers=ADMIN,
               json={"enabled": True})
    client.patch(f"/api/repositories/{repo_id}", headers=ADMIN,
                 json={"enable_merge_requests": False})
    url = f"/api/webhooks/gitlab/{repo_id}"
    client.post(url, headers=WEBHOOK, json=payload("a" * 40))
    assert client.post(url, headers=WEBHOOK, json=payload("a" * 40, "close")).json() == {
        "status": "ignored"}
    assert [row["status"] for row in client.get("/api/premerge-reviews",
            headers=ADMIN).json()] == ["superseded"]
    jobs = client.get("/api/jobs", headers=ADMIN).json()
    assert len(jobs) == 1
    assert jobs[0]["status"] == "cancelled"
    detail = client.get(f"/api/jobs/{jobs[0]['id']}", headers=ADMIN).json()
    assert detail["superseded"] == 1
    assert client.post(url, headers=WEBHOOK, json=payload("a" * 40, "reopen")).json() == {
        "status": "queued"}
    assert [row["status"] for row in client.get("/api/premerge-reviews",
            headers=ADMIN).json()] == ["queued", "superseded"]


def test_worker_uses_full_range_and_requeues_authoritative_head(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """外部替身验证完整范围、结束复核与乱序事件恢复，不访问真实服务。"""

    repo_id = create_repository(client)
    client.patch(f"/api/repositories/{repo_id}", headers=ADMIN,
                 json={"gitlab_token": "synthetic-gitlab-token"})
    client.put(f"/api/repositories/{repo_id}/premerge", headers=ADMIN,
               json={"enabled": True})
    store = Store.from_settings(settings)
    current = "a" * 40
    seen: list[tuple[str, str | None]] = []

    class FakeGitLab:
        """返回当前可信 MR 头；同一调用支持提交更新模拟。"""

        def __init__(self, *_args: Any) -> None:
            pass

        def check_access(self, *_args: Any) -> None:
            pass

        def get_merge_request(self, *_args: Any) -> dict[str, Any]:
            return {"state": "opened", "sha": current, "target_branch": "main",
                    "target_project_id": 42,
                    "diff_refs": {"base_sha": "b" * 40, "head_sha": current}}

    class FakeGit:
        """记录隔离 checkout 基准，其他查询不启动 Git 子进程。"""

        def __init__(self, *_args: Any) -> None:
            pass

        def fetch(self) -> None:
            pass

        def fetch_mr_head(self, _iid: int, _sha: str) -> None:
            pass

        def is_range_base(self, _base: str, _head: str) -> bool:
            return True

        def checkout(self, sha: str, _target: Path) -> None:
            assert sha == "b" * 40

        def range_changed_files(self, _base: str, _head: str) -> list[dict[str, Any]]:
            return [{"path": "app.py", "added": 2, "deleted": 0}]

        def remove_checkout(self, _target: Path) -> None:
            pass

    def fake_review(_settings: Settings, _checkout: Path, _run: Path, head: str,
                    *_args: Any, base_sha: str | None = None,
                    background: str | None = None,
                    **_kwargs: Any) -> tuple[str, dict[str, Any]]:
        seen.append((head, base_sha))
        assert background is None
        return "complete", {"comments": [], "manifest": {"terminal_state": "complete"}}

    monkeypatch.setattr(worker, "GitLabClient", FakeGitLab)
    monkeypatch.setattr(worker, "GitRepository", FakeGit)
    monkeypatch.setattr(worker, "run_review", fake_review)
    enqueue_premerge(store, repo_id, 7, current)
    claimed = next_premerge(store)
    assert claimed is not None
    worker.review_premerge(store, settings, claimed)
    assert seen == [(current, "b" * 40)]
    assert client.get("/api/premerge-reviews", headers=ADMIN).json()[0]["status"] == "complete"
    # 晚到的旧 webhook 不允许审查错误范围；Worker 补回 GitLab 当前头后重新排队。
    enqueue_premerge(store, repo_id, 7, "c" * 40)
    current = "d" * 40
    claimed = next_premerge(store)
    assert claimed is not None
    worker.review_premerge(store, settings, claimed)
    assert len(seen) == 1
    newest = client.get("/api/premerge-reviews", headers=ADMIN).json()[0]
    assert newest["status"] == "queued" and newest["head_sha"] == current


def test_premerge_freezes_verified_context_and_invalidates_changed_settings(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """MR 描述与仓库文档在可信头上读取；配置变更立即使旧结论失效。"""

    repo_id = create_repository(client)
    client.patch(f"/api/repositories/{repo_id}", headers=ADMIN,
                 json={"gitlab_token": "synthetic-gitlab-token"})
    endpoint = f"/api/repositories/{repo_id}/premerge"
    assert client.put(endpoint, headers=ADMIN, json={"enabled": True,
        "include_description": True, "context_paths": ["docs/spec.md"]}).status_code == 200
    assert client.put(endpoint, headers=ADMIN, json={"enabled": True,
        "context_paths": ["../secret.md"]}).status_code == 422
    head, base = "a" * 40, "b" * 40
    description = "必须拒绝未授权请求"
    captured: list[str | None] = []

    class FakeGitLab:
        """只返回 Worker 复核后的当前 MR，不依赖 Webhook 描述。"""

        def __init__(self, *_args: Any) -> None:
            pass

        def check_access(self, *_args: Any) -> None:
            pass

        def get_merge_request(self, *_args: Any) -> dict[str, Any]:
            return {"state": "opened", "sha": head, "description": description,
                    "target_branch": "main", "target_project_id": 42,
                    "diff_refs": {"base_sha": base, "head_sha": head}}

    class FakeGit:
        """确认业务文档来自不可变 MR 头，返回合成内容。"""

        def __init__(self, *_args: Any) -> None:
            pass

        def fetch(self) -> None:
            pass

        def fetch_mr_head(self, _iid: int, _sha: str) -> None:
            pass

        def is_range_base(self, _base: str, _head: str) -> bool:
            return True

        def read_context_file(self, sha: str, path: str, limit: int) -> str:
            assert (sha, path, limit) == (head, "docs/spec.md", 1600)
            return "接口必须验证身份"

        def checkout(self, _sha: str, _target: Path) -> None:
            pass

        def range_changed_files(self, _base: str, _head: str) -> list[dict[str, Any]]:
            return []

        def remove_checkout(self, _target: Path) -> None:
            pass

    def fake_review(_settings: Settings, _checkout: Path, _run: Path, _head: str,
                    *_args: Any, base_sha: str | None = None,
                    background: str | None = None,
                    **_kwargs: Any) -> tuple[str, dict[str, Any]]:
        nonlocal description
        assert base_sha == base
        captured.append(background)
        if len(captured) == 2:
            description = "审查中修改后的描述"
        return "complete", {"comments": [], "manifest": {"terminal_state": "complete"}}

    monkeypatch.setattr(worker, "GitLabClient", FakeGitLab)
    monkeypatch.setattr(worker, "GitRepository", FakeGit)
    monkeypatch.setattr(worker, "run_review", fake_review)
    store = Store.from_settings(settings)
    assert enqueue_premerge(store, repo_id, 7, head, description_digest(description))
    claimed = next_premerge(store)
    assert claimed is not None
    worker.review_premerge(store, settings, claimed)
    assert captured == ["MR 描述:\n必须拒绝未授权请求\n\n仓库文档 docs/spec.md:\n接口必须验证身份"]
    detail = client.get(f"/api/premerge-reviews/{claimed['id']}", headers=ADMIN).json()
    context = json.loads(detail["context_json"])
    assert [item["label"] for item in context["sources"]] == ["MR 描述", "docs/spec.md"]
    assert "必须拒绝" not in detail["context_json"]
    assert client.put(endpoint, headers=ADMIN, json={"enabled": True,
        "include_description": True, "context_paths": []}).status_code == 200
    rows = client.get("/api/premerge-reviews", headers=ADMIN).json()
    assert [row["status"] for row in rows[:2]] == ["queued", "superseded"]
    claimed = next_premerge(store)
    assert claimed is not None
    worker.review_premerge(store, settings, claimed)
    rows = client.get("/api/premerge-reviews", headers=ADMIN).json()
    assert [row["status"] for row in rows[:3]] == ["queued", "superseded", "superseded"]
    assert "仓库文档" not in (captured[1] or "")


def test_same_sha_description_update_requeues_review(
    client: TestClient, settings: Settings,
) -> None:
    """描述变化即使不产生新提交，也必须重新运行背景评审。"""

    repo_id = create_repository(client)
    client.put(f"/api/repositories/{repo_id}/premerge", headers=ADMIN,
               json={"enabled": True, "include_description": True})
    url = f"/api/webhooks/gitlab/{repo_id}"
    first = payload("a" * 40)
    first["object_attributes"]["description"] = "原需求"
    assert client.post(url, headers=WEBHOOK, json=first).json()["status"] == "queued"
    assert client.post(url, headers=WEBHOOK, json=first).json()["status"] == "duplicate"
    changed = payload("a" * 40)
    changed["object_attributes"]["description"] = "新需求"
    assert client.post(url, headers=WEBHOOK, json=changed).json()["status"] == "queued"
    rows = client.get("/api/premerge-reviews", headers=ADMIN).json()
    assert [row["status"] for row in rows] == ["queued", "superseded"]
    assert Store.from_settings(settings).get_repository(repo_id) is not None


def test_save_premerge_setting_ignores_deleted_legacy_rows_and_merged_mrs(
    client: TestClient, settings: Settings,
) -> None:
    """历史任务被删除后遗留 premerge_reviews 不得导致 500，且已合并 MR 不再重复排队。"""

    repo_id = create_repository(client)
    endpoint = f"/api/repositories/{repo_id}/premerge"
    assert client.put(endpoint, headers=ADMIN, json={"enabled": True}).status_code == 200
    store = Store.from_settings(settings)

    # 1. 创建一个将被删除的历史 MR 任务、一个已合并 MR 任务和一个仍打开的 MR 任务。
    deleted_legacy = enqueue_premerge(store, repo_id, 701, "1" * 40, None)
    merged_legacy = enqueue_premerge(store, repo_id, 702, "2" * 40, None)
    open_legacy = enqueue_premerge(store, repo_id, 703, "3" * 40, None)
    assert deleted_legacy and merged_legacy and open_legacy

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        # 模拟管理员删除 MR 701 的终态任务（review_jobs 删除，premerge_reviews 保留）。
        db.execute(
            "DELETE FROM review_jobs WHERE repository_id=? AND mr_iid=701",
            (repo_id,),
        )
        db.execute(
            "UPDATE premerge_reviews SET status='superseded' WHERE repository_id=? AND mr_iid=701",
            (repo_id,),
        )
        # 模拟 MR 702 已完成且已合并，MR 703 已完成但仍处于打开状态。
        db.execute(
            "UPDATE review_jobs SET status='complete', mr_state='merged' "
            "WHERE repository_id=? AND mr_iid=702",
            (repo_id,),
        )
        db.execute(
            "UPDATE review_jobs SET status='complete', mr_state='opened' "
            "WHERE repository_id=? AND mr_iid=703",
            (repo_id,),
        )

    # 2. 修改合并前背景配置必须返回 200，而不是因重挂 deleted_legacy 触发 23505 唯一冲突。
    saved = client.put(
        endpoint,
        headers=ADMIN,
        json={"enabled": True, "include_description": True, "context_paths": []},
    )
    assert saved.status_code == 200
    assert saved.json()["include_description"] is True

    # 3. 仅有打开状态的 MR 703 被重新排队；已合并的 MR 702 保持原状、已删除的 MR 701 不被复活。
    with store.connection() as db:
        active_mrs = [
            int(row["mr_iid"])
            for row in db.execute(
                """SELECT mr_iid FROM review_jobs
                WHERE repository_id=? AND source='premerge' AND superseded=0
                ORDER BY mr_iid""",
                (repo_id,),
            ).fetchall()
        ]
        queued_mrs = [
            int(row["mr_iid"])
            for row in db.execute(
                """SELECT mr_iid FROM review_jobs
                WHERE repository_id=? AND source='premerge' AND status='queued'
                ORDER BY mr_iid""",
                (repo_id,),
            ).fetchall()
        ]
    assert active_mrs == [702, 703]
    assert queued_mrs == [703]
