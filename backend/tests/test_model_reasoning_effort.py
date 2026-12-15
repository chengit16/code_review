"""验证模型推理强度（reasoning_effort）的 PG v69 迁移、临时本地代理、API 与全链路透传。"""

from __future__ import annotations

import http.server
import json
import socketserver
import threading
from dataclasses import replace
from pathlib import Path
from typing import Any

import httpx
import psycopg
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from ocr_manager import ocr as ocr_module
from ocr_manager.agent_review_config import AgentReviewConfig
from ocr_manager.agent_review_model import ChatPageModel
from ocr_manager.agent_review_profile import resolve_model
from ocr_manager.config import Settings
from ocr_manager.config_history import list_config_history, restore_config
from ocr_manager.connection_targets import connection_fingerprint
from ocr_manager.model_reasoning_proxy import (
    normalize_reasoning_effort,
    reasoning_effort_proxy,
    resolve_openai_compatible_base_url,
)
from ocr_manager.ocr import check_model_connection
from ocr_manager.postgres_schema import (
    FEEDBACK_TARGETS_PG_SCHEMA_VERSION,
    MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION,
    upgrade_to_v69,
)
from ocr_manager.premerge import premerge_policy
from ocr_manager.review_prototype.input import DiffLine, DiffPage
from ocr_manager.secrets import SecretBox
from ocr_manager.storage import Store
from ocr_manager.worker import configuration_snapshot, review_settings, snapshot_hash
from pg_test_support import temporary_test_database


def _auth_headers(settings: Settings) -> dict[str, str]:
    return {"X-Admin-Token": settings.admin_token}


def test_upgrade_v68_to_v69_adds_reasoning_effort_and_tracks_revisions(tmp_path: Path) -> None:
    """从 v68 升级至 v69 幂等；已有模型默认空字符串，后续修改和恢复均受修订触发器保护。"""

    with temporary_test_database(
        "v68_upgrade", target_version=FEEDBACK_TARGETS_PG_SCHEMA_VERSION
    ) as dsn:
        with psycopg.connect(dsn) as db:
            db.execute(
                """INSERT INTO model_profiles(name, provider, model, base_url, api_key_ciphertext)
                   VALUES ('legacy', 'openai', 'glm-5.4', 'https://model.example.test/v1', '')"""
            )
        upgrade_to_v69(dsn)
        # 重复执行升级必须幂等。
        upgrade_to_v69(dsn)
        with psycopg.connect(dsn) as db:
            ver = db.execute("SELECT MAX(version) FROM ocr_schema_migrations").fetchone()
            assert ver is not None and int(ver[0]) == MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION
            row = db.execute(
                "SELECT id, reasoning_effort FROM model_profiles WHERE name='legacy'"
            ).fetchone()
            assert row is not None and row[1] == ""
            profile_id = int(row[0])

        settings = Settings(
            data_dir=tmp_path,
            admin_token="t",
            master_key=Fernet.generate_key().decode(),
            gitlab_api_token="g",
            ocr_command="ocr",
            ocr_provider="openai",
            ocr_model="glm-5.4",
            ocr_api_key="",
            ocr_timeout_seconds=30,
            public_url="https://review.example.test",
            postgres_dsn=dsn,
        )
        with Store.from_settings(settings) as store:
            assert store.update_model_profile(profile_id, {"reasoning_effort": "low"})
            revisions = list_config_history(store, "model_profile", profile_id)
            assert any(
                change["field"] == "reasoning_effort"
                and change["before"] == ""
                and change["after"] == "low"
                for rev in revisions
                for change in rev["changes"]
            )
            # 恢复到 v69 之前的初始创建版本时，缺省的 reasoning_effort 应回到默认值 ""。
            oldest = revisions[-1]
            box = SecretBox(settings.master_key)
            assert restore_config(store, box, "model_profile", profile_id, oldest["id"])
            restored = next(
                item for item in store.list_model_profiles() if item["id"] == profile_id
            )
            assert restored["reasoning_effort"] == ""


def test_model_profile_api_reasoning_effort_validation_and_fingerprint(
    client: TestClient, store: Store, settings: Settings
) -> None:
    """API 校验合法档位；省略保留、显式空值清空，且变更推理强度会刷新版本与连接指纹。"""

    headers = _auth_headers(settings)
    bad = client.post(
        "/api/model-profiles",
        headers=headers,
        json={
            "name": "坏档位",
            "provider": "openai",
            "model": "glm-5.4",
            "reasoning_effort": "none",
        },
    )
    assert bad.status_code == 422

    created = client.post(
        "/api/model-profiles",
        headers=headers,
        json={
            "name": "GLM 主力",
            "provider": "openai",
            "model": "glm-5.4",
            "base_url": "https://model.example.test/v1",
            "api_key": "synthetic-key",
            "reasoning_effort": "low",
        },
    )
    assert created.status_code == 201, created.text
    profile = created.json()
    assert profile["reasoning_effort"] == "low"
    pid = profile["id"]

    with store.connection() as db:
        fp_low = connection_fingerprint(db, "model", None, pid)

    # 省略 reasoning_effort 时保留原值。
    kept = client.post(f"/api/model-profiles/{pid}", headers=headers, json={"name": "GLM 主力2"})
    assert kept.status_code == 200
    assert kept.json()["reasoning_effort"] == "low"

    # 修改为 high 会递增 version 并使连接指纹变化。
    changed = client.post(
        f"/api/model-profiles/{pid}", headers=headers, json={"reasoning_effort": "high"}
    )
    assert changed.status_code == 200
    assert changed.json()["reasoning_effort"] == "high"
    assert changed.json()["version"] > kept.json()["version"]

    with store.connection() as db:
        fp_high = connection_fingerprint(db, "model", None, pid)
    assert fp_low != fp_high

    # 显式传 null 恢复默认空值。
    cleared = client.post(
        f"/api/model-profiles/{pid}", headers=headers, json={"reasoning_effort": None}
    )
    assert cleared.status_code == 200
    assert cleared.json()["reasoning_effort"] == ""


def test_loopback_proxy_enforces_auth_injects_effort_and_streams() -> None:
    """临时本地代理仅接受一次性口令，替换为真实上游密钥，并支持非流式与 SSE 流式转发。"""

    received: list[dict[str, Any]] = []

    class _UpstreamHandler(http.server.BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            received.append(
                {"path": self.path, "auth": self.headers.get("Authorization"), "body": body}
            )
            if body.get("stream"):
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                self.wfile.write(b'data: {"ok": true}\n\ndata: [DONE]\n\n')
                self.wfile.flush()
            else:
                data = json.dumps({"id": "resp-1", "choices": []}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        def log_message(self, format: str, *args: object) -> None:
            return

    class _Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
        daemon_threads = True

    upstream = _Server(("127.0.0.1", 0), _UpstreamHandler)
    up_port = int(upstream.server_address[1])
    up_thread = threading.Thread(target=upstream.serve_forever, daemon=True)
    up_thread.start()
    try:
        with reasoning_effort_proxy(
            f"http://127.0.0.1:{up_port}/compatible-mode/v1",
            "real-upstream-secret",
            "low",
            timeout_seconds=15,
        ) as proxy:
            with httpx.Client(timeout=10.0) as client:
                unauth = client.post(
                    f"{proxy.base_url}/chat/completions",
                    json={"model": "glm-5.4", "messages": []},
                )
                assert unauth.status_code == 401

                bad_path = client.post(
                    proxy.base_url.removesuffix("/v1") + "/v1/../secret",
                    headers={"Authorization": f"Bearer {proxy.local_token}"},
                )
                assert bad_path.status_code == 404

                ok = client.post(
                    f"{proxy.base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {proxy.local_token}"},
                    json={"model": "glm-5.4", "messages": [{"role": "user", "content": "hi"}]},
                )
                assert ok.status_code == 200
                assert ok.json()["id"] == "resp-1"

                stream_ok = client.post(
                    f"{proxy.base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {proxy.local_token}"},
                    json={"model": "glm-5.4", "stream": True, "messages": []},
                )
                assert stream_ok.status_code == 200
                assert "data: [DONE]" in stream_ok.text

        assert len(received) == 2
        assert received[0]["path"] == "/compatible-mode/v1/chat/completions"
        assert received[0]["auth"] == "Bearer real-upstream-secret"
        assert received[0]["body"]["reasoning_effort"] == "low"
        assert received[1]["body"]["reasoning_effort"] == "low"
        assert received[1]["body"]["stream"] is True
    finally:
        upstream.shutdown()
        upstream.server_close()
        up_thread.join(timeout=5)


def test_check_model_connection_uses_proxy_hides_real_key_and_explains_400(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """配置推理强度时，连接测试只下发一次性本地令牌，并在上游 400 时给出档位提示。"""

    captured_calls: list[tuple[list[str], dict[str, str]]] = []

    def fake_run(
        command: list[str], env: dict[str, str], _cwd: Path, _timeout: float
    ) -> tuple[int, str]:
        captured_calls.append((command, dict(env)))
        if command[1:3] == ["llm", "test"]:
            return 1, "POST chat/completions: 400 Bad Request"
        return 0, ""

    monkeypatch.setattr(ocr_module, "run_ocr_command", fake_run)
    configured = replace(
        settings,
        ocr_provider="openai",
        ocr_model="glm-5.4",
        ocr_base_url="https://model.example.test/v1",
        ocr_api_key="real-secret-never-passed-to-cli",
        ocr_reasoning_effort="medium",
    )
    with pytest.raises(RuntimeError, match="不支持所选推理强度（medium）"):
        check_model_connection(configured, tmp_path / "check")

    url_cmd = next(
        cmd for cmd, _ in captured_calls if "custom_providers.managed-gateway.url" in cmd
    )
    assert url_cmd[-1].startswith("http://127.0.0.1:")
    llm_env = next(env for cmd, env in captured_calls if cmd[1:3] == ["llm", "test"])
    assert llm_env["OCR_LLM_TOKEN"] != "real-secret-never-passed-to-cli"
    assert "127.0.0.1" in llm_env["NO_PROXY"]

    with pytest.raises(ValueError, match="当前模型协议暂不支持配置推理强度"):
        resolve_openai_compatible_base_url("anthropic", "")
    with pytest.raises(ValueError, match="推理强度仅支持"):
        normalize_reasoning_effort("invalid")


def test_worker_snapshot_premerge_policy_and_agent_review_propagate_reasoning_effort(
    store: Store, settings: Settings
) -> None:
    """Worker 快照、合并前策略与 Agent 评审均透传并冻结 reasoning_effort。"""

    box = SecretBox(settings.master_key)
    pid = store.add_model_profile(
        "GLM-Low",
        "openai",
        "glm-5.4",
        "https://model.example.test/v1",
        box.encrypt("synthetic-key"),
        reasoning_effort="low",
    )
    assert store.activate_model_profile(pid)
    repo_id = store.add_repository(
        {
            "name": "repo-a",
            "gitlab_url": "https://gitlab.example.test",
            "project_id": 101,
            "remote_url": "https://gitlab.example.test/g/repo-a.git",
            "path_with_namespace": "g/repo-a",
            "target_branch": "main",
            "auth_kind": "secret",
            "webhook_secret": "sec",
            "feishu_webhook": "",
            "gitlab_token_ciphertext": box.encrypt("tok"),
        }
    )

    model_settings, version = review_settings(store, settings, repo_id)
    assert model_settings.ocr_reasoning_effort == "low"
    assert version == 1

    snap_low = configuration_snapshot(store, settings, repository_id=repo_id)
    assert snap_low["reasoning_effort"] == "low"
    with store.connection() as db:
        policy_low = json.loads(premerge_policy(db, repo_id))
    assert policy_low["model"]["reasoning_effort"] == "low"

    # 切回默认空值后快照哈希应发生变化。
    assert store.update_model_profile(pid, {"reasoning_effort": ""})
    snap_default = configuration_snapshot(store, settings, repository_id=repo_id)
    assert "reasoning_effort" not in snap_default
    assert snapshot_hash(snap_low) != snapshot_hash(snap_default)

    # 恢复为 low，验证 Agent 模型解析与请求载荷携带 reasoning_effort。
    assert store.update_model_profile(pid, {"reasoning_effort": "low"})
    base_agent = AgentReviewConfig(
        endpoint="",
        model="",
        repositories=frozenset({repo_id}),
        api_key="",
        model_source="project",
    )
    resolved = resolve_model(store, base_agent, repo_id, master_key=settings.master_key)
    assert resolved.reasoning_effort == "low"
    assert json.loads(resolved.snapshot())["reasoning_effort"] == "low"

    sent_payloads: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent_payloads.append(json.loads(request.read().decode("utf-8")))
        body_bytes = json.dumps(
            {
                "model": "glm-5.4",
                "choices": [
                    {"finish_reason": "stop", "message": {"content": '{"findings":[]}'}}
                ],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
            }
        ).encode("utf-8")
        return httpx.Response(
            200,
            stream=httpx.ByteStream(body_bytes),
            headers={"content-type": "application/json"},
        )

    head_sha, base_sha = "a" * 40, "b" * 40
    assert store.add_event(repo_id, 1, "deliv-1", head_sha, None)
    event = store.next_event()
    assert event is not None
    store.finish_event(event["id"], [head_sha], {head_sha: ("h", "rd")}, None)
    job = store.next_job()
    assert job is not None
    job_id = int(job["id"])
    store.finish_job(job_id, "complete", None, {"comments": []}, None)
    with store.connection() as db:
        attempt_id = int(
            db.execute(
                "SELECT id FROM review_attempts WHERE job_id=? ORDER BY id DESC LIMIT 1",
                (job_id,),
            ).fetchone()[0]
        )
        run_id = int(
            db.execute(
                """INSERT INTO agent_reviews(
                       job_id, source_attempt_id, source_attempt_number,
                       trigger_mode, request_key, base_sha, head_sha,
                       ocr_config_hash, context_digest, model_snapshot,
                       status
                   ) VALUES (?, ?, 1, 'evolution_replay', 'req-key-1', ?, ?, 'h', '', ?, 'running')
                   RETURNING id""",
                (job_id, attempt_id, base_sha, head_sha, resolved.snapshot()),
            ).fetchone()[0]
        )
    with httpx.Client(transport=httpx.MockTransport(handler)) as http_client:
        reviewer = ChatPageModel(store, run_id, resolved, http_client, deadline=None)
        page = DiffPage(
            hunk_id=1,
            path="a.ts",
            start=0,
            end=1,
            total=1,
            lines=(DiffLine("+export const x = 2;\n", None, 1),),
        )
        reviewer.inspect(page)
    assert len(sent_payloads) == 1
    assert sent_payloads[0]["reasoning_effort"] == "low"
