-- 071: push_token_rebound alerts are deduplicated (security review 30-11). Every audit.alert row
-- goes out as WhatsApp and email, so flipping one token between two logins (or a shared PC, where
-- it is legitimate) flooded the alert recipients. The API cannot read audit.alert, so it raises
-- the alert through this function, which keeps at most one per pair of people (either direction)
-- in 24 h and at most 5 in all an hour, as the OTP alerts check audit.alert before writing.
CREATE FUNCTION auth.raise_push_token_rebound(p_from uuid, p_to uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := pg_catalog.now();
BEGIN
  -- one at a time, so two replicas cannot both decide a pair is new
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.push_token_rebound'));
  IF EXISTS (SELECT 1 FROM audit.alert a
              WHERE a.code = 'push_token_rebound' AND a.at > v_now - interval '24 hours'
                AND ((a.detail->>'fromPersonId' = p_from::text AND a.detail->>'toPersonId' = p_to::text)
                  OR (a.detail->>'fromPersonId' = p_to::text AND a.detail->>'toPersonId' = p_from::text)))
  THEN
    RETURN false;
  END IF;
  IF (SELECT count(*) FROM audit.alert a
       WHERE a.code = 'push_token_rebound' AND a.at > v_now - interval '1 hour') >= 5 THEN
    RETURN false;
  END IF;
  INSERT INTO audit.alert (severity, code, detail)
  VALUES (2, 'push_token_rebound',
          pg_catalog.jsonb_build_object('fromPersonId', p_from, 'toPersonId', p_to));
  RETURN true;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.raise_push_token_rebound(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.raise_push_token_rebound(uuid, uuid) TO portal_auth;
