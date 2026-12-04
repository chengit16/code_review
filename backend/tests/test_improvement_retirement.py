"""验证旧库台账清理的外键顺序、失败回滚和业务记录保留。"""

import sqlite3
from pathlib import Path

import pytest
from ocr_manager import storage
from ocr_manager.storage import Store

RETIRED = {
    "chat_capture_links", "chat_capture_events", "chat_source_bindings",
    "improvement_log_imports", "improvement_maintenance", "improvement_theme_links",
    "improvement_theme_phases", "improvement_theme_revisions", "improvement_themes",
    "project_improvement_revisions", "project_improvements",
}


def _tables(db: sqlite3.Connection) -> set[str]:
    return {row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")}


def test_retirement_preserves_review_data_and_rolls_back_on_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """用旧迁移构建 58 版，保留父子记录以检验实际删除顺序。"""

    store = Store(tmp_path / "app.db")
    with monkeypatch.context() as old:
        old.setattr(storage, "IMPROVEMENT_RETIREMENT_MIGRATION", "")
        store.migrate()
    with store.connection() as db:
        db.executescript("""
            PRAGMA user_version=58;
            INSERT INTO repositories(name,gitlab_url,project_id,remote_url,target_branch,
                                     auth_kind,webhook_secret,feishu_webhook)
            VALUES('合成评审项目','https://gitlab.example.test',19,'合成远端','main','secret','','');
            INSERT INTO project_improvements(id,client_key,title,kind,category,status,scope,
                description,analysis,solution,code_state,verification_state,validation_evidence,
                deployment_state,deployment_evidence,next_steps,"references")
            VALUES(1,'synthetic','合成改进','improvement','other','open','','','','',
                'unchanged','not_run','','not_deployed','','','');
            INSERT INTO improvement_themes(id,client_key,title,category,status,scope,objective,
                rationale,outcome,next_steps,"references")
            VALUES(1,'synthetic','合成主题','other','planned','','','','','','');
            INSERT INTO improvement_theme_links(theme_id,improvement_id) VALUES(1,1);
            INSERT INTO project_improvement_revisions(
                improvement_id,version,actor,note,snapshot_json)
            VALUES(1,1,'合成操作者','合成修订','{}');
            INSERT INTO chat_source_bindings(id,thread_id,project_root,since_ms)
            VALUES(1,'synthetic','/synthetic',0);
            INSERT INTO chat_capture_events(id,binding_id,turn_id,message_id,fingerprint,role,
                classification,excerpt,source_ms,improvement_id)
            VALUES(1,1,'turn','message','hash','user','issue','合成摘录',1,1);
            INSERT INTO chat_capture_links(event_id,improvement_id,actor,reason)
            VALUES(1,1,'合成操作者','合成关联');
        """)
        tables_before = _tables(db)
        repository_before = tuple(db.execute("SELECT * FROM repositories").fetchone())
        assert RETIRED <= tables_before
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []

    # 模拟整版 DDL 执行到最后才报错，删除和版本必须一起回滚。
    with monkeypatch.context() as failed:
        failed.setattr(storage, "IMPROVEMENT_RETIREMENT_MIGRATION",
                       storage.IMPROVEMENT_RETIREMENT_MIGRATION + "\nINVALID SYNTHETIC SQL;")
        with pytest.raises(sqlite3.OperationalError):
            store.migrate()
    with store.connection() as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 58
        assert db.execute("SELECT count(*) FROM chat_capture_links").fetchone()[0] == 1
        assert _tables(db) == tables_before

    store.migrate()
    store.migrate()
    with store.connection() as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 59
        assert _tables(db) == tables_before - RETIRED
        assert tuple(db.execute("SELECT * FROM repositories").fetchone()) == repository_before
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert db.execute("PRAGMA quick_check").fetchone()[0] == "ok"
