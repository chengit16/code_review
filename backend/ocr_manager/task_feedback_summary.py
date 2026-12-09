"""批量投影任务当前发现的价值反馈；只读持久化事实，不推断或修改问题处置。"""

from __future__ import annotations

import sqlite3
from typing import Any

from ocr_manager.review_effective import EFFECTIVE
from ocr_manager.review_quality import COUNTS, VALID_FINDING


def attach_feedback_summary(db: sqlite3.Connection, jobs: list[dict[str, Any]]) -> None:
    """按任务主身份批量投影价值反馈（含历史版本任务），缺损正文不能伪装为完成。"""

    for offset in range(0, len(jobs), 500):
        chunk = jobs[offset:offset + 500]
        ids = [job["id"] for job in chunk]
        marks = ",".join("?" for _ in ids)
        # 列表与详情按具体任务读取反馈，保留历史版本（superseded=1）已记录的反馈事实；
        # 首页与质量聚合仍由 review_quality.QUALITY_CTE 维持 superseded=0 口径。
        rows = db.execute(
            f"""WITH effective AS ({EFFECTIVE}), documents AS (
                SELECT j.id AS job_id, j.attempts AS source_attempt,
                    COALESCE(e.document_json, j.result_json) AS document,
                    CASE WHEN e.job_id IS NULL THEN 0 ELSE 1 END AS promoted
                FROM review_jobs j LEFT JOIN effective e ON e.job_id=j.id
                WHERE j.id IN ({marks})
                  AND j.status IN ('complete', 'partial', 'failed', 'skipped')
            ), findings AS (
                SELECT d.*, x.value AS finding,
                    CASE WHEN promoted=1 THEN json_extract(x.value, '$.finding_id')
                        ELSE 'j'||job_id||':a'||source_attempt||':c'||x.key END AS finding_id,
                    CASE WHEN promoted=1 THEN json_type(x.value, '$.finding_id')
                        ELSE 'text' END AS finding_id_type,
                    CASE WHEN promoted=1 THEN json_extract(x.value, '$.origin.recovery_id') END
                        AS recovery_id,
                    CASE WHEN promoted=1 THEN json_extract(x.value, '$.origin.comment_index')
                        ELSE CASE WHEN typeof(x.key)='integer' THEN CAST(x.key AS INTEGER) END
                    END AS comment_index
                FROM documents d,
                    json_each(
                        CASE WHEN json_valid(d.document) THEN d.document ELSE '{{}}' END,
                        CASE WHEN promoted=1 THEN '$.findings' ELSE '$.comments' END
                    ) x
                WHERE x.type='object'
            ), current_findings AS (
                SELECT f.job_id, f.finding_id_type,
                    json_extract(f.finding, '$.path') AS path,
                    json_extract(f.finding, '$.content') AS content,
                    json_type(f.finding, '$.path') AS path_type,
                    json_type(f.finding, '$.content') AS content_type,
                    NULLIF(
                        CASE WHEN f.recovery_id IS NULL
                            THEN COALESCE(legacy.verdict, feedback.verdict)
                            ELSE feedback.verdict END,
                        'fixed'
                    ) AS verdict
                FROM findings f
                LEFT JOIN review_finding_feedback feedback ON feedback.finding_id=f.finding_id
                LEFT JOIN review_feedback legacy ON legacy.job_id=f.job_id
                    AND legacy.comment_index=f.comment_index AND f.recovery_id IS NULL
            ), feedback_counts AS (
                SELECT job_id, {COUNTS} FROM current_findings WHERE {VALID_FINDING}
                GROUP BY job_id
            ) SELECT j.id, COALESCE(c.total, 0) AS total,
                COALESCE(c.helpful, 0) AS helpful,
                COALESCE(c.false_positive, 0) AS false_positive,
                COALESCE(c.ignored, 0) AS ignored,
                COALESCE(c.unmarked, 0) AS unmarked,
                CASE WHEN json_valid(d.document) AND
                    json_type(CASE WHEN json_valid(d.document)
                        THEN d.document ELSE '{{}}' END, CASE WHEN d.promoted=1 THEN '$.findings'
                        ELSE '$.comments' END)='array' AND
                    json_array_length(CASE WHEN json_valid(d.document)
                        THEN d.document ELSE '{{}}' END, CASE WHEN d.promoted=1 THEN '$.findings'
                        ELSE '$.comments' END)=COALESCE(c.total, 0)
                    THEN 1 ELSE 0 END AS available
                FROM review_jobs j LEFT JOIN documents d ON d.job_id=j.id
                LEFT JOIN feedback_counts c ON c.job_id=j.id WHERE j.id IN ({marks})""",
            [*ids, *ids],
        ).fetchall()
        summaries = {row["id"]: dict(row) for row in rows}
        for job in chunk:
            summary = summaries[job["id"]]
            job["feedback_summary"] = {
                "available": bool(summary["available"]),
                "total": summary["total"] if summary["available"] else None,
                **{key: summary[key] for key in (
                    "helpful", "false_positive", "ignored", "unmarked")},
            }
