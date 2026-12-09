"""OpenLDAP (ldaps://) 服务账号搜索与用户 Bind 校验；永不记录明文凭据。"""

from __future__ import annotations

import logging
import re
import ssl
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from ldap3 import BASE, SUBTREE, Connection, Server, Tls  # type: ignore[import-untyped]
from ldap3.core.exceptions import (  # type: ignore[import-untyped]
    LDAPBindError,
    LDAPCertificateError,
    LDAPException,
    LDAPInvalidCredentialsResult,
    LDAPNoSuchObjectResult,
    LDAPSocketOpenError,
    LDAPSocketReceiveError,
)
from ldap3.utils.conv import escape_filter_chars  # type: ignore[import-untyped]

LOGGER = logging.getLogger(__name__)
USER_ATTR_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,63}$")
SAFE_USERNAME_RE = re.compile(r"^[A-Za-z0-9._@-]{1,64}$")


class LdapUnavailableError(RuntimeError):
    """LDAP 服务器不可达、TLS 异常或服务账号绑定失败。"""


class LdapTestError(RuntimeError):
    """管理员连接测试失败时返回给界面的脱敏错误说明。"""


@dataclass(frozen=True)
class LdapRuntimeConfig:
    """运行期 OpenLDAP 参数，密码通过独立参数传入而不挂在配置对象上。"""

    server_url: str
    base_dn: str
    bind_dn: str
    user_attr: str = "uid"
    tls_verify: bool = True
    ca_cert_path: str = ""
    timeout_seconds: int = 5
    default_role: str = "reviewer"


def parse_ldaps_url(value: str) -> tuple[str, int, str]:
    """仅接受无内嵌凭据、无路径与查询参数的 ldaps:// 地址。"""

    raw = value.strip()
    parsed = urlparse(raw)
    try:
        port = parsed.port or 636
    except ValueError as error:
        raise ValueError("LDAP 地址端口无效") from error
    if (
        parsed.scheme != "ldaps"
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or (parsed.path and parsed.path != "/")
        or parsed.query
        or parsed.fragment
        or not 1 <= port <= 65535
    ):
        raise ValueError("LDAP 地址必须是无凭据的 ldaps:// 主机地址（如 ldaps://ldap.example.com:636）")
    host = parsed.hostname
    authority = f"[{host}]" if ":" in host else host
    normalized = f"ldaps://{authority}:{port}" if parsed.port else f"ldaps://{authority}"
    return host, port, normalized


def validate_ldap_attr(value: str) -> str:
    """校验 LDAP 登录属性名，防止在搜索过滤器中拼入非法字符。"""

    attr = value.strip()
    if not USER_ATTR_RE.fullmatch(attr):
        raise ValueError("登录属性名无效（仅允许字母开头及字母、数字、下划线、连字符）")
    return attr


def validate_ca_cert_path(value: str) -> str:
    """可选 CA 证书路径必须指向服务器本机可读文件。"""

    raw = value.strip()
    if not raw:
        return ""
    path = Path(raw)
    if not path.is_file():
        raise ValueError("CA 证书路径不存在或不是普通文件")
    return raw


def _build_server(config: LdapRuntimeConfig) -> Any:
    """构造启用 LDAPS 与显式超时、证书校验策略的 ldap3 Server。"""

    host, port, _ = parse_ldaps_url(config.server_url)
    tls_kwargs: dict[str, Any] = {
        "validate": ssl.CERT_REQUIRED if config.tls_verify else ssl.CERT_NONE,
    }
    if config.tls_verify and config.ca_cert_path:
        tls_kwargs["ca_certs_file"] = config.ca_cert_path
    tls = Tls(**tls_kwargs)
    return Server(
        host,
        port=port,
        use_ssl=True,
        tls=tls,
        connect_timeout=config.timeout_seconds,
    )


def _close_quietly(conn: Any) -> None:
    """安全释放 LDAP 连接，忽略关闭阶段的次生异常。"""

    if conn is None:
        return
    try:
        conn.unbind()
    except Exception:
        pass


def authenticate_ldap(
    config: LdapRuntimeConfig,
    bind_password: str,
    username: str,
    password: str,
) -> bool:
    """服务账号查唯一用户 DN 后执行用户 Bind；拒绝空密码，网络故障抛 LdapUnavailableError。"""

    clean_user = username.strip()
    if not clean_user or not password or not SAFE_USERNAME_RE.fullmatch(clean_user):
        return False
    if not config.bind_dn or not bind_password or not config.base_dn:
        raise LdapUnavailableError("OpenLDAP 服务账号或 Base DN 未配置完整")

    server = _build_server(config)
    service_conn: Any = None
    user_dn: str | None = None
    try:
        service_conn = Connection(
            server,
            user=config.bind_dn,
            password=bind_password,
            auto_bind=True,
            receive_timeout=config.timeout_seconds,
            raise_exceptions=True,
        )
        search_filter = f"({config.user_attr}={escape_filter_chars(clean_user)})"
        service_conn.search(
            search_base=config.base_dn,
            search_filter=search_filter,
            search_scope=SUBTREE,
            attributes=[],
            size_limit=2,
            time_limit=config.timeout_seconds,
        )
        entries = list(service_conn.entries)
        if len(entries) != 1:
            return False
        dn = str(entries[0].entry_dn or "").strip()
        if not dn:
            return False
        user_dn = dn
    except (LDAPException, OSError, TimeoutError) as error:
        LOGGER.warning("OpenLDAP 服务账号查询失败：%s", type(error).__name__)
        raise LdapUnavailableError("企业 LDAP 服务暂不可用") from None
    finally:
        _close_quietly(service_conn)

    user_conn: Any = None
    try:
        user_conn = Connection(
            server,
            user=user_dn,
            password=password,
            auto_bind=True,
            receive_timeout=config.timeout_seconds,
            raise_exceptions=True,
        )
        return True
    except (LDAPInvalidCredentialsResult, LDAPBindError):
        return False
    except (LDAPException, OSError, TimeoutError) as error:
        LOGGER.warning("OpenLDAP 用户 Bind 传输异常：%s", type(error).__name__)
        raise LdapUnavailableError("企业 LDAP 服务暂不可用") from None
    finally:
        _close_quietly(user_conn)


def test_ldap_connection(config: LdapRuntimeConfig, bind_password: str) -> str:
    """管理员只读诊断：验证 ldaps:// 连通、服务账号 Bind 与 Base DN 可读性。"""

    if not config.bind_dn or not bind_password:
        raise LdapTestError("请填写服务查询账号 Bind DN 与密码")
    if not config.base_dn.strip():
        raise LdapTestError("请填写用户搜索根节点 Base DN")
    try:
        server = _build_server(config)
    except ValueError as error:
        raise LdapTestError(str(error)) from None

    conn: Any = None
    try:
        conn = Connection(
            server,
            user=config.bind_dn,
            password=bind_password,
            auto_bind=True,
            receive_timeout=config.timeout_seconds,
            raise_exceptions=True,
        )
        conn.search(
            search_base=config.base_dn,
            search_filter="(objectClass=*)",
            search_scope=BASE,
            attributes=[],
            size_limit=1,
            time_limit=config.timeout_seconds,
        )
    except LDAPCertificateError:
        raise LdapTestError("TLS 证书校验失败，请检查 CA 证书路径或关闭证书校验") from None
    except (LDAPInvalidCredentialsResult, LDAPBindError):
        raise LdapTestError("服务账号 Bind 鉴权失败，请核对 Bind DN 与密码") from None
    except LDAPNoSuchObjectResult:
        raise LdapTestError("Base DN 不存在或服务账号无权读取") from None
    except (LDAPSocketOpenError, LDAPSocketReceiveError, TimeoutError, OSError):
        raise LdapTestError("无法连接 LDAP 服务器或连接超时，请核对地址、端口与网络") from None
    except LDAPException as error:
        LOGGER.warning("OpenLDAP 连接测试失败：%s", type(error).__name__)
        raise LdapTestError(f"LDAP 连接测试失败（{type(error).__name__}）") from None
    finally:
        _close_quietly(conn)
    return "OpenLDAP 连接与服务账号验证成功"
