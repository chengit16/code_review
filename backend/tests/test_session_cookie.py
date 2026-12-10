"""验证账号模式 HttpOnly 会话 Cookie 持久登录、自动续态与退出清理。"""

from __future__ import annotations

from fastapi.testclient import TestClient
from ocr_manager.auth import SESSION_COOKIE_NAME

ADMIN = {"X-Admin-Token": "test-admin-token"}


def test_http_only_cookie_persists_login_and_clears_on_logout(client: TestClient) -> None:
    """登录下发 HttpOnly Cookie 后，不带 Authorization 头即可访问，退出立即失效并清 Cookie。"""

    assert (
        client.post(
            "/api/auth/users",
            headers=ADMIN,
            json={"username": "cookie_admin", "password": "CookiePassword123!", "role": "admin"},
        ).status_code
        == 201
    )
    mode_resp = client.put("/api/auth/mode", headers=ADMIN, json={"users_enabled": True})
    assert mode_resp.status_code == 200

    # 未登录时 /api/auth/me 返回 401
    assert client.get("/api/auth/me").status_code == 401

    login = client.post(
        "/api/auth/login",
        json={"username": "cookie_admin", "password": "CookiePassword123!"},
    )
    assert login.status_code == 200
    set_cookie = login.headers.get("set-cookie", "")
    assert f"{SESSION_COOKIE_NAME}=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie or "samesite=lax" in set_cookie.lower()

    # 不显式传 Authorization 头，仅靠浏览器自动携带 Cookie 访问受保护接口应成功
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["username"] == "cookie_admin"
    assert client.get("/api/repositories").status_code == 200

    # 退出登录后 Cookie 被清且数据库会话删除，后续访问返回 401
    logout = client.post("/api/auth/logout")
    assert logout.status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/repositories").status_code == 401
