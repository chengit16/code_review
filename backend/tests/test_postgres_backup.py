"""验证 PostgreSQL 备份健康与工具凭据边界，不依赖真实远程服务。"""

from __future__ import annotations

import hashlib
import json
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import Mock

import pytest
from ocr_manager.monitoring import backup_conditions
from ocr_manager.postgres_backup import (
    ARCHIVE,
    ATTEMPT_FILE,
    BACKUP_ALERT,
    BACKUP_FAILURE_ALERT,
    MANIFEST,
    PRIVATE,
    backup_health,
    restore_backup,
)
from ocr_manager.postgres_backup_tools import run_tool
from ocr_manager.storage import SCHEMA_VERSION


def _write(path: Path, content: bytes | dict[str, Any]) -> None:
    path.write_bytes(content if isinstance(content, bytes) else json.dumps(content).encode())
    path.chmod(0o600)


def _bundle(root: Path, identity: str, timestamp: datetime) -> Path:
    bundle = root / f"pg-{identity}-20261204T030000Z-synthetic"
    bundle.mkdir(parents=True, mode=0o700)
    _write(bundle / ARCHIVE, b"synthetic dump")
    _write(bundle / PRIVATE, {"OCR_APP_MASTER_KEY": "synthetic"})
    digests = {name: hashlib.sha256((bundle / name).read_bytes()).hexdigest()
               for name in (ARCHIVE, PRIVATE)}
    _write(bundle / MANIFEST, {"version": SCHEMA_VERSION, "snapshot_at": timestamp.isoformat(),
                               "digests": digests})
    return bundle


def test_backup_distinguishes_missing_damaged_expired_and_failed_attempt(tmp_path: Path) -> None:
    """只识别本库的成对归档，完整性、时效和执行失败分别判定。"""

    now = datetime.now(UTC)
    _bundle(tmp_path, "other", now)
    _write(tmp_path / "app-old.db", b"old sqlite backup")
    missing = backup_health(tmp_path, tmp_path, "current")
    assert backup_conditions(dict(missing))[BACKUP_ALERT]
    latest = _bundle(tmp_path, "current", now - timedelta(hours=49))
    expired = backup_health(tmp_path, tmp_path, "current")
    assert expired["healthy"] and backup_conditions(dict(expired))[BACKUP_ALERT]
    manifest = json.loads((latest / MANIFEST).read_text())
    _write(latest / MANIFEST, manifest | {"snapshot_at": now.isoformat()})
    healthy = backup_health(tmp_path, tmp_path, "current")
    assert not any(backup_conditions(dict(healthy)).values())

    _write(tmp_path / ATTEMPT_FILE, {"state": "failed", "identity": "current"})
    failed = backup_health(tmp_path, tmp_path, "current")
    assert backup_conditions(dict(failed)) == {BACKUP_ALERT: False, BACKUP_FAILURE_ALERT: True}
    _write(tmp_path / ATTEMPT_FILE, {"state": "complete", "identity": "current"})
    _write(latest / ARCHIVE, b"corrupt content")
    damaged = backup_health(tmp_path, tmp_path, "current")
    assert backup_conditions(dict(damaged)) == {BACKUP_ALERT: True, BACKUP_FAILURE_ALERT: False}


def test_restore_rejects_wrong_pair_before_connecting(tmp_path: Path,
                                                     monkeypatch: pytest.MonkeyPatch) -> None:
    """配对密钥摘要变化时，在建立恢复连接之前拒绝。"""

    bundle = _bundle(tmp_path, "current", datetime.now(UTC))
    _write(bundle / PRIVATE, {"OCR_APP_MASTER_KEY": "other key"})
    connect = Mock(side_effect=AssertionError("不应连接目标"))
    monkeypatch.setattr("ocr_manager.postgres_backup.psycopg.connect", connect)
    with pytest.raises(RuntimeError, match="恢复校验失败"):
        restore_backup(bundle, "dbname=synthetic")
    connect.assert_not_called()


def test_tools_keep_credentials_out_of_arguments_and_output(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """工具跟随已认证的主机，凭据只在临时私有服务文件中使用。"""

    connection = Mock()
    connection.info.get_parameters.return_value = {"host": "other,selected", "dbname": "fixture"}
    connection.info.host = "selected"
    connection.info.hostaddr = "127.0.0.1"
    connection.info.port = 55481
    connection.info.password = "synthetic-password"
    files: list[Path] = []

    def run(arguments: list[str], *, env: dict[str, str], **options: Any) -> None:
        assert not any("synthetic-password" in value for value in arguments)
        assert arguments[-2:] == ["--dbname=service=ocr_backup", "--no-password"]
        assert options["stdout"] == options["stderr"] == subprocess.DEVNULL
        private = Path(env["PGSERVICEFILE"])
        assert private.stat().st_mode & 0o777 == 0o600
        assert {"host=selected", "port=55481", "password=synthetic-password"} <= set(
            private.read_text().splitlines())
        files.append(private)

    monkeypatch.setattr("ocr_manager.postgres_backup_tools.subprocess.run", run)
    run_tool("pg_dump", ["--format=custom"], bin_dir=tmp_path, connection=connection)
    assert len(files) == 1 and not files[0].exists()
