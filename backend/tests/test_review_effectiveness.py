"""验证评审效果的时间、项目和人工反馈口径，不连接外部服务。"""

from __future__ import annotations

import json
from datetime import datetime, timedelta

from fastapi.testclient import TestClient
from ocr_manager.config import Settings
from ocr_manager.review_quality import quality_window
from ocr_manager.storage import SCHEMA_VERSION, Store

ADMIN = {"X-Admin-Token": "test-admin-token"}


def _repository(client: TestClient, name: str, project_id: int) -> int:
    """用合成项目隔离统计数据。"""

    response = client.post("/api/repositories", headers=ADMIN, json={
        "name": name, "gitlab_url": "https://gitlab.example.test",
        "project_id": project_id,
        "remote_url": f"git@gitlab.example.test:team/{name}.git",
        "target_branch": "main", "auth_kind": "secret",
        "webhook_token": "local-secret-token-123",
    })
    assert response.status_code == 201
    return int(response.json()["id"])


def _finding(store: Store, repository_id: int, mr_iid: int, category: str, count: int = 1) -> int:
    """完成一次评审，保留真实任务与问题外键。"""

    sha = f"{mr_iid:040x}"
    assert store.add_event(repository_id, mr_iid, f"delivery-{repository_id}-{mr_iid}",
                           sha, None)
    event = store.next_event()
    assert event is not None
    store.finish_event(event["id"], [sha], {sha: ("snapshot", "")}, None)
    job = store.next_job()
    assert job is not None
    store.finish_job(job["id"], "complete", None, {"comments": [{
        "path": "src/app.py", "start_line": 4 + index, "severity": "high",
        "category": category, "content": f"检查 {category} 边界 {mr_iid}",
    } for index in range(count)]}, None)
    return int(job["id"])


def test_effectiveness_separates_generated_published_and_feedback(
    client: TestClient, settings: Settings,
) -> None:
    """GitLab 发布、价值反馈与问题状态分别统计；误报不自动关闭问题。"""

    first = _repository(client, "first", 41)
    second = _repository(client, "second", 42)
    store = Store.from_settings(settings)
    one = _finding(store, first, 7, "security")
    two = _finding(store, first, 8, "security")
    _finding(store, second, 9, "style")
    with store.connection() as db:
        db.execute("""INSERT INTO gitlab_publications(job_id,attempt_number,comment_index,
            status) VALUES(?,?,0,'sent')""", (one, 1))
    assert client.put(f"/api/jobs/{one}/feedback/0", headers=ADMIN,
                      json={"verdict": "false_positive"}).status_code == 200
    assert client.put(f"/api/jobs/{two}/feedback/0", headers=ADMIN,
                      json={"verdict": "helpful"}).status_code == 200
    response = client.get(f"/api/review-effectiveness?repository_id={first}&days=7",
                          headers=ADMIN)
    assert response.status_code == 200
    data = response.json()
    assert {key: data["summary"][key] for key in
            ("generated", "published", "feedback_marked", "false_positive")} == {
                "generated": 2, "published": 1, "feedback_marked": 2, "false_positive": 1}
    assert data["categories"] == [{"category": "security", "generated": 2,
                                    "issues": 2, "open_issues": 2}]
    assert data["summary"]["ignored"] == 0 and data["summary"]["fixed"] == 0
    assert len(data["projects"]) == 1 and data["projects"][0]["id"] == first
    assert client.get("/api/review-effectiveness", headers=ADMIN).json()[
        "summary"]["generated"] == 3
    assert client.get("/api/review-effectiveness").status_code == 401
    assert client.get("/api/review-effectiveness?days=8", headers=ADMIN).status_code == 422
    assert client.get("/api/review-effectiveness?repository_id=999",
                      headers=ADMIN).status_code == 404


def test_effectiveness_empty_and_old_occurrences(
    client: TestClient, settings: Settings,
) -> None:
    """窗口外的出现记录不进入生成数；空结果有零值和完整趋势。"""

    repository_id = _repository(client, "empty", 43)
    store = Store.from_settings(settings)
    empty = client.get(f"/api/review-effectiveness?repository_id={repository_id}&days=7",
                       headers=ADMIN).json()
    assert empty["summary"]["generated"] == 0
    assert empty["summary"]["feedback_marked"] == 0
    assert len(empty["trend"]) == 7
    _finding(store, repository_id, 10, "security")
    with store.connection() as db:
        db.execute("UPDATE review_issue_occurrences SET created_at='2020-01-01 00:00:00'")
        assert db.execute("SELECT MAX(version) FROM ocr_schema_migrations").fetchone()[0] == (
            SCHEMA_VERSION
        )
    data = client.get(f"/api/review-effectiveness?repository_id={repository_id}&days=7",
                      headers=ADMIN).json()
    assert data["summary"]["generated"] == 0
    assert data["categories"] == []
    assert data["summary"]["new_issues"] == 1


def test_project_overview_filters_period_flows_but_keeps_current_risk(
    client: TestClient, settings: Settings,
) -> None:
    """项目筛选覆盖所有业务数据；旧开放问题不被时间窗口裁掉。"""

    first = _repository(client, "risk", 51)
    second = _repository(client, "other", 52)
    empty = _repository(client, "empty", 53)
    store = Store.from_settings(settings)
    old = _finding(store, first, 20, "security")
    fixed = _finding(store, first, 21, "style")
    _finding(store, second, 22, "security")
    with store.connection() as db:
        db.execute("""UPDATE review_issues SET severity='critical',first_seen_at='2020-01-01'
            WHERE id IN (SELECT issue_id FROM review_issue_occurrences WHERE job_id=?)""", (old,))
        db.execute("UPDATE review_jobs SET finished_at='2020-01-01' WHERE id=?", (old,))
        db.execute("""UPDATE review_issues SET status='fixed',closed_at=datetime('now')
            WHERE id IN (SELECT issue_id FROM review_issue_occurrences WHERE job_id=?)""", (fixed,))
    scoped = client.get(f"/api/review-effectiveness?repository_id={first}&days=7",
                        headers=ADMIN).json()
    assert scoped["summary"]["reviews"] == 1
    assert scoped["summary"]["new_issues"] == 1
    assert scoped["summary"]["fixed"] == 1
    assert scoped["summary"]["open_now"] == 1
    assert scoped["current_issues"] == {
        "open_count": 1,
        "severity_counts": {"critical": 1, "high": 0, "medium": 0, "low": 0, "unclassified": 0},
    }
    project = scoped["projects"][0]
    assert project["reviews"] == project["new_issues"] == project["fixed_issues"] == 1
    assert project["critical_issues"] == 1 and project["high_issues"] == 0
    assert sum(row["new"] for row in scoped["trend"]) == 1
    all_data = client.get("/api/review-effectiveness?days=30", headers=ADMIN).json()
    assert all_data["summary"]["open_now"] == 2
    assert sum(row["open_issues"] for row in all_data["projects"]) == 2
    assert sum(row["reviews"] for row in all_data["projects"]) == 2
    assert all_data["projects"][-1]["id"] == empty
    with store.connection() as db:
        db.execute("""UPDATE review_issues SET severity='unknown'
            WHERE id IN (SELECT issue_id FROM review_issue_occurrences WHERE job_id=?)""", (old,))
    unknown = client.get(f"/api/review-effectiveness?repository_id={first}&days=90",
                         headers=ADMIN).json()
    assert unknown["current_issues"]["severity_counts"]["unclassified"] == 1
    assert unknown["summary"]["open_now"] == 1


def test_chart_dashboard_uses_closed_open_windows_and_scoped_evidence(
    client: TestClient, settings: Settings,
) -> None:
    """覆盖、耗时、失败明细和用量沿用持久化证据，比较期分界只归属一次。"""

    repository = _repository(client, "dashboard", 61)
    other = _repository(client, "dashboard-other", 62)
    store = Store.from_settings(settings)
    current = _finding(store, repository, 31, "security")
    previous = _finding(store, repository, 32, "style")
    future = _finding(store, repository, 33, "style")
    failure = _finding(store, repository, 34, "style")
    unrelated = _finding(store, other, 35, "style")
    _, since, until = quality_window(7)
    boundary = datetime.fromisoformat(since)
    prior = (boundary - timedelta(seconds=1)).isoformat(sep=" ")
    started = (boundary + timedelta(seconds=5)).isoformat(sep=" ")
    finished = (boundary + timedelta(seconds=20)).isoformat(sep=" ")
    with store.connection() as db:
        db.executemany("""UPDATE review_jobs SET finished_at=?, created_at=?, started_at=?
            WHERE id=?""", [
                (finished, since, started, current), (prior, prior, prior, previous),
                (until, until, until, future), (since, since, since, failure),
                (since, since, since, unrelated),
            ])
        current_result = json.loads(
            db.execute("SELECT result_json FROM review_jobs WHERE id=?", (current,)).fetchone()[0]
        )
        current_result["manifest"] = {
            "coverage": {
                "selected": [1, 2, 3, 4],
                "completed": [1],
                "reused": [2],
                "failed": [3],
                "waived": [4],
            }
        }
        db.execute(
            "UPDATE review_jobs SET status='partial',result_json=? WHERE id=?",
            (json.dumps(current_result, ensure_ascii=False), current),
        )
        db.executemany("""UPDATE review_jobs SET status='failed',reason_code='timeout',
            result_json=NULL WHERE id=?""", [(failure,), (unrelated,)])
        db.executemany("UPDATE review_issue_occurrences SET created_at=? WHERE job_id=?",
                       [(finished, current), (prior, previous), (until, future)])
        db.execute("DELETE FROM review_issue_occurrences WHERE job_id IN (?,?)",
                   (failure, unrelated))
        db.executemany("UPDATE review_attempts SET started_at=?,finished_at=? WHERE job_id=?",
                       [(started, finished, current), (prior, prior, previous),
                        (until, until, future), (since, since, failure), (since, since, unrelated)])
        db.execute("""UPDATE review_attempts SET result_json=
            '{"usage":{"input_tokens":30,"output_tokens":12}}' WHERE job_id=?""", (current,))
        db.execute("""INSERT INTO review_recoveries(job_id,source_attempt,source_revision,
            client_key,source_digest,source_result_json,config_snapshot,approved_json,
            token_budget,timeout_seconds,status,started_at,finished_at,result_json)
            VALUES (?,1,0,'chart-fixture','fixture','{}','{}','[]',100,10,'complete',
            ?,?,'{"usage":{"total_tokens":8}}')""", (current, started, finished))
        db.execute("""INSERT INTO gitlab_publications(job_id,attempt_number,comment_index,status)
            VALUES(?,1,0,'sent')""", (current,))
    assert client.put(f"/api/jobs/{current}/feedback/0", headers=ADMIN,
                      json={"verdict": "helpful"}).status_code == 200
    assert client.put(f"/api/jobs/{previous}/feedback/0", headers=ADMIN,
                      json={"verdict": "false_positive"}).status_code == 200

    response = client.get("/api/review-effectiveness", headers=ADMIN,
                          params={"repository_id": repository, "days": 7, "dashboard": True})
    assert response.status_code == 200
    data = response.json()
    chart = data["dashboard"]
    assert chart["current"] == {
        "completion": {"numerator": 0, "denominator": 2},
        "publication": {"numerator": 1, "denominator": 1},
        "helpful": {"numerator": 1, "denominator": 1},
        "feedback": {"numerator": 1, "denominator": 1},
        "coverage": {"numerator": 2, "denominator": 3},
    }
    assert chart["previous"]["completion"] == {"numerator": 1, "denominator": 1}
    assert chart["previous"]["helpful"] == {"numerator": 0, "denominator": 1}
    assert chart["coverage"] == {"covered": 2, "pending": 1, "waived": 1, "unknown_jobs": 1}
    assert [(row["samples"], row["p50"], row["p90"]) for row in chart["timings"]] == [
        (2, 0, 5), (2, 0, 15), (2, 0, 20),
    ]
    assert chart["trend"][0] == {"day": since[:10], "queued": 2, "completed": 0,
                                 "findings": 1, "tokens": 50, "unknown_runs": 1}
    assert len(chart["trend"]) == 7 and not any(row["queued"] for row in chart["trend"][1:])
    assert data["projects"][0]["generated"] == 1
    assert chart["failures"] == [{"key": "timeout", "label": "评审超时", "count": 1}]

    path = "/api/review-effectiveness/failures"
    params = {"repository_id": repository, "since": since, "until": until, "reason": "timeout"}
    assert client.get(path, params=params).status_code == 401
    detail = client.get(path, headers=ADMIN, params=params).json()
    assert detail["total"] == 1 and [item["id"] for item in detail["items"]] == [failure]
    assert client.get(path, headers=ADMIN, params=params | {"page": 2}).json() == {
        "total": 1, "items": [],
    }
    assert client.get(path, headers=ADMIN, params=params | {"reason": "invalid"}).status_code == 422
    assert client.get(path, headers=ADMIN, params=params | {"until": since}).status_code == 422


def test_publication_counts_and_failure_pages(client: TestClient, settings: Settings) -> None:
    """多条评论可归属同一任务，分项合计与当前项目、生成窗口及分页一致。"""

    repository = _repository(client, "publication", 71)
    other = _repository(client, "other", 72)
    store = Store.from_settings(settings)
    statuses = ["failed"] * 11 + ["sent", "pending", "sending", "skipped"]
    current = _finding(store, repository, 51, "style", count=len(statuses) + 1)
    excluded = _finding(store, repository, 52, "style")
    unrelated = _finding(store, other, 53, "style")
    _, since, until = quality_window(7)
    with store.connection() as db:
        db.execute("UPDATE review_issue_occurrences SET created_at=?", (since,))
        db.execute("UPDATE review_issue_occurrences SET created_at=? WHERE job_id=?",
                   (until, excluded))
        db.executemany("""INSERT INTO gitlab_publications(job_id,attempt_number,comment_index,
            status) VALUES(?,1,?,?)""", [(current, index, status)
                                          for index, status in enumerate(statuses)]
                       + [(excluded, 0, "failed"), (unrelated, 0, "failed")])
    dashboard = client.get("/api/review-effectiveness", headers=ADMIN, params={
        "repository_id": repository, "days": 7, "dashboard": True}).json()["dashboard"]
    assert dashboard["publication_counts"] == {
        "failed": 11, "sent": 1, "pending": 1, "sending": 1, "skipped": 1, "unlinked": 1,
    }
    assert dashboard["current"]["publication"] == {"numerator": 1, "denominator": 16}
    path = "/api/review-effectiveness/publication-failures"
    params = {"since": since, "until": until, "repository_id": repository}
    assert client.get(path, params=params).status_code == 401
    assert client.get(path, headers=ADMIN, params=params | {"since": until}).status_code == 422
    first = client.get(path, headers=ADMIN, params=params).json()
    second = client.get(path, headers=ADMIN, params=params | {"page": 2}).json()
    assert first["total"] == second["total"] == 11 and len(first["items"]) == 10
    rows = first["items"] + second["items"]
    assert all(row["job_id"] == current and row["created_at"] == since for row in rows)
    assert [row["comment_index"] for row in rows] == list(reversed(range(11)))
