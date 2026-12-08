-- 094: brand logins (owner 08-12-2026). A brand's person (a Third Party Employee in Sales Connect,
-- approved by the Credit Head) signs in like a store user but belongs to no store: they see only
-- the products and brand pages of the brands GroNext allows them. 001-093 are untouched; additive
-- only.
--
-- auth.person.kind       'store' (every existing person, the default) or 'brand'. Set once by
--                        provisioning (brand.upsert); a person never changes kind.
-- auth.person.valid_until  a brand person's last day (the Third Party Employee's To Date, IST);
--                        null = no end. Never set for a store person.
-- auth.brand_scope       the brand codes (catalogue.brand.code) a brand person may see. Read by
--                        portal_auth at login and on every request (the session cache); written
--                        only by portal_sync. No firm_id, so no row-level security: the API never
--                        reads it with the dealer pool.
-- A brand person can never hold a store membership (trigger below), so no store data path can
-- ever be reached through one. Changing kind, valid_until or the scope raises auth.person.version
-- (the person_guard trigger already requires it for kind and valid_until; the receiver bumps it
-- with every scope change), which ends the person's sessions.
-- analytics.event: a brand person's usage events carry no store (firm_id null, audience
-- 'brand'); every store event stays as it was. Trending searches count stores only.

ALTER TABLE auth.person
  ADD COLUMN kind text NOT NULL DEFAULT 'store' CHECK (kind IN ('store', 'brand')),
  ADD COLUMN valid_until date,
  ADD CONSTRAINT person_valid_until_brand CHECK (valid_until IS NULL OR kind = 'brand');

-- A person never changes kind (a store login cannot become a brand login or the other way).
CREATE FUNCTION auth.person_kind_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'a person cannot change kind' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.person_kind_guard() FROM PUBLIC;
CREATE TRIGGER person_kind_guard BEFORE UPDATE ON auth.person
  FOR EACH ROW EXECUTE FUNCTION auth.person_kind_guard();

-- A brand person never joins a store.
CREATE FUNCTION auth.membership_store_only() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.person p WHERE p.id = NEW.person_id AND p.kind <> 'store') THEN
    RAISE EXCEPTION 'a brand person cannot join a store' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.membership_store_only() FROM PUBLIC;
CREATE TRIGGER membership_store_only BEFORE INSERT OR UPDATE ON auth.membership
  FOR EACH ROW EXECUTE FUNCTION auth.membership_store_only();

CREATE TABLE auth.brand_scope (
  person_id  uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  brand_code text NOT NULL CHECK (length(brand_code) BETWEEN 1 AND 64),
  PRIMARY KEY (person_id, brand_code)
);

-- Only a brand person may have a scope.
CREATE FUNCTION auth.brand_scope_brand_only() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.person p WHERE p.id = NEW.person_id AND p.kind = 'brand'
                    AND p.erased_at IS NULL) THEN
    RAISE EXCEPTION 'only a brand person has a brand scope' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.brand_scope_brand_only() FROM PUBLIC;
CREATE TRIGGER brand_scope_brand_only BEFORE INSERT OR UPDATE ON auth.brand_scope
  FOR EACH ROW EXECUTE FUNCTION auth.brand_scope_brand_only();
-- A scope change also tells every API replica's session cache at once.
CREATE FUNCTION auth.notify_brand_scope_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_catalog.pg_notify('person_changed',
    (CASE WHEN TG_OP = 'DELETE' THEN OLD.person_id ELSE NEW.person_id END)::text);
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION auth.notify_brand_scope_changed() FROM PUBLIC;
CREATE TRIGGER person_changed AFTER INSERT OR UPDATE OR DELETE ON auth.brand_scope
  FOR EACH ROW EXECUTE FUNCTION auth.notify_brand_scope_changed();

GRANT SELECT ON auth.brand_scope TO portal_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.brand_scope TO portal_sync;

-- ---------------------------------------------------------------- usage events
ALTER TABLE analytics.event
  ADD COLUMN audience text NOT NULL DEFAULT 'store' CHECK (audience IN ('store', 'brand')),
  ALTER COLUMN firm_id DROP NOT NULL,
  ADD CONSTRAINT event_audience_firm CHECK ((audience = 'store') = (firm_id IS NOT NULL));

-- 074's function, with brand people's searches left out (only stores make a search trending).
CREATE OR REPLACE FUNCTION analytics.trending_searches(p_days int, p_min_firms int, p_limit int)
RETURNS TABLE (q text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.props ->> 'q' AS q
    FROM analytics.event e
   WHERE e.kind = 'search'
     AND e.audience = 'store'
     AND e.occurred_at >= pg_catalog.now() - pg_catalog.make_interval(days => least(greatest(p_days, 1), 30))
     AND (e.props ->> 'results') ~ '^[0-9]+$' AND (e.props ->> 'results')::int > 0
     AND coalesce(e.props ->> 'fix', 'none') <> 'corrected'
     AND length(e.props ->> 'q') BETWEEN 1 AND 120
   GROUP BY 1
  HAVING count(DISTINCT e.firm_id) >= greatest(p_min_firms, 2)
   ORDER BY count(DISTINCT e.person_id) DESC, count(*) DESC, 1
   LIMIT least(greatest(p_limit, 0), 20)
$$;
REVOKE ALL ON FUNCTION analytics.trending_searches(int, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.trending_searches(int, int, int) TO portal_api;

-- ---------------------------------------------------------------- request_otp (088 + 094)
-- 088's body with only step 5 changed: a brand person is a real number too (a code is sent).
-- CREATE OR REPLACE keeps owners and grants.
CREATE OR REPLACE FUNCTION auth.request_otp(p_mobile text, p_ip_key text, p_net_key text, p_binding bytea, p_device_hash bytea)
RETURNS TABLE (outcome text, retry_after_s int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_now     timestamptz := pg_catalog.now();
  v_device  uuid;
  v_trusted boolean;
  v_person  uuid;
  v_real    boolean;
  v_tries   int;
  v_n       bigint;
  v_oldest  timestamptz;
  v_until   timestamptz;
  v_cap     int;
  v_t       int;
BEGIN
  -- 015 (re-review R1, O1): the counts below must see rows committed while the lock was awaited.
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION '% must run in a read committed transaction', 'auth.request_otp'
      USING ERRCODE = 'invalid_transaction_state';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.otp'));

  -- 1. Trusted?
  v_device  := auth.otp_trusted_device(p_mobile, p_device_hash);
  v_trusted := v_device IS NOT NULL;

  IF NOT v_trusted THEN
    -- 2. Paused? (spray breaker or manual pause, then the global daily send cap)
    SELECT lc.otp_paused_until INTO v_until FROM auth.login_control lc WHERE lc.id = 1;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'paused'::text, auth.otp_retry_after(v_until, interval '0');
      RETURN;
    END IF;
    -- 068 (security review 30-11): a network the spray breaker caught is refused on its own,
    -- with the per-network limits' answer; registered and unknown numbers alike.
    SELECT np.paused_until INTO v_until FROM otp.network_pause np WHERE np.net_key = p_net_key;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_until, interval '0');
      RETURN;
    END IF;
    -- 041 (Ruling 391): the cap is auth.login_control.otp_daily_cap (2000 unless set), not 200.
    SELECT lc.otp_daily_cap INTO v_cap FROM auth.login_control lc WHERE lc.id = 1;
    SELECT count(*), min(r.at) INTO v_n, v_oldest
      FROM otp.request_log r WHERE r.real AND r.at > v_now - interval '24 hours';
    IF v_n >= v_cap THEN
      IF NOT EXISTS (SELECT 1 FROM audit.alert a
                      WHERE a.code = 'otp_global_cap' AND a.at > v_now - interval '24 hours') THEN
        INSERT INTO audit.alert (severity, code, detail)
        VALUES (1, 'otp_global_cap', pg_catalog.jsonb_build_object('sends24h', v_n, 'cap', v_cap));
        RAISE WARNING 'mygronext: OTP global cap reached (% of % real codes in 24 h); new-device sign-in paused', v_n, v_cap;
      END IF;
      RETURN QUERY SELECT 'paused'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;

    -- 3. Locked? (the new-device lane's lock; 011)
    SELECT nl.locked_until INTO v_until FROM otp.number_lock nl
     WHERE nl.mobile = p_mobile AND NOT nl.trusted;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'locked'::text, auth.otp_retry_after(v_until, interval '0');
      RETURN;
    END IF;
  END IF;

  -- 3b. A trusted device whose own lane burnt 3 codes in 24 h is locked too (011).
  IF v_trusted THEN
    SELECT nl.locked_until INTO v_until FROM otp.number_lock nl
     WHERE nl.mobile = p_mobile AND nl.trusted;
    IF v_until > v_now THEN
      RETURN QUERY SELECT 'locked'::text, auth.otp_retry_after(v_until, interval '0');
      RETURN;
    END IF;
  END IF;

  -- 4. Limits. Over a limit: retry when the oldest counted row leaves its window.
  -- 041 (Ruling 391): 10 codes a day per number in either lane (was 5).
  IF v_trusted THEN
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.mobile = p_mobile AND r.trusted AND r.at > v_now - interval '24 hours';
    IF v_n >= 10 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;
  ELSE
    -- per mobile: 1 per 60 s, 3 per 15 min, 10 per 24 h
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.mobile = p_mobile AND NOT r.trusted AND r.at > v_now - interval '60 seconds';
    IF v_n >= 1 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '60 seconds');
      RETURN;
    END IF;
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.mobile = p_mobile AND NOT r.trusted AND r.at > v_now - interval '15 minutes';
    IF v_n >= 3 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '15 minutes');
      RETURN;
    END IF;
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.mobile = p_mobile AND NOT r.trusted AND r.at > v_now - interval '24 hours';
    IF v_n >= 10 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;

    -- per IP (IPv6 /64): 10 per hour, 30 per 24 h, at most 10 different numbers per 24 h (088; was 5)
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.ip_key = p_ip_key AND NOT r.trusted AND r.at > v_now - interval '1 hour';
    IF v_n >= 10 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '1 hour');
      RETURN;
    END IF;
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.ip_key = p_ip_key AND NOT r.trusted AND r.at > v_now - interval '24 hours';
    IF v_n >= 30 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;
    -- a number already seen from this IP does not add to the count; a new one waits until the
    -- first number drops out (its latest request leaves the window)
    SELECT count(*), min(m.last_at) INTO v_n, v_oldest FROM (
      SELECT r.mobile, max(r.at) AS last_at FROM otp.request_log r
       WHERE r.ip_key = p_ip_key AND NOT r.trusted AND r.at > v_now - interval '24 hours'
       GROUP BY r.mobile) m;
    IF v_n >= 10 AND NOT EXISTS (
      SELECT 1 FROM otp.request_log r
       WHERE r.ip_key = p_ip_key AND NOT r.trusted AND r.mobile = p_mobile
         AND r.at > v_now - interval '24 hours') THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;

    -- per subnet (IPv4 /24, IPv6 /48): 30 per hour, 100 per 24 h
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.net_key = p_net_key AND NOT r.trusted AND r.at > v_now - interval '1 hour';
    IF v_n >= 30 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '1 hour');
      RETURN;
    END IF;
    SELECT count(*), min(r.at) INTO v_n, v_oldest FROM otp.request_log r
     WHERE r.net_key = p_net_key AND NOT r.trusted AND r.at > v_now - interval '24 hours';
    IF v_n >= 100 THEN
      RETURN QUERY SELECT 'limited'::text, auth.otp_retry_after(v_oldest, interval '24 hours');
      RETURN;
    END IF;
  END IF;

  -- 5. Accepted. real = an active person, past login_not_before, with an active membership on
  -- an active firm, or (094) a brand person within their last day (IST) with at least one brand.
  -- Nothing else differs for an unknown number: same rows, same outcome.
  SELECT p.id,
         p.status = 'active'
           AND (p.login_not_before IS NULL OR p.login_not_before <= v_now)
           AND CASE p.kind
                 WHEN 'brand' THEN
                   (p.valid_until IS NULL
                     OR p.valid_until >= (v_now AT TIME ZONE 'Asia/Kolkata')::date)
                   AND EXISTS (SELECT 1 FROM auth.brand_scope s WHERE s.person_id = p.id)
                 ELSE EXISTS (SELECT 1 FROM auth.membership m JOIN core.firm f ON f.id = m.firm_id
                               WHERE m.person_id = p.id AND m.status = 'active' AND f.active)
               END
    INTO v_person, v_real
    FROM auth.person p WHERE p.mobile = p_mobile;
  v_real := coalesce(v_real, false);

  INSERT INTO otp.request_log (at, mobile, ip_key, net_key, trusted, real)
  VALUES (v_now, p_mobile, p_ip_key, p_net_key, v_trusted, v_real);

  -- 041 (Ruling 391): early warnings at 70 % and 90 % of the global cap, each at most once a
  -- day: an alert row (the alert dispatcher sends it on) and a warning in the Postgres log.
  IF v_real THEN
    SELECT lc.otp_daily_cap INTO v_cap FROM auth.login_control lc WHERE lc.id = 1;
    SELECT count(*) INTO v_n
      FROM otp.request_log r WHERE r.real AND r.at > v_now - interval '24 hours';
    FOREACH v_t IN ARRAY ARRAY[90, 70] LOOP
      IF v_n * 100 >= v_t::bigint * v_cap AND NOT EXISTS (
           SELECT 1 FROM audit.alert a
            WHERE a.code = 'otp_global_cap_' || v_t AND a.at > v_now - interval '24 hours') THEN
        INSERT INTO audit.alert (severity, code, detail)
        VALUES (CASE WHEN v_t >= 90 THEN 1 ELSE 2 END, 'otp_global_cap_' || v_t,
                pg_catalog.jsonb_build_object('sends24h', v_n, 'cap', v_cap, 'percent', v_t));
        RAISE WARNING 'mygronext: OTP sends at % %% of the global cap (% of % in 24 h)', v_t, v_n, v_cap;
      END IF;
    END LOOP;
  END IF;

  -- A new code cancels the old one of the same lane and inherits its remaining tries
  -- (3 if void or expired). The other lane is left alone (Ruling 45).
  WITH old AS (
    UPDATE otp.challenge c SET status = 'void'
     WHERE c.mobile = p_mobile AND c.status = 'live'
       AND c.device_id IS NOT DISTINCT FROM v_device
    RETURNING c.tries_left, c.expires_at)
  SELECT min(o.tries_left) INTO v_tries FROM old o WHERE o.expires_at > v_now;

  -- 027 (Ruling 240): the challenge keeps the request's network, for the spray breaker.
  INSERT INTO otp.challenge (mobile, person_id, binding_hash, device_id, send_state, tries_left, expires_at, net_key)
  VALUES (p_mobile, v_person, p_binding, v_device,
          CASE WHEN v_real THEN 'pending' ELSE 'none' END,
          coalesce(v_tries, 3), v_now + interval '5 minutes', p_net_key);

  IF v_real THEN
    PERFORM pg_catalog.pg_notify('otp_send', '');
  END IF;

  RETURN QUERY SELECT 'accepted'::text, NULL::int;
END
$$;

