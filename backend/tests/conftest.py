"""为全量接口、队列与 Worker 测试提供隔离的 PostgreSQL 16 测试库与临时密钥。"""

from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from ocr_manager.api import create_app
from ocr_manager.config import Settings
from ocr_manager.postgres_store import close_active_stores
from ocr_manager.storage import Store
from pg_test_support import create_test_database, drop_test_database, reset_test_database

os.environ.setdefault("OCR_APP_PG_POOL_MAX_SIZE", "6")


@pytest.fixture(scope="session")
def _pg_session_dsn() -> Iterator[str]:
    """整个测试会话创建一个隔离 PostgreSQL 16 测试库，结束时自动删除。"""

    dbname, dsn = create_test_database("suite")
    previous_env = os.environ.get("OCR_APP_PG_TEST_DSN")
    if not previous_env:
        os.environ["OCR_APP_PG_TEST_DSN"] = dsn
    try:
        yield dsn
    finally:
        if not previous_env:
            os.environ.pop("OCR_APP_PG_TEST_DSN", None)
        drop_test_database(dbname)


@pytest.fixture(autouse=True)
def _reset_pg_between_tests(_pg_session_dsn: str) -> Iterator[None]:
    """每个测试用例前后释放未关闭的连接池并重置表数据，避免连接泄漏和串扰。"""

    reset_test_database(_pg_session_dsn)
    try:
        yield
    finally:
        close_active_stores()


@pytest.fixture
def pg_dsn(_pg_session_dsn: str) -> str:
    """暴露当前隔离 PostgreSQL 测试库连接串。"""

    return _pg_session_dsn


@pytest.fixture
def settings(tmp_path: Path, pg_dsn: str) -> Settings:
    """生成指向隔离 PostgreSQL 测试库且不连接外部服务的测试配置。"""

    return Settings(
        data_dir=tmp_path,
        admin_token="test-admin-token",
        master_key=Fernet.generate_key().decode(),
        gitlab_api_token="test-gitlab-token",
        ocr_command="ocr",
        ocr_provider="dashscope",
        ocr_model="test-model",
        ocr_api_key="test-model-key",
        ocr_timeout_seconds=30,
        public_url="https://review.example.test",
        postgres_dsn=pg_dsn,
    )


@pytest.fixture
def store(settings: Settings) -> Iterator[Store]:
    """为单个测试提供自动关闭的 PostgreSQL 存储实例。"""

    with Store.from_settings(settings) as instance:
        instance.migrate()
        yield instance


@pytest.fixture
def client(settings: Settings) -> Iterator[TestClient]:
    """创建本地 ASGI 客户端，状态写入隔离 PostgreSQL 测试库。"""

    with TestClient(create_app(settings)) as result:
        yield result
