-- PostgreSQL v64：增强操作日志元数据（操作者角色、来源 IP、脱敏业务摘要与筛选索引）。
-- 严格建立在 v63 之上，不修改现有 v59 业务触发器。

ALTER TABLE public.audit_log
    ADD COLUMN IF NOT EXISTS actor_role text NOT NULL DEFAULT '';
ALTER TABLE public.audit_log
    ADD COLUMN IF NOT EXISTS client_ip text NOT NULL DEFAULT '';
ALTER TABLE public.audit_log
    ADD COLUMN IF NOT EXISTS summary text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_audit_actor_recent
    ON public.audit_log (lower(COALESCE(actor_name, '')), id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created_recent
    ON public.audit_log (created_at, id DESC);

INSERT INTO public.ocr_schema_migrations(version) VALUES (64);
