-- myGroNext: a trusted device used outside India (Ruling 514, owner 26-11-2026, "middle path").
-- New sign-in stays India-only; a session started in India on a trusted device keeps working
-- abroad. Each such device tells the partner (and the firm's Owners, as a login alert does) once
-- per 24 hours: "Your account was used from outside India on <device>".
--
-- auth.queue_abroad_alert queues that notice through the login-alert outbox (kind `login_alert`,
-- so the same worker, templates and caps apply: 10 per person and 500 overall in 24 h, counted
-- together with ordinary login alerts). It names the device by its STORED label (the API passes
-- only ids), re-checks the label against the same plain-text rule as queue_login_alert, takes a
-- two-letter country other than IN, and refuses a device that is not the person's. Once per
-- device per 24 h is enforced here (the API's Redis gate is only a shortcut). Additive.

CREATE FUNCTION auth.queue_abroad_alert(p_person uuid, p_device uuid, p_country text, p_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now   timestamptz := pg_catalog.now();
  v_label text;
  v_n     bigint;
BEGIN
  -- Ruling 65 (015): the counts below must see rows committed while the lock was awaited.
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION '% must run in a read committed transaction', 'auth.queue_abroad_alert'
      USING ERRCODE = 'invalid_transaction_state';
  END IF;
  IF p_country IS NULL OR p_country !~ '^[A-Z]{2}$' OR p_country = 'IN' THEN
    RETURN false;
  END IF;
  SELECT d.label INTO v_label FROM auth.trusted_device d
   WHERE d.id = p_device AND d.person_id = p_person;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_label IS NULL OR v_label !~ '^[A-Za-z]+( [A-Za-z]+){0,4}$' OR length(v_label) > 40 THEN
    v_label := 'Unknown device';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.login_alert'));
  -- Once per device per 24 hours.
  IF EXISTS (SELECT 1 FROM auth.message_outbox o
              WHERE o.kind = 'login_alert' AND o.person_id = p_person
                AND o.params ? 'abroad' AND o.params->>'deviceId' = p_device::text
                AND o.created_at > v_now - interval '24 hours') THEN
    RETURN false;
  END IF;
  -- The login-alert caps (014), counted over ordinary and abroad alerts together.
  SELECT count(*) INTO v_n FROM auth.message_outbox o
   WHERE o.kind = 'login_alert' AND o.created_at > v_now - interval '24 hours';
  IF v_n >= 500 THEN
    IF NOT EXISTS (SELECT 1 FROM audit.alert a WHERE a.code = 'login_alert_cap'
                    AND a.detail->>'scope' = 'all' AND a.at > v_now - interval '24 hours') THEN
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (1, 'login_alert_cap', pg_catalog.jsonb_build_object('scope', 'all', 'count24h', v_n));
    END IF;
    RETURN false;
  END IF;
  SELECT count(*) INTO v_n FROM auth.message_outbox o
   WHERE o.kind = 'login_alert' AND o.person_id = p_person
     AND o.created_at > v_now - interval '24 hours';
  IF v_n >= 10 THEN
    IF NOT EXISTS (SELECT 1 FROM audit.alert a WHERE a.code = 'login_alert_cap'
                    AND a.detail->>'personId' = p_person::text
                    AND a.at > v_now - interval '24 hours') THEN
      INSERT INTO audit.alert (severity, code, detail)
      VALUES (1, 'login_alert_cap',
              pg_catalog.jsonb_build_object('scope', 'person', 'personId', p_person, 'count24h', v_n));
    END IF;
    RETURN false;
  END IF;

  INSERT INTO auth.message_outbox (kind, person_id, params)
  VALUES ('login_alert', p_person,
          pg_catalog.jsonb_build_object('deviceLabel', v_label, 'city', NULL,
                                        'at', pg_catalog.to_char(p_at AT TIME ZONE 'UTC',
                                                                 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                                        'abroad', p_country, 'deviceId', p_device));
  RETURN true;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.queue_abroad_alert(uuid, uuid, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.queue_abroad_alert(uuid, uuid, text, timestamptz) TO portal_auth;
