"""验证统一备份入口仅操作 PostgreSQL，不再回退到本地 SQLite。"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import pytest
from ocr_manager.backup import main


def test_backup_requires_postgres_dsn(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """未配置 OCR_APP_POSTGRES_DSN 时明确报错，绝不回退创建本地 SQLite 快照。"""

    config = tmp_path / "private.json"
    config.write_text('{"OCR_APP_MASTER_KEY":"synthetic-key"}', encoding="utf-8")
    os.chmod(config, 0o600)
    monkeypatch.delenv("OCR_APP_POSTGRES_DSN", raising=False)
    monkeypatch.setattr(
        "sys.argv",
        [
            "backup",
            "--data-dir",
            str(tmp_path / "data"),
            "--output-dir",
            str(tmp_path / "backups"),
            "--config-file",
            str(config),
        ],
    )
    with pytest.raises(SystemExit) as error:
        main()
    assert error.value.code == 2


def test_backup_dispatches_to_postgres_create_and_restore(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """主入口将归档与恢复全部委托给 PostgreSQL 备份模块。"""

    calls: list[tuple[str, Any]] = []

    def fake_create(
        dsn: str,
        master_key: str,
        data_dir: Path,
        output_dir: Path,
        *,
        bin_dir: Path | None = None,
        retain_days: int = 90,
    ) -> Path:
        calls.append(("create", dsn, master_key, data_dir, output_dir, bin_dir, retain_days))
        return output_dir / "pg-synthetic"

    def fake_restore(bundle: Path, dsn: str, *, bin_dir: Path | None = None) -> None:
        calls.append(("restore", bundle, dsn, bin_dir))

    monkeypatch.setattr("ocr_manager.postgres_backup.create_backup", fake_create)
    monkeypatch.setattr("ocr_manager.postgres_backup.restore_backup", fake_restore)

    config = tmp_path / "private.json"
    config.write_text(
        '{"OCR_APP_MASTER_KEY":"synthetic-key","OCR_APP_POSTGRES_DSN":"dbname=ocr_pg_test_a",'
        '"OCR_APP_POSTGRES_RESTORE_DSN":"dbname=ocr_pg_test_b"}',
        encoding="utf-8",
    )
    os.chmod(config, 0o600)

    monkeypatch.setattr(
        "sys.argv",
        [
            "backup",
            "--data-dir",
            str(tmp_path / "data"),
            "--output-dir",
            str(tmp_path / "backups"),
            "--config-file",
            str(config),
            "--retain-days",
            "30",
        ],
    )
    main()
    assert capsys.readouterr().out.strip().endswith("pg-synthetic")
    assert calls[0][0] == "create" and calls[0][1] == "dbname=ocr_pg_test_a"

    bundle = tmp_path / "backups" / "pg-synthetic"
    monkeypatch.setattr(
        "sys.argv",
        ["backup", "--postgres-restore-from", str(bundle), "--config-file", str(config)],
    )
    main()
    assert "PostgreSQL 归档已恢复并校验" in capsys.readouterr().out
    assert calls[1] == ("restore", bundle, "dbname=ocr_pg_test_b", None)
