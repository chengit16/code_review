"""管理测试与浏览器验收专用的隔离 PostgreSQL 16 数据库生命周期。"""

from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import contextmanager
from uuid import uuid4

import psycopg
from ocr_manager.postgres_schema import (
    MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION,
    PG_OPTIONS,
    SEEDS,
    V61_SEEDS,
    V63_SEEDS,
    V67_SEEDS,
    install_schema,
)
from ocr_manager.postgres_store import close_active_stores
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo


def admin_dsn() -> str:
    """解析用于建删测试库的管理员连接串，默认连接本机 PostgreSQL。"""

    if explicit := os.environ.get("OCR_APP_PG_TEST_ADMIN_DSN", "").strip():
        return explicit
    if existing := os.environ.get("OCR_APP_PG_TEST_DSN", "").strip():
        params = conninfo_to_dict(existing)
        params["dbname"] = "postgres"
        return make_conninfo(**params)
    return "dbname=postgres"


def database_dsn(dbname: str) -> str:
    """基于管理员连接参数构造指向指定测试库的连接串。"""

    if not dbname.startswith("ocr_pg_test_"):
        raise ValueError("测试库名称必须以 ocr_pg_test_ 开头")
    params = conninfo_to_dict(admin_dsn())
    params["dbname"] = dbname
    return make_conninfo(**params)


def create_test_database(
    prefix: str = "suite", *, target_version: int = MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION
) -> tuple[str, str]:
    """创建隔离测试库并安装目标版本 PostgreSQL schema。"""

    dbname = f"ocr_pg_test_{prefix}_{os.getpid()}_{uuid4().hex[:6]}"
    with psycopg.connect(admin_dsn(), autocommit=True, connect_timeout=5) as db:
        db.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(dbname)))
    dsn = database_dsn(dbname)
    install_schema(dsn, target_version=target_version)
    return dbname, dsn


def drop_test_database(dbname: str) -> None:
    """终止测试库上的残留会话并删除该隔离库。"""

    if not dbname.startswith("ocr_pg_test_"):
        raise ValueError("拒绝删除非 ocr_pg_test_ 前缀数据库")
    close_active_stores()
    with psycopg.connect(admin_dsn(), autocommit=True, connect_timeout=5) as db:
        db.execute(
            """SELECT pg_terminate_backend(pid) FROM pg_stat_activity
               WHERE datname=%s AND pid<>pg_backend_pid()""",
            (dbname,),
        )
        db.execute(sql.SQL("DROP DATABASE IF EXISTS {}").format(sql.Identifier(dbname)))


def reset_test_database(dsn: str) -> None:
    """单事务清空业务表并重置初始种子行，保证用例间完全隔离。"""

    dbname = conninfo_to_dict(dsn).get("dbname")
    if not isinstance(dbname, str) or not dbname.startswith("ocr_pg_test_"):
        raise ValueError("仅允许重置 ocr_pg_test_ 前缀的测试数据库")
    close_active_stores()
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        db.execute("SET LOCAL search_path TO public")
        tables = [
            str(row[0])
            for row in db.execute(
                """SELECT table_name FROM information_schema.tables
                   WHERE table_schema='public' AND table_type='BASE TABLE'
                     AND table_name <> 'ocr_schema_migrations'
                   ORDER BY table_name"""
            )
        ]
        if tables:
            joined = sql.SQL(", ").join(sql.Identifier("public", name) for name in tables)
            db.execute(sql.SQL("TRUNCATE TABLE {} RESTART IDENTITY CASCADE").format(joined))
        db.execute(SEEDS, prepare=False)
        if db.execute("SELECT to_regclass('public.agent_shadow_settings')").fetchone()[0]:
            db.execute(V61_SEEDS, prepare=False)
        if db.execute("SELECT to_regclass('public.management_ldap_settings')").fetchone()[0]:
            db.execute(V63_SEEDS, prepare=False)
        if db.execute("SELECT to_regclass('public.feedback_automation_config')").fetchone()[0]:
            db.execute(V67_SEEDS, prepare=False)


@contextmanager
def temporary_test_database(
    prefix: str = "tmp", *, target_version: int = MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION
) -> Iterator[str]:
    """在上下文期间提供干净隔离的 PostgreSQL 测试库，退出时自动销毁。"""

    dbname, dsn = create_test_database(prefix, target_version=target_version)
    try:
        yield dsn
    finally:
        drop_test_database(dbname)


@contextmanager
def pg_fault_trigger(
    store: object,
    name: str,
    table: str,
    *,
    event: str = "BEFORE INSERT",
    when: str = "",
    message: str = "synthetic failure",
) -> Iterator[None]:
    """在隔离 PostgreSQL 测试库临时挂接触发器注入 IntegrityError，退出时自动清理。"""

    from ocr_manager.postgres_store import PostgresStore

    assert isinstance(store, PostgresStore)
    fn_name = f"_test_fault_{name}"
    when_clause = f"WHEN ({when}) " if when else ""
    escaped = message.replace("'", "''")
    with store.raw_connection() as raw, raw.transaction():
        raw.execute(
            f"""CREATE OR REPLACE FUNCTION public.{fn_name}() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                  RAISE EXCEPTION '{escaped}' USING ERRCODE = '23000';
                END;
                $$"""
        )
        raw.execute(f"DROP TRIGGER IF EXISTS {name} ON public.{table}")
        raw.execute(
            f"""CREATE TRIGGER {name} {event} ON public.{table}
                FOR EACH ROW {when_clause}EXECUTE FUNCTION public.{fn_name}()"""
        )
    try:
        yield
    finally:
        with store.raw_connection() as raw, raw.transaction():
            raw.execute(f"DROP TRIGGER IF EXISTS {name} ON public.{table}")
            raw.execute(f"DROP FUNCTION IF EXISTS public.{fn_name}()")
