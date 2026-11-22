-- Plan 13: the cart and order requests (rulings 239-268, docs/order-request-contract.md).
-- 001-027 are immutable; additive only. Every grant is explicit.
--
-- dealer.*: per firm, FORCED RLS keyed on app.dealer_id exactly as 017 (one FOR ALL policy, so its
-- USING is also the WITH CHECK on insert). Nothing here holds stock, availability or a reason:
-- the order count is `units` (as a bundle add-on's), and a declined line has an outcome only.
-- auth.order_confirm: the order confirmation code (Ruling 250), reached only through the
-- SECURITY DEFINER functions below, exactly as the login code (Ruling 64): the code is made in the
-- worker's memory and the table keeps its HMAC only.

-- ---------------------------------------------------------------- the cart (Rulings 242-246)
-- One cart per person per firm. `version` rises on every change, so a review of an earlier cart
-- can never be sent (the payload hash covers it). The cart is deleted when its order is sent; the
-- next add starts a new one with a new id.
CREATE TABLE dealer.cart (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id    uuid NOT NULL REFERENCES core.firm (id),
  person_id  uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  version    int NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (firm_id, person_id),
  UNIQUE (id, firm_id)
);

-- A line names the catalogue item by CODE (as bought_item does), so a catalogue run never breaks
-- it; the price is always recomputed from the catalogue (price_at_add only says it changed).
CREATE TABLE dealer.cart_line (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id      uuid NOT NULL,
  firm_id      uuid NOT NULL REFERENCES core.firm (id),
  item_code    text NOT NULL CHECK (length(item_code) BETWEEN 1 AND 64),
  units        smallint NOT NULL CHECK (units BETWEEN 1 AND 50),
  price_at_add numeric(14, 2) CHECK (price_at_add > 0),
  added_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cart_id, item_code),
  FOREIGN KEY (cart_id, firm_id) REFERENCES dealer.cart (id, firm_id) ON DELETE CASCADE
);
CREATE INDEX cart_line_cart_idx ON dealer.cart_line (cart_id, added_at);

-- ---------------------------------------------------------------- ship-to (Ruling 247)
-- The firm's SAP ship-to addresses (CRD1, AdresType 'S'), replaced by the account sync.
CREATE TABLE dealer.ship_to (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id     uuid NOT NULL REFERENCES core.firm (id),
  sap_address text NOT NULL CHECK (length(sap_address) BETWEEN 1 AND 50),
  lines       text[] NOT NULL CHECK (cardinality(lines) <= 4),
  is_default  boolean NOT NULL DEFAULT false,
  UNIQUE (firm_id, sap_address)
);

-- ---------------------------------------------------------------- orders (Rulings 248-257)
-- Written by the API (portal_api) at submit, under RLS; its state and push columns only by the
-- worker. (firm_id, person_id, payload_hash) is the idempotency key (Ruling 248): the same submit
-- again answers the same order.
CREATE TABLE dealer.order_request (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id           uuid NOT NULL REFERENCES core.firm (id),
  person_id         uuid NOT NULL REFERENCES auth.person (id),
  role              text NOT NULL CHECK (role IN ('owner', 'purchaser')),
  payload_hash      text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  units             int NOT NULL CHECK (units >= 1),
  line_count        smallint NOT NULL CHECK (line_count BETWEEN 1 AND 40),
  total_incl_gst    numeric(14, 2) NOT NULL CHECK (total_incl_gst > 0),
  ship_to_address   text NOT NULL CHECK (length(ship_to_address) BETWEEN 1 AND 50),
  ship_to_lines     text[] NOT NULL CHECK (cardinality(ship_to_lines) <= 4),
  remarks           text CHECK (length(remarks) BETWEEN 1 AND 600),
  partner_ref       text CHECK (partner_ref ~ '^[A-Za-z0-9][A-Za-z0-9 /._-]{0,29}$'),
  confirmed_by_code boolean NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  state             text NOT NULL DEFAULT 'received'
                    CHECK (state IN ('received', 'approved', 'on_hold', 'part_billed', 'billed',
                                     'cancelled', 'declined')),
  state_at          timestamptz NOT NULL DEFAULT now(),
  -- The push (worker): pending -> sent (Sales Connect acknowledged, sc_name set) or refused.
  push_state        text NOT NULL DEFAULT 'pending'
                    CHECK (push_state IN ('pending', 'sent', 'refused')),
  push_tries        int NOT NULL DEFAULT 0 CHECK (push_tries >= 0),
  next_push_at      timestamptz NOT NULL DEFAULT now(),
  pushed_at         timestamptz,
  sc_name           text CHECK (length(sc_name) BETWEEN 1 AND 64),
  status_checked_at timestamptz,
  UNIQUE (firm_id, person_id, payload_hash),
  UNIQUE (id, firm_id),
  CHECK ((push_state = 'sent') = (sc_name IS NOT NULL AND pushed_at IS NOT NULL))
);
CREATE INDEX order_request_firm_idx ON dealer.order_request (firm_id, created_at DESC);
CREATE INDEX order_request_push_idx ON dealer.order_request (next_push_at)
  WHERE push_state = 'pending';
CREATE INDEX order_request_open_idx ON dealer.order_request (status_checked_at NULLS FIRST)
  WHERE push_state = 'sent';

-- The lines as sent: the item and its price at request, frozen. The outcome comes back with the
-- status; there is no column for a reason.
CREATE TABLE dealer.order_line (
  order_id                uuid NOT NULL,
  firm_id                 uuid NOT NULL REFERENCES core.firm (id),
  line_no                 smallint NOT NULL CHECK (line_no BETWEEN 1 AND 40),
  item_code               text NOT NULL CHECK (length(item_code) BETWEEN 1 AND 64),
  item_name               text NOT NULL CHECK (length(item_name) BETWEEN 1 AND 200),
  brand                   text NOT NULL CHECK (length(brand) BETWEEN 1 AND 200),
  category                text NOT NULL CHECK (category IN ('IT', 'CE', 'SDA', 'OTHER')),
  units                   smallint NOT NULL CHECK (units BETWEEN 1 AND 50),
  unit_price_incl_gst     numeric(14, 2) NOT NULL CHECK (unit_price_incl_gst > 0),
  bundle_code             text CHECK (length(bundle_code) BETWEEN 1 AND 64),
  add_ons                 jsonb,
  outcome                 text NOT NULL DEFAULT 'pending'
                          CHECK (outcome IN ('pending', 'accepted', 'changed', 'declined')),
  approved_units          smallint CHECK (approved_units BETWEEN 0 AND 50),
  approved_unit_price     numeric(14, 2) CHECK (approved_unit_price > 0),
  PRIMARY KEY (order_id, line_no),
  FOREIGN KEY (order_id, firm_id) REFERENCES dealer.order_request (id, firm_id) ON DELETE CASCADE,
  CHECK ((bundle_code IS NULL) = (add_ons IS NULL))
);

-- The past steps of an order (no future step is ever shown).
CREATE TABLE dealer.order_event (
  order_id uuid NOT NULL,
  firm_id  uuid NOT NULL REFERENCES core.firm (id),
  state    text NOT NULL
           CHECK (state IN ('received', 'approved', 'on_hold', 'part_billed', 'billed',
                            'cancelled', 'declined')),
  at       timestamptz NOT NULL,
  PRIMARY KEY (order_id, state, at),
  FOREIGN KEY (order_id, firm_id) REFERENCES dealer.order_request (id, firm_id) ON DELETE CASCADE
);

-- The SAP invoices Sales Connect reports for an order (DocNum, the IN number partners see).
CREATE TABLE dealer.order_invoice (
  order_id uuid NOT NULL,
  firm_id  uuid NOT NULL REFERENCES core.firm (id),
  doc_num  text NOT NULL CHECK (doc_num ~ '^[0-9]{1,12}$'),
  doc_date date NOT NULL,
  PRIMARY KEY (order_id, doc_num),
  FOREIGN KEY (order_id, firm_id) REFERENCES dealer.order_request (id, firm_id) ON DELETE CASCADE
);

-- "Request cancel / change" (Ruling 257): to the salesperson, through the same signed channel.
CREATE TABLE dealer.order_change (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid NOT NULL,
  firm_id      uuid NOT NULL REFERENCES core.firm (id),
  person_id    uuid NOT NULL REFERENCES auth.person (id),
  role         text NOT NULL CHECK (role IN ('owner', 'purchaser')),
  type         text NOT NULL CHECK (type IN ('cancel', 'change')),
  body         text CHECK (length(body) BETWEEN 1 AND 600),
  state        text NOT NULL DEFAULT 'sent' CHECK (state IN ('sent', 'done', 'declined')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  push_state   text NOT NULL DEFAULT 'pending' CHECK (push_state IN ('pending', 'sent', 'refused')),
  push_tries   int NOT NULL DEFAULT 0 CHECK (push_tries >= 0),
  next_push_at timestamptz NOT NULL DEFAULT now(),
  pushed_at    timestamptz,
  sc_name      text CHECK (length(sc_name) BETWEEN 1 AND 64),
  FOREIGN KEY (order_id, firm_id) REFERENCES dealer.order_request (id, firm_id) ON DELETE CASCADE,
  CHECK ((push_state = 'sent') = (sc_name IS NOT NULL AND pushed_at IS NOT NULL)),
  CHECK (type = 'cancel' OR body IS NOT NULL)
);
CREATE INDEX order_change_order_idx ON dealer.order_change (order_id);
CREATE INDEX order_change_push_idx ON dealer.order_change (next_push_at)
  WHERE push_state = 'pending';

-- ---------------------------------------------------------------- row-level security
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cart', 'cart_line', 'ship_to', 'order_request', 'order_line',
                           'order_event', 'order_invoice', 'order_change'] LOOP
    EXECUTE format('ALTER TABLE dealer.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE dealer.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY dealer_scope ON dealer.%I
      USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid)$p$, t);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------- grants
-- The cart is the API's own (the worker only purges it).
GRANT SELECT, INSERT, UPDATE, DELETE ON dealer.cart, dealer.cart_line TO portal_api;
GRANT SELECT, DELETE ON dealer.cart, dealer.cart_line TO portal_sync;
GRANT SELECT ON dealer.ship_to TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON dealer.ship_to TO portal_sync;

-- The API inserts an order and its lines and reads them (never the push columns); it can neither
-- set a state nor mark one sent.
GRANT SELECT (id, firm_id, person_id, role, payload_hash, units, line_count, total_incl_gst,
              ship_to_address, ship_to_lines, remarks, partner_ref, confirmed_by_code, created_at,
              state, state_at, push_state),
  INSERT (firm_id, person_id, role, payload_hash, units, line_count, total_incl_gst,
          ship_to_address, ship_to_lines, remarks, partner_ref, confirmed_by_code)
  ON dealer.order_request TO portal_api;
GRANT SELECT,
  INSERT (order_id, firm_id, line_no, item_code, item_name, brand, category, units,
          unit_price_incl_gst, bundle_code, add_ons)
  ON dealer.order_line TO portal_api;
GRANT SELECT ON dealer.order_event, dealer.order_invoice TO portal_api;
GRANT SELECT (id, order_id, firm_id, person_id, role, type, body, state, created_at),
  INSERT (order_id, firm_id, person_id, role, type, body)
  ON dealer.order_change TO portal_api;

-- The worker reads all, updates states, outcomes and push columns (never what the partner sent)
-- and deletes for retention and purge; it never inserts an order or a request.
GRANT SELECT, DELETE,
  UPDATE (state, state_at, push_state, push_tries, next_push_at, pushed_at, sc_name,
          status_checked_at)
  ON dealer.order_request TO portal_sync;
GRANT SELECT, DELETE, UPDATE (outcome, approved_units, approved_unit_price)
  ON dealer.order_line TO portal_sync;
GRANT SELECT, INSERT, DELETE ON dealer.order_event, dealer.order_invoice TO portal_sync;
GRANT SELECT, DELETE,
  UPDATE (state, push_state, push_tries, next_push_at, pushed_at, sc_name)
  ON dealer.order_change TO portal_sync;

-- ---------------------------------------------------------------- notices (Ruling 259)
-- One more kind, `order`, in the in-app list only (no message alert in v1). Its notice names the
-- order and the state; the composite FK removes it with the order.
ALTER TABLE dealer.notification
  ADD COLUMN order_id uuid,
  ADD COLUMN order_state text
    CHECK (order_state IN ('received', 'approved', 'on_hold', 'part_billed', 'billed',
                           'cancelled', 'declined')),
  ADD CONSTRAINT notification_order_fk FOREIGN KEY (order_id, firm_id)
    REFERENCES dealer.order_request (id, firm_id) ON DELETE CASCADE;
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_catalog.pg_constraint
            WHERE conrelid = 'dealer.notification'::regclass AND contype = 'c'
              AND pg_catalog.pg_get_constraintdef(oid) LIKE '%kind%' LOOP
    EXECUTE format('ALTER TABLE dealer.notification DROP CONSTRAINT %I', c.conname);
  END LOOP;
END
$$;
ALTER TABLE dealer.notification
  ADD CONSTRAINT notification_kind_check
    CHECK (kind IN ('invoice', 'credit_note', 'receipt', 'offer', 'launch', 'dispatched',
                    'delivered', 'order')),
  ADD CONSTRAINT notification_ref_kind_check
    CHECK ((kind IN ('offer', 'launch')) = (ref IS NOT NULL)),
  ADD CONSTRAINT notification_fields_check
    CHECK ((kind = 'order') = (order_id IS NOT NULL AND order_state IS NOT NULL)
           AND (kind IN ('offer', 'launch', 'order')
                OR (doc_code IS NOT NULL AND doc_number IS NOT NULL AND doc_date IS NOT NULL)));
GRANT SELECT (order_id, order_state) ON dealer.notification TO portal_api;

-- ---------------------------------------------------------------- the confirmation code (250)
-- One live code per person; bound to the session's device, the firm and the hash of exactly the
-- order it confirms. 6 digits, 5 minutes, 3 tries, at most 5 a person per IST day, 60 s apart.
CREATE TABLE auth.order_confirm (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id    uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  device_id    uuid NOT NULL REFERENCES auth.trusted_device (id) ON DELETE CASCADE,
  firm_id      uuid NOT NULL REFERENCES core.firm (id),
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  code_hmac    bytea,
  send_state   text NOT NULL DEFAULT 'pending'
               CHECK (send_state IN ('pending', 'sending', 'sent', 'failed')),
  tries_left   int NOT NULL DEFAULT 3 CHECK (tries_left BETWEEN 0 AND 3),
  status       text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'used', 'void')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE UNIQUE INDEX order_confirm_one_live ON auth.order_confirm (person_id) WHERE status = 'live';
CREATE INDEX order_confirm_person ON auth.order_confirm (person_id, created_at);
CREATE INDEX order_confirm_pending ON auth.order_confirm (created_at) WHERE send_state = 'pending';

-- API. Outcomes: accepted | too_soon (a code was asked under 60 s ago) | limited (5 today) |
-- not_found (the person is not active or the device is not theirs). A new request voids the live
-- code. The worker makes the code (claim, then set) and wakes on otp_send, as for a login code.
CREATE FUNCTION auth.request_order_confirm(p_person uuid, p_device uuid, p_firm uuid,
                                           p_payload text)
RETURNS TABLE (outcome text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_now  timestamptz := pg_catalog.now();
  v_n    bigint;
  v_last timestamptz;
  v_exp  timestamptz;
BEGIN
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION '% must run in a read committed transaction',
      'auth.request_order_confirm' USING ERRCODE = 'invalid_transaction_state';
  END IF;
  IF p_payload IS NULL OR p_payload !~ '^[0-9a-f]{64}$' THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::timestamptz;
    RETURN;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.order_confirm'),
                                           pg_catalog.hashtext(p_person::text));
  PERFORM 1 FROM auth.person p
    JOIN auth.trusted_device d ON d.person_id = p.id AND d.id = p_device
    JOIN auth.membership m ON m.person_id = p.id AND m.firm_id = p_firm AND m.status = 'active'
   WHERE p.id = p_person AND p.status = 'active';
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::timestamptz;
    RETURN;
  END IF;
  SELECT count(*), max(c.created_at) INTO v_n, v_last FROM auth.order_confirm c
   WHERE c.person_id = p_person
     AND c.created_at >= (pg_catalog.date_trunc('day', v_now AT TIME ZONE 'Asia/Kolkata')
                          AT TIME ZONE 'Asia/Kolkata');
  IF v_last IS NOT NULL AND v_last > v_now - interval '60 seconds' THEN
    RETURN QUERY SELECT 'too_soon'::text, NULL::timestamptz;
    RETURN;
  END IF;
  IF v_n >= 5 THEN
    RETURN QUERY SELECT 'limited'::text, NULL::timestamptz;
    RETURN;
  END IF;
  UPDATE auth.order_confirm c SET status = 'void' WHERE c.person_id = p_person AND c.status = 'live';
  v_exp := v_now + interval '5 minutes';
  INSERT INTO auth.order_confirm (person_id, device_id, firm_id, payload_hash, expires_at)
  VALUES (p_person, p_device, p_firm, p_payload, v_exp);
  PERFORM pg_catalog.pg_notify('otp_send', '');
  RETURN QUERY SELECT 'accepted'::text, v_exp;
END
$$;

-- Worker: claims pending sends and gets the number to send to (the person's own mobile). It never
-- reads an HMAC. A row whose person is no longer active is marked failed instead.
CREATE FUNCTION auth.claim_order_confirm_sends(p_limit int)
RETURNS TABLE (confirm_id uuid, mobile text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  UPDATE auth.order_confirm c SET send_state = 'failed'
   WHERE c.send_state = 'pending' AND c.status = 'live'
     AND NOT EXISTS (SELECT 1 FROM auth.person p WHERE p.id = c.person_id AND p.status = 'active');
  RETURN QUERY
  WITH q AS (
    SELECT c.id FROM auth.order_confirm c
     WHERE c.send_state = 'pending' AND c.status = 'live' AND c.expires_at > pg_catalog.now()
     ORDER BY c.created_at
     LIMIT p_limit
     FOR UPDATE SKIP LOCKED),
  u AS (
    UPDATE auth.order_confirm c SET send_state = 'sending'
      FROM q WHERE c.id = q.id
    RETURNING c.id, c.person_id)
  SELECT u.id, p.mobile FROM u JOIN auth.person p ON p.id = u.person_id;
END
$$;

-- Worker: stores the code it made in memory as an HMAC (otp.secret, purpose 'order-confirm').
CREATE FUNCTION auth.set_order_confirm_code(p_confirm uuid, p_code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_key bytea;
BEGIN
  IF p_code IS NULL OR p_code !~ '^\d{6}$' THEN
    RETURN false;
  END IF;
  SELECT s.key INTO v_key FROM otp.secret s WHERE s.id = 1;
  UPDATE auth.order_confirm c
     SET code_hmac = otp.hmac(pg_catalog.convert_to('order-confirm|' || p_code, 'UTF8'), v_key,
                              'sha256'),
         send_state = 'sent'
   WHERE c.id = p_confirm AND c.send_state = 'sending' AND c.status = 'live'
     AND c.expires_at > pg_catalog.now();
  RETURN FOUND;
END
$$;

-- Worker: the send failed; the row stays live (any guess is wrong) until it expires.
CREATE FUNCTION auth.fail_order_confirm_send(p_confirm uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE auth.order_confirm c SET send_state = 'failed'
   WHERE c.id = p_confirm AND c.status = 'live';
END
$$;

-- API. Outcomes: ok (the code is used up) | wrong (tries_left = what is left; at 0 the code is
-- void) | expired (no live code for this person, device, firm and order).
CREATE FUNCTION auth.verify_order_confirm(p_person uuid, p_device uuid, p_firm uuid,
                                          p_payload text, p_code text)
RETURNS TABLE (outcome text, tries_left int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_ch  auth.order_confirm%ROWTYPE;
  v_key bytea;
BEGIN
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION '% must run in a read committed transaction',
      'auth.verify_order_confirm' USING ERRCODE = 'invalid_transaction_state';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mygronext.order_confirm'),
                                           pg_catalog.hashtext(p_person::text));
  SELECT * INTO v_ch FROM auth.order_confirm c
   WHERE c.person_id = p_person AND c.device_id = p_device AND c.firm_id = p_firm
     AND c.payload_hash = p_payload AND c.status = 'live' AND c.expires_at > v_now
     AND c.tries_left > 0
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'expired'::text, NULL::int;
    RETURN;
  END IF;
  SELECT s.key INTO v_key FROM otp.secret s WHERE s.id = 1;
  IF v_ch.code_hmac IS NOT NULL AND p_code ~ '^\d{6}$'
     AND otp.hmac(pg_catalog.convert_to('order-confirm|' || p_code, 'UTF8'), v_key, 'sha256')
         = v_ch.code_hmac THEN
    UPDATE auth.order_confirm c SET status = 'used' WHERE c.id = v_ch.id;
    RETURN QUERY SELECT 'ok'::text, v_ch.tries_left;
    RETURN;
  END IF;
  v_ch.tries_left := v_ch.tries_left - 1;
  UPDATE auth.order_confirm c
     SET tries_left = v_ch.tries_left,
         status = CASE WHEN v_ch.tries_left <= 0 THEN 'void' ELSE c.status END
   WHERE c.id = v_ch.id;
  RETURN QUERY SELECT 'wrong'::text, v_ch.tries_left;
END
$$;

-- Retention: body copied from 011; 028 adds the confirmation codes, deleted after 24 hours.
CREATE OR REPLACE FUNCTION auth.purge_login_records() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := pg_catalog.now();
BEGIN
  DELETE FROM otp.challenge c WHERE c.created_at < v_now - interval '24 hours';
  DELETE FROM otp.request_log r WHERE r.at < v_now - interval '24 hours';
  DELETE FROM otp.fail_log f WHERE f.at < v_now - interval '24 hours';
  DELETE FROM otp.number_lock nl WHERE nl.locked_until < v_now;
  DELETE FROM otp.burnt_code b WHERE b.at < v_now - interval '24 hours';
  DELETE FROM auth.trusted_device d WHERE d.last_used_at < v_now - interval '90 days';
  DELETE FROM auth.message_outbox o WHERE o.sent_at < v_now - interval '30 days';
  DELETE FROM auth.order_confirm oc WHERE oc.created_at < v_now - interval '24 hours';
END
$$;

REVOKE EXECUTE ON FUNCTION
  auth.request_order_confirm(uuid, uuid, uuid, text),
  auth.claim_order_confirm_sends(int),
  auth.set_order_confirm_code(uuid, text),
  auth.fail_order_confirm_send(uuid),
  auth.verify_order_confirm(uuid, uuid, uuid, text, text)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  auth.request_order_confirm(uuid, uuid, uuid, text),
  auth.verify_order_confirm(uuid, uuid, uuid, text, text)
TO portal_auth;
GRANT EXECUTE ON FUNCTION
  auth.claim_order_confirm_sends(int),
  auth.set_order_confirm_code(uuid, text),
  auth.fail_order_confirm_send(uuid)
TO portal_sync;
