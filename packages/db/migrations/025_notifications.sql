-- Plan 10: notifications (rulings 183-196, docs/notifications-contract.md). 001-024 are immutable;
-- additive only. Every grant is explicit (001's "GRANT ... ON ALL TABLES" covered only the tables
-- that existed then).
--
-- dealer.*: per firm, FORCED RLS keyed on app.dealer_id exactly as 017 (one FOR ALL policy, so its
-- USING is also the WITH CHECK on insert). core.notify_*: the worker's own bookkeeping (portal_sync
-- only; portal_auth has USAGE on core and gets no table grant here). core.wa_stop: the numbers that
-- sent STOP to the notification number, written only through core.record_wa_keyword().
-- No column holds an amount, a price, stock or a link (Ruling 188, B7).

-- ---------------------------------------------------------------- dealer: the in-app list
-- One row per event per firm; event_key is the de-dup key (Ruling 186). Structured fields only:
-- the words are made by notificationText() in @mygronext/shared. doc_id ties an invoice or credit
-- note notice to its document (same firm, composite FK), so it goes when the document goes.
CREATE TABLE dealer.notification (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id    uuid NOT NULL REFERENCES core.firm (id),
  kind       text NOT NULL CHECK (kind IN ('invoice', 'credit_note', 'receipt', 'offer', 'launch',
                                           'dispatched', 'delivered')),
  event_key  text NOT NULL CHECK (event_key ~ '^[A-Za-z_]+:\S{1,64}$'),
  doc_id     uuid,
  doc_code   text CHECK (doc_code IN ('IN', 'CN', 'GR', 'RCT')),
  doc_number text CHECK (doc_number ~ '^[A-Za-z0-9/-]{1,20}$'),
  doc_date   date,
  -- offers: the offer code; launches: the item code (catalogue rows are the same for every firm).
  ref        text CHECK (length(ref) BETWEEN 1 AND 64),
  brand      text CHECK (length(brand) BETWEEN 1 AND 40),
  name       text CHECK (length(name) BETWEEN 1 AND 200),
  category   text CHECK (category IN ('IT', 'CE', 'SDA')),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- The worker has made this notice's message rows (or decided none are due).
  fanned_out boolean NOT NULL DEFAULT false,
  UNIQUE (firm_id, event_key),
  UNIQUE (id, firm_id),
  FOREIGN KEY (doc_id, firm_id) REFERENCES dealer.document (id, firm_id) ON DELETE CASCADE,
  CHECK ((kind IN ('offer', 'launch')) = (ref IS NOT NULL)),
  CHECK (kind IN ('offer', 'launch') OR (doc_code IS NOT NULL AND doc_number IS NOT NULL
                                         AND doc_date IS NOT NULL))
);
CREATE INDEX notification_firm_created_idx ON dealer.notification (firm_id, created_at DESC);
CREATE INDEX notification_fan_idx ON dealer.notification (created_at) WHERE NOT fanned_out;

-- Read state, per person (Ruling 189). The composite FK binds it to the notice's own firm.
CREATE TABLE dealer.notification_read (
  notification_id uuid NOT NULL,
  firm_id         uuid NOT NULL REFERENCES core.firm (id),
  person_id       uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  read_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, person_id),
  FOREIGN KEY (notification_id, firm_id) REFERENCES dealer.notification (id, firm_id)
    ON DELETE CASCADE
);
CREATE INDEX notification_read_person_idx ON dealer.notification_read (firm_id, person_id);

-- Message alert settings of one person for one firm (Ruling 192). No row = the defaults.
-- Quiet hours are minutes of the IST day; both null = none.
CREATE TABLE dealer.notify_pref (
  firm_id    uuid NOT NULL REFERENCES core.firm (id),
  person_id  uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  enabled    text[] NOT NULL
             CHECK (enabled <@ ARRAY['documents', 'payments', 'offers', 'launches', 'deliveries']),
  quiet_from smallint CHECK (quiet_from BETWEEN 0 AND 1439),
  quiet_to   smallint CHECK (quiet_to BETWEEN 0 AND 1439),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (firm_id, person_id),
  CHECK ((quiet_from IS NULL) = (quiet_to IS NULL)),
  CHECK (quiet_from IS DISTINCT FROM quiet_to OR quiet_from IS NULL)
);

ALTER TABLE dealer.notification ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.notification FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.notification
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

ALTER TABLE dealer.notification_read ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.notification_read FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.notification_read
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

ALTER TABLE dealer.notify_pref ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.notify_pref FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.notify_pref
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

-- The API reads the list and writes only read marks and settings; it never writes a notice.
GRANT SELECT (id, firm_id, kind, doc_id, doc_code, doc_number, doc_date, ref, brand, name,
              category, created_at)
  ON dealer.notification TO portal_api;
GRANT SELECT, INSERT (notification_id, firm_id, person_id) ON dealer.notification_read TO portal_api;
GRANT SELECT, INSERT (firm_id, person_id, enabled, quiet_from, quiet_to),
  UPDATE (enabled, quiet_from, quiet_to, updated_at)
  ON dealer.notify_pref TO portal_api;
-- The worker writes notices, marks the fan-out, prunes; it reads settings and never changes them.
GRANT SELECT, INSERT, DELETE, UPDATE (fanned_out) ON dealer.notification TO portal_sync;
GRANT SELECT, DELETE ON dealer.notification_read TO portal_sync;
GRANT SELECT, DELETE ON dealer.notify_pref TO portal_sync;

-- ---------------------------------------------------------------- core: worker bookkeeping
-- Ruling 186: the first derive of a firm records what exists (baseline) and notifies nothing.
CREATE TABLE core.notify_firm_state (
  firm_id     uuid PRIMARY KEY REFERENCES core.firm (id),
  baseline_at timestamptz NOT NULL
);
CREATE TABLE core.notify_seen (
  firm_id   uuid NOT NULL REFERENCES core.firm (id),
  event_key text NOT NULL,
  seen_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (firm_id, event_key)
);
-- Offers and launches are the same for every firm: seen once, then fanned out.
CREATE TABLE core.notify_global_state (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  baseline_at timestamptz NOT NULL
);
CREATE TABLE core.notify_global_seen (
  event_key text PRIMARY KEY,
  seen_at   timestamptz NOT NULL DEFAULT now()
);

-- The message outbox (Rulings 190-194): one row per notice, person and channel.
CREATE TABLE core.notify_message (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL,
  firm_id         uuid NOT NULL REFERENCES core.firm (id),
  person_id       uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  channel         text NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  state           text NOT NULL DEFAULT 'pending'
                  CHECK (state IN ('pending', 'sent', 'skipped', 'expired', 'failed')),
  -- Why a message was skipped or failed: a fixed word, never provider text.
  reason          text CHECK (reason ~ '^[a-z_]{1,40}$'),
  marketing       boolean NOT NULL,
  tries           int NOT NULL DEFAULT 0 CHECK (tries >= 0),
  next_at         timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,
  UNIQUE (notification_id, person_id, channel),
  FOREIGN KEY (notification_id, firm_id) REFERENCES dealer.notification (id, firm_id)
    ON DELETE CASCADE,
  CHECK ((state = 'sent') = (sent_at IS NOT NULL))
);
CREATE INDEX notify_message_due_idx ON core.notify_message (next_at) WHERE state = 'pending';
CREATE INDEX notify_message_person_idx ON core.notify_message (person_id, sent_at)
  WHERE state = 'sent' AND marketing;

GRANT SELECT, INSERT, UPDATE, DELETE ON core.notify_firm_state, core.notify_seen,
  core.notify_global_state, core.notify_global_seen, core.notify_message TO portal_sync;

-- ---------------------------------------------------------------- STOP (Ruling 193)
-- A number that sent STOP to the notification number gets no notification message until it
-- sends START. Kept when a firm is purged: it is the person's own choice.
CREATE TABLE core.wa_stop (
  mobile     text PRIMARY KEY CHECK (mobile ~ '^\+[1-9][0-9]{9,14}$'),
  stopped_at timestamptz NOT NULL
);
GRANT SELECT ON core.wa_stop TO portal_sync;

-- The API's webhook (portal_auth) records STOP and START here and nowhere else. A malformed
-- number is ignored (the webhook always answers 200, so Meta does not retry a refusal).
CREATE FUNCTION core.record_wa_keyword(p_mobile text, p_stop boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_mobile IS NULL OR p_mobile !~ '^\+[1-9][0-9]{9,14}$' OR p_stop IS NULL THEN
    RETURN;
  END IF;
  IF p_stop THEN
    INSERT INTO core.wa_stop (mobile, stopped_at) VALUES (p_mobile, pg_catalog.now())
      ON CONFLICT (mobile) DO NOTHING;
  ELSE
    DELETE FROM core.wa_stop WHERE mobile = p_mobile;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION core.record_wa_keyword(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.record_wa_keyword(text, boolean) TO portal_auth;
