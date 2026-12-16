"""验证存量 Python Worker 向 Mastra v2 旁路派发影子评审的契约与故障隔离。"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

import pytest
from ocr_manager.mastra_shadow import dispatch_mastra_shadow


def _init_git_repo(repo_dir: Path) -> tuple[str, str]:
    subprocess.run(["git", "init", str(repo_dir)], check=True, capture_output=True)
    subprocess.run(
        ["git", "-C", str(repo_dir), "config", "user.email", "test@example.com"],
        check=True,
        capture_output=True,
    )
    subprocess.run(
        ["git", "-C", str(repo_dir), "config", "user.name", "Tester"],
        check=True,
        capture_output=True,
    )
    file_path = repo_dir / "app.ts"
    file_path.write_text("export const v = 1;\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(repo_dir), "add", "."], check=True, capture_output=True)
    subprocess.run(
        ["git", "-C", str(repo_dir), "commit", "-m", "init"],
        check=True,
        capture_output=True,
    )
    base_sha = subprocess.run(
        ["git", "-C", str(repo_dir), "rev-parse", "HEAD"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()

    file_path.write_text("export const v = 2;\n// TODO: verify\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(repo_dir), "add", "."], check=True, capture_output=True)
    subprocess.run(
        ["git", "-C", str(repo_dir), "commit", "-m", "update"],
        check=True,
        capture_output=True,
    )
    head_sha = subprocess.run(
        ["git", "-C", str(repo_dir), "rev-parse", "HEAD"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    return base_sha, head_sha


def test_dispatch_noop_when_unconfigured(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OCR_MASTRA_API_URL", raising=False)
    called = False

    def fake_post(*_args: Any, **_kwargs: Any) -> Any:
        nonlocal called
        called = True
        return type("Resp", (), {"status_code": 201})()

    ok = dispatch_mastra_shadow(
        {"gitlab_project_path": "seakoi/demo"},
        {"id": 12, "commit_sha": "abcdef123456"},
        tmp_path,
        None,
        post=fake_post,
    )
    assert ok is False
    assert called is False


def test_dispatch_posts_shadow_payload_with_internal_token(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    base_sha, head_sha = _init_git_repo(tmp_path)
    monkeypatch.setenv("OCR_MASTRA_API_URL", "http://127.0.0.1:3011/")
    monkeypatch.setenv("OCR_MASTRA_INTERNAL_TOKEN", "internal-shadow-token-0001")
    captured: dict[str, Any] = {}

    def fake_post(
        url: str, *, json: dict[str, Any], headers: dict[str, str], timeout: float
    ) -> Any:
        captured["url"] = url
        captured["json"] = json
        captured["headers"] = headers
        captured["timeout"] = timeout
        return type("Resp", (), {"status_code": 201})()

    ok = dispatch_mastra_shadow(
        {"gitlab_project_path": "seakoi/open-code-review"},
        {
            "id": 99,
            "mr_iid": 45,
            "commit_sha": head_sha,
            "source_branch": "feat/x",
            "target_branch": "main",
        },
        tmp_path,
        base_sha,
        review_rules_text="禁止遗留调试 TODO 注释",
        post=fake_post,
    )
    assert ok is True
    assert captured["url"] == "http://127.0.0.1:3011/api/v1/agent-reviews"
    assert captured["headers"]["X-Internal-Token"] == "internal-shadow-token-0001"
    assert captured["json"]["mode"] == "SHADOW"
    assert captured["json"]["legacyJobId"] == "99"
    assert captured["json"]["mrIid"] == 45
    assert "+// TODO: verify" in captured["json"]["diffContent"]
    assert captured["json"]["reviewRulesText"] == "禁止遗留调试 TODO 注释"
    assert captured["json"]["contextFiles"] == [
        {"path": "app.ts", "content": "export const v = 2;\n// TODO: verify\n"}
    ]


def test_dispatch_swallows_network_errors(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    base_sha, head_sha = _init_git_repo(tmp_path)
    monkeypatch.setenv("OCR_MASTRA_API_URL", "http://127.0.0.1:3011")

    def broken_post(*_args: Any, **_kwargs: Any) -> Any:
        raise TimeoutError("connection timeout")

    ok = dispatch_mastra_shadow(
        {"gitlab_project_path": "seakoi/open-code-review"},
        {"id": 100, "commit_sha": head_sha},
        tmp_path,
        base_sha,
        post=broken_post,
    )
    assert ok is False
