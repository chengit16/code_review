"""按当前 PostgreSQL 配置运行每日数据库归档与受控恢复入口。"""

from __future__ import annotations

import argparse
import os
from collections.abc import Callable
from pathlib import Path

from ocr_manager.config import read_private_config


def main() -> None:
    """从部署脚本或计划任务调用，不依赖管理服务是否正在运行。"""

    parser = argparse.ArgumentParser(description="备份或恢复 Open Code Review PostgreSQL 数据库")
    parser.add_argument("--data-dir", type=Path)
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--config-file", type=Path)
    parser.add_argument("--retain-days", type=int, default=90)
    parser.add_argument("--postgres-restore-from", type=Path)
    args = parser.parse_args()
    values = _backup_config(args.config_file)
    tools = values("OCR_APP_POSTGRES_BIN_DIR")
    bin_dir = Path(tools) if tools else None
    if args.postgres_restore_from:
        if args.data_dir or args.output_dir:
            parser.error("PostgreSQL 恢复使用独立目标配置")
        from ocr_manager.postgres_backup import restore_backup as restore_postgres

        restore_postgres(
            args.postgres_restore_from,
            values("OCR_APP_POSTGRES_RESTORE_DSN"),
            bin_dir=bin_dir,
        )
        print("PostgreSQL 归档已恢复并校验")
        return
    if args.data_dir is None or args.output_dir is None:
        parser.error("备份时必须指定 --data-dir 与 --output-dir")
    postgres_dsn = values("OCR_APP_POSTGRES_DSN")
    if not postgres_dsn:
        parser.error("必须配置 OCR_APP_POSTGRES_DSN")
    from ocr_manager.postgres_backup import create_backup

    print(
        create_backup(
            postgres_dsn,
            values("OCR_APP_MASTER_KEY"),
            args.data_dir,
            args.output_dir,
            bin_dir=bin_dir,
            retain_days=args.retain_days,
        )
    )


def _backup_config(path: Path | None) -> Callable[[str], str]:
    # 与运行服务使用相同的配置优先级，备份作业无需管理台口令。
    default = os.environ.get("OCR_APP_CONFIG_FILE")
    selected = path or (Path(default) if default else None)
    values = read_private_config(selected) if selected else {}
    return lambda name: os.environ.get(name, values.get(name, "")).strip()


if __name__ == "__main__":
    main()
