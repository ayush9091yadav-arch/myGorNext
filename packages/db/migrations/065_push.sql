-- 065 (written as 032 on feat/push, renumbered when merged after 064; independent of 033-064: it only
-- touches objects no later migration changed).
-- Plan 15 (Rulings 311, 314, 316, 321, 328, 330): push subscriptions, the push channel of the
-- notification outbox and the worker's heartbeat. The app sends directly to FCM and APNs
-- (Ruling 328), which name a dead token in the answer to the send, so there is no ticket table.

ALTER TABLE auth.trusted_device
  ADD CONSTRAINT trusted_device_id_person_key UNIQUE (id, person_id);

-- One subscription per trusted device: a revoked or evicted device loses it in the same
-- statement (Ruling 311). The token of an app row is the native FCM or APNs token (328).
CREATE TABLE auth.push_subscription (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id    uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  device_id    uuid NOT NULL UNIQUE,
  platform     text NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  token_hash   bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  device_token text CHECK (
    device_token IS NULL
    OR (platform = 'ios' AND device_token ~ '^[0-9a-f]{64,200}$')
    OR (platform = 'android' AND device_token ~ '^[A-Za-z0-9_:-]+$'
        AND length(device_token) BETWEEN 32 AND 1024)),
  -- Postgres caps a regex repetition at 255, so the lengths are separate checks.
  endpoint     text CHECK (endpoint ~ '^https://\S+$' AND length(endpoint) <= 1000),
  p256dh       text CHECK (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth_key     text CHECK (auth_key ~ '^[A-Za-z0-9_-]{22}$'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (device_id, person_id)
    REFERENCES auth.trusted_device (id, person_id) ON DELETE CASCADE,
  CHECK ((platform = 'web') = (endpoint IS NOT NULL)),
  CHECK ((endpoint IS NULL) = (p256dh IS NULL) AND (endpoint IS NULL) = (auth_key IS NULL)),
  CHECK ((platform = 'web') = (device_token IS NULL))
);
CREATE INDEX push_subscription_person_idx ON auth.push_subscription (person_id);

REVOKE ALL ON auth.push_subscription FROM PUBLIC, portal_api, portal_auth, portal_sync;
-- The API may write a token and never read one back (Ruling 311).
GRANT SELECT (id, person_id, device_id, platform, token_hash, created_at), DELETE
  ON auth.push_subscription TO portal_auth;
GRANT INSERT (person_id, device_id, platform, token_hash, device_token, endpoint, p256dh, auth_key)
  ON auth.push_subscription TO portal_auth;
GRANT SELECT, DELETE ON auth.push_subscription TO portal_sync;

-- The push channel of the outbox (Ruling 321): `delivered` holds the subscriptions that already
-- got the message, so a retry sends only to the ones that failed.
ALTER TABLE core.notify_message DROP CONSTRAINT notify_message_channel_check;
ALTER TABLE core.notify_message
  ADD CONSTRAINT notify_message_channel_check CHECK (channel IN ('whatsapp', 'email', 'push')),
  ADD COLUMN delivered jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX notify_message_push_day_idx ON core.notify_message (person_id, sent_at)
  WHERE state = 'sent' AND channel = 'push';

-- Ruling 316: the Order updates group.
ALTER TABLE dealer.notify_pref DROP CONSTRAINT notify_pref_enabled_check;
ALTER TABLE dealer.notify_pref ADD CONSTRAINT notify_pref_enabled_check
  CHECK (enabled <@ ARRAY['documents', 'payments', 'offers', 'launches', 'deliveries', 'orders']);

-- Ruling 314: the worker says every minute whether each sender is on; the API offers push only
-- while the row is fresh.
CREATE TABLE core.push_channel (
  channel    text PRIMARY KEY CHECK (channel IN ('app', 'web')),
  mode       text NOT NULL CHECK (mode IN ('off', 'fake', 'live')),
  public_key text CHECK (public_key ~ '^[A-Za-z0-9_-]{87}$'),
  seen_at    timestamptz NOT NULL,
  CHECK (public_key IS NULL OR channel = 'web')
);
REVOKE ALL ON core.push_channel FROM PUBLIC, portal_api, portal_auth, portal_sync;
GRANT SELECT, INSERT, UPDATE ON core.push_channel TO portal_sync;
GRANT SELECT ON core.push_channel TO portal_auth;
