"""提供受代次栅栏保护的路线 B 业务写回操作；所有写入均在短事务内与租约推进原子提交。"""

from __future__ import annotations

import hashlib
import json
from typing import Any

import psycopg

from ocr_manager.multi_worker_leases import UTC_NOW_TEXT, MultiWorkerLeaseStore
from ocr_manager.review_failures import attempt_limit
from ocr_manager.review_observability import reason_code
from ocr_manager.review_results import project_review_result
from ocr_manager.shared_artifacts import SharedArtifactStore, StagedArtifact


def _finding_fingerprint(comment: dict[str, Any]) -> str:
    """复用单节点问题指纹规则，确保跨 Worker 接管后同一问题不重复建档。"""

    fields = (
        str(comment.get("path", "")).strip().casefold(),
        str(comment.get("category") or "").strip().casefold(),
        " ".join(str(comment.get("content", "")).split()).casefold(),
    )
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False).encode("utf-8")).hexdigest()


def _capture_findings_pg(
    cur: psycopg.Cursor[dict[str, Any]],
    job: dict[str, Any],
    attempt_number: int,
    comments: list[Any],
) -> None:
    """在已持有的代次栅栏事务内持久化评审问题与出现记录；finding_id 由生成列自动计算。"""

    job_id = int(job["id"])
    repo_id = int(job["repository_id"])
    for index, comment in enumerate(comments):
        if not isinstance(comment, dict):
            continue
        path = str(comment.get("path", "")).strip()
        content = str(comment.get("content", "")).strip()
        if not path or not content:
            continue
        finding_id = f"j{job_id}:a{attempt_number}:c{index}"
        if cur.execute(
            "SELECT 1 FROM review_issue_occurrences WHERE finding_id = %s",
            (finding_id,),
        ).fetchone():
            continue
        fp = _finding_fingerprint(comment)
        existing = cur.execute(
            """
            SELECT CASE WHEN i.status = 'merged' THEN t.id ELSE i.id END AS id
            FROM review_issues i
            LEFT JOIN review_issues t ON t.id = i.merged_into_id
            WHERE i.repository_id = %s AND i.fingerprint = %s
              AND (i.status = 'open' OR (i.status = 'merged' AND t.status = 'open'))
            ORDER BY CASE WHEN i.status = 'open' THEN 0 ELSE 1 END, i.id DESC
            LIMIT 1
            """,
            (repo_id, fp),
        ).fetchone()
        if existing is not None:
            issue_id = int(existing["id"])
            cur.execute(
                f"UPDATE review_issues SET last_seen_at = {UTC_NOW_TEXT} WHERE id = %s",
                (issue_id,),
            )
        else:
            severity = comment.get("severity")
            category = comment.get("category")
            created = cur.execute(
                """
                INSERT INTO review_issues
                    (repository_id, fingerprint, path, content, severity, category)
                VALUES (%s, %s, %s, %s, %s, %s)
                RETURNING id
                """,
                (
                    repo_id,
                    fp,
                    path,
                    content,
                    severity if isinstance(severity, str) else None,
                    category if isinstance(category, str) else None,
                ),
            ).fetchone()
            assert created is not None
            issue_id = int(created["id"])
            cur.execute(
                """
                INSERT INTO review_issue_events (issue_id, new_status, actor, note)
                VALUES (%s, 'open', '系统', '首次检出')
                """,
                (issue_id,),
            )
        # finding_id 为 PostgreSQL GENERATED ALWAYS 列，插入时不显式指定。
        cur.execute(
            """
            INSERT INTO review_issue_occurrences
                (issue_id, job_id, attempt_number, comment_index, mr_iid,
                 commit_sha, path, start_line, content)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT DO NOTHING
            """,
            (
                issue_id,
                job_id,
                attempt_number,
                index,
                job["mr_iid"],
                job["commit_sha"],
                path,
                comment.get("start_line") if isinstance(comment.get("start_line"), int) else None,
                content,
            ),
        )


def finish_event_fenced(
    leases: MultiWorkerLeaseStore,
    event_id: int,
    generation: int,
    commits: list[str] | None,
    snapshots: dict[str, tuple[str, str]],
    error: str | None = None,
    *,
    base_sha: str | None = None,
    range_bases: dict[str, str] | None = None,
    reused_jobs: list[int] | None = None,
    reuse_evidence: dict[str, Any] | None = None,
) -> list[int]:
    """在代次栅栏内写入提交任务并推进事件至终态；过期代次抛出 StaleLeaseError。"""

    created_job_ids: list[int] = []
    with leases.fenced_transaction("event", event_id, generation) as cur:
        for reused_id in reused_jobs or []:
            if not cur.execute("SELECT 1 FROM review_jobs WHERE id = %s", (reused_id,)).fetchone():
                raise ValueError("对应任务已删除，请核实范围")
            cur.execute(
                """
                INSERT INTO review_event_links (event_id, job_id, relation, evidence_json)
                VALUES (%s, %s, 'reused', %s)
                ON CONFLICT DO NOTHING
                """,
                (event_id, reused_id, json.dumps(reuse_evidence or {})),
            )
        event = cur.execute(
            "SELECT * FROM merge_events WHERE id = %s FOR UPDATE", (event_id,)
        ).fetchone()
        if event is not None and commits is not None:
            for ordinal, commit_sha in enumerate(commits):
                snapshot_hash, rule_digest = snapshots[commit_sha]
                alloc = cur.execute(
                    "INSERT INTO job_identity DEFAULT VALUES RETURNING id"
                ).fetchone()
                assert alloc is not None
                inserted = cur.execute(
                    """
                    INSERT INTO review_jobs
                        (id, repository_id, event_id, mr_iid, commit_sha, base_sha, ordinal,
                         config_hash, rule_digest, correlation_id, target_branch,
                         notification_min_severity, source)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                            COALESCE(NULLIF(%s, ''),
                              (SELECT target_branch FROM repositories WHERE id = %s)),
                            COALESCE((SELECT minimum_severity FROM project_policies
                              WHERE repository_id = %s), 'medium'),
                            %s)
                    ON CONFLICT (repository_id, mr_iid, commit_sha, config_hash) DO NOTHING
                    RETURNING id
                    """,
                    (
                        int(alloc["id"]),
                        event["repository_id"],
                        event_id,
                        event["mr_iid"],
                        commit_sha,
                        (range_bases or {}).get(commit_sha, base_sha),
                        ordinal,
                        snapshot_hash,
                        rule_digest,
                        event["correlation_id"],
                        event["target_branch"],
                        event["repository_id"],
                        event["repository_id"],
                        "push" if int(event["mr_iid"]) < 0 else "mr",
                    ),
                ).fetchone()
                if inserted is not None:
                    created_job_ids.append(int(inserted["id"]))
                cur.execute(
                    """
                    INSERT INTO review_event_links (event_id, job_id, relation)
                    SELECT %s, id, 'created' FROM review_jobs
                    WHERE repository_id = %s AND mr_iid = %s
                      AND commit_sha = %s AND config_hash = %s
                    ON CONFLICT DO NOTHING
                    """,
                    (event_id, event["repository_id"], event["mr_iid"], commit_sha, snapshot_hash),
                )
        cur.execute(
            "UPDATE merge_events SET status = %s, error = %s WHERE id = %s",
            ("done" if commits is not None else "needs_attention", error, event_id),
        )
        leases.complete_lease(cur, "event", event_id, generation)
    return created_job_ids


def defer_event_fenced(
    leases: MultiWorkerLeaseStore, event_id: int, generation: int, error: str
) -> None:
    """事件临时故障时在代次栅栏内有限退避重排并释放当前租约。"""

    with leases.fenced_transaction("event", event_id, generation) as cur:
        cur.execute(
            """
            UPDATE merge_events
            SET status = CASE WHEN attempts >= 3 THEN 'needs_attention' ELSE 'queued' END,
                error = %s,
                next_run_at = to_char(
                    (statement_timestamp() + make_interval(secs => attempts * 20))
                    AT TIME ZONE 'UTC',
                    'YYYY-MM-DD HH24:MI:SS'
                )
            WHERE id = %s
            """,
            (error[:500], event_id),
        )
        leases.complete_lease(cur, "event", event_id, generation)


def finish_job_fenced(
    leases: MultiWorkerLeaseStore,
    artifacts: SharedArtifactStore,
    job_id: int,
    generation: int,
    status: str,
    result: dict[str, Any] | None,
    error: str | None,
    *,
    commit_author: str | None = None,
    changed_files: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """在代次栅栏内写入评审结果、共享工件元数据、发现与独立通知，仅校验通过后发布工件。"""

    projection = project_review_result(result) if result is not None else None
    staged: StagedArtifact | None = None
    try:
        with leases.fenced_transaction(
            "review",
            job_id,
            generation,
            audit_action="stale_write_rejected",
            detail="过期 Worker 尝试写回评审结果与共享工件，已被代次栅栏拒绝",
        ) as cur:
            # 1. 锁定任务记录并按取消优先策略确定终态。
            job = cur.execute(
                """
                SELECT id, repository_id, mr_iid, commit_sha, source, superseded,
                       attempts, retry_start_attempts,
                       failure_stage, cancel_requested, config_snapshot, changed_files,
                       started_at, correlation_id
                FROM review_jobs WHERE id = %s FOR UPDATE
                """,
                (job_id,),
            ).fetchone()
            if job is None:
                leases.complete_lease(cur, "review", job_id, generation)
                return {"job_id": job_id, "deleted": True}
            attempt_number = int(job["attempts"])
            if job["cancel_requested"]:
                status, projection, error = "cancelled", None, "用户请求停止评审"
            elif result is not None:
                staged = artifacts.stage_json(job_id, attempt_number, generation, result)

            # 2. 更新任务状态、共享工件索引、飞书投递、问题出现与尝试证据。
            storage_key = staged.storage_key if staged is not None else None
            changed_json = (
                json.dumps(changed_files, ensure_ascii=False)
                if changed_files is not None
                else job["changed_files"]
            )
            proj_json = (
                json.dumps(projection, ensure_ascii=False) if projection is not None else None
            )
            usage = projection.get("usage") if projection else None
            cur.execute(
                f"""
                UPDATE review_jobs
                SET status = %s,
                    reason_code = %s,
                    result_path = %s,
                    result_json = %s,
                    usage_json = %s,
                    error = %s,
                    commit_author = COALESCE(%s, commit_author),
                    changed_files = %s,
                    finished_at = {UTC_NOW_TEXT},
                    failure_stage = CASE WHEN %s IN ('complete', 'skipped')
                        THEN NULL ELSE failure_stage END
                WHERE id = %s
                """,
                (
                    status,
                    reason_code(status, projection, error),
                    storage_key,
                    proj_json,
                    json.dumps(usage) if usage else None,
                    error,
                    commit_author,
                    changed_json,
                    status,
                    job_id,
                ),
            )
            if staged is not None:
                cur.execute(
                    """
                    INSERT INTO shared_artifacts
                        (job_id, attempt_number, storage_key, sha256, size_bytes,
                         owner_worker_id, generation)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (job_id, attempt_number) DO UPDATE SET
                        storage_key = EXCLUDED.storage_key,
                        sha256 = EXCLUDED.sha256,
                        size_bytes = EXCLUDED.size_bytes,
                        owner_worker_id = EXCLUDED.owner_worker_id,
                        generation = EXCLUDED.generation
                    WHERE shared_artifacts.generation < EXCLUDED.generation
                    """,
                    (
                        job_id,
                        attempt_number,
                        staged.storage_key,
                        staged.sha256,
                        staged.size_bytes,
                        leases.worker_id,
                        generation,
                    ),
                )
            if status != "cancelled" and projection and projection.get("comments"):
                cur.execute(
                    """
                    INSERT INTO notification_deliveries (job_id, correlation_id)
                    SELECT id, correlation_id FROM review_jobs WHERE id = %s
                    ON CONFLICT (job_id) DO NOTHING
                    """,
                    (job_id,),
                )
            findings: list[dict[str, Any]] = []
            if status in {"complete", "partial"} and projection:
                comments = projection.get("comments")
                findings = comments if isinstance(comments, list) else []
                _capture_findings_pg(cur, dict(job), attempt_number, findings)
                pub_cfg = cur.execute(
                    "SELECT enabled, minimum_severity FROM gitlab_publication_settings "
                    "WHERE repository_id = %s",
                    (job["repository_id"],),
                ).fetchone()
                if pub_cfg and pub_cfg["enabled"] and int(job["mr_iid"]) > 0:
                    from ocr_manager.gitlab_gate import comment_meets_minimum_severity

                    min_sev = str(pub_cfg["minimum_severity"] or "medium")
                    for index, comment in enumerate(findings):
                        if not isinstance(comment, dict) or not comment_meets_minimum_severity(
                            comment, min_sev
                        ):
                            continue
                        cur.execute(
                            """
                            INSERT INTO gitlab_publications (job_id, attempt_number, comment_index)
                            VALUES (%s, %s, %s)
                            ON CONFLICT DO NOTHING
                            """,
                            (job_id, attempt_number, index),
                        )
            from ocr_manager.gitlab_gate import evaluate_gate_on_finish_pg

            evaluate_gate_on_finish_pg(cur, dict(job), attempt_number, status, findings, error)
            cur.execute(
                """
                INSERT INTO review_attempts
                    (job_id, attempt_number, status, result_path, error, failure_stage,
                     config_snapshot, result_json, changed_files, started_at, correlation_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (job_id, attempt_number) DO NOTHING
                """,
                (
                    job_id,
                    attempt_number,
                    status,
                    storage_key,
                    error,
                    job["failure_stage"] if status in {"failed", "partial"} else None,
                    job["config_snapshot"],
                    proj_json,
                    changed_json,
                    job["started_at"],
                    job["correlation_id"],
                ),
            )
            cur.execute(
                """
                UPDATE agent_reviews AS a
                SET source_attempt_id = o.id
                FROM review_attempts AS o
                WHERE o.job_id = %s AND o.attempt_number = %s
                  AND a.job_id = %s AND a.source_attempt_number = %s
                  AND a.source_attempt_id IS NULL
                """,
                (job_id, attempt_number, job_id, attempt_number),
            )
            leases.complete_lease(cur, "review", job_id, generation)

            # 3. 仅在数据库栅栏事务全部语句成功后再原子落盘共享工件。
            if staged is not None:
                artifacts.publish_staged(staged)
                published_key, published_sha = staged.storage_key, staged.sha256
                staged = None
            else:
                published_key, published_sha = None, None
        return {
            "job_id": job_id,
            "attempt_number": attempt_number,
            "generation": generation,
            "storage_key": published_key,
            "sha256": published_sha,
        }
    except Exception:
        artifacts.discard_staged(staged)
        raise


def publish_artifact_fenced(
    leases: MultiWorkerLeaseStore,
    artifacts: SharedArtifactStore,
    job_id: int,
    attempt_number: int,
    generation: int,
    document: dict[str, Any],
) -> dict[str, Any]:
    """独立校验代次后写入共享工件；供补审或外部校验场景防旧代次覆盖。"""

    staged: StagedArtifact | None = artifacts.stage_json(
        job_id, attempt_number, generation, document
    )
    try:
        with leases.fenced_transaction(
            "review",
            job_id,
            generation,
            audit_action="stale_artifact_rejected",
            detail="过期 Worker 尝试写入共享工件，已被代次栅栏拦截",
        ) as cur:
            assert staged is not None
            cur.execute(
                """
                INSERT INTO shared_artifacts
                    (job_id, attempt_number, storage_key, sha256, size_bytes,
                     owner_worker_id, generation)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (job_id, attempt_number) DO UPDATE SET
                    storage_key = EXCLUDED.storage_key,
                    sha256 = EXCLUDED.sha256,
                    size_bytes = EXCLUDED.size_bytes,
                    owner_worker_id = EXCLUDED.owner_worker_id,
                    generation = EXCLUDED.generation
                WHERE shared_artifacts.generation < EXCLUDED.generation
                """,
                (
                    job_id,
                    attempt_number,
                    staged.storage_key,
                    staged.sha256,
                    staged.size_bytes,
                    leases.worker_id,
                    generation,
                ),
            )
            artifacts.publish_staged(staged)
            info = {"storage_key": staged.storage_key, "sha256": staged.sha256}
            staged = None
            return info
    except Exception:
        artifacts.discard_staged(staged)
        raise


def defer_job_fenced(
    leases: MultiWorkerLeaseStore,
    job_id: int,
    generation: int,
    error: str,
    *,
    delay_seconds: int | None = None,
) -> None:
    """在代次栅栏内执行有限退避重排并记录本次失败尝试证据。"""

    with leases.fenced_transaction("review", job_id, generation) as cur:
        job = cur.execute(
            """
            SELECT attempts, retry_start_attempts, failure_stage, cancel_requested,
                   config_snapshot, changed_files, started_at, correlation_id
            FROM review_jobs WHERE id = %s FOR UPDATE
            """,
            (job_id,),
        ).fetchone()
        if job is not None:
            attempts = int(job["attempts"])
            cycle_attempt = attempts - int(job["retry_start_attempts"])
            final = cycle_attempt >= attempt_limit(job["config_snapshot"])
            cancelled = bool(job["cancel_requested"])
            delay = (
                min(300, cycle_attempt * cycle_attempt * 20)
                if delay_seconds is None
                else max(0, delay_seconds)
            )
            next_status = "cancelled" if cancelled else "failed" if final else "queued"
            cur.execute(
                f"""
                UPDATE review_jobs
                SET status = %s,
                    reason_code = %s,
                    error = %s,
                    next_run_at = to_char(
                        (statement_timestamp() + make_interval(secs => %s)) AT TIME ZONE 'UTC',
                        'YYYY-MM-DD HH24:MI:SS'
                    ),
                    finished_at = CASE WHEN %s THEN {UTC_NOW_TEXT} ELSE NULL END
                WHERE id = %s
                """,
                (
                    next_status,
                    reason_code("cancelled" if cancelled else "failed", None, error),
                    "用户请求停止评审" if cancelled else error[:500],
                    delay,
                    cancelled or final,
                    job_id,
                ),
            )
            cur.execute(
                """
                INSERT INTO review_attempts
                    (job_id, attempt_number, status, error, failure_stage,
                     config_snapshot, changed_files, started_at, correlation_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (job_id, attempt_number) DO NOTHING
                """,
                (
                    job_id,
                    attempts,
                    "cancelled" if cancelled else "failed",
                    "用户请求停止评审" if cancelled else error[:500],
                    job["failure_stage"],
                    job["config_snapshot"],
                    job["changed_files"],
                    job["started_at"],
                    job["correlation_id"],
                ),
            )
            cur.execute(
                """
                UPDATE agent_reviews AS a
                SET source_attempt_id = o.id
                FROM review_attempts AS o
                WHERE o.job_id = %s AND o.attempt_number = %s
                  AND a.job_id = %s AND a.source_attempt_number = %s
                  AND a.source_attempt_id IS NULL
                """,
                (job_id, attempts, job_id, attempts),
            )
        leases.complete_lease(cur, "review", job_id, generation)


def finish_delivery_fenced(
    leases: MultiWorkerLeaseStore,
    delivery_id: int,
    generation: int,
    error: str | None,
    *,
    retryable: bool = True,
) -> None:
    """在代次栅栏内提交初审飞书投递结果；过期执行器无法覆盖已发送记录。"""

    with leases.fenced_transaction(
        "notification",
        delivery_id,
        generation,
        audit_action="stale_write_rejected",
        detail="过期 Worker 尝试写回飞书投递状态，已被代次栅栏拒绝",
    ) as cur:
        if error is None:
            cur.execute(
                f"""
                UPDATE notification_deliveries
                SET status = 'sent', error = NULL, sent_at = {UTC_NOW_TEXT}
                WHERE id = %s
                """,
                (delivery_id,),
            )
        else:
            cur.execute(
                """
                UPDATE notification_deliveries
                SET status = CASE WHEN %s OR attempts >= 5 THEN 'failed' ELSE 'pending' END,
                    error = %s,
                    next_run_at = to_char(
                        (
                            statement_timestamp()
                            + make_interval(secs => LEAST(300, attempts * attempts * 10))
                        )
                        AT TIME ZONE 'UTC',
                        'YYYY-MM-DD HH24:MI:SS'
                    )
                WHERE id = %s
                """,
                (not retryable, error[:500], delivery_id),
            )
        leases.complete_lease(cur, "notification", delivery_id, generation)
