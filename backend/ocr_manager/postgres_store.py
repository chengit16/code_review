"""为现有存储业务提供 PostgreSQL 连接、事务和单协调器所有权。"""

from __future__ import annotations

import os
import sqlite3
import weakref
from collections.abc import Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any, cast, overload

import psycopg
from psycopg.types.json import set_json_loads
from psycopg_pool import ConnectionPool, PoolTimeout

from ocr_manager.postgres_backup import database_identity
from ocr_manager.postgres_schema import (
    PG_OPTIONS,
    ROUTE_B_PG_SCHEMA_VERSION,
    SUPPORTED_PG_SCHEMA_VERSIONS,
    WORKER_LOCK,
    WRITER_LOCK,
)
from ocr_manager.postgres_sql import compile_sql
from ocr_manager.storage import Store

RowTuple = tuple[Any, ...]
Parameters = Sequence[Any] | Mapping[str, Any]


class PostgresRow:
    """兼容共享查询按列名、序号及序列读取结果的方式。"""

    def __init__(self, columns: Sequence[psycopg.Column], values: RowTuple) -> None:
        self._values = values
        self._positions: dict[str, int] = {}
        for index, column in enumerate(columns):
            self._positions.setdefault(column.name, index)

    @overload
    def __getitem__(self, key: int | str) -> Any: ...

    @overload
    def __getitem__(self, key: slice) -> RowTuple: ...

    def __getitem__(self, key: int | str | slice) -> Any:
        return self._values[self._positions[key] if isinstance(key, str) else key]

    def keys(self) -> list[str]:
        """列名保留查询顺序，供字典投影。"""

        return list(self._positions)

    def __iter__(self) -> Iterator[Any]:
        return iter(self._values)


class PostgresCursor:
    """保留更新行数及本次插入返回的 ID。"""

    def __init__(self, cursor: psycopg.Cursor[RowTuple], returns_id: bool = False) -> None:
        self._cursor = cursor
        self.rowcount = cursor.rowcount
        inserted = cursor.fetchone() if returns_id else None
        self.lastrowid = int(inserted[0]) if inserted is not None else None

    def fetchone(self) -> PostgresRow | None:
        """读取下一行。"""

        value = self._cursor.fetchone()
        return PostgresRow(self._cursor.description or (), value) if value is not None else None

    def fetchall(self) -> list[PostgresRow]:
        """读取剩余行。"""

        return list(self)

    def __iter__(self) -> Iterator[PostgresRow]:
        columns = self._cursor.description or ()
        return (PostgresRow(columns, value) for value in self._cursor)


def _parameters(parameters: Parameters) -> Parameters:
    # v59 标记列为整数；纯布尔谓词在方言中使用显式比较。
    if isinstance(parameters, Mapping):
        return {key: int(value) if isinstance(value, bool) else value
                for key, value in parameters.items()}
    return tuple(int(value) if isinstance(value, bool) else value for value in parameters)


@contextmanager
def _database_errors() -> Iterator[None]:
    try:
        yield
    except psycopg.IntegrityError as error:
        raise sqlite3.IntegrityError(f"数据库约束拒绝（{error.sqlstate}）") from None
    except (psycopg.Error, PoolTimeout) as error:
        code = getattr(error, "sqlstate", None) or type(error).__name__
        raise sqlite3.OperationalError(f"PostgreSQL 操作失败（{code}）") from None


class PostgresConnection:
    """一次操作使用一个连接；共享写栅栏保留跨队列和同仓库的串行决策。"""

    def __init__(self, db: psycopg.Connection[RowTuple], owner: int | None) -> None:
        self._db = db
        self._owner = owner
        self._writer = False
        self._trace_callback: Any = None

    def set_trace_callback(self, callback: Any) -> None:
        """兼容查询计数测试，在每次执行语句前回调实际 SQL 文本。"""

        self._trace_callback = callback

    def _lock_writer(self) -> psycopg.Cursor[RowTuple]:
        cursor = self._db.execute("SELECT pg_advisory_xact_lock(%s,%s)", WRITER_LOCK)
        if self._owner is not None:
            current = self._db.execute("""SELECT 1 FROM pg_locks WHERE locktype='advisory'
                AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
                AND classid=%s AND objid=%s AND objsubid=2 AND pid=%s AND granted""",
                (*WORKER_LOCK, self._owner)).fetchone()
            if current is None:
                raise sqlite3.OperationalError("Worker 已失去 PostgreSQL 所有权")
        self._writer = True
        return cursor

    def execute(self, command: str, parameters: Parameters = ()) -> PostgresCursor:
        """绑定驱动参数，在读取下一项之前完成领取事务的写栅栏。"""

        with _database_errors():
            operation = command.strip().upper()
            if operation == "BEGIN IMMEDIATE":
                return PostgresCursor(self._lock_writer())
            if operation == "BEGIN":
                return PostgresCursor(self._db.execute(
                    "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"))
            statement, writes, returns_id = compile_sql(command, bool(parameters))
            if self._trace_callback is not None:
                self._trace_callback(statement)
            if writes and not self._writer:
                self._lock_writer()
            cursor = self._db.execute(statement, _parameters(parameters) if parameters else None)
            return PostgresCursor(cursor, returns_id)

    def executemany(self, command: str, parameters: Iterable[Parameters]) -> None:
        """将一组参数写入同一业务事务。"""

        statement, writes, _ = compile_sql(command, True, allow_returning=False)
        with _database_errors():
            if writes and not self._writer:
                self._lock_writer()
            self._db.cursor().executemany(statement, (_parameters(item) for item in parameters))


def _configure_connection(db: psycopg.Connection[RowTuple]) -> None:
    # SELECT 投影的 JSON 遵循原接口的文本契约，列内计算仍使用 PostgreSQL JSON 类型。
    set_json_loads(lambda value: value if isinstance(value, str) else bytes(value).decode(), db)
    # 等到前一个写事务释放栅栏之后，选择任务的语句必须看到前一事务的提交。
    with db.transaction():
        db.execute("SET SESSION CHARACTERISTICS AS TRANSACTION ISOLATION LEVEL READ COMMITTED")


_ACTIVE_STORES: weakref.WeakSet[PostgresStore] = weakref.WeakSet()


def close_active_stores() -> None:
    """释放当前进程中尚未显式关闭的 PostgreSQL 连接池，避免测试或退出时泄漏连接。"""

    for instance in list(_ACTIVE_STORES):
        try:
            instance.close()
        except Exception:
            pass


def _pool_max_size() -> int:
    raw = os.environ.get("OCR_APP_PG_POOL_MAX_SIZE", "16").strip()
    try:
        value = int(raw)
    except ValueError:
        return 16
    return max(2, min(64, value))


class PostgresStore(Store):
    """复用领域读写；连接池属于当前进程，恢复由单协调器独占。"""

    def __init__(self, path: Path, dsn: str) -> None:
        super().__init__(path)
        self._dsn = dsn
        self._owner: int | None = None
        self._schema_version: int | None = None
        self._closed = False
        self._pool: ConnectionPool[psycopg.Connection[RowTuple]] = ConnectionPool(
            dsn, kwargs={"options": PG_OPTIONS + " -c statement_timeout=30000",
                         "connect_timeout": 5, "cursor_factory": psycopg.ClientCursor},
            min_size=0, max_size=_pool_max_size(), timeout=5, open=False,
            configure=_configure_connection,
        )
        self._pool.open()
        self._finalizer = weakref.finalize(self, self._pool.close)
        _ACTIVE_STORES.add(self)

    @property
    def dsn(self) -> str:
        """向受控多 Worker 租约仓储暴露当前连接串，不写入日志或监控输出。"""

        return self._dsn

    @property
    def schema_version(self) -> int | None:
        """返回最近一次 migrate 核对到的 PostgreSQL schema 版本。"""

        return self._schema_version

    @contextmanager
    def raw_connection(self) -> Iterator[psycopg.Connection[RowTuple]]:
        """借用原生 Psycopg 连接供方案 B 行锁与 SKIP LOCKED 事务使用，不附加单写栅栏。"""

        with self._pool.connection() as db:
            yield db

    def close(self) -> None:
        """释放本进程的连接池资源。"""

        if not self._closed:
            self._closed = True
            self._finalizer.detach()
            self._pool.close()
        _ACTIVE_STORES.discard(self)

    @property
    def backend(self) -> str:
        """返回归档和运行状态所需的数据库类型。"""

        return "postgresql"

    def backup_identity(self) -> str:
        """通过运行连接计算本库指纹，连接参数和凭据不进入监控响应。"""

        with _database_errors(), self._pool.connection() as db:
            return database_identity(db)

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        """按共享 SQL 连接契约借用连接；异常回滚且脱敏后再向调用方传播。"""

        with _database_errors():
            with self._pool.connection() as db:
                # 旧调用点的 SQLite 注解只使用 execute 和结果接口；适配器实现该子集。
                yield cast(sqlite3.Connection, PostgresConnection(db, self._owner))

    def migrate(self) -> None:
        """检查独立迁移命令登记的版本；使用运行角色时只读。"""

        try:
            with self.connection() as db:
                version = db.execute("SELECT MAX(version) FROM ocr_schema_migrations").fetchone()
        except sqlite3.Error:
            raise RuntimeError("无法读取 PostgreSQL 库版本，请核对连接和迁移状态") from None
        if version is None or version[0] not in SUPPORTED_PG_SCHEMA_VERSIONS:
            raise RuntimeError("PostgreSQL 库版本与当前程序不匹配")
        self._schema_version = int(version[0])

    def require_multi_worker_schema(self) -> None:
        """路线 B 多 Worker 启动前必须确认 PostgreSQL 已升级至 v60。"""

        if self._schema_version is None:
            self.migrate()
        if (self._schema_version or 0) < ROUTE_B_PG_SCHEMA_VERSION:
            raise RuntimeError("多 Worker 模式需要 PostgreSQL v60 迁移，请先执行 --upgrade-v60")

    @contextmanager
    def worker_owner(self) -> Iterator[None]:
        """会话栅栏与领取共用写锁顺序，旧会话失联后禁止继续提交 Worker 写入。"""

        with _database_errors(), self._pool.connection() as guard:
            acquired = False
            try:
                with guard.transaction():
                    guard.execute("SELECT pg_advisory_xact_lock(%s,%s)", WRITER_LOCK)
                    row = guard.execute(
                        "SELECT pg_try_advisory_lock(%s,%s)", WORKER_LOCK
                    ).fetchone()
                    acquired = row is not None and bool(row[0])
                    if not acquired:
                        raise RuntimeError("已有 Worker 正在处理此 PostgreSQL 数据库")
                self._owner = guard.info.backend_pid
                yield
            finally:
                if acquired:
                    self._owner = None
                    # 会话退出释放所有权，持锁连接不能重新归还连接池供其他操作使用。
                    guard.close()

    def recover(self) -> None:
        """仅由持有数据库所有权的协调器恢复中断任务。"""

        if self._owner is None:
            raise RuntimeError("恢复任务前必须取得 PostgreSQL Worker 所有权")
        super().recover()
