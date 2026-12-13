"""验证 PostgreSQL v63 升级、OpenLDAP (ldaps://) 登录配置、reviewer 权限与门禁反馈隔离。"""

from __future__ import annotations

from dataclasses import replace

import psycopg
import pytest
from fastapi.testclient import TestClient
from ocr_manager.config import Settings
from ocr_manager.ldap_auth import LdapRuntimeConfig, LdapTestError, LdapUnavailableError
from ocr_manager.postgres_schema import (
    LDAP_AUTH_PG_SCHEMA_VERSION,
    MR_GATE_PG_SCHEMA_VERSION,
    upgrade_to_v63,
)
from ocr_manager.premerge import enqueue_premerge
from ocr_manager.storage import Store
from pg_test_support import temporary_test_database
from test_gitlab_gate import SHA_1, _setup_premerge_repo

ADMIN = {"X-Admin-Token": "test-admin-token"}


def _enable_users_with_admin(client: TestClient) -> str:
    """创建本地管理员并开启多人账号登录模式，返回管理员 Bearer 会话头值。"""

    created = client.post(
        "/api/auth/users",
        headers=ADMIN,
        json={"username": "localadmin", "password": "LocalAdminPassword123!", "role": "admin"},
    )
    assert created.status_code == 201
    assert created.json()["auth_source"] == "local"
    enabled = client.put("/api/auth/mode", headers=ADMIN, json={"users_enabled": True})
    assert enabled.status_code == 200
    login = client.post(
        "/api/auth/login",
        json={"username": "localadmin", "password": "LocalAdminPassword123!"},
    )
    assert login.status_code == 200
    return f"Bearer {login.json()['token']}"


def test_v62_to_v63_upgrade_is_idempotent(settings: Settings) -> None:
    """隔离 PostgreSQL v62 库单事务升级至 v63 且重复执行幂等。"""

    with temporary_test_database("v63upg", target_version=MR_GATE_PG_SCHEMA_VERSION) as dsn:
        upgrade_to_v63(dsn)
        upgrade_to_v63(dsn)
        with psycopg.connect(dsn) as db:
            versions = [
                int(row[0])
                for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
            ]
            assert versions == [59, 60, 61, 62, LDAP_AUTH_PG_SCHEMA_VERSION]
            assert db.execute("SELECT to_regclass('public.management_ldap_settings')").fetchone()[0]
            row = db.execute(
                "SELECT enabled, user_attr FROM management_ldap_settings WHERE id=1"
            ).fetchone()
            assert row == (0, "uid")
        with Store.from_settings(replace(settings, postgres_dsn=dsn)) as store:
            store.migrate()
            assert store.schema_version == LDAP_AUTH_PG_SCHEMA_VERSION


def test_ldap_settings_validation_redaction_and_test_endpoint(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """拒绝明文 ldap://、密文保存 Bind 密码不回显，并支持表单草稿连接测试。"""

    bad_scheme = client.put(
        "/api/auth/ldap",
        headers=ADMIN,
        json={
            "enabled": True,
            "server_url": "ldap://ldap.example.test:389",
            "base_dn": "ou=users,dc=example,dc=test",
            "bind_dn": "cn=readonly,dc=example,dc=test",
            "bind_password": "secret-bind-password",
        },
    )
    assert bad_scheme.status_code == 422

    missing_pwd = client.put(
        "/api/auth/ldap",
        headers=ADMIN,
        json={
            "enabled": True,
            "server_url": "ldaps://ldap.example.test:636",
            "base_dn": "ou=users,dc=example,dc=test",
            "bind_dn": "cn=readonly,dc=example,dc=test",
        },
    )
    assert missing_pwd.status_code == 422

    saved = client.put(
        "/api/auth/ldap",
        headers=ADMIN,
        json={
            "enabled": True,
            "server_url": "ldaps://ldap.example.test:636",
            "base_dn": "ou=users,dc=example,dc=test",
            "bind_dn": "cn=readonly,dc=example,dc=test",
            "bind_password": "secret-bind-password",
            "user_attr": "uid",
            "tls_verify": False,
            "default_role": "reviewer",
        },
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["enabled"] is True
    assert body["has_bind_password"] is True
    assert "secret-bind-password" not in saved.text

    # 留空密码更新其他字段时保留原有密文。
    updated = client.put(
        "/api/auth/ldap",
        headers=ADMIN,
        json={
            "enabled": True,
            "server_url": "ldaps://ldap.example.test:636",
            "base_dn": "ou=users,dc=example,dc=test",
            "bind_dn": "cn=readonly,dc=example,dc=test",
            "user_attr": "uid",
            "tls_verify": True,
            "default_role": "reviewer",
            "timeout_seconds": 8,
        },
    )
    assert updated.status_code == 200
    assert updated.json()["has_bind_password"] is True
    assert updated.json()["timeout_seconds"] == 8

    seen: list[tuple[LdapRuntimeConfig, str]] = []

    def fake_test(cfg: LdapRuntimeConfig, pwd: str) -> str:
        seen.append((cfg, pwd))
        return "OpenLDAP 连接与服务账号验证成功"

    monkeypatch.setattr("ocr_manager.auth.test_ldap_connection", fake_test)
    ok_resp = client.post("/api/auth/ldap/test", headers=ADMIN, json={})
    assert ok_resp.status_code == 200
    assert ok_resp.json() == {"ok": True, "message": "OpenLDAP 连接与服务账号验证成功"}
    assert seen[0][1] == "secret-bind-password"
    assert seen[0][0].server_url == "ldaps://ldap.example.test:636"

    def fail_test(_cfg: LdapRuntimeConfig, _pwd: str) -> str:
        raise LdapTestError("服务账号 Bind 鉴权失败，请核对 Bind DN 与密码")

    monkeypatch.setattr("ocr_manager.auth.test_ldap_connection", fail_test)
    fail_resp = client.post("/api/auth/ldap/test", headers=ADMIN, json={})
    assert fail_resp.status_code == 200
    assert fail_resp.json()["ok"] is False
    assert "Bind 鉴权失败" in fail_resp.json()["message"]


def test_ldap_login_auto_provisions_reviewer_and_preserves_local_admin(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """LDAP 首次登录自动建普通研发账号，LDAP 故障返回 503 且不影响本地管理员应急登录。"""

    admin_auth = {"Authorization": _enable_users_with_admin(client)}
    assert client.put(
        "/api/auth/ldap",
        headers=admin_auth,
        json={
            "enabled": True,
            "server_url": "ldaps://ldap.example.test:636",
            "base_dn": "ou=users,dc=example,dc=test",
            "bind_dn": "cn=readonly,dc=example,dc=test",
            "bind_password": "secret-bind-password",
            "user_attr": "uid",
            "tls_verify": False,
            "default_role": "reviewer",
        },
    ).status_code == 200

    health = client.get("/api/health").json()
    assert health["auth_mode"] == "users"
    assert health["ldap_enabled"] is True

    ldap_mode = "ok"

    def fake_auth(cfg: LdapRuntimeConfig, bind_pwd: str, username: str, password: str) -> bool:
        assert bind_pwd == "secret-bind-password"
        assert cfg.user_attr == "uid"
        if ldap_mode == "down":
            raise LdapUnavailableError("企业 LDAP 服务暂不可用")
        return username == "chendong" and password == "company-pass"

    monkeypatch.setattr("ocr_manager.auth.authenticate_ldap", fake_auth)

    # 1. 首次通过 LDAP 登录自动落库为 reviewer 角色。
    first = client.post(
        "/api/auth/login", json={"username": "chendong", "password": "company-pass"}
    )
    assert first.status_code == 200
    user = first.json()["user"]
    assert user["username"] == "chendong"
    assert user["role"] == "reviewer"
    assert user["auth_source"] == "ldap"

    # 2. LDAP 密码错误返回 401。
    bad = client.post("/api/auth/login", json={"username": "chendong", "password": "wrong"})
    assert bad.status_code == 401

    # 3. 管理员不可修改 LDAP 账号本地密码，但可调整角色。
    reject_pwd = client.post(
        f"/api/auth/users/{user['id']}",
        headers=admin_auth,
        json={"password": "NewLocalPassword123!"},
    )
    assert reject_pwd.status_code == 422

    # 4. LDAP 服务不可用时：LDAP 用户返回 503，本地管理员仍可正常登录。
    ldap_mode = "down"
    down = client.post("/api/auth/login", json={"username": "chendong", "password": "company-pass"})
    assert down.status_code == 503
    local_ok = client.post(
        "/api/auth/login",
        json={"username": "localadmin", "password": "LocalAdminPassword123!"},
    )
    assert local_ok.status_code == 200


def test_reviewer_rbac_and_feedback_auto_pass_mr_gate(
    client: TestClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """普通研发不能强制放行/删任务/改配置，但标记全部阻断项反馈后可自动放行门禁，撤销后恢复阻断。"""

    store, repository_id = _setup_premerge_repo(client, settings)
    assert enqueue_premerge(store, repository_id, 55, SHA_1) is True
    job = store.next_job()
    assert job is not None
    store.finish_job(
        job["id"],
        "complete",
        None,
        {
            "comments": [
                {"path": "a.py", "start_line": 10, "severity": "high", "content": "空指针风险"},
            ]
        },
        None,
    )
    job_id = int(job["id"])

    # 创建管理员、普通研发、只读三个账号并开启多人账号模式。
    admin_auth = {"Authorization": _enable_users_with_admin(client)}
    assert client.post(
        "/api/auth/users",
        headers=admin_auth,
        json={"username": "devuser", "password": "DevUserPassword123!", "role": "reviewer"},
    ).status_code == 201
    assert client.post(
        "/api/auth/users",
        headers=admin_auth,
        json={"username": "readeruser", "password": "ReaderPassword123!", "role": "reader"},
    ).status_code == 201

    dev_token = client.post(
        "/api/auth/login", json={"username": "devuser", "password": "DevUserPassword123!"}
    ).json()["token"]
    reader_token = client.post(
        "/api/auth/login", json={"username": "readeruser", "password": "ReaderPassword123!"}
    ).json()["token"]
    dev_auth = {"Authorization": f"Bearer {dev_token}"}
    reader_auth = {"Authorization": f"Bearer {reader_token}"}

    # 1. 只读账号不能提交反馈，也不能强制放行。
    assert client.put(
        f"/api/jobs/{job_id}/feedback/0", headers=reader_auth, json={"verdict": "false_positive"}
    ).status_code == 403
    assert client.post(
        f"/api/jobs/{job_id}/gitlab-gate/override", headers=reader_auth, json={"reason": "尝试放行"}
    ).status_code == 403

    # 2. 普通研发不能强制放行、撤销放行、删除任务、改配置或查看 Webhook Token。
    assert client.post(
        f"/api/jobs/{job_id}/gitlab-gate/override", headers=dev_auth, json={"reason": "尝试放行"}
    ).status_code == 403
    assert client.post(
        f"/api/jobs/{job_id}/gitlab-gate/revoke-override", headers=dev_auth
    ).status_code == 403
    assert client.delete(f"/api/jobs/{job_id}", headers=dev_auth).status_code == 403
    assert client.get("/api/auth/users", headers=dev_auth).status_code == 403
    assert client.get(
        f"/api/repositories/{repository_id}/webhook-token", headers=dev_auth
    ).status_code == 403

    # 2b. 普通研发可以执行任务内常规操作（门禁重新同步、重新评审等）。
    assert client.post(
        f"/api/jobs/{job_id}/gitlab-gate/resync", headers=dev_auth
    ).status_code == 200
    assert client.post(
        "/api/jobs/batch-retry", headers=dev_auth, json={"ids": []}
    ).status_code in {200, 422}

    # 3. 普通研发标记全部阻断项反馈后，MR 合并门禁立即自动放行。
    fb_resp = client.put(
        f"/api/jobs/{job_id}/feedback/0", headers=dev_auth, json={"verdict": "false_positive"}
    )
    assert fb_resp.status_code == 200
    detail_after_dev = client.get(f"/api/jobs/{job_id}", headers=dev_auth).json()
    assert detail_after_dev["feedback"]["0"] == "false_positive"
    assert detail_after_dev["gitlab_gate"]["decision"] == "pass"
    assert detail_after_dev["gitlab_gate"]["desired_state"] == "success"
    assert detail_after_dev["gitlab_gate"]["sync_status"] == "pending"

    # 4. 撤销反馈后，MR 合并门禁立即恢复阻断；随后通过管理员确认同样可再次自动放行。
    att = int(detail_after_dev["attempts"])
    revoke_fb = client.delete(
        f"/api/jobs/{job_id}/finding-feedback/j{job_id}:a{att}:c0",
        headers=dev_auth,
        params={"source_attempt": att, "revision": 0},
    )
    assert revoke_fb.status_code == 200
    detail_after_revoke = client.get(f"/api/jobs/{job_id}", headers=dev_auth).json()
    assert detail_after_revoke["gitlab_gate"]["decision"] == "blocked_findings"
    assert detail_after_revoke["gitlab_gate"]["desired_state"] == "failed"

    admin_fb = client.put(
        f"/api/jobs/{job_id}/finding-feedback/j{job_id}:a{att}:c0",
        headers=admin_auth,
        json={"source_attempt": att, "revision": 0, "verdict": "false_positive"},
    )
    assert admin_fb.status_code == 200
    detail_after_admin = client.get(f"/api/jobs/{job_id}", headers=admin_auth).json()
    assert detail_after_admin["gitlab_gate"]["decision"] == "pass"
    assert detail_after_admin["gitlab_gate"]["desired_state"] == "success"

    # 5. 项目关闭“普通研发反馈触发门禁放行”后，研发反馈仅作记录不放行，需管理员放行或确认。
    disable_dev_release = client.put(
        f"/api/repositories/{repository_id}/gitlab-gate",
        headers=admin_auth,
        json={
            "enabled": True,
            "block_severities": ["critical", "high", "medium"],
            "summary_comment_enabled": True,
            "helpful_release_enabled": False,
            "reviewer_release_enabled": False,
        },
    )
    assert disable_dev_release.status_code == 200
    assert client.delete(
        f"/api/jobs/{job_id}/finding-feedback/j{job_id}:a{att}:c0",
        headers=admin_auth,
        params={"source_attempt": att, "revision": 0},
    ).status_code == 200
    dev_again = client.put(
        f"/api/jobs/{job_id}/feedback/0",
        headers=dev_auth,
        json={"verdict": "false_positive", "reason": "业务允许"},
    )
    assert dev_again.status_code == 200
    detail_dev_blocked = client.get(f"/api/jobs/{job_id}", headers=dev_auth).json()
    assert detail_dev_blocked["feedback"]["0"] == "false_positive"
    assert detail_dev_blocked["gitlab_gate"]["decision"] == "blocked_findings"
    assert detail_dev_blocked["gitlab_gate"]["desired_state"] == "failed"
    assert "管理员审核放行" in detail_dev_blocked["gitlab_gate"]["desired_description"]

    # 管理员审核后强制放行成功。
    admin_override = client.post(
        f"/api/jobs/{job_id}/gitlab-gate/override",
        headers=admin_auth,
        json={"reason": "已复核研发误报说明"},
    )
    assert admin_override.status_code == 200
    assert admin_override.json()["decision"] == "overridden"
    assert admin_override.json()["desired_state"] == "success"
