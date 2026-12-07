"""验证 PostgreSQL 业务库不包含已退役的改进台账表且保留评审核心表。"""

from __future__ import annotations

from ocr_manager.config import Settings
from ocr_manager.storage import Store

RETIRED = {
    "chat_capture_links",
    "chat_capture_events",
    "chat_source_bindings",
    "improvement_log_imports",
    "improvement_maintenance",
    "improvement_theme_links",
    "improvement_theme_phases",
    "improvement_theme_revisions",
    "improvement_themes",
    "project_improvement_revisions",
    "project_improvements",
}


def test_postgres_schema_excludes_retired_improvement_tables(settings: Settings) -> None:
    """确认已安装 PostgreSQL schema 中不存在退役台账表，且核心评审表正常可用。"""

    with Store.from_settings(settings) as store:
        store.migrate()
        with store.connection() as db:
            tables = {
                str(row[0])
                for row in db.execute(
                    """SELECT table_name FROM information_schema.tables
                       WHERE table_schema='public' AND table_type='BASE TABLE'"""
                )
            }
        assert RETIRED.isdisjoint(tables)
        assert {"repositories", "review_jobs", "agent_reviews"} <= tables
