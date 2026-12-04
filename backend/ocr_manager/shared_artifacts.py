"""管理多 Worker 跨机共享的受控评审工件；仅在数据库代次栅栏通过后发布。"""

from __future__ import annotations

import hashlib
import json
import os
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ocr_manager.postgres_store import PostgresStore

SAFE_STORAGE_KEY = re.compile(
    r"^jobs/[1-9][0-9]*/attempt-[1-9][0-9]*-gen-[1-9][0-9]*/result\.json$"
)


@dataclass(frozen=True)
class StagedArtifact:
    """待数据库事务确认所有权后原子落盘的暂存工件描述。"""

    staged_path: Path
    storage_key: str
    sha256: str
    size_bytes: int


@dataclass(frozen=True)
class SharedArtifactRecord:
    """数据库中已提交的共享工件元数据记录。"""

    job_id: int
    attempt_number: int
    storage_key: str
    sha256: str
    size_bytes: int
    owner_worker_id: str
    generation: int


class SharedArtifactStore:
    """提供跨机可读、按代次不可变定位且校验 SHA-256 的受控工件读写。"""

    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        (self.root / ".staging").mkdir(parents=True, exist_ok=True, mode=0o700)

    def _resolve_key(self, storage_key: str) -> Path:
        """校验相对键格式与目录边界，阻止路径穿越或符号链接逃逸。"""

        if not SAFE_STORAGE_KEY.fullmatch(storage_key):
            raise ValueError("共享工件相对键格式无效")
        candidate = (self.root / storage_key).resolve()
        if not str(candidate).startswith(str(self.root) + os.sep):
            raise ValueError("共享工件路径超出受控根目录")
        if candidate.is_symlink():
            raise ValueError("共享工件不允许指向符号链接")
        return candidate

    def stage_json(
        self,
        job_id: int,
        attempt_number: int,
        generation: int,
        document: dict[str, Any],
    ) -> StagedArtifact:
        """先写入受控暂存区并计算摘要；在数据库栅栏确认前不对其他节点可见。"""

        raw = json.dumps(document, ensure_ascii=False, indent=2).encode("utf-8")
        digest = hashlib.sha256(raw).hexdigest()
        storage_key = f"jobs/{job_id}/attempt-{attempt_number}-gen-{generation}/result.json"
        if not SAFE_STORAGE_KEY.fullmatch(storage_key):
            raise ValueError("共享工件编号或代次必须为正整数")
        staged_path = (
            self.root
            / ".staging"
            / f"{job_id}-{attempt_number}-{generation}-{uuid.uuid4().hex}.tmp"
        )
        fd = os.open(staged_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        return StagedArtifact(
            staged_path=staged_path,
            storage_key=storage_key,
            sha256=digest,
            size_bytes=len(raw),
        )

    def publish_staged(self, staged: StagedArtifact) -> Path:
        """在数据库代次栅栏事务内验证通过后，以原子替换发布至不可变代次路径。"""

        target = self._resolve_key(staged.storage_key)
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.replace(staged.staged_path, target)
        return target

    def discard_staged(self, staged: StagedArtifact | None) -> None:
        """事务回滚或代次失效时清理暂存文件，不残留未确认工件。"""

        if staged is None:
            return
        try:
            staged.staged_path.unlink(missing_ok=True)
        except OSError:
            pass

    def read_verified(self, storage_key: str, expected_sha256: str) -> dict[str, Any]:
        """跨机读取共享工件并强制核验 SHA-256 摘要与 JSON 对象结构。"""

        target = self._resolve_key(storage_key)
        raw = target.read_bytes()
        actual = hashlib.sha256(raw).hexdigest()
        if actual != expected_sha256:
            raise ValueError("共享工件 SHA-256 摘要校验失败")
        parsed = json.loads(raw.decode("utf-8"))
        if not isinstance(parsed, dict):
            raise ValueError("共享工件内容必须为 JSON 对象")
        return parsed

    def read_job_artifact(
        self,
        store: PostgresStore,
        job_id: int,
        attempt_number: int | None = None,
    ) -> tuple[SharedArtifactRecord, dict[str, Any]]:
        """按 PostgreSQL 已提交元数据定位并校验跨机工件，不依赖任何主机本地目录。"""

        with store.raw_connection() as db:
            if attempt_number is None:
                row = db.execute(
                    """
                    SELECT job_id, attempt_number, storage_key, sha256, size_bytes,
                           owner_worker_id, generation
                    FROM shared_artifacts
                    WHERE job_id = %s
                    ORDER BY attempt_number DESC, generation DESC
                    LIMIT 1
                    """,
                    (job_id,),
                ).fetchone()
            else:
                row = db.execute(
                    """
                    SELECT job_id, attempt_number, storage_key, sha256, size_bytes,
                           owner_worker_id, generation
                    FROM shared_artifacts
                    WHERE job_id = %s AND attempt_number = %s
                    LIMIT 1
                    """,
                    (job_id, attempt_number),
                ).fetchone()
        if row is None:
            raise LookupError(f"任务 {job_id} 缺少已提交的共享工件记录")
        record = SharedArtifactRecord(
            job_id=int(row[0]),
            attempt_number=int(row[1]),
            storage_key=str(row[2]),
            sha256=str(row[3]),
            size_bytes=int(row[4]),
            owner_worker_id=str(row[5]),
            generation=int(row[6]),
        )
        return record, self.read_verified(record.storage_key, record.sha256)
