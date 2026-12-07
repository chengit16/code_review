"""在隔离 PostgreSQL 测试库验证一次性历史清理的边界、保留事实、拒绝条件与事务回滚。"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from ocr_manager.postgres_schema import PG_OPTIONS
from ocr_manager.review_history_cleanup import apply_cleanup, plan_cleanup

CUTOFF = "2026-11-08 16:00:00"


@pytest.fixture
def database(pg_dsn: str) -> Iterator[psycopg.Connection[Any]]:
    """在隔离 PostgreSQL 库中保存旧任务、恰好零点的任务及各自反馈。"""

    with psycopg.connect(pg_dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        with db.transaction():
            db.execute(
                """INSERT INTO repositories(id,name,gitlab_url,project_id,remote_url,
                   target_branch,auth_kind,webhook_secret,feishu_webhook)
                   VALUES(1,'隔离项目','https://example.invalid',1,'https://example.invalid/r.git',
                   'main','secret','合成','合成')"""
            )
            for identifier, created in ((1, "2026-11-08 15:59:59"), (2, CUTOFF)):
                db.execute(
                    """INSERT INTO merge_events(id,repository_id,mr_iid,status,created_at)
                       VALUES(%s,1,%s,'done',%s)""",
                    (identifier, identifier, created),
                )
                db.execute("INSERT INTO job_identity(id) VALUES(%s)", (identifier,))
                db.execute(
                    """INSERT INTO review_jobs(id,repository_id,event_id,mr_iid,commit_sha,
                       ordinal,config_hash,status,created_at,finished_at,attempts)
                       VALUES(%s,1,%s,%s,%s,0,'合成','complete',%s,%s,1)""",
                    (identifier, identifier, identifier, str(identifier), created, created),
                )
                db.execute(
                    """INSERT INTO review_attempts(job_id,attempt_number,status,finished_at)
                       VALUES(%s,1,'complete',%s)""",
                    (identifier, created),
                )
                db.execute(
                    "INSERT INTO notification_deliveries(job_id,status) VALUES(%s,'sent')",
                    (identifier,),
                )
                db.execute(
                    """INSERT INTO review_issues(id,repository_id,fingerprint,path,content,
                       first_seen_at,last_seen_at) VALUES(%s,1,%s,'src/x.py','合成问题',%s,%s)""",
                    (identifier, str(identifier), created, created),
                )
                db.execute(
                    """INSERT INTO review_issue_occurrences(issue_id,job_id,attempt_number,
                       comment_index,mr_iid,commit_sha,path,content,created_at)
                       VALUES(%s,%s,1,0,%s,%s,'src/x.py','合成问题',%s)""",
                    (identifier, identifier, identifier, str(identifier), created),
                )
                db.execute(
                    """INSERT INTO review_feedback(job_id,comment_index,verdict)
                       VALUES(%s,0,'helpful')""",
                    (identifier,),
                )
                db.execute(
                    """INSERT INTO review_finding_feedback(finding_id,verdict,actor)
                       VALUES(%s,'helpful','隔离测试')""",
                    (f"j{identifier}:a1:c0",),
                )
                db.execute(
                    """INSERT INTO review_issue_events(issue_id,new_status,actor,created_at)
                       VALUES(%s,'open','隔离测试',%s)""",
                    (identifier, created),
                )
        yield db


def test_cleanup_preserves_midnight_jobs_and_all_other_tables(
    database: psycopg.Connection[Any],
) -> None:
    """UTC 16 点即北京时间零点；任务身份、事件及配置不可回退或删除。"""

    plan = plan_cleanup(database, CUTOFF)
    database.commit()
    assert plan.job_ids == (1,) and plan.issue_ids == (1,)
    result = apply_cleanup(database, plan)
    assert result["deleted_jobs"] == result["deleted_issues"] == 1
    for table in ("review_jobs", "review_issues"):
        assert database.execute(f"SELECT id FROM {table}").fetchall() == [(2,)]
    assert database.execute("SELECT job_id FROM review_attempts").fetchall() == [(2,)]
    assert database.execute("SELECT job_id FROM review_feedback").fetchall() == [(2,)]
    assert database.execute("SELECT finding_id FROM review_finding_feedback").fetchall() == [
        ("j2:a1:c0",)
    ]
    assert database.execute("SELECT count(*) FROM merge_events").fetchone()[0] == 2
    assert database.execute("SELECT count(*) FROM job_identity").fetchone()[0] == 2
    database.commit()
    second = plan_cleanup(database, CUTOFF)
    database.commit()
    assert apply_cleanup(database, second)["deleted_jobs"] == 0


def test_preview_change_rejected(database: psycopg.Connection[Any]) -> None:
    """不只校验数量；预览后的配置变化也要求重新备份和演练。"""

    plan = plan_cleanup(database, CUTOFF)
    database.commit()
    database.execute("UPDATE repositories SET name='已变化' WHERE id=1")
    database.commit()
    with pytest.raises(ValueError, match="预览后数据库发生变化"):
        apply_cleanup(database, plan)
    assert database.execute("SELECT count(*) FROM review_jobs").fetchone()[0] == 2


def test_cross_day_issue_rejected(database: psycopg.Connection[Any]) -> None:
    """保留任务复用旧问题时不擅自改写首次发现或人工处置。"""

    database.execute("UPDATE review_issue_occurrences SET issue_id=1 WHERE job_id=2")
    database.commit()
    with pytest.raises(ValueError, match="跨日问题"):
        plan_cleanup(database, CUTOFF)


def test_retained_merge_dependency_rejected(database: psycopg.Connection[Any]) -> None:
    """旧合并目标被今天问题引用时，拒绝外键自动置空破坏今天的结论。"""

    database.execute("UPDATE review_issues SET status='merged',merged_into_id=1 WHERE id=2")
    database.commit()
    with pytest.raises(ValueError, match="保留问题依赖旧合并目标"):
        plan_cleanup(database, CUTOFF)


@pytest.mark.parametrize(
    "table,predicate",
    [
        ("review_jobs", "status='running'"),
        ("merge_events", "status='queued'"),
        ("notification_deliveries", "status='pending'"),
    ],
)
def test_inflight_work_rejected(
    database: psycopg.Connection[Any], table: str, predicate: str
) -> None:
    """排队、执行和投递都不能在清理时继续推进。"""

    database.execute(f"UPDATE {table} SET {predicate}")
    database.commit()
    with pytest.raises(ValueError, match="在途或待处理"):
        plan_cleanup(database, CUTOFF)


def test_unexpected_trigger_rolls_back(database: psycopg.Connection[Any]) -> None:
    """未知级联或触发器若修改保留事实，删除整体回滚。"""

    database.execute(
        """CREATE OR REPLACE FUNCTION public._test_unexpected_cleanup() RETURNS trigger
           LANGUAGE plpgsql AS $$
           BEGIN
             UPDATE public.repositories SET name='不可接受的副作用' WHERE id=1;
             RETURN OLD;
           END;
           $$"""
    )
    database.execute(
        """CREATE TRIGGER unexpected_cleanup AFTER DELETE ON public.review_jobs
           FOR EACH ROW EXECUTE FUNCTION public._test_unexpected_cleanup()"""
    )
    database.commit()
    try:
        plan = plan_cleanup(database, CUTOFF)
        database.commit()
        with pytest.raises(ValueError, match="保留数据发生非预期变化"):
            apply_cleanup(database, plan)
        assert database.execute("SELECT name FROM repositories").fetchone()[0] == "隔离项目"
        assert database.execute("SELECT count(*) FROM review_jobs").fetchone()[0] == 2
        assert database.execute("SELECT count(*) FROM review_feedback").fetchone()[0] == 2
    finally:
        database.rollback()
        database.execute("DROP TRIGGER IF EXISTS unexpected_cleanup ON public.review_jobs")
        database.execute("DROP FUNCTION IF EXISTS public._test_unexpected_cleanup()")
        database.commit()


def test_wrong_schema_rejected_without_migration(database: psycopg.Connection[Any]) -> None:
    """维护不顺带升级或降级业务库。"""

    database.execute("INSERT INTO public.ocr_schema_migrations(version) VALUES (999)")
    database.commit()
    try:
        with pytest.raises(ValueError, match="PostgreSQL schema"):
            plan_cleanup(database, CUTOFF)
    finally:
        database.rollback()
        database.execute("DELETE FROM public.ocr_schema_migrations WHERE version=999")
        database.commit()


def test_cleanup_cascades_only_old_agent_comparisons(database: psycopg.Connection[Any]) -> None:
    """影子任务在途时拒绝清理，完成后只删除被清理任务的比较和调用。"""

    database.execute(
        """INSERT INTO agent_reviews
           (id,job_id,source_attempt_id,request_key,base_sha,head_sha,ocr_config_hash,
            context_digest,model_snapshot)
           SELECT job_id,job_id,id,'request','base','head','config','context','{}'
           FROM review_attempts"""
    )
    database.execute(
        """INSERT INTO agent_review_calls
           (id,agent_review_id,hunk_id,page_offset,reserved_tokens)
           VALUES ('old',1,1,0,512),('retained',2,1,0,512)"""
    )
    database.execute("INSERT INTO agent_run_capabilities VALUES (1,'{}'),(2,'{}')")
    database.execute(
        """INSERT INTO agent_capability_events
           (run_id,step,path,source,status) VALUES (1,'mcp','','old','complete'),
           (2,'mcp','','retained','complete')"""
    )
    database.execute(
        """INSERT INTO agent_capability_checks(kind,subject_id,job_id,status)
           VALUES ('preview',1,1,'complete'),('preview',1,2,'complete'),
           ('mcp',1,NULL,'complete')"""
    )
    database.commit()
    with pytest.raises(ValueError, match="agent_reviews 存在在途"):
        plan_cleanup(database, CUTOFF)
    database.commit()
    database.execute("UPDATE agent_reviews SET status='complete'")
    database.commit()
    plan = plan_cleanup(database, CUTOFF)
    database.commit()
    apply_cleanup(database, plan)
    assert database.execute("SELECT id FROM agent_reviews").fetchall() == [(2,)]
    assert database.execute("SELECT id FROM agent_review_calls").fetchall() == [("retained",)]
    assert database.execute("SELECT run_id FROM agent_run_capabilities").fetchall() == [(2,)]
    assert database.execute("SELECT run_id FROM agent_capability_events").fetchall() == [(2,)]
    assert database.execute("SELECT id FROM agent_capability_checks ORDER BY id").fetchall() == [
        (2,),
        (3,),
    ]
