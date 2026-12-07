"""隔离演示专用的本地 JSON 状态存储；不依赖 SQLite 或业务 PostgreSQL。"""

from __future__ import annotations

import json
import os
import tempfile
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from ocr_manager.review_prototype.input import ReviewInput
from ocr_manager.review_prototype.result import Engine, HunkCoverage, ReviewResult

OCR_FIXTURE_CONFIGURATION = "synthetic-ocr-v1"


@dataclass(frozen=True)
class Comparison:
    """两个确定的尝试编号及上一版比较；后续重跑不改写这组引用。"""

    id: int
    input_key: str
    previous_id: int | None
    ocr_id: int
    agent_id: int


@dataclass(frozen=True)
class PrototypeStore:
    """仅由隔离演示创建的原子 JSON 状态文件，不触碰平台迁移或生产库。"""

    path: Path

    @classmethod
    def create(cls, path: Path) -> PrototypeStore:
        """以独占创建保证不会在已有文件上初始化原型状态。"""
        with path.open("xb") as handle:
            handle.write(
                json.dumps({"inputs": {}, "attempts": [], "comparisons": []}, ensure_ascii=False)
                .encode("utf-8")
            )
        return cls(path)

    def _read(self) -> dict[str, Any]:
        return dict(json.loads(self.path.read_text(encoding="utf-8")))

    def _write(self, state: dict[str, Any]) -> None:
        descriptor, temp_name = tempfile.mkstemp(prefix=".prototype-", dir=self.path.parent)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                json.dump(state, handle, ensure_ascii=False)
            Path(temp_name).replace(self.path)
        finally:
            Path(temp_name).unlink(missing_ok=True)

    def _attempt(
        self, state: dict[str, Any], input_key: str, engine: Engine, configuration: str
    ) -> int:
        attempts: list[dict[str, Any]] = state["attempts"]
        identifier = len(attempts) + 1
        attempts.append(
            {
                "id": identifier,
                "input_key": input_key,
                "engine": engine,
                "configuration": configuration,
                "status": "queued",
                "result": None,
            }
        )
        return identifier

    def enqueue(
        self,
        snapshot: ReviewInput,
        *,
        request_key: str,
        configuration: str,
        previous: Comparison | None = None,
    ) -> Comparison:
        """原子分配两路尝试及比较；重跑复用已存的 OCR 结果，不重写旧比较。"""
        if not request_key or not configuration:
            raise ValueError("请求键和 Agent 配置不能为空")
        input_key = snapshot.key
        previous_id = previous.id if previous else None
        state = self._read()
        by_id = {int(item["id"]): item for item in state["attempts"]}
        for item in state["comparisons"]:
            if item["request_key"] == request_key:
                agent = by_id[int(item["agent_id"])]
                if (input_key, previous_id, configuration) != (
                    item["input_key"],
                    item["previous_id"],
                    agent["configuration"],
                ):
                    raise ValueError("请求键已绑定另一组输入、比较版本或配置")
                return Comparison(
                    int(item["id"]),
                    input_key,
                    previous_id,
                    int(item["ocr_id"]),
                    int(item["agent_id"]),
                )
        state["inputs"].setdefault(input_key, snapshot.encode())
        if previous_id is None:
            ocr_id = self._attempt(state, input_key, "ocr_fixture", OCR_FIXTURE_CONFIGURATION)
        else:
            prev = next(
                (item for item in state["comparisons"] if int(item["id"]) == previous_id),
                None,
            )
            if (
                prev is None
                or prev["input_key"] != input_key
                or by_id[int(prev["ocr_id"])]["result"] is None
                or by_id[int(prev["agent_id"])]["result"] is None
            ):
                raise ValueError("单侧重跑要求相同输入且上一版两路已结束")
            ocr_id = int(prev["ocr_id"])
        agent_id = self._attempt(state, input_key, "agent_fixture", configuration)
        comparison_id = len(state["comparisons"]) + 1
        state["comparisons"].append(
            {
                "id": comparison_id,
                "request_key": request_key,
                "input_key": input_key,
                "previous_id": previous_id,
                "ocr_id": ocr_id,
                "agent_id": agent_id,
            }
        )
        self._write(state)
        return Comparison(comparison_id, input_key, previous_id, ocr_id, agent_id)

    def execute(
        self,
        attempt_id: int,
        snapshot: ReviewInput,
        engine: Engine,
        run: Callable[[], ReviewResult],
        *,
        configuration: str,
    ) -> ReviewResult | None:
        """只领取一次；无法领取返回空值，程序异常落失败并向调用者报告。"""
        state = self._read()
        target = next((item for item in state["attempts"] if int(item["id"]) == attempt_id), None)
        if (
            target is None
            or target["input_key"] != snapshot.key
            or target["engine"] != engine
            or target["configuration"] != configuration
            or target["status"] != "queued"
        ):
            return None
        target["status"] = "running"
        self._write(state)
        try:
            result = run()
        except Exception:
            failure = ReviewResult(
                "failed",
                "execution_error",
                tuple(HunkCoverage(h.hunk_id, len(h.lines)) for h in snapshot.hunks),
            )
            self._finish(attempt_id, failure)
            raise
        self._finish(attempt_id, result)
        return result

    def _finish(self, attempt_id: int, result: ReviewResult) -> None:
        state = self._read()
        target = next((item for item in state["attempts"] if int(item["id"]) == attempt_id), None)
        if target is None or target["status"] != "running":
            raise RuntimeError("尝试已不在运行中")
        target["status"] = result.status
        target["result"] = asdict(result)
        self._write(state)

    def report(self, comparison_id: int) -> dict[str, object]:
        """读取指定版本，报告身份、配置、独立状态与结果，支持重新打开状态文件。"""
        state = self._read()
        version = next(
            (item for item in state["comparisons"] if int(item["id"]) == comparison_id), None
        )
        if version is None:
            raise LookupError("比较版本不存在")
        snapshot = json.loads(state["inputs"][version["input_key"]])
        snapshot["hunks"] = [
            {"hunk_id": h["hunk_id"], "path": h["path"], "lines": len(h["lines"])}
            for h in snapshot["hunks"]
        ]
        selected = {int(version["ocr_id"]), int(version["agent_id"])}
        attempts = sorted(
            (dict(item) for item in state["attempts"] if int(item["id"]) in selected),
            key=lambda item: int(item["id"]),
        )
        return {"comparison": dict(version), "input": snapshot, "attempts": attempts}
