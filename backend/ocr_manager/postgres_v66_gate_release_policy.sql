-- PostgreSQL v66：项目级 MR 合并门禁放行策略开关（已采纳是否放行、普通研发反馈是否触发放行）。
-- 严格建立在 v65 之上，不修改现有 v59 业务触发器。

ALTER TABLE public.gitlab_gate_settings
    ADD COLUMN IF NOT EXISTS helpful_release_enabled bigint NOT NULL DEFAULT 0
        CHECK (helpful_release_enabled IN (0, 1)),
    ADD COLUMN IF NOT EXISTS reviewer_release_enabled bigint NOT NULL DEFAULT 1
        CHECK (reviewer_release_enabled IN (0, 1));

INSERT INTO public.ocr_schema_migrations(version) VALUES (66);
