"""管理账号、有限期会话与角色授权；数据库只保存密码和令牌摘要。"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

from cryptography.fernet import InvalidToken
from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ocr_manager.audit_logs import format_role_label
from ocr_manager.ldap_auth import (
    LdapRuntimeConfig,
    LdapTestError,
    LdapUnavailableError,
    authenticate_ldap,
    parse_ldaps_url,
    test_ldap_connection,
    validate_ca_cert_path,
    validate_ldap_attr,
)
from ocr_manager.secrets import SecretBox

if TYPE_CHECKING:
    from ocr_manager.config import Settings
    from ocr_manager.storage import Store


AUTH_MIGRATION = """
CREATE TABLE management_users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','reader')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE management_sessions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES management_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_management_sessions_user ON management_sessions(user_id);
CREATE TABLE management_auth_mode (
  id INTEGER PRIMARY KEY CHECK (id=1),
  users_enabled INTEGER NOT NULL DEFAULT 0 CHECK (users_enabled IN (0,1))
);
INSERT INTO management_auth_mode(id,users_enabled) VALUES(1,0);
ALTER TABLE audit_log ADD COLUMN actor_id INTEGER;
ALTER TABLE audit_log ADD COLUMN actor_name TEXT;
"""


def hash_password(password: str) -> str:
    """采用随机盐和 scrypt；密码本身及派生密钥都不进入响应或日志。"""

    if not 12 <= len(password) <= 128:
        raise ValueError("密码长度须为 12 至 128 个字符")
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1)
    return f"scrypt$16384$8$1${salt.hex()}${derived.hex()}"


def verify_password(password: str, encoded: str) -> bool:
    """对登录输入执行恒定时间摘要比较；空哈希或损坏的历史哈希一律拒绝。"""

    if not encoded or "$" not in encoded:
        return False
    try:
        algorithm, n, r, p, salt, expected = encoded.split("$")
        if algorithm != "scrypt":
            return False
        actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt),
                                n=int(n), r=int(r), p=int(p))
        return hmac.compare_digest(actual, bytes.fromhex(expected))
    except (ValueError, TypeError):
        return False


def users_mode(store: Store) -> bool:
    """运行时读取模式，切换后所有进程立即使用同一持久化事实。"""

    with store.connection() as db:
        return bool(db.execute("SELECT users_enabled FROM management_auth_mode WHERE id=1"
                               ).fetchone()[0])


def ldap_enabled(store: Store) -> bool:
    """判断企业 OpenLDAP 登录是否已配置并启用。"""

    with store.connection() as db:
        row = db.execute("SELECT enabled FROM management_ldap_settings WHERE id=1").fetchone()
    return bool(row and row[0])


def _read_ldap_row(store: Store) -> dict[str, Any]:
    """读取单行 OpenLDAP 持久化配置。"""

    with store.connection() as db:
        row = db.execute("SELECT * FROM management_ldap_settings WHERE id=1").fetchone()
    if row is None:
        return {
            "id": 1,
            "enabled": 0,
            "server_url": "",
            "base_dn": "",
            "bind_dn": "",
            "bind_password_ciphertext": "",
            "user_attr": "uid",
            "tls_verify": 1,
            "ca_cert_path": "",
            "default_role": "reviewer",
            "timeout_seconds": 5,
            "updated_at": "",
        }
    return dict(row)


def _public_ldap_settings(row: dict[str, Any]) -> dict[str, Any]:
    """对管理台返回脱敏 LDAP 配置，绝不回显 Bind 密码明文或密文。"""

    return {
        "enabled": bool(row["enabled"]),
        "server_url": str(row["server_url"] or ""),
        "base_dn": str(row["base_dn"] or ""),
        "bind_dn": str(row["bind_dn"] or ""),
        "has_bind_password": bool(row.get("bind_password_ciphertext")),
        "user_attr": str(row["user_attr"] or "uid"),
        "tls_verify": bool(row["tls_verify"]),
        "ca_cert_path": str(row["ca_cert_path"] or ""),
        "default_role": str(row["default_role"] or "reviewer"),
        "timeout_seconds": int(row["timeout_seconds"] or 5),
        "updated_at": str(row.get("updated_at") or ""),
    }


def _runtime_ldap_config(row: dict[str, Any]) -> LdapRuntimeConfig:
    return LdapRuntimeConfig(
        server_url=str(row["server_url"] or ""),
        base_dn=str(row["base_dn"] or ""),
        bind_dn=str(row["bind_dn"] or ""),
        user_attr=str(row["user_attr"] or "uid"),
        tls_verify=bool(row["tls_verify"]),
        ca_cert_path=str(row["ca_cert_path"] or ""),
        timeout_seconds=int(row["timeout_seconds"] or 5),
        default_role=str(row["default_role"] or "reviewer"),
    )


SESSION_COOKIE_NAME = "ocr_session"
SESSION_TTL_DAYS = 30
SESSION_MAX_AGE_SECONDS = SESSION_TTL_DAYS * 24 * 3600


def _is_https_request(request: Request) -> bool:
    """仅在实际经由 HTTPS 访问时启用 Secure 标记，兼容内网 HTTP 与反代 HTTPS。"""

    forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return request.url.scheme == "https" or forwarded_proto == "https"


def extract_session_token(request: Request) -> str:
    """优先读取 Bearer 会话头，未携带时回退同源 HttpOnly 会话 Cookie。"""

    header = request.headers.get("authorization", "")
    if header.startswith("Bearer "):
        return header.removeprefix("Bearer ").strip()
    return str(request.cookies.get(SESSION_COOKIE_NAME, "")).strip()


def session_identity(store: Store, token: str) -> dict[str, Any] | None:
    """只接受未过期、未禁用账号的会话；角色变更立即影响旧会话。"""

    digest = hashlib.sha256(token.encode()).hexdigest()
    with store.connection() as db:
        row = db.execute("""SELECT u.id,u.username,u.role FROM management_sessions s
            JOIN management_users u ON u.id=s.user_id WHERE s.token_hash=?
            AND s.expires_at>CURRENT_TIMESTAMP AND u.enabled=1""", (digest,)).fetchone()
    return dict(row) if row else None


def public_user(row: dict[str, Any]) -> dict[str, Any]:
    """管理 API 不返回密码摘要、锁定字段或会话摘要。"""

    return {
        "id": row["id"],
        "username": row["username"],
        "role": row["role"],
        "enabled": row["enabled"],
        "auth_source": row.get("auth_source", "local"),
        "created_at": row["created_at"],
    }


class LoginRequest(BaseModel):
    """账号登录输入，不允许夹带额外授权字段。"""

    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class UserCreate(BaseModel):
    """仅管理员可创建账号；只读或研发角色不能提升自己。"""

    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=3, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    password: str = Field(min_length=12, max_length=128)
    role: str = Field(pattern=r"^(admin|reviewer|reader)$")


class UserUpdate(BaseModel):
    """管理员可调整角色、启停或重置本地账号密码，字段缺失表示保留。"""

    model_config = ConfigDict(extra="forbid")
    role: str | None = Field(default=None, pattern=r"^(admin|reviewer|reader)$")
    enabled: bool | None = None
    password: str | None = Field(default=None, min_length=12, max_length=128)


class ModeUpdate(BaseModel):
    """账号模式显式启停；开启前须已有可用管理员。"""

    model_config = ConfigDict(extra="forbid")
    users_enabled: bool


class LdapSettingsUpdate(BaseModel):
    """OpenLDAP (ldaps://) 配置；留空密码表示保留已保存密文。"""

    model_config = ConfigDict(extra="forbid")
    enabled: bool
    server_url: str = Field(default="", max_length=300)
    base_dn: str = Field(default="", max_length=300)
    bind_dn: str = Field(default="", max_length=300)
    bind_password: str | None = Field(default=None, max_length=500)
    user_attr: str = Field(default="uid", max_length=64)
    tls_verify: bool = True
    ca_cert_path: str = Field(default="", max_length=500)
    default_role: str = Field(default="reviewer", pattern=r"^(reviewer|reader)$")
    timeout_seconds: int = Field(default=5, ge=1, le=30)


class LdapTestInput(BaseModel):
    """支持直接用表单草稿测试，未填密码时复用已保存密文。"""

    model_config = ConfigDict(extra="forbid")
    server_url: str | None = Field(default=None, max_length=300)
    base_dn: str | None = Field(default=None, max_length=300)
    bind_dn: str | None = Field(default=None, max_length=300)
    bind_password: str | None = Field(default=None, max_length=500)
    user_attr: str | None = Field(default=None, max_length=64)
    tls_verify: bool | None = None
    ca_cert_path: str | None = Field(default=None, max_length=500)
    timeout_seconds: int | None = Field(default=None, ge=1, le=30)


def register_auth(
    app: FastAPI,
    store: Store,
    settings: Settings,
    require_access: Callable[[Request], dict[str, Any]],
) -> None:
    """账号路由统一复用服务端身份依赖，用户模式的管理操作只允许管理员。"""

    def require_role(request: Request) -> dict[str, Any]:
        """账号与 LDAP 管理始终要求管理员；默认开发模式作为可信本机管理员。"""

        identity: dict[str, Any] = require_access(request)
        if identity["role"] != "admin":
            raise HTTPException(403, "需要管理员权限")
        return identity

    @app.post("/api/auth/login")
    def login(request: Request, response: Response, payload: LoginRequest) -> dict[str, Any]:
        """支持本地账号与 OpenLDAP 登录；连续失败五次锁五分钟，成功签发 30 天会话。"""

        if not users_mode(store):
            raise HTTPException(409, "账号模式未启用")
        username = payload.username.strip()
        if username:
            request.state.audit_actor_name = username
        if not username:
            request.state.audit_summary = "登录失败（未输入用户名）"
            raise HTTPException(401, "用户名或密码无效")

        # 1. 先查本地用户记录与 LDAP 开关（不持有写锁执行外部 LDAP 网络请求）。
        with store.connection() as db:
            row_obj = db.execute(
                "SELECT * FROM management_users WHERE lower(username)=lower(?)", (username,)
            ).fetchone()
            existing = dict(row_obj) if row_obj is not None else None
            ldap_row_obj = db.execute(
                "SELECT * FROM management_ldap_settings WHERE id=1"
            ).fetchone()
            ldap_row = dict(ldap_row_obj) if ldap_row_obj is not None else None

        now = datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S")
        if existing is not None:
            if not existing["enabled"]:
                request.state.audit_summary = "登录失败（账号已停用）"
                raise HTTPException(401, "用户名或密码无效")
            if existing["locked_until"] and existing["locked_until"] > now:
                request.state.audit_summary = "登录失败（连续输错密码已临时锁定）"
                raise HTTPException(401, "用户名或密码无效")

        use_ldap = (
            existing is None or existing.get("auth_source") == "ldap"
        ) and bool(ldap_row and ldap_row["enabled"])

        authenticated = False
        if existing is not None and existing.get("auth_source", "local") == "local":
            authenticated = verify_password(payload.password, str(existing["password_hash"]))
        elif use_ldap and ldap_row is not None:
            try:
                bind_password = SecretBox(settings.master_key).decrypt(
                    str(ldap_row["bind_password_ciphertext"])
                )
            except (InvalidToken, ValueError):
                request.state.audit_summary = "LDAP 登录失败（服务账号凭据不可用）"
                raise HTTPException(503, "企业 LDAP 凭据不可用，请联系管理员核对配置") from None
            try:
                authenticated = authenticate_ldap(
                    _runtime_ldap_config(ldap_row),
                    bind_password,
                    username,
                    payload.password,
                )
            except LdapUnavailableError:
                request.state.audit_summary = "LDAP 登录失败（目录服务暂不可用）"
                raise HTTPException(
                    503, "企业 LDAP 服务暂不可用，请稍后重试或使用本地管理员账号"
                ) from None

        # 2. 写事务内更新锁定计数或首次自动落库并签发 30 天会话。
        token: str | None = None
        user: dict[str, Any] | None = None
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM management_sessions WHERE expires_at<=CURRENT_TIMESTAMP")
            row = db.execute(
                "SELECT * FROM management_users WHERE lower(username)=lower(?)", (username,)
            ).fetchone()
            if not authenticated:
                if row is not None and not (row["locked_until"] and row["locked_until"] > now):
                    db.execute(
                        """UPDATE management_users SET failed_attempts=failed_attempts+1,
                        locked_until=CASE WHEN failed_attempts+1>=5 THEN
                        datetime('now','+5 minutes') ELSE NULL END WHERE id=?""",
                        (row["id"],),
                    )
            else:
                if row is None and use_ldap and ldap_row is not None:
                    default_role = str(ldap_row["default_role"] or "reviewer")
                    if default_role not in {"reviewer", "reader"}:
                        default_role = "reviewer"
                    cursor = db.execute(
                        """INSERT INTO management_users(username,password_hash,role,auth_source)
                        VALUES(?,'',?,'ldap')""",
                        (username, default_role),
                    )
                    row = db.execute(
                        "SELECT * FROM management_users WHERE id=?", (cursor.lastrowid,)
                    ).fetchone()
                if row is not None and row["enabled"]:
                    db.execute(
                        """UPDATE management_users SET failed_attempts=0,
                        locked_until=NULL WHERE id=?""",
                        (row["id"],),
                    )
                    token = secrets.token_urlsafe(32)
                    expires = (datetime.now(UTC) + timedelta(days=SESSION_TTL_DAYS)).strftime(
                        "%Y-%m-%d %H:%M:%S"
                    )
                    db.execute(
                        """INSERT INTO management_sessions(user_id,token_hash,expires_at)
                        VALUES(?,?,?)""",
                        (row["id"], hashlib.sha256(token.encode()).hexdigest(), expires),
                    )
                    user = public_user(dict(row))
        if token is None or user is None:
            request.state.audit_summary = (
                "企业 LDAP 登录失败（用户名或密码无效）"
                if use_ldap
                else "本地登录失败（用户名或密码无效）"
            )
            raise HTTPException(401, "用户名或密码无效")
        request.state.identity = user
        request.state.audit_summary = (
            "企业 LDAP 登录成功" if user.get("auth_source") == "ldap" else "本地账号登录成功"
        )
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=token,
            httponly=True,
            samesite="lax",
            secure=_is_https_request(request),
            max_age=SESSION_MAX_AGE_SECONDS,
            path="/",
        )
        return {"token": token, "user": user}

    @app.get("/api/auth/me")
    def me(request: Request) -> dict[str, Any]:
        """前端恢复界面状态时从服务端获取当前角色。"""

        return require_access(request)

    @app.post("/api/auth/logout")
    def logout(request: Request, response: Response) -> dict[str, str]:
        """删除当前会话并清除 HttpOnly Cookie；默认开发和共享口令模式不保存会话。"""

        identity = require_access(request)
        if identity["id"] is not None:
            token = extract_session_token(request)
            if token:
                with store.connection() as db:
                    db.execute(
                        "DELETE FROM management_sessions WHERE token_hash=?",
                        (hashlib.sha256(token.encode()).hexdigest(),),
                    )
        response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
        request.state.audit_summary = "主动退出登录"
        return {"status": "ok"}

    @app.get("/api/auth/mode")
    def mode(request: Request) -> dict[str, bool]:
        """仅管理员可查看或切换账号模式。"""

        require_role(request)
        return {"users_enabled": users_mode(store)}

    @app.put("/api/auth/mode")
    def change_mode(request: Request, payload: ModeUpdate) -> dict[str, bool]:
        """切换与管理员存在性核对在同一写事务；关闭后用户会话失去访问权。"""

        require_role(request)
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            if payload.users_enabled and not db.execute("""SELECT 1 FROM management_users
                WHERE role='admin' AND enabled=1 LIMIT 1""").fetchone():
                raise HTTPException(409, "请先创建至少一名管理员")
            db.execute("UPDATE management_auth_mode SET users_enabled=? WHERE id=1",
                       (payload.users_enabled,))
        request.state.audit_summary = (
            "开启账号登录模式" if payload.users_enabled else "关闭账号登录模式"
        )
        return {"users_enabled": payload.users_enabled}

    @app.get("/api/auth/users")
    def list_users(request: Request) -> list[dict[str, Any]]:
        """用户列表不包含认证材料。"""

        require_role(request)
        with store.connection() as db:
            return [public_user(dict(row)) for row in db.execute(
                "SELECT * FROM management_users ORDER BY id")]

    @app.post("/api/auth/users", status_code=201)
    def create_user(request: Request, payload: UserCreate) -> dict[str, Any]:
        """新账号密码在持久化前派生；重复用户名以冲突响应。"""

        require_role(request)
        password_hash = hash_password(payload.password)
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT 1 FROM management_users WHERE lower(username)=lower(?)",
                          (payload.username,)).fetchone():
                raise HTTPException(409, "用户名已存在")
            cursor = db.execute("""INSERT INTO management_users(username,password_hash,role)
                VALUES(?,?,?)""", (payload.username, password_hash, payload.role))
            user = db.execute("SELECT * FROM management_users WHERE id=?",
                              (cursor.lastrowid,)).fetchone()
        request.state.audit_summary = (
            f"新增账号 {payload.username}（角色：{format_role_label(payload.role)}）"
        )
        return public_user(dict(user))

    @app.post("/api/auth/users/{user_id}")
    @app.patch("/api/auth/users/{user_id}")
    def update_user(request: Request, user_id: int, payload: UserUpdate) -> dict[str, Any]:
        """POST 兼容隧道；保留最后管理员保护，变更仍撤销目标会话。"""

        require_role(request)
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM management_users WHERE id=?", (user_id,)).fetchone()
            if row is None:
                raise HTTPException(404, "用户不存在")
            new_role = payload.role or row["role"]
            new_enabled = row["enabled"] if payload.enabled is None else payload.enabled
            if (row["role"] == "admin" and row["enabled"] and
                (new_role != "admin" or not new_enabled)):
                count = db.execute("""SELECT count(*) FROM management_users
                    WHERE role='admin' AND enabled=1""").fetchone()[0]
                if count <= 1:
                    raise HTTPException(409, "不能停用最后一名管理员")
            if row["auth_source"] == "ldap" and payload.password:
                raise HTTPException(422, "LDAP 账号密码由企业目录统一管理，不可在本地修改")
            password_hash = (hash_password(payload.password) if payload.password else
                             row["password_hash"])
            db.execute("""UPDATE management_users SET role=?,enabled=?,password_hash=?,
                failed_attempts=0,locked_until=NULL WHERE id=?""",
                (new_role, new_enabled, password_hash, user_id))
            db.execute("DELETE FROM management_sessions WHERE user_id=?", (user_id,))
            updated = db.execute("SELECT * FROM management_users WHERE id=?", (user_id,)).fetchone()
        state_text = "启用" if updated["enabled"] else "停用"
        role_label = format_role_label(str(updated["role"]))
        request.state.audit_summary = (
            f"修改账号 {updated['username']}（角色：{role_label}，{state_text}）"
        )
        return public_user(dict(updated))

    @app.delete("/api/auth/users/{user_id}")
    def delete_user(request: Request, user_id: int) -> dict[str, str]:
        """删除账号会级联撤销会话；最后一名管理员始终保留恢复入口。"""

        require_role(request)
        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT username,role,enabled FROM management_users WHERE id=?",
                             (user_id,)).fetchone()
            if row is None:
                raise HTTPException(404, "用户不存在")
            if row["role"] == "admin" and row["enabled"]:
                count = db.execute("""SELECT count(*) FROM management_users
                    WHERE role='admin' AND enabled=1""").fetchone()[0]
                if count <= 1:
                    raise HTTPException(409, "不能删除最后一名管理员")
            db.execute("DELETE FROM management_users WHERE id=?", (user_id,))
        request.state.audit_summary = f"删除账号 {row['username']}"
        return {"status": "deleted"}

    @app.get("/api/auth/ldap")
    def get_ldap_settings(request: Request) -> dict[str, Any]:
        """仅管理员可查看脱敏后的 OpenLDAP 配置。"""

        require_role(request)
        return _public_ldap_settings(_read_ldap_row(store))

    @app.put("/api/auth/ldap")
    def put_ldap_settings(request: Request, payload: LdapSettingsUpdate) -> dict[str, Any]:
        """保存 OpenLDAP (ldaps://) 配置；Bind 密码密文存储且留空保留原值。"""

        require_role(request)
        try:
            user_attr = validate_ldap_attr(payload.user_attr)
            ca_cert_path = validate_ca_cert_path(payload.ca_cert_path)
            server_url = payload.server_url.strip()
            if server_url:
                _, _, server_url = parse_ldaps_url(server_url)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        base_dn = payload.base_dn.strip()
        bind_dn = payload.bind_dn.strip()

        with store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            current_row = db.execute("SELECT * FROM management_ldap_settings WHERE id=1").fetchone()
            current_cipher = str(current_row["bind_password_ciphertext"]) if current_row else ""
            if payload.bind_password:
                ciphertext = SecretBox(settings.master_key).encrypt(payload.bind_password)
            else:
                ciphertext = current_cipher
            if payload.enabled and (not server_url or not base_dn or not bind_dn or not ciphertext):
                raise HTTPException(
                    422, "启用 OpenLDAP 前请填写完整的 ldaps:// 地址、Base DN、Bind DN 与密码"
                )
            db.execute(
                """INSERT INTO management_ldap_settings(
                    id, enabled, server_url, base_dn, bind_dn, bind_password_ciphertext,
                    user_attr, tls_verify, ca_cert_path, default_role, timeout_seconds, updated_at
                ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(id) DO UPDATE SET
                    enabled=excluded.enabled,
                    server_url=excluded.server_url,
                    base_dn=excluded.base_dn,
                    bind_dn=excluded.bind_dn,
                    bind_password_ciphertext=excluded.bind_password_ciphertext,
                    user_attr=excluded.user_attr,
                    tls_verify=excluded.tls_verify,
                    ca_cert_path=excluded.ca_cert_path,
                    default_role=excluded.default_role,
                    timeout_seconds=excluded.timeout_seconds,
                    updated_at=CURRENT_TIMESTAMP""",
                (
                    1 if payload.enabled else 0,
                    server_url,
                    base_dn,
                    bind_dn,
                    ciphertext,
                    user_attr,
                    1 if payload.tls_verify else 0,
                    ca_cert_path,
                    payload.default_role,
                    payload.timeout_seconds,
                ),
            )
            saved = dict(
                db.execute("SELECT * FROM management_ldap_settings WHERE id=1").fetchone()
            )
        action_prefix = "启用" if payload.enabled else "停用"
        request.state.audit_summary = (
            f"{action_prefix} OpenLDAP 登录（默认角色：{format_role_label(payload.default_role)}）"
        )
        return _public_ldap_settings(saved)

    @app.post("/api/auth/ldap/test")
    def post_ldap_test(request: Request, payload: LdapTestInput) -> dict[str, Any]:
        """测试 OpenLDAP (ldaps://) 连接与服务账号绑定；不回显密码或原始异常堆栈。"""

        require_role(request)
        saved = _read_ldap_row(store)
        raw_url = payload.server_url if payload.server_url is not None else saved["server_url"]
        server_url = str(raw_url).strip()
        raw_base = payload.base_dn if payload.base_dn is not None else saved["base_dn"]
        base_dn = str(raw_base).strip()
        raw_bind = payload.bind_dn if payload.bind_dn is not None else saved["bind_dn"]
        bind_dn = str(raw_bind).strip()
        user_attr_raw = payload.user_attr if payload.user_attr is not None else saved["user_attr"]
        tls_verify = (
            payload.tls_verify if payload.tls_verify is not None else bool(saved["tls_verify"])
        )
        ca_cert_raw = (
            payload.ca_cert_path if payload.ca_cert_path is not None else saved["ca_cert_path"]
        )
        timeout_seconds = (
            payload.timeout_seconds
            if payload.timeout_seconds is not None
            else int(saved["timeout_seconds"] or 5)
        )
        try:
            if not server_url:
                raise ValueError("请填写 ldaps:// 服务器地址")
            _, _, normalized_url = parse_ldaps_url(server_url)
            user_attr = validate_ldap_attr(str(user_attr_raw or "uid"))
            ca_cert_path = validate_ca_cert_path(str(ca_cert_raw or ""))
        except ValueError as error:
            return {"ok": False, "message": str(error)}

        if payload.bind_password:
            bind_password = payload.bind_password
        elif saved.get("bind_password_ciphertext"):
            try:
                bind_password = SecretBox(settings.master_key).decrypt(
                    str(saved["bind_password_ciphertext"])
                )
            except (InvalidToken, ValueError):
                return {"ok": False, "message": "已保存的服务账号密码无法解密，请重新输入"}
        else:
            return {"ok": False, "message": "请填写服务查询账号密码"}

        cfg = LdapRuntimeConfig(
            server_url=normalized_url,
            base_dn=base_dn,
            bind_dn=bind_dn,
            user_attr=user_attr,
            tls_verify=tls_verify,
            ca_cert_path=ca_cert_path,
            timeout_seconds=timeout_seconds,
            default_role=str(saved["default_role"] or "reviewer"),
        )
        try:
            message = test_ldap_connection(cfg, bind_password)
        except LdapTestError as error:
            request.state.audit_summary = "测试 OpenLDAP 连接失败"
            return {"ok": False, "message": str(error)}
        request.state.audit_summary = "测试 OpenLDAP 连接成功"
        return {"ok": True, "message": message}
