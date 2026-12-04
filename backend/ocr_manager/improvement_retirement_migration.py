"""第 59 版删除下线的改进记录和会话采集数据，保留原有迁移链。"""

IMPROVEMENT_RETIREMENT_MIGRATION = """
-- 仅覆盖这些普通表被删除时释放的内容，按外键从子表向父表清理。
PRAGMA secure_delete = ON;
DROP TABLE IF EXISTS chat_capture_links;
DROP TABLE IF EXISTS chat_capture_events;
DROP TABLE IF EXISTS chat_source_bindings;
DROP TABLE IF EXISTS improvement_log_imports;
DROP TABLE IF EXISTS improvement_maintenance;
DROP TABLE IF EXISTS improvement_theme_links;
DROP TABLE IF EXISTS improvement_theme_phases;
DROP TABLE IF EXISTS improvement_theme_revisions;
DROP TABLE IF EXISTS improvement_themes;
DROP TABLE IF EXISTS project_improvement_revisions;
DROP TABLE IF EXISTS project_improvements;
"""
