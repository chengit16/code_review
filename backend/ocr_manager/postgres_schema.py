"""显式安装 PostgreSQL v59-v69，或升级、登记当前已验证的基线。"""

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
BASE_PG_SCHEMA_VERSION = 59
ROUTE_B_PG_SCHEMA_VERSION = 60
AGENT_SHADOW_PG_SCHEMA_VERSION = 61
MR_GATE_PG_SCHEMA_VERSION = 62
LDAP_AUTH_PG_SCHEMA_VERSION = 63
AUDIT_LOGS_PG_SCHEMA_VERSION = 64
FEEDBACK_REASON_PG_SCHEMA_VERSION = 65
GATE_RELEASE_POLICY_PG_SCHEMA_VERSION = 66
FEEDBACK_ISSUES_PG_SCHEMA_VERSION = 67
FEEDBACK_TARGETS_PG_SCHEMA_VERSION = 68
MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION = 69
SUPPORTED_PG_SCHEMA_VERSIONS = frozenset({
    BASE_PG_SCHEMA_VERSION,
    ROUTE_B_PG_SCHEMA_VERSION,
    AGENT_SHADOW_PG_SCHEMA_VERSION,
    MR_GATE_PG_SCHEMA_VERSION,
    LDAP_AUTH_PG_SCHEMA_VERSION,
    AUDIT_LOGS_PG_SCHEMA_VERSION,
    FEEDBACK_REASON_PG_SCHEMA_VERSION,
    GATE_RELEASE_POLICY_PG_SCHEMA_VERSION,
    FEEDBACK_ISSUES_PG_SCHEMA_VERSION,
    FEEDBACK_TARGETS_PG_SCHEMA_VERSION,
    MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION,
})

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

V61_SEEDS = """
INSERT INTO agent_shadow_settings(id) VALUES(1) ON CONFLICT (id) DO NOTHING;
"""

V63_SEEDS = """
INSERT INTO management_ldap_settings(id) VALUES(1) ON CONFLICT (id) DO NOTHING;
"""

V67_SEEDS = """
INSERT INTO feedback_automation_config(id) VALUES(1) ON CONFLICT (id) DO NOTHING;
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


def install_schema(
    dsn: str,
    *,
    adopt_v59: bool = False,
    target_version: int = BASE_PG_SCHEMA_VERSION,
) -> None:
    """在一个事务中安装空库；登记已有副本时先核对表、约束、索引和触发器。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    if target_version not in SUPPORTED_PG_SCHEMA_VERSIONS:
        raise RuntimeError(f"不支持的 PostgreSQL 目标版本：{target_version}")
    schema = (SQL_DIR / "postgres_v59_schema.sql").read_text(encoding="utf-8")
    triggers = (SQL_DIR / "postgres_v59_triggers.sql").read_text(encoding="utf-8")
    runtime = (SQL_DIR / "postgres_v59_runtime.sql").read_text(encoding="utf-8")
    v60_sql = (SQL_DIR / "postgres_v60_multi_worker.sql").read_text(encoding="utf-8")
    v61_sql = (SQL_DIR / "postgres_v61_agent_shadow_evolution.sql").read_text(encoding="utf-8")
    v62_sql = (SQL_DIR / "postgres_v62_mr_gate.sql").read_text(encoding="utf-8")
    v63_sql = (SQL_DIR / "postgres_v63_ldap_auth.sql").read_text(encoding="utf-8")
    v64_sql = (SQL_DIR / "postgres_v64_audit_logs.sql").read_text(encoding="utf-8")
    v65_sql = (SQL_DIR / "postgres_v65_feedback_reason.sql").read_text(encoding="utf-8")
    v66_sql = (SQL_DIR / "postgres_v66_gate_release_policy.sql").read_text(encoding="utf-8")
    v67_sql = (SQL_DIR / "postgres_v67_feedback_issues.sql").read_text(encoding="utf-8")
    v68_sql = (SQL_DIR / "postgres_v68_feedback_targets.sql").read_text(encoding="utf-8")
    v69_sql = (SQL_DIR / "postgres_v69_model_reasoning_effort.sql").read_text(encoding="utf-8")
    # 迁移角色持有写栅栏，业务进程只检查已登记的版本，不在启动时执行 DDL。
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if marker and marker[0]:
            versions = [
                int(row[0])
                for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
            ]
            if versions == [BASE_PG_SCHEMA_VERSION] and target_version >= ROUTE_B_PG_SCHEMA_VERSION:
                db.execute("SET LOCAL search_path TO public")
                db.execute(v60_sql, prepare=False)
                versions.append(ROUTE_B_PG_SCHEMA_VERSION)
            if (
                versions == [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION]
                and target_version >= AGENT_SHADOW_PG_SCHEMA_VERSION
            ):
                db.execute("SET LOCAL search_path TO public")
                db.execute(v61_sql, prepare=False)
                versions.append(AGENT_SHADOW_PG_SCHEMA_VERSION)
            if (
                versions
                == [
                    BASE_PG_SCHEMA_VERSION,
                    ROUTE_B_PG_SCHEMA_VERSION,
                    AGENT_SHADOW_PG_SCHEMA_VERSION,
                ]
                and target_version >= MR_GATE_PG_SCHEMA_VERSION
            ):
                db.execute("SET LOCAL search_path TO public")
                db.execute(v62_sql, prepare=False)
                versions.append(MR_GATE_PG_SCHEMA_VERSION)
            if (
                versions
                == [
                    BASE_PG_SCHEMA_VERSION,
                    ROUTE_B_PG_SCHEMA_VERSION,
                    AGENT_SHADOW_PG_SCHEMA_VERSION,
                    MR_GATE_PG_SCHEMA_VERSION,
                ]
                and target_version >= LDAP_AUTH_PG_SCHEMA_VERSION
            ):
                db.execute("SET LOCAL search_path TO public")
                db.execute(v63_sql, prepare=False)
                versions.append(LDAP_AUTH_PG_SCHEMA_VERSION)
            if (
                versions
                == [
                    BASE_PG_SCHEMA_VERSION,
                    ROUTE_B_PG_SCHEMA_VERSION,
                    AGENT_SHADOW_PG_SCHEMA_VERSION,
                    MR_GATE_PG_SCHEMA_VERSION,
                    LDAP_AUTH_PG_SCHEMA_VERSION,
                ]
                and target_version >= AUDIT_LOGS_PG_SCHEMA_VERSION
            ):
                db.execute("SET LOCAL search_path TO public")
                db.execute(v64_sql, prepare=False)
                versions.append(AUDIT_LOGS_PG_SCHEMA_VERSION)
            if (
                versions
                == [
                    BASE_PG_SCHEMA_VERSION,
                    ROUTE_B_PG_SCHEMA_VERSION,
                    AGENT_SHADOW_PG_SCHEMA_VERSION,
                    MR_GATE_PG_SCHEMA_VERSION,
                    LDAP_AUTH_PG_SCHEMA_VERSION,
                    AUDIT_LOGS_PG_SCHEMA_VERSION,
                ]
                and target_version >= FEEDBACK_REASON_PG_SCHEMA_VERSION
            ):
                db.execute("SET LOCAL search_path TO public")
                db.execute(v65_sql, prepare=False)
                versions.append(FEEDBACK_REASON_PG_SCHEMA_VERSION)
            if (
                versions
                == [
                    BASE_PG_SCHEMA_VERSION,
                    ROUTE_B_PG_SCHEMA_VERSION,
                    AGENT_SHADOW_PG_SCHEMA_VERSION,
                    MR_GATE_PG_SCHEMA_VERSION,
                    LDAP_AUTH_PG_SCHEMA_VERSION,
                    AUDIT_LOGS_PG_SCHEMA_VERSION,
                    FEEDBACK_REASON_PG_SCHEMA_VERSION,
                ]
                and target_version >= GATE_RELEASE_POLICY_PG_SCHEMA_VERSION
            ):
                db.execute("SET LOCAL search_path TO public")
                db.execute(v66_sql, prepare=False)
                versions.append(GATE_RELEASE_POLICY_PG_SCHEMA_VERSION)
            if (
                versions
                == [
                    BASE_PG_SCHEMA_VERSION,
                    ROUTE_B_PG_SCHEMA_VERSION,
                    AGENT_SHADOW_PG_SCHEMA_VERSION,
                    MR_GATE_PG_SCHEMA_VERSION,
                    LDAP_AUTH_PG_SCHEMA_VERSION,
                    AUDIT_LOGS_PG_SCHEMA_VERSION,
                    FEEDBACK_REASON_PG_SCHEMA_VERSION,
                    GATE_RELEASE_POLICY_PG_SCHEMA_VERSION,
                ]
                and target_version >= FEEDBACK_ISSUES_PG_SCHEMA_VERSION
            ):
                db.execute("SET LOCAL search_path TO public")
                db.execute(v67_sql, prepare=False)
                versions.append(FEEDBACK_ISSUES_PG_SCHEMA_VERSION)
            if (
                versions
                == [
                    BASE_PG_SCHEMA_VERSION,
                    ROUTE_B_PG_SCHEMA_VERSION,
                    AGENT_SHADOW_PG_SCHEMA_VERSION,
                    MR_GATE_PG_SCHEMA_VERSION,
                    LDAP_AUTH_PG_SCHEMA_VERSION,
                    AUDIT_LOGS_PG_SCHEMA_VERSION,
                    FEEDBACK_REASON_PG_SCHEMA_VERSION,
                    GATE_RELEASE_POLICY_PG_SCHEMA_VERSION,
                    FEEDBACK_ISSUES_PG_SCHEMA_VERSION,
                ]
                and target_version >= FEEDBACK_TARGETS_PG_SCHEMA_VERSION
            ):
                db.execute("SET LOCAL search_path TO public")
                db.execute(v68_sql, prepare=False)
                versions.append(FEEDBACK_TARGETS_PG_SCHEMA_VERSION)
            if (
                versions
                == [
                    BASE_PG_SCHEMA_VERSION,
                    ROUTE_B_PG_SCHEMA_VERSION,
                    AGENT_SHADOW_PG_SCHEMA_VERSION,
                    MR_GATE_PG_SCHEMA_VERSION,
                    LDAP_AUTH_PG_SCHEMA_VERSION,
                    AUDIT_LOGS_PG_SCHEMA_VERSION,
                    FEEDBACK_REASON_PG_SCHEMA_VERSION,
                    GATE_RELEASE_POLICY_PG_SCHEMA_VERSION,
                    FEEDBACK_ISSUES_PG_SCHEMA_VERSION,
                    FEEDBACK_TARGETS_PG_SCHEMA_VERSION,
                ]
                and target_version >= MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION
            ):
                db.execute("SET LOCAL search_path TO public")
                db.execute(v69_sql, prepare=False)
                versions.append(MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION)
            expected = [
                v for v in (59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69) if v <= target_version
            ]
            if versions != expected:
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
        if target_version >= ROUTE_B_PG_SCHEMA_VERSION:
            db.execute(v60_sql, prepare=False)
        if target_version >= AGENT_SHADOW_PG_SCHEMA_VERSION:
            db.execute(v61_sql, prepare=False)
        if target_version >= MR_GATE_PG_SCHEMA_VERSION:
            db.execute(v62_sql, prepare=False)
        if target_version >= LDAP_AUTH_PG_SCHEMA_VERSION:
            db.execute(v63_sql, prepare=False)
        if target_version >= AUDIT_LOGS_PG_SCHEMA_VERSION:
            db.execute(v64_sql, prepare=False)
        if target_version >= FEEDBACK_REASON_PG_SCHEMA_VERSION:
            db.execute(v65_sql, prepare=False)
        if target_version >= GATE_RELEASE_POLICY_PG_SCHEMA_VERSION:
            db.execute(v66_sql, prepare=False)
        if target_version >= FEEDBACK_ISSUES_PG_SCHEMA_VERSION:
            db.execute(v67_sql, prepare=False)
        if target_version >= FEEDBACK_TARGETS_PG_SCHEMA_VERSION:
            db.execute(v68_sql, prepare=False)
        if target_version >= MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION:
            db.execute(v69_sql, prepare=False)


def upgrade_to_v60(dsn: str) -> None:
    """将已安装的 PostgreSQL v59 库单事务升级至路线 B 多 Worker 所需的 v60。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    v60_sql = (SQL_DIR / "postgres_v60_multi_worker.sql").read_text(encoding="utf-8")
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if ROUTE_B_PG_SCHEMA_VERSION in versions:
            return
        if versions != [BASE_PG_SCHEMA_VERSION]:
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59 基线")
        db.execute("SET LOCAL search_path TO public")
        db.execute(v60_sql, prepare=False)


def upgrade_to_v61(dsn: str) -> None:
    """将已安装的 PostgreSQL v59/v60 库单事务升级至 v61（影子双跑与自动进化）。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    v60_sql = (SQL_DIR / "postgres_v60_multi_worker.sql").read_text(encoding="utf-8")
    v61_sql = (SQL_DIR / "postgres_v61_agent_shadow_evolution.sql").read_text(encoding="utf-8")
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if AGENT_SHADOW_PG_SCHEMA_VERSION in versions:
            return
        if versions not in (
            [BASE_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION],
        ):
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59/v60 基线")
        db.execute("SET LOCAL search_path TO public")
        if ROUTE_B_PG_SCHEMA_VERSION not in versions:
            db.execute(v60_sql, prepare=False)
        db.execute(v61_sql, prepare=False)


def upgrade_to_v62(dsn: str) -> None:
    """将已安装的 PostgreSQL v59/v60/v61 库单事务升级至 v62（MR 强合并门禁与行内过滤）。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    v60_sql = (SQL_DIR / "postgres_v60_multi_worker.sql").read_text(encoding="utf-8")
    v61_sql = (SQL_DIR / "postgres_v61_agent_shadow_evolution.sql").read_text(encoding="utf-8")
    v62_sql = (SQL_DIR / "postgres_v62_mr_gate.sql").read_text(encoding="utf-8")
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if MR_GATE_PG_SCHEMA_VERSION in versions:
            return
        if versions not in (
            [BASE_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION, AGENT_SHADOW_PG_SCHEMA_VERSION],
        ):
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59/v60/v61 基线")
        db.execute("SET LOCAL search_path TO public")
        if ROUTE_B_PG_SCHEMA_VERSION not in versions:
            db.execute(v60_sql, prepare=False)
        if AGENT_SHADOW_PG_SCHEMA_VERSION not in versions:
            db.execute(v61_sql, prepare=False)
        db.execute(v62_sql, prepare=False)


def upgrade_to_v63(dsn: str) -> None:
    """将已安装的 PostgreSQL v59-v62 库单事务升级至 v63（OpenLDAP 登录与研发角色）。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    v60_sql = (SQL_DIR / "postgres_v60_multi_worker.sql").read_text(encoding="utf-8")
    v61_sql = (SQL_DIR / "postgres_v61_agent_shadow_evolution.sql").read_text(encoding="utf-8")
    v62_sql = (SQL_DIR / "postgres_v62_mr_gate.sql").read_text(encoding="utf-8")
    v63_sql = (SQL_DIR / "postgres_v63_ldap_auth.sql").read_text(encoding="utf-8")
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if LDAP_AUTH_PG_SCHEMA_VERSION in versions:
            return
        if versions not in (
            [BASE_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION, AGENT_SHADOW_PG_SCHEMA_VERSION],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
            ],
        ):
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59-v62 基线")
        db.execute("SET LOCAL search_path TO public")
        if ROUTE_B_PG_SCHEMA_VERSION not in versions:
            db.execute(v60_sql, prepare=False)
        if AGENT_SHADOW_PG_SCHEMA_VERSION not in versions:
            db.execute(v61_sql, prepare=False)
        if MR_GATE_PG_SCHEMA_VERSION not in versions:
            db.execute(v62_sql, prepare=False)
        db.execute(v63_sql, prepare=False)


def upgrade_to_v64(dsn: str) -> None:
    """将已安装的 PostgreSQL v59-v63 库单事务升级至 v64（增强操作日志元数据）。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    v60_sql = (SQL_DIR / "postgres_v60_multi_worker.sql").read_text(encoding="utf-8")
    v61_sql = (SQL_DIR / "postgres_v61_agent_shadow_evolution.sql").read_text(encoding="utf-8")
    v62_sql = (SQL_DIR / "postgres_v62_mr_gate.sql").read_text(encoding="utf-8")
    v63_sql = (SQL_DIR / "postgres_v63_ldap_auth.sql").read_text(encoding="utf-8")
    v64_sql = (SQL_DIR / "postgres_v64_audit_logs.sql").read_text(encoding="utf-8")
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if AUDIT_LOGS_PG_SCHEMA_VERSION in versions:
            return
        if versions not in (
            [BASE_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION, AGENT_SHADOW_PG_SCHEMA_VERSION],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
            ],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
                LDAP_AUTH_PG_SCHEMA_VERSION,
            ],
        ):
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59-v63 基线")
        db.execute("SET LOCAL search_path TO public")
        if ROUTE_B_PG_SCHEMA_VERSION not in versions:
            db.execute(v60_sql, prepare=False)
        if AGENT_SHADOW_PG_SCHEMA_VERSION not in versions:
            db.execute(v61_sql, prepare=False)
        if MR_GATE_PG_SCHEMA_VERSION not in versions:
            db.execute(v62_sql, prepare=False)
        if LDAP_AUTH_PG_SCHEMA_VERSION not in versions:
            db.execute(v63_sql, prepare=False)
        db.execute(v64_sql, prepare=False)


def upgrade_to_v65(dsn: str) -> None:
    """将已安装的 PostgreSQL v59-v64 库单事务升级至 v65（发现反馈理由字段）。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    v60_sql = (SQL_DIR / "postgres_v60_multi_worker.sql").read_text(encoding="utf-8")
    v61_sql = (SQL_DIR / "postgres_v61_agent_shadow_evolution.sql").read_text(encoding="utf-8")
    v62_sql = (SQL_DIR / "postgres_v62_mr_gate.sql").read_text(encoding="utf-8")
    v63_sql = (SQL_DIR / "postgres_v63_ldap_auth.sql").read_text(encoding="utf-8")
    v64_sql = (SQL_DIR / "postgres_v64_audit_logs.sql").read_text(encoding="utf-8")
    v65_sql = (SQL_DIR / "postgres_v65_feedback_reason.sql").read_text(encoding="utf-8")
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if FEEDBACK_REASON_PG_SCHEMA_VERSION in versions:
            return
        if versions not in (
            [BASE_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION, AGENT_SHADOW_PG_SCHEMA_VERSION],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
            ],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
                LDAP_AUTH_PG_SCHEMA_VERSION,
            ],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
                LDAP_AUTH_PG_SCHEMA_VERSION,
                AUDIT_LOGS_PG_SCHEMA_VERSION,
            ],
        ):
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59-v64 基线")
        db.execute("SET LOCAL search_path TO public")
        if ROUTE_B_PG_SCHEMA_VERSION not in versions:
            db.execute(v60_sql, prepare=False)
        if AGENT_SHADOW_PG_SCHEMA_VERSION not in versions:
            db.execute(v61_sql, prepare=False)
        if MR_GATE_PG_SCHEMA_VERSION not in versions:
            db.execute(v62_sql, prepare=False)
        if LDAP_AUTH_PG_SCHEMA_VERSION not in versions:
            db.execute(v63_sql, prepare=False)
        if AUDIT_LOGS_PG_SCHEMA_VERSION not in versions:
            db.execute(v64_sql, prepare=False)
        db.execute(v65_sql, prepare=False)


def upgrade_to_v66(dsn: str) -> None:
    """将已安装的 PostgreSQL v59-v65 库单事务升级至 v66（项目级门禁放行策略开关）。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    v60_sql = (SQL_DIR / "postgres_v60_multi_worker.sql").read_text(encoding="utf-8")
    v61_sql = (SQL_DIR / "postgres_v61_agent_shadow_evolution.sql").read_text(encoding="utf-8")
    v62_sql = (SQL_DIR / "postgres_v62_mr_gate.sql").read_text(encoding="utf-8")
    v63_sql = (SQL_DIR / "postgres_v63_ldap_auth.sql").read_text(encoding="utf-8")
    v64_sql = (SQL_DIR / "postgres_v64_audit_logs.sql").read_text(encoding="utf-8")
    v65_sql = (SQL_DIR / "postgres_v65_feedback_reason.sql").read_text(encoding="utf-8")
    v66_sql = (SQL_DIR / "postgres_v66_gate_release_policy.sql").read_text(encoding="utf-8")
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if GATE_RELEASE_POLICY_PG_SCHEMA_VERSION in versions:
            return
        if versions not in (
            [BASE_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION],
            [BASE_PG_SCHEMA_VERSION, ROUTE_B_PG_SCHEMA_VERSION, AGENT_SHADOW_PG_SCHEMA_VERSION],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
            ],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
                LDAP_AUTH_PG_SCHEMA_VERSION,
            ],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
                LDAP_AUTH_PG_SCHEMA_VERSION,
                AUDIT_LOGS_PG_SCHEMA_VERSION,
            ],
            [
                BASE_PG_SCHEMA_VERSION,
                ROUTE_B_PG_SCHEMA_VERSION,
                AGENT_SHADOW_PG_SCHEMA_VERSION,
                MR_GATE_PG_SCHEMA_VERSION,
                LDAP_AUTH_PG_SCHEMA_VERSION,
                AUDIT_LOGS_PG_SCHEMA_VERSION,
                FEEDBACK_REASON_PG_SCHEMA_VERSION,
            ],
        ):
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59-v65 基线")
        db.execute("SET LOCAL search_path TO public")
        if ROUTE_B_PG_SCHEMA_VERSION not in versions:
            db.execute(v60_sql, prepare=False)
        if AGENT_SHADOW_PG_SCHEMA_VERSION not in versions:
            db.execute(v61_sql, prepare=False)
        if MR_GATE_PG_SCHEMA_VERSION not in versions:
            db.execute(v62_sql, prepare=False)
        if LDAP_AUTH_PG_SCHEMA_VERSION not in versions:
            db.execute(v63_sql, prepare=False)
        if AUDIT_LOGS_PG_SCHEMA_VERSION not in versions:
            db.execute(v64_sql, prepare=False)
        if FEEDBACK_REASON_PG_SCHEMA_VERSION not in versions:
            db.execute(v65_sql, prepare=False)
        db.execute(v66_sql, prepare=False)


def upgrade_to_v67(dsn: str) -> None:
    """将已安装的 PostgreSQL v59-v66 库单事务升级至 v67（优化反馈与方案 B 自动化联动）。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    step_files = (
        (ROUTE_B_PG_SCHEMA_VERSION, "postgres_v60_multi_worker.sql"),
        (AGENT_SHADOW_PG_SCHEMA_VERSION, "postgres_v61_agent_shadow_evolution.sql"),
        (MR_GATE_PG_SCHEMA_VERSION, "postgres_v62_mr_gate.sql"),
        (LDAP_AUTH_PG_SCHEMA_VERSION, "postgres_v63_ldap_auth.sql"),
        (AUDIT_LOGS_PG_SCHEMA_VERSION, "postgres_v64_audit_logs.sql"),
        (FEEDBACK_REASON_PG_SCHEMA_VERSION, "postgres_v65_feedback_reason.sql"),
        (GATE_RELEASE_POLICY_PG_SCHEMA_VERSION, "postgres_v66_gate_release_policy.sql"),
        (FEEDBACK_ISSUES_PG_SCHEMA_VERSION, "postgres_v67_feedback_issues.sql"),
    )
    sql_map = {ver: (SQL_DIR / name).read_text(encoding="utf-8") for ver, name in step_files}
    valid_prefixes = tuple(
        list(range(BASE_PG_SCHEMA_VERSION, upper + 1))
        for upper in range(BASE_PG_SCHEMA_VERSION, GATE_RELEASE_POLICY_PG_SCHEMA_VERSION + 1)
    )
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if FEEDBACK_ISSUES_PG_SCHEMA_VERSION in versions:
            return
        if versions not in valid_prefixes:
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59-v66 基线")
        db.execute("SET LOCAL search_path TO public")
        for ver, _name in step_files:
            if ver not in versions:
                db.execute(sql_map[ver], prepare=False)


def upgrade_to_v68(dsn: str) -> None:
    """将已安装的 PostgreSQL v59-v67 库单事务升级至 v68（优化反馈双目标与本地仓库直连）。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    step_files = (
        (ROUTE_B_PG_SCHEMA_VERSION, "postgres_v60_multi_worker.sql"),
        (AGENT_SHADOW_PG_SCHEMA_VERSION, "postgres_v61_agent_shadow_evolution.sql"),
        (MR_GATE_PG_SCHEMA_VERSION, "postgres_v62_mr_gate.sql"),
        (LDAP_AUTH_PG_SCHEMA_VERSION, "postgres_v63_ldap_auth.sql"),
        (AUDIT_LOGS_PG_SCHEMA_VERSION, "postgres_v64_audit_logs.sql"),
        (FEEDBACK_REASON_PG_SCHEMA_VERSION, "postgres_v65_feedback_reason.sql"),
        (GATE_RELEASE_POLICY_PG_SCHEMA_VERSION, "postgres_v66_gate_release_policy.sql"),
        (FEEDBACK_ISSUES_PG_SCHEMA_VERSION, "postgres_v67_feedback_issues.sql"),
        (FEEDBACK_TARGETS_PG_SCHEMA_VERSION, "postgres_v68_feedback_targets.sql"),
    )
    sql_map = {ver: (SQL_DIR / name).read_text(encoding="utf-8") for ver, name in step_files}
    valid_prefixes = tuple(
        list(range(BASE_PG_SCHEMA_VERSION, upper + 1))
        for upper in range(BASE_PG_SCHEMA_VERSION, FEEDBACK_ISSUES_PG_SCHEMA_VERSION + 1)
    )
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if FEEDBACK_TARGETS_PG_SCHEMA_VERSION in versions:
            return
        if versions not in valid_prefixes:
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59-v67 基线")
        db.execute("SET LOCAL search_path TO public")
        for ver, _name in step_files:
            if ver not in versions:
                db.execute(sql_map[ver], prepare=False)


def upgrade_to_v69(dsn: str) -> None:
    """将已安装的 PostgreSQL v59-v68 库单事务升级至 v69（模型档案推理强度字段）。"""

    if not dsn:
        raise RuntimeError("请配置 OCR_APP_POSTGRES_DSN")
    step_files = (
        (ROUTE_B_PG_SCHEMA_VERSION, "postgres_v60_multi_worker.sql"),
        (AGENT_SHADOW_PG_SCHEMA_VERSION, "postgres_v61_agent_shadow_evolution.sql"),
        (MR_GATE_PG_SCHEMA_VERSION, "postgres_v62_mr_gate.sql"),
        (LDAP_AUTH_PG_SCHEMA_VERSION, "postgres_v63_ldap_auth.sql"),
        (AUDIT_LOGS_PG_SCHEMA_VERSION, "postgres_v64_audit_logs.sql"),
        (FEEDBACK_REASON_PG_SCHEMA_VERSION, "postgres_v65_feedback_reason.sql"),
        (GATE_RELEASE_POLICY_PG_SCHEMA_VERSION, "postgres_v66_gate_release_policy.sql"),
        (FEEDBACK_ISSUES_PG_SCHEMA_VERSION, "postgres_v67_feedback_issues.sql"),
        (FEEDBACK_TARGETS_PG_SCHEMA_VERSION, "postgres_v68_feedback_targets.sql"),
        (MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION, "postgres_v69_model_reasoning_effort.sql"),
    )
    sql_map = {ver: (SQL_DIR / name).read_text(encoding="utf-8") for ver, name in step_files}
    valid_prefixes = tuple(
        list(range(BASE_PG_SCHEMA_VERSION, upper + 1))
        for upper in range(BASE_PG_SCHEMA_VERSION, FEEDBACK_TARGETS_PG_SCHEMA_VERSION + 1)
    )
    with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
        if db.info.server_version < 160000:
            raise RuntimeError("PostgreSQL 需要版本 16 或以上")
        db.execute("SELECT pg_advisory_xact_lock(%s, %s)", WRITER_LOCK)
        marker = db.execute("SELECT to_regclass('public.ocr_schema_migrations')").fetchone()
        if not marker or not marker[0]:
            raise RuntimeError("目标 PostgreSQL 库尚未完成 v59 基线安装")
        versions = [
            int(row[0])
            for row in db.execute("SELECT version FROM ocr_schema_migrations ORDER BY version")
        ]
        if MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION in versions:
            return
        if versions not in valid_prefixes:
            raise RuntimeError("PostgreSQL 库版本不是可升级的 v59-v68 基线")
        db.execute("SET LOCAL search_path TO public")
        for ver, _name in step_files:
            if ver not in versions:
                db.execute(sql_map[ver], prepare=False)


def main() -> None:
    """通过进程私有配置定位 PostgreSQL；错误输出只包含类别。"""

    parser = argparse.ArgumentParser(description="安装、升级或登记 PostgreSQL 数据库")
    parser.add_argument(
        "--adopt-v59", action="store_true", help="登记已经恢复且包含触发器的 v59 副本"
    )
    parser.add_argument(
        "--target-version",
        type=int,
        choices=(
            BASE_PG_SCHEMA_VERSION,
            ROUTE_B_PG_SCHEMA_VERSION,
            AGENT_SHADOW_PG_SCHEMA_VERSION,
            MR_GATE_PG_SCHEMA_VERSION,
            LDAP_AUTH_PG_SCHEMA_VERSION,
            AUDIT_LOGS_PG_SCHEMA_VERSION,
            FEEDBACK_REASON_PG_SCHEMA_VERSION,
            GATE_RELEASE_POLICY_PG_SCHEMA_VERSION,
            FEEDBACK_ISSUES_PG_SCHEMA_VERSION,
            FEEDBACK_TARGETS_PG_SCHEMA_VERSION,
            MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION,
        ),
        default=MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION,
        help="目标 PostgreSQL schema 版本（59-69）",
    )
    parser.add_argument(
        "--upgrade-v60",
        action="store_true",
        help="将已安装的 PostgreSQL v59 升级至 v60（路线 B 多 Worker 租约表与索引）",
    )
    parser.add_argument(
        "--upgrade-v61",
        action="store_true",
        help="将已安装的 PostgreSQL v59/v60 升级至 v61（影子双跑与自动进化表）",
    )
    parser.add_argument(
        "--upgrade-v62",
        action="store_true",
        help="将已安装的 PostgreSQL v59/v60/v61 升级至 v62（MR 合并门禁与行内过滤）",
    )
    parser.add_argument(
        "--upgrade-v63",
        action="store_true",
        help="将已安装的 PostgreSQL v59-v62 升级至 v63（OpenLDAP 登录与研发角色）",
    )
    parser.add_argument(
        "--upgrade-v64",
        action="store_true",
        help="将已安装的 PostgreSQL v59-v63 升级至 v64（增强操作日志元数据）",
    )
    parser.add_argument(
        "--upgrade-v65",
        action="store_true",
        help="将已安装的 PostgreSQL v59-v64 升级至 v65（发现反馈理由字段）",
    )
    parser.add_argument(
        "--upgrade-v66",
        action="store_true",
        help="将已安装的 PostgreSQL v59-v65 升级至 v66（项目级门禁放行策略开关）",
    )
    parser.add_argument(
        "--upgrade-v67",
        action="store_true",
        help="将已安装的 PostgreSQL v59-v66 升级至 v67（优化反馈与方案 B 自动化联动）",
    )
    parser.add_argument(
        "--upgrade-v68",
        action="store_true",
        help="将已安装的 PostgreSQL v59-v67 升级至 v68（优化反馈双目标与本地仓库模式）",
    )
    parser.add_argument(
        "--upgrade-v69",
        action="store_true",
        help="将已安装的 PostgreSQL v59-v68 升级至 v69（模型档案推理强度字段）",
    )
    args = parser.parse_args()
    try:
        dsn = load_settings().postgres_dsn
        if args.upgrade_v69:
            upgrade_to_v69(dsn)
            ready_version = MODEL_REASONING_EFFORT_PG_SCHEMA_VERSION
        elif args.upgrade_v68:
            upgrade_to_v68(dsn)
            ready_version = FEEDBACK_TARGETS_PG_SCHEMA_VERSION
        elif args.upgrade_v67:
            upgrade_to_v67(dsn)
            ready_version = FEEDBACK_ISSUES_PG_SCHEMA_VERSION
        elif args.upgrade_v66:
            upgrade_to_v66(dsn)
            ready_version = GATE_RELEASE_POLICY_PG_SCHEMA_VERSION
        elif args.upgrade_v65:
            upgrade_to_v65(dsn)
            ready_version = FEEDBACK_REASON_PG_SCHEMA_VERSION
        elif args.upgrade_v64:
            upgrade_to_v64(dsn)
            ready_version = AUDIT_LOGS_PG_SCHEMA_VERSION
        elif args.upgrade_v63:
            upgrade_to_v63(dsn)
            ready_version = LDAP_AUTH_PG_SCHEMA_VERSION
        elif args.upgrade_v62:
            upgrade_to_v62(dsn)
            ready_version = MR_GATE_PG_SCHEMA_VERSION
        elif args.upgrade_v61:
            upgrade_to_v61(dsn)
            ready_version = AGENT_SHADOW_PG_SCHEMA_VERSION
        elif args.upgrade_v60:
            upgrade_to_v60(dsn)
            ready_version = ROUTE_B_PG_SCHEMA_VERSION
        else:
            install_schema(dsn, adopt_v59=args.adopt_v59, target_version=args.target_version)
            ready_version = args.target_version
    except psycopg.Error as error:
        parser.exit(1, f"PostgreSQL 迁移失败（{error.sqlstate or type(error).__name__}）\n")
    except RuntimeError as error:
        parser.exit(1, f"{error}\n")
    print(f"PostgreSQL v{ready_version} 已就绪")


if __name__ == "__main__":
    main()
