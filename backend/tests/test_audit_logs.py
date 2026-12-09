"""验证 PostgreSQL v64 操作日志迁移、登录/登出/报告下载审计、多条件筛选与管理员权限隔离。"""

from __future__ import annotations

from dataclasses import replace

import psycopg
from fastapi.testclient import TestClient
from ocr_manager.config import Settings
from ocr_manager.postgres_schema import (
    AUDIT_LOGS_PG_SCHEMA_VERSION,
    LDAP_AUTH_PG_SCHEMA_VERSION,
    upgrade_to_v64,
)
from ocr_manager.storage import Store
from pg_test_support import temporary_test_database
from test_task_operations import populate

ADMIN = {"X-Admin-Token": "test-admin-token"}


def _setup_users_mode(client: TestClient) -> tuple[str, str]:
    """创建管理员与普通研发账号并启用账号模式，返回两者的 Bearer 头值。"""

    assert (
        client.post(
            "/api/auth/users",
            headers=ADMIN,
            json={"username": "audit_admin", "password": "AdminPassword123!", "role": "admin"},
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/auth/users",
            headers=ADMIN,
            json={"username": "audit_dev", "password": "DevPassword123!", "role": "reviewer"},
        ).status_code
        == 201
    )
    mode_resp = client.put("/api/auth/mode", headers=ADMIN, json={"users_enabled": True})
    assert mode_resp.status_code == 200

    admin_login = client.post(
        "/api/auth/login",
        headers={"X-Forwarded-For": "10.20.30.40"},
        json={"username": "audit_admin", "password": "AdminPassword123!"},
    )
    assert admin_login.status_code == 200
    dev_login = client.post(
        "/api/auth/login",
        headers={"X-Forwarded-For": "10.20.30.55"},
        json={"username": "audit_dev", "password": "DevPassword123!"},
    )
    assert dev_login.status_code == 200
    return f"Bearer {admin_login.json()['token']}", f"Bearer {dev_login.json()['token']}"


def test_v63_to_v64_upgrade_is_idempotent(settings: Settings) -> None:
    """隔离 PostgreSQL v63 库单事务升级至 v64 且重复执行幂等。"""

    with temporary_test_database("v64upg", target_version=LDAP_AUTH_PG_SCHEMA_VERSION) as dsn:
        upgrade_to_v64(dsn)
        upgrade_to_v64(dsn)
        with psycopg.connect(dsn) as db:
            versions = [
                int(row[0])
                for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
            ]
            assert versions == [59, 60, 61, 62, 63, AUDIT_LOGS_PG_SCHEMA_VERSION]
            cols = {
                row[0]
                for row in db.execute(
                    """SELECT column_name FROM information_schema.columns
                    WHERE table_schema='public' AND table_name='audit_log'"""
                )
            }
            assert {"actor_role", "client_ip", "summary"} <= cols
        with Store.from_settings(replace(settings, postgres_dsn=dsn)) as store:
            store.migrate()
            assert store.schema_version == AUDIT_LOGS_PG_SCHEMA_VERSION


def test_login_failure_logout_report_download_and_filters(
    client: TestClient, settings: Settings
) -> None:
    """记录登录成功/失败用户名、登出、报告下载，并验证多条件筛选与仅管理员可查。"""

    store, _ = populate(client, settings, 1)
    with store.connection() as db:
        row = db.execute("SELECT id FROM review_jobs ORDER BY id DESC LIMIT 1").fetchone()
        assert row is not None
        job_id = int(row[0])

    admin_auth, dev_auth = _setup_users_mode(client)

    # 1. 普通研发访问操作日志必须被服务端拒绝。
    forbidden = client.get("/api/audit-logs", headers={"Authorization": dev_auth})
    assert forbidden.status_code == 403

    # 2. 登录失败必须记录尝试的用户名、客户端 IP 与失败结果，且不含明文密码。
    bad_login = client.post(
        "/api/auth/login",
        headers={"X-Forwarded-For": "192.168.1.99, 10.0.0.1"},
        json={"username": "mystery_user", "password": "WrongSecretPassword!"},
    )
    assert bad_login.status_code == 401

    # 3. 普通研发下载评审报告。
    report_resp = client.get(
        f"/api/jobs/{job_id}/report",
        headers={"Authorization": dev_auth, "X-Forwarded-For": "10.20.30.55"},
    )
    assert report_resp.status_code == 200

    # 4. 普通研发退出登录。
    logout_resp = client.post(
        "/api/auth/logout",
        headers={"Authorization": dev_auth, "X-Forwarded-For": "10.20.30.55"},
    )
    assert logout_resp.status_code == 200

    # 5. 管理员按分类、操作人、结果与中文关键词检索。
    admin_headers = {"Authorization": admin_auth}
    all_logs = client.get("/api/audit-logs?page_size=50", headers=admin_headers)
    assert all_logs.status_code == 200
    body = all_logs.json()
    assert "WrongSecretPassword!" not in all_logs.text
    assert "audit_admin" in body["actors"]
    assert "audit_dev" in body["actors"]
    assert "mystery_user" in body["actors"]

    # 失败登录记录验证（不渲染冗余对象链接）
    failed_auth = client.get(
        "/api/audit-logs?category=auth&outcome=failed&actor=mystery_user",
        headers=admin_headers,
    ).json()
    assert failed_auth["total"] == 1
    entry = failed_auth["items"][0]
    assert entry["action_label"] == "登录系统"
    assert entry["category"] == "auth"
    assert entry["client_ip"] == "192.168.1.99"
    assert entry["outcome"] == "http_401"
    assert entry["object_type_label"] == ""
    assert entry["target_path"] is None
    assert "登录失败" in entry["summary"]

    # 新增账号摘要角色名已中文化
    user_logs = client.get(
        "/api/audit-logs?category=config&q=新增账号",
        headers=admin_headers,
    ).json()
    assert any("角色：管理员" in item["summary"] for item in user_logs["items"])
    assert any("角色：普通研发" in item["summary"] for item in user_logs["items"])

    # 报告下载记录验证（支持中文动作名搜索 + 目标链接）
    report_logs = client.get(
        "/api/audit-logs?category=review&actor=audit_dev&q=下载评审报告",
        headers=admin_headers,
    ).json()
    assert report_logs["total"] == 1
    report_entry = report_logs["items"][0]
    assert report_entry["action"] == "GET /api/jobs/{job_id}/report"
    assert report_entry["action_label"] == "下载评审报告"
    assert report_entry["actor_role"] == "reviewer"
    assert report_entry["object_id"] == job_id
    assert report_entry["target_path"] == f"/jobs/{job_id}"
    assert report_entry["client_ip"] == "10.20.30.55"

    # 退出登录记录验证
    logout_logs = client.get(
        "/api/audit-logs?category=auth&actor=audit_dev&q=退出登录",
        headers=admin_headers,
    ).json()
    assert logout_logs["total"] == 1
    assert logout_logs["items"][0]["summary"] == "主动退出登录"
