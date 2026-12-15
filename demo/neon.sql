-- Migration 2, after trial.sql. Use the original owner in a DEDICATED database.
-- One time only. It refuses to adopt any existing login. No usage rows are changed.
BEGIN;
CREATE ROLE tp_trial_api LOGIN NOINHERIT NOCREATEDB NOCREATEROLE CONNECTION LIMIT 5;

-- This service does not need schema creation or temporary objects. These PUBLIC
-- defaults affect every user in this database, never run this in a shared DB.
DO $migration$
BEGIN
  EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO tp_trial_api', current_database());
END
$migration$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA tp_private FROM PUBLIC, tp_trial_api;
REVOKE ALL ON tp_private.trials FROM PUBLIC, tp_trial_api;
REVOKE ALL ON FUNCTION public.tp_trial(text,integer) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tp_trial_api;
GRANT EXECUTE ON FUNCTION public.tp_trial(text,integer) TO tp_trial_api;
-- Bound lock waits on the server as well as timeouts in the Node pool.
ALTER ROLE tp_trial_api SET lock_timeout = '2s';
ALTER ROLE tp_trial_api SET statement_timeout = '4s';
ALTER ROLE tp_trial_api SET idle_in_transaction_session_timeout = '5s';
COMMIT;
-- Set the password separately with psql's interactive \password tp_trial_api.
