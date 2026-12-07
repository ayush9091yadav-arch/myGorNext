-- 085: GroNext Schemes (feed docs/schemes-contract.md). 001-084 are untouched; additive only.
--
-- Sales Connect's Scheme Master is the master; myGroNext only READS it through the signed schemes
-- feed (sync worker, portal_sync). Three shared catalogue tables (the same for every partner, no
-- firm, no RLS, joined to the catalogue by item CODE) and two per-firm dealer tables (FORCED RLS
-- on firm_id, exactly as the other dealer.* tables). A firm sees a scheme only when the feed gave
-- it a progress row (that is the eligibility, decided in Sales Connect), so the API always starts
-- from dealer.scheme_progress. No NLC, cost, brand funding, deviation, internal title or
-- approver column exists: the feed never carries one.

CREATE TABLE catalogue.scheme (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9._-]{1,64}$'),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  kind        text NOT NULL CHECK (kind IN ('price_support', 'buy_x_get_y', 'target_slab')),
  status      text NOT NULL CHECK (status IN ('active', 'paused')),
  brand       text CHECK (length(brand) <= 100),
  category    text CHECK (category IN ('IT', 'CE', 'SDA')),
  valid_from  date NOT NULL,
  valid_to    date NOT NULL,
  terms       text[] NOT NULL DEFAULT '{}',
  letter_url  text CHECK (length(letter_url) <= 500),
  limit_scope text NOT NULL DEFAULT 'none'
              CHECK (limit_scope IN ('none', 'per_partner', 'per_partner_product')),
  limit_qty   int CHECK (limit_qty > 0),
  CHECK (valid_to >= valid_from)
);
CREATE INDEX scheme_valid_to_idx ON catalogue.scheme (valid_to);

CREATE TABLE catalogue.scheme_slab (
  scheme_id       uuid NOT NULL REFERENCES catalogue.scheme (id) ON DELETE CASCADE,
  ord             smallint NOT NULL CHECK (ord BETWEEN 0 AND 49),
  from_qty        int CHECK (from_qty >= 0),
  to_qty          int CHECK (to_qty >= 0),
  from_value      numeric(14, 2) CHECK (from_value >= 0),
  support_per_unit numeric(14, 2) CHECK (support_per_unit >= 0),
  block_size      int CHECK (block_size > 0),
  free_qty        int CHECK (free_qty > 0),
  free_item_code  text CHECK (length(free_item_code) <= 64),
  free_item_name  text CHECK (length(free_item_name) <= 200),
  reward_options  text[] NOT NULL DEFAULT '{}',
  cn_amount       numeric(14, 2) CHECK (cn_amount >= 0),
  reward_text     text CHECK (length(reward_text) <= 300),
  PRIMARY KEY (scheme_id, ord),
  CHECK (reward_options <@ ARRAY['cn', 'free', 'trip']::text[])
);

-- The item codes in the scheme's pool (resolved by Sales Connect, at most 2000).
CREATE TABLE catalogue.scheme_item (
  scheme_id uuid NOT NULL REFERENCES catalogue.scheme (id) ON DELETE CASCADE,
  item_code text NOT NULL CHECK (length(item_code) BETWEEN 1 AND 64),
  PRIMARY KEY (scheme_id, item_code)
);
CREATE INDEX scheme_item_code_idx ON catalogue.scheme_item (item_code);

-- One row: the last good schemes run (over 24 hours old, nothing is shown).
CREATE TABLE catalogue.scheme_sync_state (
  id        boolean PRIMARY KEY DEFAULT true CHECK (id),
  synced_at timestamptz NOT NULL,
  schemes   int NOT NULL CHECK (schemes >= 0),
  progress  int NOT NULL CHECK (progress >= 0)
);

-- ---------------------------------------------------------------- per firm (RLS)
-- One row per eligible (firm, scheme); counted figures are net of returns, as Sales Connect
-- sends them. Amounts are rupees; units are whole units.
CREATE TABLE dealer.scheme_progress (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id               uuid NOT NULL REFERENCES core.firm (id) ON DELETE CASCADE,
  scheme_id             uuid NOT NULL REFERENCES catalogue.scheme (id) ON DELETE CASCADE,
  units                 int NOT NULL DEFAULT 0 CHECK (units >= 0),
  value                 numeric(16, 2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  current_slab          int CHECK (current_slab >= 0),
  next_gap_units        int CHECK (next_gap_units >= 0),
  next_gap_value        numeric(16, 2) CHECK (next_gap_value >= 0),
  blocks_done           int NOT NULL DEFAULT 0 CHECK (blocks_done >= 0),
  blocks_waiting_choice int NOT NULL DEFAULT 0 CHECK (blocks_waiting_choice >= 0),
  earned_amount         numeric(16, 2) NOT NULL DEFAULT 0,
  on_hold_amount        numeric(16, 2) NOT NULL DEFAULT 0,
  adjusted_amount       numeric(16, 2) NOT NULL DEFAULT 0,
  reward_choice         text CHECK (reward_choice IN ('cn', 'free', 'trip')),
  settled               boolean NOT NULL DEFAULT false,
  updated_at            timestamptz NOT NULL,
  UNIQUE (firm_id, scheme_id)
);
CREATE INDEX scheme_progress_scheme_idx ON dealer.scheme_progress (scheme_id);

-- The tracking ledger: one row per counted/returned/free-piece/earned/adjusted line.
CREATE TABLE dealer.scheme_line (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  progress_id uuid NOT NULL REFERENCES dealer.scheme_progress (id) ON DELETE CASCADE,
  firm_id     uuid NOT NULL REFERENCES core.firm (id) ON DELETE CASCADE,
  ord         int NOT NULL CHECK (ord >= 0),
  line_date   date NOT NULL,
  doc         text NOT NULL CHECK (length(doc) BETWEEN 1 AND 64),
  units       int NOT NULL,
  effect      text NOT NULL
              CHECK (effect IN ('counted', 'returned', 'free_piece', 'earned', 'adjusted')),
  amount      numeric(16, 2),
  UNIQUE (progress_id, ord)
);
CREATE INDEX scheme_line_firm_idx ON dealer.scheme_line (firm_id);

-- Pop-ups already shown, per person within the firm. kind: 'intro', 'm<n>' (milestone n reached),
-- 'e<YYYYMMDD>' (ending-soon, that IST day). The scheme is held by CODE so a re-sync never loses it.
CREATE TABLE dealer.scheme_seen (
  firm_id     uuid NOT NULL REFERENCES core.firm (id) ON DELETE CASCADE,
  person_id   uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  scheme_code text NOT NULL CHECK (scheme_code ~ '^[A-Za-z0-9._-]{1,64}$'),
  kind        text NOT NULL CHECK (kind ~ '^(intro|m[0-9]{1,4}|e[0-9]{8})$'),
  seen_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person_id, firm_id, scheme_code, kind)
);
CREATE INDEX scheme_seen_firm_idx ON dealer.scheme_seen (firm_id, person_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['scheme_progress', 'scheme_line', 'scheme_seen'] LOOP
    EXECUTE format('ALTER TABLE dealer.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE dealer.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY dealer_scope ON dealer.%I
      USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid)$p$, t);
  END LOOP;
END
$$;

GRANT SELECT ON catalogue.scheme, catalogue.scheme_slab, catalogue.scheme_item,
  catalogue.scheme_sync_state, dealer.scheme_progress, dealer.scheme_line TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.scheme, catalogue.scheme_slab,
  catalogue.scheme_item, catalogue.scheme_sync_state, dealer.scheme_progress,
  dealer.scheme_line TO portal_sync;
-- The pop-up record is the API's (the person's own); the worker only purges it with the account.
GRANT SELECT, INSERT ON dealer.scheme_seen TO portal_api;
GRANT SELECT, DELETE ON dealer.scheme_seen TO portal_sync;

-- ---------------------------------------------------------------- notices
-- One more kind, `scheme`: a new scheme for the firm, a reward reached, the reward confirmed by
-- GroNext, a scheme ending soon (scheme_event). It names the scheme by CODE (ref) and carries the
-- partner title (name, plain-text checked by the worker); no amount column exists. The worker
-- writes it (fanned_out = false, so the push fan-out applies the group, quiet hours and caps).
-- The constraints are 080's (which added `broadcast`) with `scheme` added.
ALTER TABLE dealer.notification
  ADD COLUMN scheme_event text CHECK (scheme_event IN ('new', 'reward', 'confirmed', 'ending'));
ALTER TABLE dealer.notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE dealer.notification DROP CONSTRAINT notification_ref_kind_check;
ALTER TABLE dealer.notification DROP CONSTRAINT notification_fields_check;
ALTER TABLE dealer.notification
  ADD CONSTRAINT notification_kind_check
    CHECK (kind IN ('invoice', 'credit_note', 'receipt', 'offer', 'launch', 'dispatched',
                    'delivered', 'order', 'letter', 'issue', 'broadcast', 'scheme')),
  ADD CONSTRAINT notification_ref_kind_check
    CHECK (kind = 'broadcast'
           OR (kind IN ('offer', 'launch', 'letter', 'scheme')) = (ref IS NOT NULL)),
  ADD CONSTRAINT notification_fields_check
    CHECK ((kind = 'order') = (order_id IS NOT NULL AND order_state IS NOT NULL
                                AND issue_id IS NULL)
           AND (kind = 'issue') = (order_id IS NOT NULL AND issue_id IS NOT NULL
                                   AND issue_event IS NOT NULL AND order_state IS NULL)
           AND (kind = 'scheme') = (scheme_event IS NOT NULL)
           AND (kind = 'broadcast') = (opens IS NOT NULL AND body IS NOT NULL
                                       AND broadcast_type IS NOT NULL AND name IS NOT NULL)
           AND (opens IS NULL OR (opens = 'home') = (ref IS NULL))
           AND (kind = 'broadcast' OR (opens IS NULL AND body IS NULL AND broadcast_type IS NULL))
           AND (kind IN ('offer', 'launch', 'order', 'letter', 'issue', 'broadcast', 'scheme')
                OR (doc_code IS NOT NULL AND doc_number IS NOT NULL AND doc_date IS NOT NULL)));
GRANT SELECT (scheme_event) ON dealer.notification TO portal_api;

-- A new alert group, `schemes` (push only, on by default, as `orders` in 065): people who already
-- saved their settings get it on too (it did not exist when they chose; they can turn it off).
-- Installed 1.0.1 apps never see the group (the API lists it only to a client that reads it).
ALTER TABLE dealer.notify_pref DROP CONSTRAINT notify_pref_enabled_check;
ALTER TABLE dealer.notify_pref ADD CONSTRAINT notify_pref_enabled_check
  CHECK (enabled <@ ARRAY['documents', 'payments', 'offers', 'launches', 'deliveries', 'orders',
                          'schemes']);
-- notify_pref is FORCE RLS (even the owner sees no row without a firm), so RLS is lifted for this
-- one statement and forced again at once, inside the migration's transaction.
ALTER TABLE dealer.notify_pref NO FORCE ROW LEVEL SECURITY;
UPDATE dealer.notify_pref SET enabled = enabled || ARRAY['schemes']
 WHERE NOT ('schemes' = ANY (enabled));
ALTER TABLE dealer.notify_pref FORCE ROW LEVEL SECURITY;
