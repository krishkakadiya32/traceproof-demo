-- Read-only preflight as the actual application login. No account rows are read.
-- Compare the function body to the reviewed migration in the Node adapter.
SELECT
  current_user = session_user AND current_user = 'tp_trial_api'
    AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb
      OR r.rolreplication OR r.rolbypassrls OR r.rolinherit)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid)
    AND NOT has_database_privilege(current_database(), 'CREATE,TEMP')
    AND NOT EXISTS (SELECT FROM pg_namespace n WHERE n.nspname NOT LIKE 'pg_temp_%'
      AND n.nspname NOT LIKE 'pg_toast_temp_%' AND has_schema_privilege(n.oid, 'CREATE'))
    AND has_schema_privilege('public', 'USAGE')
    AND NOT has_schema_privilege('tp_private', 'USAGE')
    AND NOT has_table_privilege(t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
    AND NOT has_any_column_privilege(t.oid,'SELECT,INSERT,UPDATE,REFERENCES')
    AS restricted,
  t.relkind = 'r' AND t.relpersistence = 'p' AND t.relowner <> r.oid
    AND NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = t.oid AND NOT tgisinternal)
    AND EXISTS (SELECT FROM pg_constraint c WHERE c.conrelid = t.oid AND c.contype = 'c'
      AND c.convalidated AND pg_get_expr(c.conbin, c.conrelid) = '((used >= 0) AND (used <= 5))')
    AND (SELECT count(*) FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attnum > 0
      AND NOT a.attisdropped AND a.attnotnull AND
      ((a.attname IN ('customer_id','token','seal') AND a.atttypid = 'text'::regtype)
        OR (a.attname = 'used' AND a.atttypid = 'integer'::regtype))) = 4
    AND EXISTS (SELECT FROM pg_index i JOIN pg_attribute a
      ON a.attrelid = t.oid AND a.attname = 'token' AND a.attnum = i.indkey[0]
      WHERE i.indrelid = t.oid AND i.indisunique AND i.indisvalid AND i.indnkeyatts = 1
        AND i.indpred IS NULL)
    AND EXISTS (SELECT FROM pg_index i JOIN pg_attribute a
      ON a.attrelid = t.oid AND a.attname = 'customer_id' AND a.attnum = i.indkey[0]
      WHERE i.indrelid = t.oid AND i.indisprimary AND i.indisvalid AND i.indnkeyatts = 1)
    AS persistent,
  p.prosecdef AND p.proowner = t.relowner AND p.proconfig = ARRAY['search_path=pg_catalog']
    AND p.prorettype = 'jsonb'::regtype AND p.prolang = (SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND has_function_privilege(p.oid, 'EXECUTE')
    AND NOT has_function_privilege(p.oid, 'EXECUTE WITH GRANT OPTION')
    AND NOT EXISTS (SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))
      WHERE grantee = 0 AND privilege_type = 'EXECUTE') AS restricted_function,
  p.prosrc AS body
FROM pg_roles r
JOIN pg_class t ON t.relnamespace = 'tp_private'::regnamespace AND t.relname = 'trials'
JOIN pg_proc p ON p.oid = 'public.tp_trial(text,integer)'::regprocedure
WHERE r.rolname = current_user;
