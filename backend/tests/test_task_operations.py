"""验证任务全量检索、时间边界及报告权限和敏感内容过滤。"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from ocr_manager.config import Settings
from ocr_manager.storage import Store


def populate(client: TestClient, settings: Settings, count: int = 251) -> tuple[Store, int]:
    """创建合成历史，所有接口验证只使用测试数据库。"""

    response = client.post("/api/repositories", headers={"X-Admin-Token": settings.admin_token},
                           json={"name": "检索项目", "gitlab_url": "https://gitlab.example.test",
                                 "project_id": 42, "remote_url": "git@gitlab.example.test:a/b.git",
                                 "target_branch": "main", "webhook_token": "test-webhook-token"})
    repository_id = response.json()["id"]
    store = Store.from_settings(settings)
    for number in range(1, count + 1):
        store.add_event(repository_id, number, None, None, None)
        event = store.next_event()
        assert event is not None
        sha = f"{number:040x}"
        store.finish_event(event["id"], [sha], {sha: ("snapshot", "")}, None)
    return store, repository_id


def test_search_reaches_old_tasks_and_validates_ranges(
    client: TestClient, settings: Settings,
) -> None:
    """第十一页仍可见旧任务；参数不进入 SQL 表达式且时间区间必须有效。"""

    _store, repository_id = populate(client, settings)
    headers = {"X-Admin-Token": settings.admin_token}
    assert client.get("/api/task-search").status_code == 401
    result = client.get("/api/task-search?page=11", headers=headers).json()
    assert result["total"] == 251
    assert [item["id"] for item in result["items"]] == [1]
    response = client.get("/api/task-search", headers=headers, params={
        "repository_id": repository_id, "mr_iid": 1, "target_branch": "main", "sha": "0000",
    })
    assert response.json()["items"][0]["id"] == 1
    assert client.get("/api/task-search?sha=%27&page_size=1000", headers=headers).status_code == 422
    assert client.get("/api/task-search?since=2026-02-01&until=2026-01-01",
                      headers=headers).status_code == 422


def test_event_filter_includes_linked_history_and_reused_tasks(
    client: TestClient, settings: Settings,
) -> None:
    """事件筛选沿用持久化关联，兼容旧版本和复用记录，并用于相邻任务。"""

    store, _repository_id = populate(client, settings, 3)
    with store.connection() as db:
        db.execute("UPDATE review_jobs SET superseded=1 WHERE id=1")
        db.execute(
            "INSERT INTO review_event_links (event_id, job_id, relation) VALUES (1, 2, 'reused')"
        )
    headers = {"X-Admin-Token": settings.admin_token}
    response = client.get("/api/task-search?event_id=1", headers=headers)
    assert response.status_code == 200
    assert [item["id"] for item in response.json()["items"]] == [2, 1]
    reply = client.get("/api/jobs/1/neighbors?event_id=1", headers=headers)
    assert reply.json() == {"previous_id": 2, "next_id": None}
    assert client.get("/api/task-search?event_id=0", headers=headers).status_code == 422
    assert client.get("/api/task-search?event_id=1").status_code == 401


def test_report_omits_thinking_paths_and_credentials(
    client: TestClient, settings: Settings,
) -> None:
    """下载固定投影，不因模型返回嵌套字段而包含推理或管理凭据。"""

    store, _repository_id = populate(client, settings, 1)
    job = store.next_job()
    assert job is not None
    payload: dict[str, Any] = {"comments": [{"path": "a.py", "content": settings.admin_token,
                                            "thinking": "private-reasoning"}],
                               "manifest": {"terminal_state": "complete", "coverage": {
                                   "selected": [{"thinking": "private-reasoning"}],
                               }}}
    store.finish_job(job["id"], "complete", "/private/internal/result.json", payload, None)
    assert client.get("/api/jobs/1/report").status_code == 401
    response = client.get("/api/jobs/1/report", headers={"X-Admin-Token": settings.admin_token})
    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    for secret in (settings.admin_token, "private-reasoning", "/private/internal"):
        assert secret not in response.text
    assert "[REDACTED]" in response.text


def test_neighbors_cross_pages_and_missing_ids(client: TestClient, settings: Settings) -> None:
    """编号不连续且相邻任务在另一页时，仍按列表降序导航并明确首尾。"""

    store, _ = populate(client, settings, 31)
    headers = {"X-Admin-Token": settings.admin_token}
    with store.connection() as db:
        db.execute("DELETE FROM review_jobs WHERE id=6")
    items = client.get("/api/task-search", headers=headers).json()["items"]
    assert items[-1]["id"] == 7
    assert client.get("/api/jobs/7/neighbors?page=1&page_size=25", headers=headers).json() == {
        "previous_id": 8, "next_id": 5,
    }
    assert client.get("/api/jobs/31/neighbors", headers=headers).json() == {
        "previous_id": None, "next_id": 30,
    }
    assert client.get("/api/jobs/1/neighbors", headers=headers).json() == {
        "previous_id": 2, "next_id": None,
    }
    assert client.get("/api/jobs/6/neighbors", headers=headers).status_code == 404


def test_neighbors_share_all_search_filters(client: TestClient, settings: Settings) -> None:
    """筛选后的邻项与列表一致，当前任务状态改变时仍可继续查看该筛选范围。"""

    store, repository_id = populate(client, settings, 8)
    with store.connection() as db:
        db.execute("""UPDATE review_jobs SET status='partial', target_branch='develop',
                   mr_iid=99, commit_sha='abcd' || substr(commit_sha, 5),
                   created_at='2026-09-25 12:00:00' WHERE id IN (2, 7)""")
    headers = {"X-Admin-Token": settings.admin_token}
    filters: dict[str, Any] = {
        "repository_id": repository_id, "status": "partial", "target_branch": "develop",
        "mr_iid": 99, "sha": "ABCD", "since": "2026-09-25T19:00:00+08:00",
        "until": "2026-09-25T13:00:00Z",
    }
    for params in ({key: value} for key, value in filters.items()):
        items = client.get("/api/task-search", headers=headers, params=params).json()["items"]
        ids = [item["id"] for item in items]
        assert client.get("/api/jobs/5/neighbors", headers=headers, params=params).json() == {
            "previous_id": min((item for item in ids if item > 5), default=None),
            "next_id": max((item for item in ids if item < 5), default=None),
        }
    assert client.get("/api/jobs/5/neighbors", headers=headers, params=filters).json() == {
        "previous_id": 7, "next_id": 2,
    }
    assert client.get("/api/jobs/5/neighbors", headers=headers,
                      params={"status": "failed"}).json() == {
        "previous_id": None, "next_id": None,
    }


@pytest.mark.parametrize("query", ["sha=%27", "repository_id=0", "status=unknown",
                                     "since=2026-02-01&until=2026-01-01"])
def test_neighbors_validate_filters_and_auth(
    client: TestClient, settings: Settings, query: str,
) -> None:
    """只读导航仍须认证，并使用列表相同的字段及时间范围校验。"""

    assert client.get("/api/jobs/1/neighbors").status_code == 401
    assert client.get(f"/api/jobs/1/neighbors?{query}",
                      headers={"X-Admin-Token": settings.admin_token}).status_code == 422


def test_task_list_and_detail_return_persisted_commit_author(
    client: TestClient, settings: Settings,
) -> None:
    """列表与详情复用 Git 作者事实；历史缺失值不冒充处理人或 MR 发起人。"""

    store, _ = populate(client, settings, 2)
    headers = {"X-Admin-Token": settings.admin_token}
    with store.connection() as db:
        db.execute("UPDATE review_jobs SET commit_author=? WHERE id=1", ("测试提交人",))
    response = client.get("/api/task-search", headers=headers)
    assert response.status_code == 200
    items = {item["id"]: item for item in response.json()["items"]}
    assert items[1]["commit_author"] == "测试提交人"
    assert items[2]["commit_author"] is None
    for job_id, author in ((1, "测试提交人"), (2, None)):
        detail = client.get(f"/api/jobs/{job_id}", headers=headers)
        assert detail.status_code == 200
        assert detail.json()["commit_author"] == author


def test_author_filter_applies_before_task_pagination_and_navigation(
    client: TestClient, settings: Settings,
) -> None:
    """下拉选项取全量历史且去重，完整姓名筛选不匹配相似姓名，旧片段链接可用。"""

    store, repository_id = populate(client, settings, 5)
    with store.connection() as db:
        db.execute("UPDATE review_jobs SET commit_author='ALICE_甲' WHERE id IN (1, 3)")
        db.execute("UPDATE review_jobs SET commit_author='aliceX甲' WHERE id=4")
        db.execute("UPDATE review_jobs SET commit_author=' ALICE_甲乙 ' WHERE id=5")
    headers = {"X-Admin-Token": settings.admin_token}
    authors = "/api/review-authors"
    author_scope = {"scope": "tasks", "repository_id": repository_id}
    assert client.get(authors, params=author_scope).status_code == 401
    assert client.get(authors, headers=headers, params=author_scope).json() == [
        "ALICE_甲", "ALICE_甲乙", "aliceX甲",
    ]
    assert client.get(authors, headers=headers,
                      params=author_scope | {"repository_id": 999}).json() == []
    scope = {"repository_id": repository_id, "author": "ALICE_甲", "page_size": 1}
    for page, job in ((1, 3), (2, 1)):
        result = client.get("/api/task-search", headers=headers,
                            params=scope | {"page": page}).json()
        assert result["total"] == result["status_counts"]["queued"] == 2
        assert [item["id"] for item in result["items"]] == [job]
    assert client.get("/api/jobs/3/neighbors", headers=headers, params=scope).json() == {
        "previous_id": None, "next_id": 1,
    }
    legacy = client.get("/api/task-search", headers=headers,
                        params={"commit_author": "  alice_  "}).json()
    assert [item["id"] for item in legacy["items"]] == [5, 3, 1]
