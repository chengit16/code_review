-- PostgreSQL v68：优化反馈支持双目标模式（Code Review 平台本身本地 Git 零配置 + 已接入 GitLab 业务项目联动）。
-- 严格建立在 v67 之上，不修改历史迁移与现有评审表。

ALTER TABLE public.feedback_issues
    ADD COLUMN IF NOT EXISTS target_scope text NOT NULL DEFAULT 'platform'
        CHECK (target_scope IN ('platform', 'repository')),
    ADD COLUMN IF NOT EXISTS repository_id bigint
        REFERENCES public.repositories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS repository_name text;

CREATE INDEX IF NOT EXISTS idx_feedback_issues_target
    ON public.feedback_issues (target_scope, repository_id, id DESC);

ALTER TABLE public.feedback_automation_config
    ADD COLUMN IF NOT EXISTS platform_enabled bigint NOT NULL DEFAULT 1
        CHECK (platform_enabled IN (0, 1)),
    ADD COLUMN IF NOT EXISTS local_repo_path text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS local_base_branch text NOT NULL DEFAULT 'master',
    ADD COLUMN IF NOT EXISTS local_auto_push bigint NOT NULL DEFAULT 0
        CHECK (local_auto_push IN (0, 1)),
    ADD COLUMN IF NOT EXISTS repository_enabled bigint NOT NULL DEFAULT 1
        CHECK (repository_enabled IN (0, 1));

INSERT INTO public.ocr_schema_migrations(version) VALUES (68);
