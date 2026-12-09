-- PostgreSQL v63：支持 OpenLDAP (ldaps://) 企业登录、普通研发角色 (reviewer) 与门禁反馈角色隔离。
-- 严格建立在 v62 之上，不修改现有 v59 业务触发器。

-- 1. 扩展 management_users：增加 reviewer 角色（默认给 LDAP 首次登录用户）与 auth_source 来源标识。
ALTER TABLE public.management_users
    DROP CONSTRAINT IF EXISTS management_users_role_check;
ALTER TABLE public.management_users
    ADD CONSTRAINT management_users_role_check
        CHECK (role = ANY (ARRAY['admin'::text, 'reviewer'::text, 'reader'::text]));

ALTER TABLE public.management_users
    ADD COLUMN IF NOT EXISTS auth_source text NOT NULL DEFAULT 'local'
        CHECK (auth_source IN ('local', 'ldap'));

-- 2. 企业 OpenLDAP 配置表（单行 id=1）；Bind 密码仅保存 SecretBox 密文。
CREATE TABLE IF NOT EXISTS public.management_ldap_settings (
    id bigint PRIMARY KEY CHECK (id = 1),
    enabled bigint NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    server_url text NOT NULL DEFAULT '',
    base_dn text NOT NULL DEFAULT '',
    bind_dn text NOT NULL DEFAULT '',
    bind_password_ciphertext text NOT NULL DEFAULT '',
    user_attr text NOT NULL DEFAULT 'uid',
    tls_verify bigint NOT NULL DEFAULT 1 CHECK (tls_verify IN (0, 1)),
    ca_cert_path text NOT NULL DEFAULT '',
    default_role text NOT NULL DEFAULT 'reviewer'
        CHECK (default_role IN ('reviewer', 'reader')),
    timeout_seconds bigint NOT NULL DEFAULT 5 CHECK (timeout_seconds BETWEEN 1 AND 30),
    updated_at text NOT NULL DEFAULT public.ocr_datetime('now')
);
INSERT INTO public.management_ldap_settings(id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 3. 发现反馈记录操作者角色：仅 admin 确认的阻断项反馈可触发 MR 合并门禁自动放行。
ALTER TABLE public.review_finding_feedback
    ADD COLUMN IF NOT EXISTS actor_role text NOT NULL DEFAULT 'admin'
        CHECK (actor_role IN ('admin', 'reviewer'));

INSERT INTO public.ocr_schema_migrations(version) VALUES (63);
