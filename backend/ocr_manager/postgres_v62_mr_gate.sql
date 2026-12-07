-- PostgreSQL v62：MR 强绑定合并门禁配置、状态同步与管理员放行，以及行内评论最低级别过滤。
-- 严格建立在 v61 之上，不修改现有 v59 业务触发器。

-- 1. 扩展 GitLab 行内评论配置：支持按最低严重度过滤（默认 medium，仅高/中/严重问题发至代码行）。
ALTER TABLE public.gitlab_publication_settings
    ADD COLUMN minimum_severity text NOT NULL DEFAULT 'medium'
        CHECK (minimum_severity IN ('critical', 'high', 'medium', 'low'));

-- 2. 项目级 MR 合并门禁配置：默认关闭，按项目独立灰度，支持自定义阻断严重度集合与汇总评论。
CREATE TABLE public.gitlab_gate_settings (
    repository_id bigint PRIMARY KEY REFERENCES public.repositories(id) ON DELETE CASCADE,
    enabled bigint NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    block_severities text NOT NULL DEFAULT '["critical","high","medium"]',
    summary_comment_enabled bigint NOT NULL DEFAULT 1 CHECK (summary_comment_enabled IN (0, 1)),
    updated_at text NOT NULL DEFAULT public.ocr_datetime('now')
);

-- 3. MR 合并门禁状态与汇总评论同步台账：按 job_id 维持唯一目标态，Revision 单调递增防并发乱序。
CREATE TABLE public.gitlab_gate_states (
    job_id bigint PRIMARY KEY REFERENCES public.review_jobs(id) ON DELETE CASCADE,
    repository_id bigint NOT NULL REFERENCES public.repositories(id) ON DELETE CASCADE,
    mr_iid bigint NOT NULL CHECK (mr_iid > 0),
    head_sha text NOT NULL CHECK (length(head_sha) = 40),
    attempt_number bigint NOT NULL DEFAULT 0 CHECK (attempt_number >= 0),
    decision text NOT NULL DEFAULT 'pending' CHECK (
        decision IN (
            'pending', 'running', 'pass',
            'blocked_findings', 'blocked_partial', 'blocked_failed',
            'overridden', 'superseded'
        )
    ),
    base_decision text NOT NULL DEFAULT 'pending' CHECK (
        base_decision IN (
            'pending', 'running', 'pass',
            'blocked_findings', 'blocked_partial', 'blocked_failed',
            'superseded'
        )
    ),
    block_severities text NOT NULL DEFAULT '["critical","high","medium"]',
    blocking_counts_json text NOT NULL DEFAULT '{}',
    total_findings bigint NOT NULL DEFAULT 0 CHECK (total_findings >= 0),
    desired_state text NOT NULL DEFAULT 'pending' CHECK (
        desired_state IN ('pending', 'running', 'success', 'failed')
    ),
    desired_description text NOT NULL DEFAULT 'AI 代码评审已排队，完成后更新合并门禁',
    desired_revision bigint NOT NULL DEFAULT 1 CHECK (desired_revision >= 1),
    synced_revision bigint NOT NULL DEFAULT 0 CHECK (synced_revision >= 0),
    synced_state text CHECK (
        synced_state IS NULL OR synced_state IN ('pending', 'running', 'success', 'failed')
    ),
    pipeline_id bigint,
    sync_status text NOT NULL DEFAULT 'pending' CHECK (
        sync_status IN ('pending', 'sending', 'synced', 'failed', 'skipped')
    ),
    sync_attempts bigint NOT NULL DEFAULT 0 CHECK (sync_attempts >= 0),
    next_sync_at text NOT NULL DEFAULT public.ocr_datetime('now'),
    sync_error text,
    synced_at text,
    summary_enabled bigint NOT NULL DEFAULT 1 CHECK (summary_enabled IN (0, 1)),
    summary_desired_revision bigint NOT NULL DEFAULT 0 CHECK (summary_desired_revision >= 0),
    summary_synced_revision bigint NOT NULL DEFAULT 0 CHECK (summary_synced_revision >= 0),
    summary_note_id bigint,
    summary_sync_status text NOT NULL DEFAULT 'skipped' CHECK (
        summary_sync_status IN ('pending', 'sending', 'synced', 'failed', 'skipped')
    ),
    summary_attempts bigint NOT NULL DEFAULT 0 CHECK (summary_attempts >= 0),
    summary_next_sync_at text NOT NULL DEFAULT public.ocr_datetime('now'),
    summary_error text,
    summary_synced_at text,
    override_by text,
    override_reason text,
    override_at text,
    created_at text NOT NULL DEFAULT public.ocr_datetime('now'),
    updated_at text NOT NULL DEFAULT public.ocr_datetime('now')
);

CREATE INDEX idx_gitlab_gate_sync_ready
    ON public.gitlab_gate_states (sync_status, next_sync_at, job_id);
CREATE INDEX idx_gitlab_gate_summary_ready
    ON public.gitlab_gate_states (summary_sync_status, summary_next_sync_at, job_id);
CREATE INDEX idx_gitlab_gate_repo_mr
    ON public.gitlab_gate_states (repository_id, mr_iid, job_id DESC);

INSERT INTO public.ocr_schema_migrations(version) VALUES (62);
