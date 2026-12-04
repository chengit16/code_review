"""显式安装 PostgreSQL v59，或登记当前轮已恢复并核对的 v59 基线。"""

from __future__ import annotations

import argparse
import re
from pathlib import Path

import psycopg

from ocr_manager.config import load_settings

SQL_DIR = Path(__file__).parent
PG_OPTIONS = "-c search_path=pg_catalog,public -c timezone=UTC -c lock_timeout=5000"
WRITER_LOCK = (59160, 1)
WORKER_LOCK = (59160, 2)

SEEDS = """
INSERT INTO alert_config(id) VALUES(1);
INSERT INTO management_auth_mode(id,users_enabled) VALUES(1,0);
INSERT INTO review_issue_backfill(id,completed) VALUES(1,1);
INSERT INTO review_recovery_fairness VALUES(1,'recovery');
INSERT INTO worker_scheduler_settings(id) VALUES(1);
INSERT INTO agent_schemes(id,name,document,state,actor)
VALUES(1,'基础逐页评审','{"steps":[],"skill_ids":[]}', 'published','系统');
ALTER TABLE agent_schemes ALTER COLUMN id RESTART WITH 2;
INSERT INTO agent_scheme_default VALUES(1,1);
"""


def _check_catalog(db: psycopg.Connection, schema: str, triggers: str) -> None:
    tables = set(re.findall(r"^CREATE TABLE public\.(\w+)", schema, re.M))
    views = set(re.findall(r"^CREATE VIEW public\.(\w+)", schema, re.M))
    constraints = set(re.findall(r"\bCONSTRAINT (\w+)", schema))
    indexes = set(re.findall(r"^CREATE (?:UNIQUE )?INDEX (\w+)", schema, re.M))
    trigger_names = set(re.findall(r"^CREATE TRIGGER (\w+)", triggers, re.M))
    catalog = {name: kind for name, kind in db.execute("""SELECT c.relname,c.relkind
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'""")}
    actual_constraints = {row[0] for row in db.execute("""SELECT conname FROM pg_constraint
        WHERE connamespace='public'::regnamespace AND convalidated""")}
    actual_triggers = {row[0] for row in db.execute("""SELECT t.tgname FROM pg_trigger t
        JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='public'::regnamespace
        AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')""")}
    if (tables != {name for name, kind in catalog.items() if kind == 'r'}
            or any(catalog.get(view) != 'v' for view in views)
            or any(catalog.get(index) != 'i' for index in indexes)
            or not constraints <= actual_constraints or actual_triggers != trigger_names):
        raise RuntimeError("现有 PostgreSQL 库与已迁移并安装触发器的 v59 基线不一致")


def install_schema(dsn: str, *, adopt_v59: bool = False) -> None:
    """在一个事务中安装空库；登记已有副本时先核对表、约束、索引和触发器。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    schema = (SQL_DIR / "postgres_v59_schema.sql").read_text(encoding="utf-8")
    triggers = (SQL_DIR / "postgres_v59_triggers.sql").read_text(encoding="utf-8")
    runtime = (SQL_DIR / "postgres_v59_runtime.sql").read_text(encoding="utf-8")
    # 迁移角色持有写栅栏，业务进程只检查已登记的版本，不在启动时执行 DDL。
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if marker and marker[0]:
            versions = db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
            if versions.fetchall() != [(59,)]:
                raise RuntimeError("PostgreSQL 库版本与当前迁移不匹配")
            return
        db.execute("SET LOCAL search_path TO public")
        if adopt_v59:
            _check_catalog(db, schema, triggers)
        else:
            db.execute(schema, prepare=False)
            db.execute(SEEDS, prepare=False)
            db.execute(triggers, prepare=False)
        db.execute(runtime, prepare=False)


def main() -> None:
    """通过进程私有配置定位 PostgreSQL；错误输出只包含类别。"""

    parser = argparse.ArgumentParser(description="安装或登记 PostgreSQL v59 数据库")
    parser.add_argument(
        "--adopt-v59", action="store_true", help="登记已经恢复且包含触发器的 v59 副本"
    )
    args = parser.parse_args()
    try:
        install_schema(load_settings().postgres_dsn, adopt_v59=args.adopt_v59)
    except psycopg.Error as error:
        parser.exit(1, f"PostgreSQL 迁移失败（{error.sqlstate or type(error).__name__}）\n")
    except RuntimeError as error:
        parser.exit(1, f"{error}\n")
    print("PostgreSQL v59 已就绪")


if __name__ == "__main__":
    main()
