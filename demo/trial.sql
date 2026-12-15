-- Optional PostgreSQL + PostgREST adapter. Provision manually in an approved
-- database as the owner. Expose only the RPC to a dedicated JWT role.
BEGIN;
CREATE SCHEMA tp_private;
REVOKE ALL ON SCHEMA tp_private FROM PUBLIC;
CREATE TABLE tp_private.trials (
  customer_id text PRIMARY KEY,
  token text NOT NULL UNIQUE CHECK (token ~ '^[a-f0-9]{64}$'),
  seal text NOT NULL DEFAULT replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),
  used integer NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND 5)
);
CREATE ROLE tp_demo NOLOGIN;
CREATE FUNCTION public.tp_trial(token_hash text, expected_used integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE answer jsonb;
BEGIN
  IF expected_used IS NULL THEN
    SELECT jsonb_build_object('used',used,'seal',seal) INTO answer
      FROM tp_private.trials WHERE token = token_hash;
  ELSE
    UPDATE tp_private.trials SET used=used+1
      WHERE token=token_hash AND used=expected_used AND used<5
      RETURNING jsonb_build_object('used',used,'seal',seal) INTO answer;
  END IF;
  RETURN answer;
END;
$$;
REVOKE ALL ON FUNCTION public.tp_trial(text,integer) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tp_demo;
GRANT EXECUTE ON FUNCTION public.tp_trial(text,integer) TO tp_demo;
COMMIT;
