"""轻量级进程内管理 API 响应耗时采集与慢路由汇总，不引入额外数据库写入。"""

from __future__ import annotations

import math
import threading
import time
from collections import defaultdict, deque
from typing import Any

_MAX_SAMPLES = 4000
_LOCK = threading.Lock()
_SAMPLES: deque[tuple[float, str, float, int]] = deque(maxlen=_MAX_SAMPLES)


def _percentile(values: list[float], ratio: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    index = max(0, min(len(ordered) - 1, math.ceil(len(ordered) * ratio) - 1))
    return round(ordered[index], 1)


def record_api_latency(route: str, duration_ms: float, status_code: int) -> None:
    """记录单次 API 路由响应耗时（毫秒），仅保留路由模板与耗时，不含任何业务载荷。"""

    if not route or duration_ms < 0:
        return
    with _LOCK:
        _SAMPLES.append((time.time(), route, float(duration_ms), int(status_code)))


def reset_api_metrics() -> None:
    """仅用于自动化测试清理进程内采样缓冲。"""

    with _LOCK:
        _SAMPLES.clear()


def summarize_api_latency(
    *, window_seconds: int = 86400, slow_threshold_ms: float = 500.0, top_n: int = 5
) -> dict[str, Any]:
    """按窗口统计 API 整体 P50/P95 与最慢路由排行。"""

    cutoff = time.time() - max(60, window_seconds)
    with _LOCK:
        recent = [item for item in _SAMPLES if item[0] >= cutoff]

    durations = [item[2] for item in recent]
    slow_count = sum(1 for val in durations if val >= slow_threshold_ms)

    by_route: dict[str, list[float]] = defaultdict(list)
    for _, route, ms, _ in recent:
        by_route[route].append(ms)

    routes: list[dict[str, Any]] = []
    for route, vals in by_route.items():
        p95 = _percentile(vals, 0.95) or 0.0
        routes.append(
            {
                "route": route,
                "count": len(vals),
                "p50_ms": _percentile(vals, 0.50) or 0.0,
                "p95_ms": p95,
                "max_ms": round(max(vals), 1),
                "slow_count": sum(1 for val in vals if val >= slow_threshold_ms),
            }
        )
    routes.sort(key=lambda item: (-item["p95_ms"], -item["slow_count"], -item["count"]))

    return {
        "sample_count": len(durations),
        "p50_ms": _percentile(durations, 0.50),
        "p95_ms": _percentile(durations, 0.95),
        "slow_count": slow_count,
        "slow_threshold_ms": int(slow_threshold_ms),
        "slow_routes": routes[:top_n],
    }
