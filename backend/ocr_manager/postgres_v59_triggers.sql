-- PostgreSQL 第 59 版数据基线的业务触发器。历史数据导入并核对后，在单一事务中安装。

CREATE FUNCTION ocr_config_snapshot(document jsonb, keys text[]) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT
SET search_path = pg_catalog, public
AS $$
    SELECT jsonb_object_agg(key, document -> key) FROM unnest(keys) AS fields(key);
$$;

CREATE FUNCTION ocr_capture_config_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
    keys text[] := string_to_array(TG_ARGV[1], ',');
    before_snapshot jsonb;
    after_snapshot jsonb;
BEGIN
    -- 字段白名单与 SQLite 一致，避免时间戳或未纳入快照的字段制造额外版本。
    IF TG_OP <> 'INSERT' THEN
        before_snapshot := ocr_config_snapshot(to_jsonb(OLD), keys);
    END IF;
    IF TG_OP <> 'DELETE' THEN
        after_snapshot := ocr_config_snapshot(to_jsonb(NEW), keys);
    END IF;

    IF TG_OP = 'INSERT' THEN
        INSERT INTO config_revisions(object_type, object_id, action, after_json)
        VALUES (TG_ARGV[0], NEW.id, 'created', after_snapshot::text);
    ELSIF TG_OP = 'DELETE' THEN
        INSERT INTO config_revisions(object_type, object_id, action, before_json)
        VALUES (TG_ARGV[0], OLD.id, 'deleted', before_snapshot::text);
    ELSIF before_snapshot IS DISTINCT FROM after_snapshot THEN
        INSERT INTO config_revisions(object_type, object_id, action, before_json, after_json)
        VALUES (TG_ARGV[0], NEW.id, 'updated', before_snapshot::text, after_snapshot::text);
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER history_model_profiles_insert AFTER INSERT ON model_profiles
FOR EACH ROW EXECUTE FUNCTION ocr_capture_config_revision('model_profile',
    'name,provider,model,base_url,api_key_ciphertext,enabled,price_currency,input_price_per_million,output_price_per_million');
CREATE TRIGGER history_model_profiles_update AFTER UPDATE ON model_profiles
FOR EACH ROW EXECUTE FUNCTION ocr_capture_config_revision('model_profile',
    'name,provider,model,base_url,api_key_ciphertext,enabled,price_currency,input_price_per_million,output_price_per_million');
CREATE TRIGGER history_model_profiles_delete AFTER DELETE ON model_profiles
FOR EACH ROW EXECUTE FUNCTION ocr_capture_config_revision('model_profile',
    'name,provider,model,base_url,api_key_ciphertext,enabled,price_currency,input_price_per_million,output_price_per_million');

CREATE TRIGGER history_notification_targets_insert AFTER INSERT ON notification_targets
FOR EACH ROW EXECUTE FUNCTION ocr_capture_config_revision('notification_target',
    'name,webhook_ciphertext,signing_secret_ciphertext');
CREATE TRIGGER history_notification_targets_update AFTER UPDATE ON notification_targets
FOR EACH ROW EXECUTE FUNCTION ocr_capture_config_revision('notification_target',
    'name,webhook_ciphertext,signing_secret_ciphertext');
CREATE TRIGGER history_notification_targets_delete AFTER DELETE ON notification_targets
FOR EACH ROW EXECUTE FUNCTION ocr_capture_config_revision('notification_target',
    'name,webhook_ciphertext,signing_secret_ciphertext');

CREATE TRIGGER history_repositories_insert AFTER INSERT ON repositories
FOR EACH ROW EXECUTE FUNCTION ocr_capture_config_revision('repository',
    'name,gitlab_url,project_id,remote_url,path_with_namespace,target_branch,auth_kind,webhook_secret,gitlab_token_ciphertext,feishu_webhook,feishu_target_id,enabled,webhook_id,enable_merge_requests,enable_default_branch_pushes,target_branches');
CREATE TRIGGER history_repositories_update AFTER UPDATE ON repositories
FOR EACH ROW EXECUTE FUNCTION ocr_capture_config_revision('repository',
    'name,gitlab_url,project_id,remote_url,path_with_namespace,target_branch,auth_kind,webhook_secret,gitlab_token_ciphertext,feishu_webhook,feishu_target_id,enabled,webhook_id,enable_merge_requests,enable_default_branch_pushes,target_branches');
CREATE TRIGGER history_repositories_delete AFTER DELETE ON repositories
FOR EACH ROW EXECUTE FUNCTION ocr_capture_config_revision('repository',
    'name,gitlab_url,project_id,remote_url,path_with_namespace,target_branch,auth_kind,webhook_secret,gitlab_token_ciphertext,feishu_webhook,feishu_target_id,enabled,webhook_id,enable_merge_requests,enable_default_branch_pushes,target_branches');

CREATE FUNCTION ocr_preserve_premerge_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    -- 已删除版本仍参与去重。冲突范围限定为原有的版本身份。
    INSERT INTO deleted_premerge_versions(repository_id, mr_iid, head_sha, context_hint, target_branch)
    VALUES (OLD.repository_id, OLD.mr_iid, OLD.commit_sha, COALESCE(OLD.context_hint, ''), OLD.target_branch)
    ON CONFLICT (repository_id, mr_iid, head_sha, context_hint, target_branch) DO NOTHING;
    RETURN OLD;
END;
$$;

CREATE TRIGGER preserve_deleted_premerge BEFORE DELETE ON review_jobs
FOR EACH ROW WHEN (OLD.source = 'premerge') EXECUTE FUNCTION ocr_preserve_premerge_version();

CREATE FUNCTION ocr_capture_attempt_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    UPDATE review_attempts AS attempt
    SET scope_json = job.scope_json, reason_code = job.reason_code,
        scheduled_at = job.attempt_ready_at,
        retry_ready_at = CASE WHEN job.status = 'queued' THEN job.next_run_at END
    FROM review_jobs AS job
    WHERE attempt.id = NEW.id AND job.id = NEW.job_id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER review_attempt_evidence AFTER INSERT ON review_attempts
FOR EACH ROW EXECUTE FUNCTION ocr_capture_attempt_evidence();

-- 结论投影只随原范围内的来源失效。UPDATE OF 保护证据补写等无关更新。
CREATE FUNCTION ocr_invalidate_aggregate_conclusion() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    DELETE FROM review_effective_conclusions
    WHERE job_id = OLD.job_id AND source_attempt = OLD.source_attempt;
    RETURN NULL;
END;
$$;

CREATE TRIGGER review_effective_aggregate_changed AFTER UPDATE ON review_recovery_aggregates
FOR EACH ROW EXECUTE FUNCTION ocr_invalidate_aggregate_conclusion();
CREATE TRIGGER review_effective_aggregate_removed AFTER DELETE ON review_recovery_aggregates
FOR EACH ROW EXECUTE FUNCTION ocr_invalidate_aggregate_conclusion();

CREATE FUNCTION ocr_invalidate_attempt_conclusion() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        DELETE FROM review_effective_conclusions
        WHERE (job_id = OLD.job_id AND source_attempt = OLD.attempt_number)
           OR (job_id = NEW.job_id AND source_attempt = NEW.attempt_number);
    ELSE
        DELETE FROM review_effective_conclusions
        WHERE job_id = OLD.job_id AND source_attempt = OLD.attempt_number;
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER review_effective_attempt_changed
AFTER UPDATE OF result_json, status, config_snapshot, attempt_number, job_id ON review_attempts
FOR EACH ROW EXECUTE FUNCTION ocr_invalidate_attempt_conclusion();
CREATE TRIGGER review_effective_attempt_removed AFTER DELETE ON review_attempts
FOR EACH ROW EXECUTE FUNCTION ocr_invalidate_attempt_conclusion();

CREATE FUNCTION ocr_invalidate_batch_conclusion() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    DELETE FROM review_effective_conclusions
    WHERE job_id = OLD.job_id AND source_attempt = OLD.source_attempt AND recovery_id >= OLD.id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER review_effective_batch_changed
AFTER UPDATE OF result_json, status, source_attempt, job_id, source_result_json, source_digest,
    approved_json, config_snapshot ON review_recoveries
FOR EACH ROW EXECUTE FUNCTION ocr_invalidate_batch_conclusion();
CREATE TRIGGER review_effective_batch_removed AFTER DELETE ON review_recoveries
FOR EACH ROW EXECUTE FUNCTION ocr_invalidate_batch_conclusion();

CREATE FUNCTION ocr_invalidate_job_conclusion() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    DELETE FROM review_effective_conclusions WHERE job_id = NEW.id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER review_effective_job_changed
AFTER UPDATE OF result_json, config_snapshot, config_hash, commit_sha, base_sha, rule_digest ON review_jobs
FOR EACH ROW EXECUTE FUNCTION ocr_invalidate_job_conclusion();

CREATE FUNCTION ocr_finish_review_stages() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    -- 数据基线仍用秒级 UTC 文本，延续 SQLite 的状态时间口径。
    UPDATE review_stage_timings
    SET finished_at = to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
    WHERE job_id = NEW.id AND finished_at IS NULL;
    RETURN NULL;
END;
$$;

CREATE TRIGGER review_stage_finished AFTER UPDATE OF status ON review_jobs
FOR EACH ROW WHEN (NEW.status <> 'running') EXECUTE FUNCTION ocr_finish_review_stages();

CREATE FUNCTION ocr_project_unified_premerge() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    UPDATE premerge_reviews
    SET status = CASE WHEN NEW.superseded = 1 THEN 'superseded' ELSE NEW.status END,
        attempts = NEW.attempts, base_sha = NEW.base_sha, result_path = NEW.result_path,
        result_json = NEW.result_json, error = NEW.error, changed_files = NEW.changed_files,
        scope_json = NEW.scope_json, context_json = NEW.context_json, finished_at = NEW.finished_at,
        next_run_at = NEW.next_run_at
    WHERE id = NEW.legacy_premerge_id;
    RETURN NULL;
END;
$$;

CREATE TRIGGER unified_premerge_projection AFTER UPDATE ON review_jobs
FOR EACH ROW WHEN (NEW.legacy_premerge_id IS NOT NULL) EXECUTE FUNCTION ocr_project_unified_premerge();
