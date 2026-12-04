"""以私有 libpq 服务文件运行 PostgreSQL 归档工具，隔离凭据与命令输出。"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.sql import SQL, Identifier

from ocr_manager.secrets import SecretBox


def run_tool(
    tool: str, arguments: list[str], *, bin_dir: Path | None = None,
    connection: psycopg.Connection[Any] | None = None, dsn: str = "",
) -> None:
    """执行固定参数的 pg_dump 或 pg_restore，失败时仅传播操作类别。"""

    executable = str(bin_dir / tool) if bin_dir else shutil.which(tool)
    if not executable:
        raise RuntimeError(f"找不到 PostgreSQL 工具 {tool}")
    command = [executable, *arguments]
    env = os.environ.copy()
    try:
        with TemporaryDirectory(prefix="ocr-pg-service-") as temporary:
            if connection is not None:
                # 使用已选中的连接目标；多主机 DSN 不能让工具重新选择另一台服务器。
                params = connection.info.get_parameters()
                supplied = conninfo_to_dict(dsn)
                for key in ("passfile", "sslpassword"):
                    if value := supplied.get(key):
                        params[key] = str(value)
                params.pop("service", None)
                params.update(host=connection.info.host, port=str(connection.info.port))
                if connection.info.hostaddr:
                    params["hostaddr"] = connection.info.hostaddr
                else:
                    params.pop("hostaddr", None)
                if connection.info.password:
                    params["password"] = connection.info.password
                if any("\n" in value or "\r" in value for value in params.values()):
                    raise RuntimeError("PostgreSQL 连接参数含服务文件不支持的换行")
                private = Path(temporary) / "pg_service.conf"
                with open(private, "x", encoding="utf-8", opener=_private_file) as service:
                    service.write("[ocr_backup]\n")
                    for key, value in params.items():
                        service.write(f"{key}={value}\n")
                env["PGSERVICEFILE"] = str(private)
                command.extend(("--dbname=service=ocr_backup", "--no-password"))
            subprocess.run(command, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, timeout=900, check=True)
    except (OSError, subprocess.SubprocessError):
        raise RuntimeError(f"PostgreSQL {tool} 执行失败") from None


def _private_file(path: str, flags: int) -> int:
    return os.open(path, flags, 0o600)


def validate_credentials(db: psycopg.Connection[Any], key: str) -> None:
    """校验归档的加密主密钥与当前快照配对，仅在内存读取密文和解密结果。"""

    box = SecretBox(key)
    columns = db.execute("""SELECT table_name,column_name FROM information_schema.columns
        WHERE table_schema='public' AND (right(column_name,11)='_ciphertext'
        OR (table_name='repositories' AND column_name IN ('webhook_secret','feishu_webhook')))""")
    for table, column in columns:
        query = SQL("SELECT {field} FROM public.{table} WHERE {field} IS NOT NULL AND {field}<>''")
        for value, in db.execute(query.format(table=Identifier(table), field=Identifier(column))):
            box.decrypt(value)
