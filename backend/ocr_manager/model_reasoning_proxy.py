"""为不支持推理强度参数的外部 OCR CLI 提供进程内临时 Loopback 代理。

仅在模型档案显式配置了 reasoning_effort 时按次启动并随调用结束销毁；
真实上游 API Key 只停留在代理内存，不下发给 CLI 子进程，也不写入磁盘或日志。
"""

from __future__ import annotations

import hmac
import http.server
import json
import secrets
import socketserver
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlparse

import httpx

ReasoningEffort = Literal["", "low", "medium", "high", "max"]
REASONING_EFFORT_VALUES: frozenset[str] = frozenset({"", "low", "medium", "high", "max"})
OPENAI_COMPATIBLE_ROOTS: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "dashscope": "https://dashscope.aliyuncs.com/compatible-mode/v1",
}
_MAX_PROXY_BODY_BYTES = 32 * 1024 * 1024


def normalize_reasoning_effort(value: str | None) -> str:
    """校验并归一化模型推理强度；空字符串与 None 均表示沿用模型默认行为。"""

    normalized = (value or "").strip().lower()
    if normalized not in REASONING_EFFORT_VALUES:
        raise ValueError("推理强度仅支持默认（留空）、low、medium、high 或 max")
    return normalized


def validate_https_endpoint(base_url: str) -> str:
    """要求上游模型端点为无凭据 HTTPS 根地址，阻止凭据嵌入 URL 或明文外发。"""

    endpoint = base_url.strip().rstrip("/")
    if not endpoint:
        return ""
    try:
        parsed = urlparse(endpoint)
        valid = (
            parsed.scheme == "https"
            and bool(parsed.hostname)
            and parsed.username is None
            and parsed.password is None
            and not parsed.query
            and not parsed.fragment
        )
    except ValueError:
        valid = False
    if not valid:
        raise ValueError("OCR 自定义 Base URL 必须是无凭据的 HTTPS 地址")
    return endpoint


def resolve_openai_compatible_base_url(provider: str, base_url: str) -> str:
    """解析可注入 reasoning_effort 的上游 OpenAI 兼容 HTTPS 根地址。"""

    if endpoint := validate_https_endpoint(base_url):
        return endpoint
    if default_root := OPENAI_COMPATIBLE_ROOTS.get(provider):
        return default_root
    raise ValueError("当前模型协议暂不支持配置推理强度，请留空或填写 OpenAI 兼容 HTTPS Base URL")


def append_no_proxy_loopback(env: dict[str, str]) -> dict[str, str]:
    """确保本地回环地址绕过宿主机全局 HTTP(S) 代理，避免临时代理请求被劫持。"""

    updated = dict(env)
    for key in ("NO_PROXY", "no_proxy"):
        existing = [item.strip() for item in updated.get(key, "").split(",") if item.strip()]
        for host in ("127.0.0.1", "localhost"):
            if host not in existing:
                existing.append(host)
        updated[key] = ",".join(existing)
    return updated


@dataclass(frozen=True)
class LocalReasoningProxy:
    """单次评审或连接测试专用的本地代理入口与一次性鉴权口令。"""

    base_url: str
    local_token: str


class _ThreadingLoopbackServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def _inject_reasoning_effort(
    raw_body: bytes, path: str, reasoning_effort: str
) -> tuple[bytes, bool]:
    """仅对 /chat/completions JSON 请求注入 reasoning_effort，并返回是否流式请求。"""

    if not path.rstrip("/").endswith("/chat/completions"):
        return raw_body, False
    try:
        payload: Any = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return raw_body, False
    if not isinstance(payload, dict):
        return raw_body, False
    payload["reasoning_effort"] = reasoning_effort
    is_stream = bool(payload.get("stream"))
    return json.dumps(payload, ensure_ascii=False).encode("utf-8"), is_stream


def _safe_suffix(request_path: str) -> str | None:
    """只允许转发受控 /v1 前缀下的相对路径，防止路径穿越或畸形目标。"""

    parsed = urlparse(request_path)
    path = parsed.path or ""
    if not path.startswith("/v1/") or ".." in path.split("/"):
        return None
    suffix = path[len("/v1"):]
    return f"{suffix}?{parsed.query}" if parsed.query else suffix


@contextmanager
def reasoning_effort_proxy(
    upstream_base_url: str,
    api_key: str,
    reasoning_effort: str,
    *,
    timeout_seconds: float = 300.0,
) -> Iterator[LocalReasoningProxy]:
    """启动绑定 127.0.0.1 随机端口的临时转发代理，在退出时可靠回收线程与连接。"""

    effort = normalize_reasoning_effort(reasoning_effort)
    if not effort:
        raise ValueError("仅在配置了非空推理强度时启动本地代理")
    upstream_root = upstream_base_url.strip().rstrip("/")
    local_token = secrets.token_urlsafe(24)
    expected_auth = f"Bearer {local_token}"
    read_timeout = max(300.0, float(timeout_seconds))
    client = httpx.Client(
        timeout=httpx.Timeout(connect=20.0, read=read_timeout, write=30.0, pool=20.0),
        follow_redirects=False,
    )

    class _ProxyHandler(http.server.BaseHTTPRequestHandler):
        # 使用 HTTP/1.0 避免未声明 Content-Length 的 SSE 流在 Keep-Alive 上阻塞客户端。
        protocol_version = "HTTP/1.0"

        def _authorized(self) -> bool:
            header = self.headers.get("Authorization", "")
            if not hmac.compare_digest(header, expected_auth):
                self.send_error(401, "Unauthorized")
                return False
            return True

        def _forward(self, method: str) -> None:
            if not self._authorized():
                return
            suffix = _safe_suffix(self.path)
            if suffix is None:
                self.send_error(404, "Not Found")
                return
            upstream_url = f"{upstream_root}{suffix}"
            body = b""
            is_stream = False
            if method == "POST":
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                except ValueError:
                    self.send_error(400, "Invalid Content-Length")
                    return
                if length < 0 or length > _MAX_PROXY_BODY_BYTES:
                    self.send_error(413, "Payload Too Large")
                    return
                raw = self.rfile.read(length) if length else b""
                body, is_stream = _inject_reasoning_effort(raw, self.path, effort)
            headers: dict[str, str] = {"Authorization": f"Bearer {api_key}"}
            if method == "POST":
                headers["Content-Type"] = self.headers.get("Content-Type", "application/json")
            if accept := self.headers.get("Accept"):
                headers["Accept"] = accept
            try:
                if is_stream:
                    with client.stream(method, upstream_url, headers=headers, content=body) as resp:
                        self.send_response(resp.status_code)
                        self.send_header(
                            "Content-Type",
                            resp.headers.get("content-type", "text/event-stream"),
                        )
                        self.end_headers()
                        for chunk in resp.iter_bytes():
                            if chunk:
                                self.wfile.write(chunk)
                                self.wfile.flush()
                else:
                    resp = client.request(method, upstream_url, headers=headers, content=body)
                    data = resp.content
                    self.send_response(resp.status_code)
                    self.send_header(
                        "Content-Type",
                        resp.headers.get("content-type", "application/json"),
                    )
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
            except httpx.TimeoutException:
                self.send_error(504, "Upstream Timeout")
            except httpx.RequestError:
                self.send_error(502, "Upstream Connection Error")

        def do_POST(self) -> None:
            self._forward("POST")

        def do_GET(self) -> None:
            self._forward("GET")

        def log_message(self, format: str, *args: object) -> None:
            # 禁止默认 stderr 访问日志，避免路径或异常信息污染子进程诊断。
            return

    server = _ThreadingLoopbackServer(("127.0.0.1", 0), _ProxyHandler)
    port = int(server.server_address[1])
    thread = threading.Thread(
        target=server.serve_forever,
        name=f"ocr-reasoning-proxy-{port}",
        daemon=True,
    )
    thread.start()
    try:
        yield LocalReasoningProxy(base_url=f"http://127.0.0.1:{port}/v1", local_token=local_token)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        client.close()
