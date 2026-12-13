"""验证优化反馈 PostgreSQL v67 迁移、权限边界、截图校验与方案 B（档位 2）AI 自动化链路。"""

from __future__ import annotations

import base64
import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from ocr_manager import feedback_automation
from ocr_manager.auth import hash_password
from ocr_manager.config import Settings
from ocr_manager.feedback_automation import (
    FeedbackGitLabClient,
    claim_feedback_automation,
    execute_feedback_automation,
)
from ocr_manager.postgres_schema import (
    FEEDBACK_ISSUES_PG_SCHEMA_VERSION,
    GATE_RELEASE_POLICY_PG_SCHEMA_VERSION,
    upgrade_to_v67,
)
from ocr_manager.storage import Store
from pg_test_support import temporary_test_database

SAMPLE_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc`\x00\x00"
    b"\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _enable_users_and_login(
    client: TestClient,
    store: Store,
    *,
    username: str,
    role: str,
) -> dict[str, str]:
    """在账号模式下创建指定角色账号并登录获取 Bearer 令牌。"""

    password = f"{username}-SecretPass123!"
    with store.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("UPDATE management_auth_mode SET users_enabled=1 WHERE id=1")
        db.execute(
            """INSERT INTO management_users (username, password_hash, role, enabled)
               VALUES (?, ?, ?, 1)""",
            (username, hash_password(password), role),
        )
    resp = client.post("/api/auth/login", json={"username": username, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["token"]
    return {"Authorization": f"Bearer {token}"}


def test_upgrade_v66_to_v67_creates_feedback_tables_and_seed() -> None:
    """从已运行的 PostgreSQL v66 单事务升级至 v67，所有表和默认配置行均就绪。"""

    with temporary_test_database(
        "v66_upgrade", target_version=GATE_RELEASE_POLICY_PG_SCHEMA_VERSION
    ) as dsn:
        upgrade_to_v67(dsn)
        # 重复执行升级应幂等返回，不抛异常。
        upgrade_to_v67(dsn)
        import psycopg

        with psycopg.connect(dsn) as db:
            ver = db.execute("SELECT MAX(version) FROM ocr_schema_migrations").fetchone()
            assert ver is not None and int(ver[0]) == FEEDBACK_ISSUES_PG_SCHEMA_VERSION
            cfg = db.execute(
                "SELECT enabled, auto_draft_code, auto_create_mr, feishu_notify_enabled "
                "FROM feedback_automation_config WHERE id=1"
            ).fetchone()
            assert cfg == (0, 1, 1, 0)


def test_feedback_permissions_attachments_and_lifecycle(
    client: TestClient,
    store: Store,
) -> None:
    """普通用户可传图提单、查看全员议题与补充说明；审核、进度推进与配置仅限管理员。"""

    admin_headers = _enable_users_and_login(client, store, username="admin_u", role="admin")
    reader_headers = _enable_users_and_login(client, store, username="reader_u", role="reader")
    reviewer_headers = _enable_users_and_login(
        client, store, username="reviewer_u", role="reviewer"
    )

    # 1. 非法格式附件被魔数校验拒绝。
    bad_upload = client.post(
        "/api/feedback/attachments",
        headers={**reader_headers, "Content-Type": "image/png", "X-Filename": "fake.png"},
        content=b"not-a-real-image-payload",
    )
    assert bad_upload.status_code == 415

    # 2. 普通用户上传合法 PNG 截图并提交 P1 功能缺陷。
    ok_upload = client.post(
        "/api/feedback/attachments",
        headers={**reader_headers, "Content-Type": "image/png", "X-Filename": "bug%20shot.png"},
        content=SAMPLE_PNG,
    )
    assert ok_upload.status_code == 201, ok_upload.text
    att_id = ok_upload.json()["id"]

    created = client.post(
        "/api/feedback",
        headers=reader_headers,
        json={
            "priority": "P1",
            "kind": "bug",
            "module": "评审发现",
            "title": "分页切换时筛选状态丢失",
            "description": "在已忽略标签下点第 2 页会重置为待处理",
            "attachment_ids": [att_id],
        },
    )
    assert created.status_code == 201, created.text
    issue_id = created.json()["id"]
    assert created.json()["status"] == "pending_review"
    assert len(created.json()["attachments"]) == 1

    # 3. 另一名普通研发可看到全员议题、读取截图并发表补充说明，但不能审核或修改配置。
    list_resp = client.get("/api/feedback", headers=reviewer_headers)
    assert list_resp.status_code == 200
    assert list_resp.json()["total"] == 1
    assert list_resp.json()["status_counts"]["pending_review"] == 1

    img_resp = client.get(f"/api/feedback/attachments/{att_id}", headers=reviewer_headers)
    assert img_resp.status_code == 200
    assert img_resp.content == SAMPLE_PNG
    assert img_resp.headers["x-content-type-options"] == "nosniff"

    comment_resp = client.post(
        f"/api/feedback/{issue_id}/comments",
        headers=reviewer_headers,
        json={"content": "我也复现了同样问题"},
    )
    assert comment_resp.status_code == 200

    forbid_review = client.post(
        f"/api/feedback/{issue_id}/review",
        headers=reviewer_headers,
        json={"decision": "approve", "note": "越权尝试"},
    )
    assert forbid_review.status_code == 403
    assert client.get("/api/feedback/config", headers=reader_headers).status_code == 403

    # 4. 管理员审核通过（顺便升为 P0），并依次推进：开发中 -> 待验证 -> 已上线；校验乐观锁 409。
    rev1 = created.json()["revision"]
    approved = client.post(
        f"/api/feedback/{issue_id}/review",
        headers=admin_headers,
        json={
            "decision": "approve",
            "priority": "P0",
            "note": "高频缺陷，立即处理",
            "expected_revision": rev1,
        },
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "analyzing"
    assert approved.json()["priority"] == "P0"

    # 过期 revision 触发 409 冲突保护。
    stale = client.post(
        f"/api/feedback/{issue_id}/progress",
        headers=admin_headers,
        json={"status": "developing", "note": "旧版本冲突", "expected_revision": rev1},
    )
    assert stale.status_code == 409

    rev = approved.json()["revision"]
    for next_st in ("developing", "verifying", "resolved"):
        step = client.post(
            f"/api/feedback/{issue_id}/progress",
            headers=admin_headers,
            json={"status": next_st, "note": f"推进至 {next_st}", "expected_revision": rev},
        )
        assert step.status_code == 200, step.text
        assert step.json()["status"] == next_st
        rev = step.json()["revision"]
    assert step.json()["resolved_at"] is not None


def test_scheme_b_tier2_automation_pipeline_and_idempotent_retry(
    client: TestClient,
    store: Store,
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """方案 B 档位 2：审核通过自动入队，完成分析、建 Issue、建分支、代码草稿与 Draft MR。"""

    headers = {"X-Admin-Token": settings.admin_token}

    # 1. 管理员配置本仓库可写 GitLab 联动（Token 保存后不回显）。
    cfg_resp = client.put(
        "/api/feedback/config",
        headers=headers,
        json={
            "enabled": True,
            "gitlab_url": "https://gitlab.example.test",
            "gitlab_project_id": 77,
            "base_branch": "main",
            "gitlab_token": "glpat-write-secret-token",
            "auto_draft_code": True,
            "auto_create_mr": True,
        },
    )
    assert cfg_resp.status_code == 200, cfg_resp.text
    assert cfg_resp.json()["has_gitlab_token"] is True
    assert "glpat-write-secret-token" not in cfg_resp.text

    # 2. 上传 JSON base64 截图并提交反馈，管理员审核通过后应自动产生 queued 自动化任务。
    att_resp = client.post(
        "/api/feedback/attachments",
        headers=headers,
        json={
            "filename": "screen.png",
            "content_base64": base64.b64encode(SAMPLE_PNG).decode("ascii"),
        },
    )
    assert att_resp.status_code == 201
    created = client.post(
        "/api/feedback",
        headers=headers,
        json={
            "priority": "P1",
            "kind": "bug",
            "module": "评审发现",
            "title": "修复 ReviewFindingsPage 翻页丢筛选",
            "description": "翻页应保留 status 参数",
            "attachment_ids": [att_resp.json()["id"]],
        },
    )
    issue_id = created.json()["id"]
    approved = client.post(
        f"/api/feedback/{issue_id}/review",
        headers=headers,
        json={"decision": "approve", "note": "启动方案 B 档位 2"},
    )
    assert approved.status_code == 200
    assert approved.json()["latest_run"]["status"] == "queued"

    # 3. 模拟 GitLab 可写 API 与 LLM 多模态返回，验证全链路产物与精确补丁校验。
    calls: dict[str, Any] = {"issues_created": 0, "commits": [], "mrs": [], "llm_images": 0}
    sample_source = (
        "export function paginate() {\n"
        "  const next = new URLSearchParams();\n"
        "  return next;\n"
        "}\n"
    )

    monkeypatch.setattr(
        FeedbackGitLabClient,
        "list_tree",
        lambda self, pid, ref: ["frontend/src/pages/ReviewFindingsPage.tsx", "README.md"],
    )
    monkeypatch.setattr(
        FeedbackGitLabClient,
        "get_file_text",
        lambda self, pid, path, ref: (
            sample_source if path == "frontend/src/pages/ReviewFindingsPage.tsx" else None
        ),
    )

    def fake_create_issue(
        self: FeedbackGitLabClient, pid: int, *, title: str, description: str, labels: list[str]
    ) -> tuple[int, str]:
        calls["issues_created"] += 1
        assert "P1" in labels
        return 418, "https://gitlab.example.test/team/ocr/-/issues/418"

    def fake_create_branch(
        self: FeedbackGitLabClient, pid: int, *, branch_name: str, ref: str
    ) -> tuple[str, str]:
        assert ref == "main"
        assert branch_name.startswith(f"fix/feedback-{issue_id}-")
        return branch_name, f"https://gitlab.example.test/team/ocr/-/tree/{branch_name}"

    def fake_commit(
        self: FeedbackGitLabClient,
        pid: int,
        *,
        branch: str,
        commit_message: str,
        actions: list[dict[str, str]],
    ) -> str:
        calls["commits"].append({"branch": branch, "actions": actions})
        return "abc12345def67890"

    def fake_draft_mr(
        self: FeedbackGitLabClient,
        pid: int,
        *,
        source_branch: str,
        target_branch: str,
        title: str,
        description: str,
    ) -> tuple[int, str]:
        assert title.startswith("Draft:")
        assert target_branch == "main"
        assert "Closes #418" in description
        calls["mrs"].append(source_branch)
        return 92, "https://gitlab.example.test/team/ocr/-/merge_requests/92"

    llm_turn = {"n": 0}

    def fake_llm(
        endpoint: Any,
        *,
        system_prompt: str,
        user_text: str,
        image_data_urls: list[str] | None = None,
        timeout: float = 90.0,
    ) -> str:
        llm_turn["n"] += 1
        if llm_turn["n"] == 1:
            calls["llm_images"] = len(image_data_urls or [])
            return json.dumps(
                {
                    "root_cause": "paginate() 新建了空 URLSearchParams 导致状态筛选丢失",
                    "affected_files": ["frontend/src/pages/ReviewFindingsPage.tsx"],
                    "solution_steps": ["改为复制当前 params 后只更新 page 参数"],
                    "test_points": ["切到已忽略后点击第 2 页仍保留 status=ignored"],
                    "branch_slug": "findings-pagination",
                },
                ensure_ascii=False,
            )
        return json.dumps(
            {
                "summary": "保留当前 URLSearchParams 筛选参数",
                "edits": [
                    {
                        "path": "frontend/src/pages/ReviewFindingsPage.tsx",
                        "old_text": "const next = new URLSearchParams();",
                        "new_text": "const next = new URLSearchParams(window.location.search);",
                    }
                ],
                "new_files": [],
            },
            ensure_ascii=False,
        )

    monkeypatch.setattr(FeedbackGitLabClient, "create_issue", fake_create_issue)
    monkeypatch.setattr(FeedbackGitLabClient, "create_branch", fake_create_branch)
    monkeypatch.setattr(FeedbackGitLabClient, "commit_actions", fake_commit)
    monkeypatch.setattr(FeedbackGitLabClient, "create_draft_mr", fake_draft_mr)
    monkeypatch.setattr(feedback_automation, "call_feedback_llm", fake_llm)

    run = claim_feedback_automation(store, "worker-pg-test")
    assert run is not None
    execute_feedback_automation(store, settings, run)

    detail = client.get(f"/api/feedback/{issue_id}", headers=headers).json()
    assert detail["status"] == "developing"
    assert detail["gitlab_issue_iid"] == 418
    assert detail["gitlab_branch_name"] == f"fix/feedback-{issue_id}-findings-pagination"
    assert detail["gitlab_mr_iid"] == 92
    assert detail["latest_run"]["status"] == "succeeded"
    assert detail["latest_run"]["draft_code_stage"] == "done"
    assert detail["latest_run"]["mr_stage"] == "done"
    assert calls["llm_images"] == 1
    committed_paths = {a["file_path"] for a in calls["commits"][0]["actions"]}
    assert committed_paths == {
        f"docs/feedback/issue-{issue_id}.md",
        "frontend/src/pages/ReviewFindingsPage.tsx",
    }

    # 4. 管理员触发重试时，已有分析/Issue/分支/MR 不得重复创建（幂等续跑）。
    retry_resp = client.post(f"/api/feedback/{issue_id}/automation/retry", headers=headers)
    assert retry_resp.status_code == 200
    run2 = claim_feedback_automation(store, "worker-pg-test")
    assert run2 is not None
    execute_feedback_automation(store, settings, run2)
    assert calls["issues_created"] == 1
    assert len(calls["mrs"]) == 1
