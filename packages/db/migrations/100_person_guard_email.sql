-- Push review 09-12-2026 (Ruling 49 amended): an e-mail change is not access. Sign-in is by the
-- mobile number only, and no session or cache reads the e-mail, so a held e-mail change from
-- Sales Connect may apply without raising auth.person.version (which ends every session of the
-- person and looked like a random log-out). Additive: person_guard keeps every other rule; the
-- mobile number, status, kind, valid_until and the rest still need a version bump.

CREATE OR REPLACE FUNCTION auth.person_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  exempt CONSTANT text[] := ARRAY['privacy_version', 'privacy_accepted_at', 'last_login_at',
                                  'updated_at', 'display_name', 'email'];
BEGIN
  NEW.updated_at := pg_catalog.now();
  IF (pg_catalog.to_jsonb(NEW) - exempt) IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - exempt)
     AND NEW.version <= OLD.version THEN
    RAISE EXCEPTION 'version must increase' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
