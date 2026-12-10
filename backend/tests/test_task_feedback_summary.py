"""临时数据库验证列表与详情的反馈计数；不修改真实任务或调用外部服务。"""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from ocr_manager.api import create_app
from ocr_manager.config import Settings
from ocr_manager.storage import Store
from test_review_conclusions import recovered as recovered
from test_review_recovery import ADMIN
from test_task_issue_summary import _seed
from test_task_operations import populate


def test_feedback_counts_findings_not_problem_states(
    client: TestClient, settings: Settings,
) -> None:
    """同问题多条发现分别计数，问题被忽略不会伪造忽略反馈，历史修复仍属未评价。"""

    store, _ = populate(client, settings, 3)
    _seed(store, 1, [{"path": "a.py", "content": "同一合成问题"}] * 5)
    _seed(store, 2, [])
    with store.connection() as db:
        db.execute("UPDATE review_issues SET status='ignored'")
        choices = ["helpful", "helpful", "false_positive", "ignored", "fixed"]
        for index, verdict in enumerate(choices):
            db.execute("INSERT INTO review_feedback(job_id,comment_index,verdict) VALUES(1,?,?)",
                       (index, verdict))
    headers = {"X-Admin-Token": settings.admin_token}
    rows = {item["id"]: item for item in client.get(
        "/api/task-search", headers=headers).json()["items"]}
    assert rows[1]["issue_summary"]["ignored_count"] == 1
    assert rows[1]["feedback_summary"] == {
        "available": True, "total": 5, "helpful": 2, "false_positive": 1,
        "ignored": 1, "unmarked": 1,
    }
    assert rows[1]["feedback_summary"] == client.get(
        "/api/jobs/1", headers=headers).json()["feedback_summary"]
    assert rows[2]["feedback_summary"] == {
        "available": True, "total": 0, "helpful": 0, "false_positive": 0,
        "ignored": 0, "unmarked": 0,
    }
    assert rows[3]["feedback_summary"]["available"] is False
    assert rows[3]["feedback_summary"]["total"] is None
    assert client.put("/api/jobs/1/feedback/0", headers=headers,
                      json={"verdict": "ignored"}).status_code == 200
    summary = client.get("/api/jobs/1", headers=headers).json()["feedback_summary"]
    assert summary["helpful"] == 1 and summary["ignored"] == 2
    assert client.delete("/api/jobs/1/feedback/0", headers=headers).status_code == 200
    assert client.get("/api/jobs/1", headers=headers).json()["feedback_summary"]["unmarked"] == 2


def test_feedback_facets_count_tasks_before_paging(
    client: TestClient, settings: Settings,
) -> None:
    """部分反馈仍属待反馈；分面保留其他筛选，排除零发现和缺损，撤销后实时更新。"""

    store, repository = populate(client, settings, 5)
    _seed(store, 1, [{"path": "a.py", "content": "合成发现"}] * 2)
    _seed(store, 2, [{"path": "b.py", "content": "合成发现"}])
    _seed(store, 3, [])
    _seed(store, 4, [{"path": "c.py", "content": "合成发现"}])
    with store.connection() as db:
        db.execute("UPDATE review_jobs SET finished_at=CURRENT_TIMESTAMP WHERE id<=4")
        db.execute("INSERT INTO review_feedback(job_id,comment_index,verdict) "
                   "VALUES(1,0,'helpful'),(2,0,'ignored')")
    headers = {"X-Admin-Token": settings.admin_token}
    filters = {"page_size": 1, "repository_id": repository}
    for state, total in (("pending", 2), ("handled", 1)):
        result = client.get("/api/task-search", headers=headers,
                            params=filters | {"feedback_state": state}).json()
        assert result["total"] == total and len(result["items"]) == 1
        assert result["feedback_counts"] == {"pending": 2, "handled": 1}
    result = client.get("/api/task-search", headers=headers,
                        params=filters | {"status": "queued"}).json()
    assert result["feedback_counts"] == {"pending": 0, "handled": 0}
    assert client.delete("/api/jobs/2/feedback/0", headers=headers).status_code == 200
    result = client.get("/api/task-search", headers=headers, params=filters).json()
    assert result["feedback_counts"] == {"pending": 3, "handled": 0}


def test_promoted_feedback_uses_main_identities_and_hides_old_attempt(
    recovered: tuple[Store, Settings, dict[str, Any]],
) -> None:
    """初审镜像不双计、补审身份不与相同下标串写，重新排队立即隐藏历史反馈。"""

    store, settings, _ = recovered
    with TestClient(create_app(settings)) as api:
        for identity, verdict in zip(
            ["j1:a1:c0", "j1:a1:r1:c0", "j1:a1:r2:c0"],
            ["helpful", "false_positive", "ignored"], strict=True,
        ):
            assert api.put(f"/api/jobs/1/finding-feedback/{identity}", headers=ADMIN, json={
                "source_attempt": 1, "revision": 2, "verdict": verdict,
            }).status_code == 200
        detail = api.get("/api/jobs/1", headers=ADMIN).json()
        listing = api.get("/api/task-search", headers=ADMIN).json()["items"][0]
        assert listing["feedback_summary"] == detail["feedback_summary"] == {
            "available": True, "total": 3, "helpful": 1, "false_positive": 1,
            "ignored": 1, "unmarked": 0,
        }
        assert detail["issue_summary"]["open_count"] == 3
        assert store.retry_job(1) == 1
        current = api.get("/api/task-search", headers=ADMIN).json()["items"][0]
        assert current["feedback_summary"] == {
            "available": False, "total": None, "helpful": 0, "false_positive": 0,
            "ignored": 0, "unmarked": 0,
        }


def test_superseded_job_retains_feedback_summary_in_task_list(
    client: TestClient, settings: Settings,
) -> None:
    """历史版本任务（superseded=1）在任务列表和详情仍展示真实反馈统计。"""

    store, _ = populate(client, settings, 1)
    _seed(store, 1, [{"path": "a.py", "content": f"合成发现 {i}"} for i in range(3)])
    with store.connection() as db:
        db.execute("UPDATE review_jobs SET superseded=1 WHERE id=1")
        for index, verdict in enumerate(["helpful", "helpful", "false_positive"]):
            db.execute(
                "INSERT INTO review_feedback(job_id,comment_index,verdict) VALUES(1,?,?)",
                (index, verdict),
            )
    headers = {"X-Admin-Token": settings.admin_token}
    # 默认列表折叠已替代版本，显式传入 include_superseded=true 时仍保留真实反馈统计。
    assert client.get("/api/task-search", headers=headers).json()["total"] == 0
    listing = client.get(
        "/api/task-search?include_superseded=true", headers=headers
    ).json()["items"][0]
    detail = client.get("/api/jobs/1", headers=headers).json()
    expected = {
        "available": True, "total": 3, "helpful": 2, "false_positive": 1,
        "ignored": 0, "unmarked": 0,
    }
    assert listing["feedback_summary"] == detail["feedback_summary"] == expected


def test_premerge_mr_revisions_collapsed_by_default_and_listed_in_detail(
    client: TestClient, settings: Settings,
) -> None:
    """同一合并前 MR 的多次提交默认在列表收口为最新版本，详情页返回完整版本列表。"""

    store, _ = populate(client, settings, 2)
    _seed(store, 1, [{"path": "a.py", "content": "旧提交发现"}])
    _seed(store, 2, [])
    with store.connection() as db:
        db.execute(
            """UPDATE review_jobs
               SET source='premerge', mr_iid=7175, commit_sha=?, superseded=1
               WHERE id=1""",
            ("aaa1111111111111111111111111111111111111",),
        )
        db.execute(
            """UPDATE review_jobs
               SET source='premerge', mr_iid=7175, commit_sha=?, superseded=0
               WHERE id=2""",
            ("bbb2222222222222222222222222222222222222",),
        )
    headers = {"X-Admin-Token": settings.admin_token}

    default_list = client.get("/api/task-search", headers=headers).json()
    assert default_list["total"] == 1
    assert [item["id"] for item in default_list["items"]] == [2]
    assert default_list["items"][0]["mr_revision_count"] == 2

    with_history = client.get(
        "/api/task-search?include_superseded=true", headers=headers
    ).json()
    assert with_history["total"] == 2
    assert [item["id"] for item in with_history["items"]] == [2, 1]
    assert all(item["mr_revision_count"] == 2 for item in with_history["items"])

    by_old_sha = client.get("/api/task-search?sha=aaa1111", headers=headers).json()
    assert by_old_sha["total"] == 1
    assert by_old_sha["items"][0]["id"] == 1

    detail = client.get("/api/jobs/2", headers=headers).json()
    assert detail["mr_revision_count"] == 2
    revisions = detail["mr_revisions"]
    assert [rev["id"] for rev in revisions] == [2, 1]
    assert revisions[0]["superseded"] == 0 and revisions[0]["finding_count"] == 0
    assert revisions[1]["superseded"] == 1 and revisions[1]["finding_count"] == 1
