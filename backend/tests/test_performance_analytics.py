"""验证运行监控「性能分析」聚合接口、阶段拆解、最慢任务榜、API 耗时采集与管理员鉴权。"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from ocr_manager.api_metrics import record_api_latency, reset_api_metrics
from ocr_manager.config import Settings
from test_task_operations import populate

ADMIN = {"X-Admin-Token": "test-admin-token"}


def test_performance_analytics_endpoint_and_admin_guard(
    client: TestClient, settings: Settings
) -> None:
    """验证阶段拆解、最慢任务排序、429 限流计数、API 耗时采集以及非管理员 403 拦截。"""

    reset_api_metrics()
    store, _ = populate(client, settings, 2)
    now = datetime.now(UTC)
    fmt = "%Y-%m-%d %H:%M:%S"

    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        jobs = db.execute("SELECT id FROM review_jobs ORDER BY id ASC").fetchall()
        assert len(jobs) == 2
        fast_id, slow_id = int(jobs[0]["id"]), int(jobs[1]["id"])

        # 快任务：排队 5s，Git 10s，模型 30s，校验 2s（总计 47s）
        db.execute(
            """UPDATE review_jobs
            SET status='complete', attempts=1, created_at=?, started_at=?, finished_at=?
            WHERE id=?""",
            (
                (now - timedelta(minutes=20)).strftime(fmt),
                (now - timedelta(minutes=20) + timedelta(seconds=5)).strftime(fmt),
                (now - timedelta(minutes=20) + timedelta(seconds=47)).strftime(fmt),
                fast_id,
            ),
        )
        # 慢任务：排队 30s，Git 20s，模型 240s，校验 10s（总计 300s），且经历过 429 重试
        db.execute(
            """UPDATE review_jobs
            SET status='complete', attempts=2, error='HTTP 429 rate limit recovered',
                created_at=?, started_at=?, finished_at=?
            WHERE id=?""",
            (
                (now - timedelta(minutes=10)).strftime(fmt),
                (now - timedelta(minutes=10) + timedelta(seconds=30)).strftime(fmt),
                (now - timedelta(minutes=10) + timedelta(seconds=300)).strftime(fmt),
                slow_id,
            ),
        )
        t_slow_start = now - timedelta(minutes=10) + timedelta(seconds=30)
        db.execute(
            """INSERT INTO review_stage_timings
            (job_id, attempt_number, stage, started_at, finished_at)
            VALUES
              (?, 2, 'git', ?, ?),
              (?, 2, 'review', ?, ?),
              (?, 2, 'validation', ?, ?)""",
            (
                slow_id,
                t_slow_start.strftime(fmt),
                (t_slow_start + timedelta(seconds=20)).strftime(fmt),
                slow_id,
                (t_slow_start + timedelta(seconds=20)).strftime(fmt),
                (t_slow_start + timedelta(seconds=260)).strftime(fmt),
                slow_id,
                (t_slow_start + timedelta(seconds=260)).strftime(fmt),
                (t_slow_start + timedelta(seconds=270)).strftime(fmt),
            ),
        )

    record_api_latency("GET /api/jobs", 680.0, 200)
    record_api_latency("GET /api/jobs", 120.0, 200)

    resp = client.get("/api/operations/performance?window=7d", headers=ADMIN)
    assert resp.status_code == 200
    body = resp.json()
    assert body["window"] == "7d"
    assert body["summary"]["total_jobs"] == 2
    assert body["summary"]["completed_jobs"] == 2
    assert body["summary"]["retried_jobs"] == 1
    assert body["summary"]["rate_limited_jobs"] == 1
    assert body["summary"]["e2e_samples"] == 2
    assert body["summary"]["e2e_p95_seconds"] == 300.0

    # 最慢任务榜第一位应为 slow_id，且最慢阶段为模型推理
    assert body["slowest_jobs"][0]["job_id"] == slow_id
    assert body["slowest_jobs"][0]["slowest_stage"] == "model_review"
    assert body["slowest_jobs"][0]["slowest_stage_seconds"] == 240.0

    # 阶段拆解占比之和应接近 1，且瓶颈判断指向模型推理
    assert abs(sum(s["share"] for s in body["stage_breakdown"]) - 1.0) < 0.02
    assert "模型推理" in body["bottleneck"]

    # API 慢路由统计应捕获刚才的 680ms 慢请求
    api_health = body["system_health"]["api"]
    assert api_health["slow_count"] >= 1
    assert any(
        r["route"] == "GET /api/jobs" and r["slow_count"] >= 1
        for r in api_health["slow_routes"]
    )

    # 普通研发不可访问性能分析接口
    assert (
        client.post(
            "/api/auth/users",
            headers=ADMIN,
            json={"username": "perf_admin", "password": "AdminPassword123!", "role": "admin"},
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/auth/users",
            headers=ADMIN,
            json={"username": "perf_dev", "password": "DevPassword123!", "role": "reviewer"},
        ).status_code
        == 201
    )
    mode_resp = client.put("/api/auth/mode", headers=ADMIN, json={"users_enabled": True})
    assert mode_resp.status_code == 200
    dev_tok = client.post(
        "/api/auth/login",
        json={"username": "perf_dev", "password": "DevPassword123!"},
    ).json()["token"]
    denied = client.get(
        "/api/operations/performance",
        headers={"Authorization": f"Bearer {dev_tok}"},
    )
    assert denied.status_code == 403
