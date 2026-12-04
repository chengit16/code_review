"""创建、检查和恢复 PostgreSQL 自定义归档；正式发布以成对目录为单位。"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import shutil
import stat
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, TypedDict
from uuid import uuid4

import psycopg
from cryptography.fernet import InvalidToken

from ocr_manager.postgres_backup_tools import run_tool, validate_credentials
from ocr_manager.postgres_schema import PG_OPTIONS, SUPPORTED_PG_SCHEMA_VERSIONS

BACKUP_MAX_AGE = 48 * 3600
BACKUP_ALERT = "备份缺失、损坏或超过 48 小时"
BACKUP_FAILURE_ALERT = "PostgreSQL 最近一次备份执行失败"
ATTEMPT_FILE = "postgres-backup-attempt.json"
ARCHIVE = "database.dump"
PRIVATE = "private.json"
MANIFEST = "manifest.json"


class BackupHealth(TypedDict):
    """与运维 API 兼容的最近归档状态，执行失败独立于旧备份的可恢复性。"""

    last_at: str | None
    healthy: bool
    age_seconds: int | None
    latest_attempt_failed: bool


def database_identity(db: psycopg.Connection[Any]) -> str:
    """使用实际连接目标和迁移版本记录匹配归档，排除同目录下其他数据库的文件。"""

    row = db.execute("""SELECT current_database(), d.oid, m.version, m.installed_at
        FROM pg_database d CROSS JOIN public.ocr_schema_migrations m
        WHERE d.datname=current_database() ORDER BY m.version DESC LIMIT 1""").fetchone()
    if not row or row[2] not in SUPPORTED_PG_SCHEMA_VERSIONS:
        raise RuntimeError("PostgreSQL 库版本与当前归档工具不匹配")
    identity = (db.info.host, db.info.port, row[0], row[1], row[3].astimezone(UTC).isoformat())
    return hashlib.sha256(json.dumps(identity).encode()).hexdigest()[:32]


def _directory(path: Path, *, create: bool = False) -> None:
    if create:
        path.mkdir(parents=True, exist_ok=True, mode=0o700)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise RuntimeError("PostgreSQL 归档目录必须由运行用户持有且权限不超过 0700")


def _private_stat(path: Path) -> os.stat_result:
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("PostgreSQL 归档文件权限或类型无效")
    return info


def _write_json(path: Path, document: dict[str, object]) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as stream:
        json.dump(document, stream, ensure_ascii=False, indent=2)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())


def _read_json(path: Path) -> dict[str, Any]:
    if _private_stat(path).st_size > 65536:
        raise ValueError("PostgreSQL 归档元数据超出大小限制")
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError("PostgreSQL 归档元数据格式无效")
    return value


@lru_cache(maxsize=32)
def _digest(path: Path, signature: tuple[int, int, int, int]) -> str:
    with path.open("rb") as stream:
        checksum = hashlib.file_digest(stream, "sha256").hexdigest()
    if _signature(path) != signature:
        raise ValueError("PostgreSQL 归档在校验期间发生修改")
    return checksum


def _signature(path: Path) -> tuple[int, int, int, int]:
    info = _private_stat(path)
    return info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _checksum(path: Path) -> str:
    return _digest(path, _signature(path))


def _sync(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _instant(value: object) -> datetime:
    if not isinstance(value, str):
        raise ValueError("PostgreSQL 归档时间格式无效")
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError("PostgreSQL 归档缺少时区")
    return parsed.astimezone(UTC)


def _inspect(bundle: Path) -> tuple[datetime, str]:
    _directory(bundle)
    metadata = _read_json(bundle / MANIFEST)
    expected = metadata.get("digests")
    if (metadata.get("version") not in SUPPORTED_PG_SCHEMA_VERSIONS
            or not isinstance(expected, dict)
            or any(expected.get(name) != _checksum(bundle / name) for name in (ARCHIVE, PRIVATE))):
        raise ValueError("PostgreSQL 归档版本、配对文件或校验摘要不一致")
    key = _read_json(bundle / PRIVATE).get("OCR_APP_MASTER_KEY")
    if not isinstance(key, str) or not key:
        raise ValueError("PostgreSQL 归档缺少加密主密钥")
    return _instant(metadata.get("snapshot_at")), key


def _bundles(root: Path, identity: str) -> list[Path]:
    return sorted(root.glob(f"pg-{identity}-*"), reverse=True)


def backup_health(root: Path, data_dir: Path, identity: str) -> BackupHealth:
    """检查当前数据库最新一份已发布归档，损坏时保留失败事实。"""

    healthy = False
    last_at = None
    seconds = None
    try:
        if candidates := _bundles(root, identity):
            timestamp, _ = _inspect(candidates[0])
            last_at = timestamp.isoformat()
            seconds = int((datetime.now(UTC) - timestamp).total_seconds())
            healthy = seconds >= 0
    except (OSError, ValueError, RuntimeError):
        pass
    failed = False
    try:
        attempt = _read_json(data_dir / ATTEMPT_FILE)
        failed = (attempt.get("state") == "failed" and attempt.get("identity") in (None, identity))
    except (OSError, ValueError):
        pass
    return {"last_at": last_at, "healthy": healthy, "age_seconds": seconds,
            "latest_attempt_failed": failed}


@contextmanager
def _backup_lock(data_dir: Path) -> Iterator[None]:
    data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(data_dir / "postgres-backup.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("本实例已有 PostgreSQL 备份任务在运行") from None
        yield
    finally:
        os.close(fd)


def _record_attempt(data_dir: Path, identity: str | None, state: str) -> None:
    with TemporaryDirectory(prefix=".pg-status-", dir=data_dir) as temporary:
        path = Path(temporary) / ATTEMPT_FILE
        _write_json(path, {"identity": identity, "state": state,
                           "completed_at": datetime.now(UTC).isoformat()})
        path.replace(data_dir / ATTEMPT_FILE)


def _prune(root: Path, identity: str, days: int) -> None:
    valid = 0
    cutoff = datetime.now(UTC) - timedelta(days=days)
    for bundle in _bundles(root, identity):
        try:
            if valid >= 2 and _instant(_read_json(bundle / MANIFEST).get("snapshot_at")) >= cutoff:
                continue
            timestamp, _ = _inspect(bundle)
        except (OSError, ValueError, RuntimeError):
            continue
        valid += 1
        if valid > 2 and timestamp < cutoff and set(p.name for p in bundle.iterdir()) == {
            ARCHIVE, PRIVATE, MANIFEST,
        }:
            shutil.rmtree(bundle)


def create_backup(
    dsn: str, key: str, data_dir: Path, output_dir: Path, *, bin_dir: Path | None = None,
    retain_days: int = 90,
) -> Path:
    """验证密钥、导出一致快照并校验归档后发布，失败不替换上一份可恢复备份。"""

    if data_dir.resolve() in (output_dir.resolve(), *output_dir.resolve().parents):
        raise ValueError("备份目录不能位于业务数据目录内")
    with _backup_lock(data_dir):
        identity = None
        try:
            if not dsn or not key or not 7 <= retain_days <= 3650:
                raise ValueError("PostgreSQL 归档需要 DSN、主密钥及 7 至 3650 天的保留期")
            _directory(output_dir, create=True)
            with TemporaryDirectory(prefix=".pg-backup-", dir=output_dir) as stage:
                bundle = Path(stage) / "bundle"
                _directory(bundle, create=True)
                archive = bundle / ARCHIVE
                archive.touch(mode=0o600, exist_ok=False)
                # 1. 密钥核验与 pg_dump 使用同一个只读快照，同一批事实才可发布为成对归档。
                with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS) as db:
                    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
                    identity = database_identity(db)
                    version_row = db.execute(
                        "SELECT MAX(version) FROM public.ocr_schema_migrations"
                    ).fetchone()
                    schema_version = int(version_row[0]) if version_row else 59
                    validate_credentials(db, key)
                    exported = db.execute(
                        "SELECT pg_export_snapshot(),transaction_timestamp()"
                    ).fetchone()
                    if not exported:
                        raise RuntimeError("无法取得 PostgreSQL 归档快照")
                    snapshot, timestamp = exported
                    run_tool("pg_dump", ["--format=custom", "--schema=public", "--no-owner",
                             "--no-privileges", "--lock-wait-timeout=5s", f"--file={archive}",
                             f"--snapshot={snapshot}"], bin_dir=bin_dir, connection=db, dsn=dsn)
                # 2. 完整解压到空输出校验数据流，秘密配置和摘要随目录原子发布。
                run_tool("pg_restore", ["--file=-", str(archive)], bin_dir=bin_dir)
                _sync(archive)
                _write_json(bundle / PRIVATE, {"OCR_APP_MASTER_KEY": key})
                _write_json(bundle / MANIFEST, {"version": schema_version,
                    "snapshot_at": timestamp.astimezone(UTC).isoformat(),
                    "digests": {name: _checksum(bundle / name) for name in (ARCHIVE, PRIVATE)}})
                _sync(bundle)
                stamp = timestamp.astimezone(UTC).strftime("%Y%m%dT%H%M%S%fZ")
                name = f"pg-{identity}-{stamp}-{uuid4().hex[:8]}"
                destination = output_dir / name
                bundle.rename(destination)
                _sync(output_dir)
            # 3. 新归档完成后才轮转当前数据库的已验证归档。
            _prune(output_dir, identity, retain_days)
        except (psycopg.Error, InvalidToken, OSError, ValueError, RuntimeError) as error:
            _record_attempt(data_dir, identity, "failed")
            raise RuntimeError(f"PostgreSQL 备份失败（{type(error).__name__}）") from None
        _record_attempt(data_dir, identity, "complete")
        return destination


def restore_backup(bundle: Path, dsn: str, *, bin_dir: Path | None = None) -> None:
    """验证配对摘要并以单事务恢复到预先创建的空库，核对版本和加密主密钥。"""

    if not dsn:
        raise ValueError("必须显式配置 PostgreSQL 恢复目标")
    if not bundle.is_dir():
        raise FileNotFoundError("PostgreSQL 归档目录不存在")
    try:
        _, key = _inspect(bundle)
        with psycopg.connect(dsn, connect_timeout=5, options=PG_OPTIONS, autocommit=True) as target:
            occupied = target.execute("""SELECT EXISTS (SELECT 1 FROM pg_class
                WHERE relnamespace='public'::regnamespace) OR EXISTS (SELECT 1 FROM pg_proc
                WHERE pronamespace='public'::regnamespace)""").fetchone()
            if occupied is None or occupied[0]:
                raise RuntimeError("PostgreSQL 恢复目标的 public schema 必须为空")
            # 目标库已经有空 public schema。只恢复该 schema 内的对象和数据。
            run_tool("pg_restore", ["--single-transaction", "--exit-on-error", "--schema=public",
                     "--no-owner", "--no-privileges", str(bundle / ARCHIVE)], bin_dir=bin_dir,
                     connection=target, dsn=dsn)
            database_identity(target)
            validate_credentials(target, key)
    except (psycopg.Error, InvalidToken, OSError, ValueError) as error:
        raise RuntimeError(f"PostgreSQL 恢复校验失败（{type(error).__name__}）") from None
