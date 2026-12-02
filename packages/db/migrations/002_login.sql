-- Partner portal login: OTP store, trusted devices, login control, outbox, alerts, provisioning.
-- Runs as portal_owner. Migration 001 is immutable; everything here is additive.
-- The OTP functions are stubs here (grants and tests need them to exist); 003 replaces them.

-- ---------------------------------------------------------------- otp schema
-- No runtime role gets USAGE on otp: they reach it only through the SECURITY DEFINER
-- functions below. The plaintext code never touches a table, only hmac(code, key, 'sha256').
CREATE SCHEMA otp;
REVOKE ALL ON SCHEMA otp FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA otp;  -- trusted extension

-- ---------------------------------------------------------------- auth.person additions
ALTER TABLE auth.person
  ADD COLUMN ext_ref             text UNIQUE,                 -- Xcelerate Partner User id
  ADD COLUMN email               text,
  ADD COLUMN provision_seq       bigint NOT NULL DEFAULT 0,
  ADD COLUMN login_not_before    timestamptz,
  ADD COLUMN privacy_version     text,
  ADD COLUMN privacy_accepted_at timestamptz,
  ADD COLUMN last_login_at       timestamptz;

-- Any change other than privacy_* or last_login_at must raise version (the session cache
-- compares versions); updated_at is always set here.
CREATE FUNCTION auth.person_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  exempt CONSTANT text[] := ARRAY['privacy_version', 'privacy_accepted_at', 'last_login_at', 'updated_at'];
BEGIN
  NEW.updated_at := pg_catalog.now();
  IF (pg_catalog.to_jsonb(NEW) - exempt) IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - exempt)
     AND NEW.version <= OLD.version THEN
    RAISE EXCEPTION 'version must increase' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER person_guard BEFORE UPDATE ON auth.person
  FOR EACH ROW EXECUTE FUNCTION auth.person_guard();

-- A new person also notifies, so a cache can never hold a stale "not found".
DROP TRIGGER person_changed ON auth.person;
CREATE TRIGGER person_changed AFTER INSERT OR UPDATE OR DELETE ON auth.person
  FOR EACH ROW EXECUTE FUNCTION auth.notify_person_changed();

-- ---------------------------------------------------------------- auth tables
CREATE TABLE auth.trusted_device (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id       uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  token_hash      bytea NOT NULL UNIQUE,          -- sha256 of the device token, never the token
  label           text NOT NULL,
  ua_family       text NOT NULL,
  city            text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_used_at    timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz
);
CREATE INDEX trusted_device_person ON auth.trusted_device (person_id, last_used_at);

CREATE TABLE auth.login_control (
  id               int PRIMARY KEY CHECK (id = 1),
  otp_paused_until timestamptz,
  pause_reason     text
);
INSERT INTO auth.login_control (id) VALUES (1);

-- params hold ids, labels and times only, never a code.
CREATE TABLE auth.message_outbox (
  id         bigserial PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('login_alert', 'provisioning_notice')),
  person_id  uuid,
  params     jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at    timestamptz,
  attempts   int NOT NULL DEFAULT 0,
  last_error text
);
CREATE INDEX message_outbox_unsent ON auth.message_outbox (created_at) WHERE sent_at IS NULL;

-- ---------------------------------------------------------------- otp tables
CREATE TABLE otp.secret (
  id  int PRIMARY KEY CHECK (id = 1),
  key bytea NOT NULL DEFAULT otp.gen_random_bytes(32)
);
INSERT INTO otp.secret (id) VALUES (1);

CREATE TABLE otp.challenge (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile       text NOT NULL,
  person_id    uuid REFERENCES auth.person (id) ON DELETE CASCADE,
  binding_hash bytea NOT NULL,                     -- sha256 of the login-flow secret
  device_id    uuid REFERENCES auth.trusted_device (id) ON DELETE SET NULL, -- trusted device used
  code_hmac    bytea,
  send_state   text NOT NULL DEFAULT 'none'
               CHECK (send_state IN ('none', 'pending', 'sending', 'sent', 'failed')),
  tries_left   int NOT NULL CHECK (tries_left BETWEEN 0 AND 3),
  status       text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'used', 'void')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX challenge_live ON otp.challenge (mobile) WHERE status = 'live';
CREATE INDEX challenge_pending ON otp.challenge (created_at) WHERE send_state = 'pending';
CREATE INDEX challenge_created ON otp.challenge (created_at);

-- Every request counts, registered number or not; real = a code is actually sent.
CREATE TABLE otp.request_log (
  at      timestamptz NOT NULL DEFAULT now(),
  mobile  text NOT NULL,
  ip_key  text NOT NULL,                           -- IPv4, or the IPv6 /64
  net_key text NOT NULL,                           -- IPv4 /24, or the IPv6 /48
  trusted boolean NOT NULL,
  real    boolean NOT NULL
);
CREATE INDEX request_log_mobile ON otp.request_log (mobile, at);
CREATE INDEX request_log_ip ON otp.request_log (ip_key, at);
CREATE INDEX request_log_net ON otp.request_log (net_key, at);
CREATE INDEX request_log_at ON otp.request_log (at);

CREATE TABLE otp.fail_log (
  at      timestamptz NOT NULL DEFAULT now(),
  mobile  text NOT NULL,
  trusted boolean NOT NULL
);
CREATE INDEX fail_log_mobile ON otp.fail_log (mobile, at);
CREATE INDEX fail_log_at ON otp.fail_log (at);

CREATE TABLE otp.number_lock (
  mobile       text PRIMARY KEY,
  locked_until timestamptz NOT NULL
);

-- ---------------------------------------------------------------- audit.alert
CREATE TABLE audit.alert (
  id       bigserial PRIMARY KEY,
  at       timestamptz NOT NULL DEFAULT now(),
  severity smallint NOT NULL CHECK (severity IN (1, 2)),
  code     text NOT NULL,
  detail   jsonb NOT NULL DEFAULT '{}',
  sent_at  timestamptz
);
CREATE INDEX alert_unsent ON audit.alert (at) WHERE sent_at IS NULL;

-- ---------------------------------------------------------------- provisioning
CREATE SCHEMA provisioning;
REVOKE ALL ON SCHEMA provisioning FROM PUBLIC;

CREATE TABLE provisioning.event (
  event_id    text PRIMARY KEY,
  key_id      text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  type        text NOT NULL,
  person_ref  text,
  outcome     text NOT NULL
              CHECK (outcome IN ('applied', 'held', 'quarantined', 'rejected', 'duplicate')),
  reason      text
);

CREATE TABLE provisioning.held_change (
  id           bigserial PRIMARY KEY,
  person_ref   text NOT NULL,
  change       jsonb NOT NULL,
  apply_after  timestamptz NOT NULL,
  applied_at   timestamptz,
  cancelled_at timestamptz
);
CREATE INDEX held_change_due ON provisioning.held_change (apply_after)
  WHERE applied_at IS NULL AND cancelled_at IS NULL;

CREATE TABLE provisioning.quarantine (
  id       bigserial PRIMARY KEY,
  event_id text,
  reason   text NOT NULL,
  body     jsonb NOT NULL,
  at       timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- OTP function stubs (003 replaces)
CREATE FUNCTION auth.request_otp(p_mobile text, p_ip_key text, p_net_key text, p_binding bytea, p_device_hash bytea)
RETURNS TABLE (outcome text, retry_after_s int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN RAISE EXCEPTION 'not implemented'; END
$$;

CREATE FUNCTION auth.verify_otp(p_mobile text, p_binding bytea, p_code text, p_device_hash bytea)
RETURNS TABLE (outcome text, person_id uuid, tries_left int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN RAISE EXCEPTION 'not implemented'; END
$$;

CREATE FUNCTION auth.claim_otp_sends(p_limit int)
RETURNS TABLE (challenge_id uuid, mobile text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN RAISE EXCEPTION 'not implemented'; END
$$;

CREATE FUNCTION auth.set_otp_code(p_challenge uuid, p_code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN RAISE EXCEPTION 'not implemented'; END
$$;

CREATE FUNCTION auth.fail_otp_send(p_challenge uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN RAISE EXCEPTION 'not implemented'; END
$$;

CREATE FUNCTION auth.purge_login_records() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN RAISE EXCEPTION 'not implemented'; END
$$;

-- Default privileges (001) already withhold EXECUTE from PUBLIC; state it explicitly too.
REVOKE EXECUTE ON FUNCTION
  auth.request_otp(text, text, text, bytea, bytea),
  auth.verify_otp(text, bytea, text, bytea),
  auth.claim_otp_sends(int),
  auth.set_otp_code(uuid, text),
  auth.fail_otp_send(uuid),
  auth.purge_login_records(),
  auth.person_guard()
FROM PUBLIC;

-- ---------------------------------------------------------------- grants
-- portal_auth: login reads devices and the pause switch; writes only login-time columns.
GRANT SELECT ON auth.trusted_device, auth.login_control TO portal_auth;
GRANT INSERT, DELETE ON auth.trusted_device TO portal_auth;
GRANT UPDATE (last_used_at, acknowledged_at) ON auth.trusted_device TO portal_auth;
GRANT UPDATE (privacy_version, privacy_accepted_at, last_login_at) ON auth.person TO portal_auth;
GRANT INSERT ON auth.message_outbox TO portal_auth;
GRANT USAGE ON SEQUENCE auth.message_outbox_id_seq TO portal_auth;
GRANT INSERT ON audit.alert TO portal_auth;
GRANT USAGE ON SEQUENCE audit.alert_id_seq TO portal_auth;
GRANT EXECUTE ON FUNCTION
  auth.request_otp(text, text, text, bytea, bytea),
  auth.verify_otp(text, bytea, text, bytea)
TO portal_auth;

-- portal_api: raises an alert when it kills a session for a binding change.
GRANT INSERT ON audit.alert TO portal_api;
GRANT USAGE ON SEQUENCE audit.alert_id_seq TO portal_api;

-- portal_sync: sends the outbox and alerts, runs provisioning, sends OTP codes and purges.
-- Admin and provisioning actions are audited, so it may insert (never read) audit.event.
GRANT USAGE ON SCHEMA audit, provisioning TO portal_sync;
GRANT SELECT, UPDATE ON auth.message_outbox, audit.alert, auth.login_control TO portal_sync;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  provisioning.event, provisioning.held_change, provisioning.quarantine, auth.trusted_device
TO portal_sync;
GRANT USAGE ON SEQUENCE provisioning.held_change_id_seq, provisioning.quarantine_id_seq TO portal_sync;
GRANT INSERT ON audit.event TO portal_sync;
GRANT USAGE ON SEQUENCE audit.event_id_seq TO portal_sync;
GRANT EXECUTE ON FUNCTION
  auth.claim_otp_sends(int),
  auth.set_otp_code(uuid, text),
  auth.fail_otp_send(uuid),
  auth.purge_login_records()
TO portal_sync;
