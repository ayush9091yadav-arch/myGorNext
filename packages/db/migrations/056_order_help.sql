-- 056: "Help with this order" (owner 23-11-2026, Ruling 405; docs/order-request-contract.md section 9).
-- 001-055 are untouched; additive only.
--
-- A partner who can see an order (Owner, Purchaser) asks GroNext for help with it. Sales Connect stores
-- it as a Partner Issue (never an RMA); its status and the replies a person marked for the partner come
-- back through the status pull. All three tables are per firm: FORCED RLS keyed on app.dealer_id as 017,
-- every grant explicit, and each hangs off its order (composite FK, so the order's firm is the row's).

-- Written by the API (portal_api) under RLS: order, firm, person, role, type, note and photo count only;
-- the times and the status are the database's defaults, so the API can neither backdate an issue nor
-- close it. The row is also the outbox of the signed push (push_* columns, portal_sync only).
CREATE TABLE dealer.order_issue (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id          uuid NOT NULL,
  firm_id           uuid NOT NULL REFERENCES core.firm (id),
  person_id         uuid NOT NULL REFERENCES auth.person (id),
  role              text NOT NULL CHECK (role IN ('owner', 'purchaser')),
  type              text NOT NULL CHECK (type IN ('missing_item', 'damaged_item', 'wrong_item',
                                                  'delivery_delay', 'invoice_price', 'other')),
  -- Plain text, cleaned by the API (1-500 characters); never rendered as HTML anywhere.
  body              text CHECK (length(body) BETWEEN 1 AND 1000),
  photo_count       smallint NOT NULL DEFAULT 0 CHECK (photo_count BETWEEN 0 AND 4),
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  status_at         timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  -- The push (worker): pending -> sent (Sales Connect acknowledged, sc_name set) or refused.
  push_state        text NOT NULL DEFAULT 'pending'
                    CHECK (push_state IN ('pending', 'sent', 'refused')),
  push_tries        int NOT NULL DEFAULT 0 CHECK (push_tries >= 0),
  next_push_at      timestamptz NOT NULL DEFAULT now(),
  pushed_at         timestamptz,
  sc_name           text CHECK (length(sc_name) BETWEEN 1 AND 64),
  status_checked_at timestamptz,
  UNIQUE (id, firm_id),
  FOREIGN KEY (order_id, firm_id) REFERENCES dealer.order_request (id, firm_id) ON DELETE CASCADE,
  CHECK ((push_state = 'sent') = (sc_name IS NOT NULL AND pushed_at IS NOT NULL))
);
CREATE INDEX order_issue_order_idx ON dealer.order_issue (order_id, created_at);
CREATE INDEX order_issue_firm_idx ON dealer.order_issue (firm_id, created_at DESC);
CREATE INDEX order_issue_push_idx ON dealer.order_issue (next_push_at) WHERE push_state = 'pending';
CREATE INDEX order_issue_follow_idx ON dealer.order_issue (status_checked_at NULLS FIRST)
  WHERE push_state = 'sent';

-- The photos as sent, until Sales Connect acknowledged the issue: the worker deletes them with the ack
-- (Sales Connect keeps them as the issue's private files). The API may only add them, never read
-- them back; nothing in the portal shows them.
CREATE TABLE dealer.order_issue_photo (
  issue_id     uuid NOT NULL,
  firm_id      uuid NOT NULL REFERENCES core.firm (id),
  n            smallint NOT NULL CHECK (n BETWEEN 1 AND 4),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes        bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 1048576),
  PRIMARY KEY (issue_id, n),
  FOREIGN KEY (issue_id, firm_id) REFERENCES dealer.order_issue (id, firm_id) ON DELETE CASCADE
);

-- GroNext's replies, ONLY those a person in Sales Connect marked for the partner (the wire carries no
-- other comment, no author and no closing note). Written by the worker, read by the API.
CREATE TABLE dealer.order_issue_reply (
  issue_id uuid NOT NULL,
  firm_id  uuid NOT NULL REFERENCES core.firm (id),
  sc_id    text NOT NULL CHECK (length(sc_id) BETWEEN 1 AND 64),
  body     text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  at       timestamptz NOT NULL,
  PRIMARY KEY (issue_id, sc_id),
  FOREIGN KEY (issue_id, firm_id) REFERENCES dealer.order_issue (id, firm_id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------- row-level security
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['order_issue', 'order_issue_photo', 'order_issue_reply'] LOOP
    EXECUTE format('ALTER TABLE dealer.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE dealer.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY dealer_scope ON dealer.%I
      USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid)$p$, t);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------- grants
GRANT SELECT (id, order_id, firm_id, person_id, role, type, body, photo_count, status, status_at,
              created_at, push_state),
  INSERT (order_id, firm_id, person_id, role, type, body, photo_count)
  ON dealer.order_issue TO portal_api;
GRANT INSERT ON dealer.order_issue_photo TO portal_api;
GRANT SELECT ON dealer.order_issue_reply TO portal_api;

GRANT SELECT, DELETE,
  UPDATE (status, status_at, push_state, push_tries, next_push_at, pushed_at, sc_name,
          status_checked_at)
  ON dealer.order_issue TO portal_sync;
GRANT SELECT, DELETE ON dealer.order_issue_photo TO portal_sync;
GRANT SELECT, INSERT, DELETE ON dealer.order_issue_reply TO portal_sync;

-- ---------------------------------------------------------------- notices
-- One more in-app kind, `issue`: GroNext replied to, or closed, a request for help on an order. The
-- notice names the order (order_id) and what happened (issue_event), never the words; the FK removes
-- it with the issue.
ALTER TABLE dealer.notification
  ADD COLUMN issue_id uuid,
  ADD COLUMN issue_event text CHECK (issue_event IN ('reply', 'closed')),
  ADD CONSTRAINT notification_issue_fk FOREIGN KEY (issue_id, firm_id)
    REFERENCES dealer.order_issue (id, firm_id) ON DELETE CASCADE;
-- The kind lists keep 045's `letter` (Ruling 401).
ALTER TABLE dealer.notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE dealer.notification DROP CONSTRAINT notification_ref_kind_check;
ALTER TABLE dealer.notification DROP CONSTRAINT notification_fields_check;
ALTER TABLE dealer.notification
  ADD CONSTRAINT notification_kind_check
    CHECK (kind IN ('invoice', 'credit_note', 'receipt', 'offer', 'launch', 'dispatched',
                    'delivered', 'order', 'letter', 'issue')),
  ADD CONSTRAINT notification_ref_kind_check
    CHECK ((kind IN ('offer', 'launch', 'letter')) = (ref IS NOT NULL)),
  ADD CONSTRAINT notification_fields_check
    CHECK ((kind = 'order') = (order_id IS NOT NULL AND order_state IS NOT NULL
                                AND issue_id IS NULL)
           AND (kind = 'issue') = (order_id IS NOT NULL AND issue_id IS NOT NULL
                                   AND issue_event IS NOT NULL AND order_state IS NULL)
           AND (kind IN ('offer', 'launch', 'order', 'letter', 'issue')
                OR (doc_code IS NOT NULL AND doc_number IS NOT NULL AND doc_date IS NOT NULL)));
GRANT SELECT (issue_id, issue_event) ON dealer.notification TO portal_api;

-- ---------------------------------------------------------------- usage events (Ruling 398)
-- One more server event: issue_raised (the type and the photo count only, never the note).
-- ADDITIVE, as 053: reads the kinds the check allows now and adds this one.
DO $$
DECLARE
  c record;
  kinds text[] := ARRAY['issue_raised'];
  k text;
BEGIN
  FOR c IN SELECT conname, pg_catalog.pg_get_constraintdef(oid) AS def
             FROM pg_catalog.pg_constraint
            WHERE conrelid = 'analytics.event'::regclass AND contype = 'c'
              AND pg_catalog.pg_get_constraintdef(oid) LIKE '%session_resume%' LOOP
    FOR k IN SELECT m[1] FROM pg_catalog.regexp_matches(c.def, '''([a-z_]+)''', 'g') AS m LOOP
      IF NOT k = ANY (kinds) THEN
        kinds := kinds || k;
      END IF;
    END LOOP;
    EXECUTE format('ALTER TABLE analytics.event DROP CONSTRAINT %I', c.conname);
  END LOOP;
  EXECUTE format('ALTER TABLE analytics.event ADD CONSTRAINT event_kind_check CHECK (kind IN (%s))',
    (SELECT pg_catalog.string_agg(pg_catalog.quote_literal(x), ', ') FROM unnest(kinds) AS x));
END
$$;
