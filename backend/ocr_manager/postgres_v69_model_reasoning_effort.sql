-- PostgreSQL v69：模型档案支持可选的推理强度（reasoning_effort），并纳入配置修订历史触发器。
-- 严格建立在 v68 之上，不修改历史迁移与现有评审表。

ALTER TABLE public.model_profiles
    ADD COLUMN IF NOT EXISTS reasoning_effort text NOT NULL DEFAULT ''
        CHECK (reasoning_effort IN ('', 'low', 'medium', 'high', 'max'));

DROP TRIGGER IF EXISTS history_model_profiles_insert ON public.model_profiles;
DROP TRIGGER IF EXISTS history_model_profiles_update ON public.model_profiles;
DROP TRIGGER IF EXISTS history_model_profiles_delete ON public.model_profiles;

CREATE TRIGGER history_model_profiles_insert AFTER INSERT ON public.model_profiles
FOR EACH ROW EXECUTE FUNCTION public.ocr_capture_config_revision('model_profile',
    'name,provider,model,base_url,api_key_ciphertext,enabled,price_currency,input_price_per_million,output_price_per_million,reasoning_effort');

CREATE TRIGGER history_model_profiles_update AFTER UPDATE ON public.model_profiles
FOR EACH ROW EXECUTE FUNCTION public.ocr_capture_config_revision('model_profile',
    'name,provider,model,base_url,api_key_ciphertext,enabled,price_currency,input_price_per_million,output_price_per_million,reasoning_effort');

CREATE TRIGGER history_model_profiles_delete AFTER DELETE ON public.model_profiles
FOR EACH ROW EXECUTE FUNCTION public.ocr_capture_config_revision('model_profile',
    'name,provider,model,base_url,api_key_ciphertext,enabled,price_currency,input_price_per_million,output_price_per_million,reasoning_effort');

INSERT INTO public.ocr_schema_migrations(version) VALUES (69);
