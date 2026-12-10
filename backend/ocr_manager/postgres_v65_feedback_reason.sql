-- PostgreSQL v65：支持记录发现价值反馈理由（如误报原因说明）。
-- 严格建立在 v64 之上，不修改现有 v59 业务触发器。

ALTER TABLE public.review_finding_feedback
    ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT '';
ALTER TABLE public.review_feedback
    ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT '';

INSERT INTO public.ocr_schema_migrations(version) VALUES (65);
