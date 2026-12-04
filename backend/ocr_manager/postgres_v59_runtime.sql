-- SQLite v59 的 JSON 字段仍保留原文。共享查询通过下列函数获得明确类型。

CREATE FUNCTION ocr_json_document(document text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
BEGIN
    RETURN document::jsonb;
EXCEPTION WHEN data_exception THEN
    RETURN NULL;
END;
$$;

CREATE FUNCTION ocr_json_path(document text, path text) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT ocr_json_document(document) #> string_to_array(
        regexp_replace(substr(path, 3), '\[([0-9]+)\]', '.\1', 'g'), '.');
$$;

CREATE FUNCTION ocr_json_text(document text, path text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT CASE value WHEN 'true'::jsonb THEN '1' WHEN 'false'::jsonb THEN '0'
        ELSE value #>> '{}' END FROM (SELECT ocr_json_path(document, path) AS value) AS node;
$$;

CREATE FUNCTION ocr_json_number(document text, path text) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT CASE WHEN value = 'true'::jsonb THEN 1 WHEN value = 'false'::jsonb THEN 0
        WHEN jsonb_typeof(value) = 'number' AND (value #>> '{}') ~ '^-?[0-9]+$'
        THEN CASE WHEN (value #>> '{}')::numeric BETWEEN '-9223372036854775808'::numeric
                AND '9223372036854775807'::numeric THEN (value #>> '{}')::bigint END END
    FROM (SELECT ocr_json_path(document, path) AS value) AS node;
$$;

CREATE FUNCTION ocr_json_kind(value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT CASE jsonb_typeof(value) WHEN 'string' THEN 'text'
        WHEN 'number' THEN CASE WHEN (value #>> '{}') ~ '^-?[0-9]+$' THEN 'integer' ELSE 'real' END
        WHEN 'boolean' THEN value #>> '{}' ELSE jsonb_typeof(value) END;
$$;

CREATE FUNCTION ocr_json_type(document text, path text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT ocr_json_kind(ocr_json_path(document, path));
$$;

CREATE FUNCTION ocr_json_valid(document text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
    SELECT document IS JSON;
$$;

CREATE FUNCTION ocr_json_remove(document text, path text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT (ocr_json_document(document) #- string_to_array(substr(path,3),'.'))::text;
$$;

CREATE FUNCTION ocr_json_array_length(document text, path text) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT CASE WHEN jsonb_typeof(value) = 'array' THEN jsonb_array_length(value)
        WHEN value IS NOT NULL THEN 0 END
    FROM (SELECT ocr_json_path(document, path) AS value) AS node;
$$;

CREATE FUNCTION ocr_json_each(document text, path text DEFAULT NULL)
RETURNS TABLE(key text, value text, type text, key_type text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
    WITH node AS (
        SELECT CASE WHEN path IS NULL THEN ocr_json_document(document)
            ELSE ocr_json_path(document, path) END AS item
    ), entries AS (
        SELECT (ordinality - 1)::text AS key, entry AS item, 'integer' AS key_type
        FROM node CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(node.item)='array'
            THEN node.item ELSE '[]'::jsonb END) WITH ORDINALITY AS entries(entry, ordinality)
        UNION ALL
        SELECT entry.key, entry.value, 'text' FROM node CROSS JOIN LATERAL jsonb_each(
            CASE WHEN jsonb_typeof(node.item)='object' THEN node.item ELSE '{}'::jsonb END) AS entry
        UNION ALL
        SELECT NULL, item, 'null' FROM node WHERE jsonb_typeof(item) NOT IN ('array','object')
    ) SELECT key, item #>> '{}', ocr_json_kind(item), key_type FROM entries;
$$;

-- 迁移保留 SQLite 的 UTC 文本表示和原有退避期限。
CREATE FUNCTION ocr_timestamp(value text) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public SET timezone = 'UTC' AS $$
BEGIN
    IF value = 'now' THEN
        RETURN statement_timestamp();
    END IF;
    RETURN value::timestamptz;
EXCEPTION WHEN data_exception THEN
    RETURN NULL;
END;
$$;

CREATE FUNCTION ocr_datetime(value text, modifier text DEFAULT '0 seconds') RETURNS text
LANGUAGE sql STABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT to_char((ocr_timestamp(value) + modifier::interval) AT TIME ZONE 'UTC',
        'YYYY-MM-DD HH24:MI:SS');
$$;

CREATE FUNCTION ocr_date(value text) RETURNS text
LANGUAGE sql STABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT to_char(ocr_timestamp(value) AT TIME ZONE 'UTC', 'YYYY-MM-DD');
$$;

CREATE FUNCTION ocr_julianday(value text) RETURNS double precision
LANGUAGE sql STABLE STRICT SET search_path = pg_catalog, public AS $$
    SELECT (extract(epoch FROM ocr_timestamp(value)) / 86400 + 2440587.5)::double precision;
$$;

CREATE FUNCTION ocr_now_iso() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
    SELECT to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;

CREATE TABLE ocr_schema_migrations (
    version integer PRIMARY KEY,
    installed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
INSERT INTO ocr_schema_migrations(version) VALUES (59);
