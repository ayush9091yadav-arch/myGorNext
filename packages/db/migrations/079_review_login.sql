-- 079: the store reviewer's sign-in, switched on from Sales Connect, and the demo store
-- (Ruling 525, owner 03-12-2026). 001-078 are untouched; additive only.
--
-- catalogue.contact_settings holds the last good Sales Connect contact feed (one row): GroNext's
-- contact number and the owner's "Allow app store reviewer login" switch with its until date.
-- The worker writes it every 5 minutes; nothing else does.
--
-- core.firm.demo marks the synthetic review firm (C-REVIEW-nnnn): its orders are never pushed to
-- Sales Connect and it never sees a price.
--
-- The reviewer's sign-in is the normal OTP flow (request_otp / verify_otp_login: every limit,
-- lock and pause applies) with two differences, each behind auth.review_login_open:
--   * auth.request_review_otp: the challenge is created with nothing to send (no WhatsApp);
--   * auth.arm_review_challenge: after the API has checked the fixed code against its scrypt
--     hash (REVIEW_LOGIN_CODE_HASH, never stored here), the challenge's code is set to it, so
--     verify_otp_login then accepts it. A wrong code is never armed: it is a normal wrong guess.
-- auth.review_login_open is true only while the stored switch is on, its until date is today or
-- later (IST), the row was fetched in the last 30 minutes, and the number's person is active and
-- belongs to demo firms only. So even a misconfigured API cannot use this for a real partner.

-- ---------------------------------------------------------------- tables
ALTER TABLE core.firm ADD COLUMN demo boolean NOT NULL DEFAULT false;

CREATE TABLE catalogue.contact_settings (
  id                   boolean PRIMARY KEY DEFAULT true CHECK (id),
  contact_phone        text CHECK (contact_phone ~ '^\+91[1-9][0-9]{9}$'),
  review_login_enabled boolean NOT NULL,
  review_login_until   date,
  fetched_at           timestamptz NOT NULL
);
GRANT SELECT ON catalogue.contact_settings TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.contact_settings TO portal_sync;

-- ---------------------------------------------------------------- review_login_open
CREATE FUNCTION auth.review_login_open(p_mobile text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
           SELECT 1 FROM catalogue.contact_settings s
            WHERE s.id
              AND s.review_login_enabled
              AND s.review_login_until IS NOT NULL
              AND s.review_login_until >= (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date
              AND s.fetched_at > pg_catalog.now() - interval '30 minutes'
              AND s.fetched_at <= pg_catalog.now() + interval '5 minutes')
     AND EXISTS (
           SELECT 1 FROM auth.person p
            WHERE p.mobile = p_mobile AND p.status = 'active'
              AND EXISTS (SELECT 1 FROM auth.membership m JOIN core.firm f ON f.id = m.firm_id
                           WHERE m.person_id = p.id AND m.status = 'active' AND f.active AND f.demo)
              AND NOT EXISTS (SELECT 1 FROM auth.membership m JOIN core.firm f ON f.id = m.firm_id
                               WHERE m.person_id = p.id AND NOT f.demo))
$$;

-- ---------------------------------------------------------------- request_review_otp
-- request_otp exactly (limits, locks, pauses, the request log), then the new challenge is left
-- with nothing to send. 'closed' when the gate is shut: the API then refuses the request.
CREATE FUNCTION auth.request_review_otp(p_mobile text, p_ip_key text, p_net_key text, p_binding bytea, p_device_hash bytea)
RETURNS TABLE (outcome text, retry_after_s int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_outcome text;
  v_retry   int;
BEGIN
  IF NOT auth.review_login_open(p_mobile) THEN
    RETURN QUERY SELECT 'closed'::text, NULL::int;
    RETURN;
  END IF;
  SELECT r.outcome, r.retry_after_s INTO v_outcome, v_retry
    FROM auth.request_otp(p_mobile, p_ip_key, p_net_key, p_binding, p_device_hash) r;
  IF v_outcome = 'accepted' THEN
    -- Same transaction: the worker's claim never sees this challenge as pending.
    UPDATE otp.challenge c SET send_state = 'none'
     WHERE c.mobile = p_mobile AND c.binding_hash = p_binding AND c.status = 'live'
       AND c.send_state = 'pending';
  END IF;
  RETURN QUERY SELECT v_outcome, v_retry;
END
$$;

-- ---------------------------------------------------------------- arm_review_challenge
-- Called only after the API matched the code against REVIEW_LOGIN_CODE_HASH. Sets the code of
-- the live, unsent challenge of this flow (binding) once; false otherwise.
CREATE FUNCTION auth.arm_review_challenge(p_mobile text, p_binding bytea, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_key bytea;
BEGIN
  IF p_code IS NULL OR p_code !~ '^[0-9]{6,12}$' OR NOT auth.review_login_open(p_mobile) THEN
    RETURN false;
  END IF;
  SELECT s.key INTO v_key FROM otp.secret s WHERE s.id = 1;
  UPDATE otp.challenge c
     SET code_hmac = otp.hmac(pg_catalog.convert_to(p_code, 'UTF8'), v_key, 'sha256')
   WHERE c.mobile = p_mobile AND c.binding_hash = p_binding AND c.status = 'live'
     AND c.expires_at > pg_catalog.now() AND c.send_state = 'none' AND c.code_hmac IS NULL;
  RETURN FOUND;
END
$$;

REVOKE EXECUTE ON FUNCTION auth.review_login_open(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION auth.request_review_otp(text, text, text, bytea, bytea) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION auth.arm_review_challenge(text, bytea, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.review_login_open(text) TO portal_auth;
GRANT EXECUTE ON FUNCTION auth.request_review_otp(text, text, text, bytea, bytea) TO portal_auth;
GRANT EXECUTE ON FUNCTION auth.arm_review_challenge(text, bytea, text) TO portal_auth;
