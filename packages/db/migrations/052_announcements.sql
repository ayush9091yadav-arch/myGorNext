-- 052: the announcement bar (Ruling 411, decided on the owner's behalf 23-11-2026;
-- docs/announcements-contract.md, SC-9 v1). 001-044 are untouched; 045-051 are other branches'.
--
-- An announcement is content (catalogue schema, as offers and letters); who may see one is per
-- firm (dealer schema, canonical firm-key RLS): `audience_all` (every firm, now and later) or one
-- dealer.announcement_firm row per firm. catalogue.announcement carries RLS keyed on
-- app.dealer_id through announcement_firm, so another firm's announcement is invisible to the
-- database itself. A dismissal (the ×) is per person within the firm, as the cart and the Wish
-- List (Rulings 242, 400); it goes with its announcement (cascade) when Sales Connect withdraws
-- it or it expires. Nothing here holds a price, a scheme value or an approval status.
--
--   portal_api   SELECT on the announcement tables (RLS); SELECT, INSERT its own dismissals.
--   portal_sync  (BYPASSRLS) writes the announcements and their audience; reads and purges
--                dismissals (with the firm's account, Ruling 267).

CREATE TABLE catalogue.announcement (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9._-]{1,64}$'),
  text         text NOT NULL CHECK (length(text) BETWEEN 1 AND 140),
  priority     text NOT NULL CHECK (priority IN ('urgent', 'normal')),
  link_target  text CHECK (link_target IN ('product', 'offer', 'brand', 'letter', 'orders',
                                           'outstanding', 'help')),
  link_ref     text CHECK (length(link_ref) BETWEEN 1 AND 64),
  valid_from   date NOT NULL,
  valid_till   date NOT NULL,
  published_at timestamptz NOT NULL,
  audience_all boolean NOT NULL,
  CHECK (valid_from <= valid_till AND valid_till - valid_from <= 30),
  CHECK (link_target IS NOT NULL OR link_ref IS NULL),
  CHECK ((link_target IN ('orders', 'outstanding')) IS NOT TRUE OR link_ref IS NULL),
  CHECK ((link_target IN ('product', 'offer', 'brand', 'letter', 'help')) IS NOT TRUE
         OR link_ref IS NOT NULL)
);

CREATE TABLE dealer.announcement_firm (
  announcement_id uuid NOT NULL REFERENCES catalogue.announcement (id) ON DELETE CASCADE,
  firm_id         uuid NOT NULL REFERENCES core.firm (id) ON DELETE CASCADE,
  PRIMARY KEY (announcement_id, firm_id)
);
CREATE INDEX announcement_firm_firm_idx ON dealer.announcement_firm (firm_id);

-- The ×, per person within the firm; the API checks the announcement is visible first.
CREATE TABLE dealer.announcement_dismissal (
  announcement_id uuid NOT NULL REFERENCES catalogue.announcement (id) ON DELETE CASCADE,
  firm_id         uuid NOT NULL REFERENCES core.firm (id) ON DELETE CASCADE,
  person_id       uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  dismissed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (announcement_id, person_id, firm_id)
);
CREATE INDEX announcement_dismissal_person_idx
  ON dealer.announcement_dismissal (firm_id, person_id);

CREATE TABLE catalogue.announcement_sync_state (
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  synced_at     timestamptz NOT NULL,
  announcements int NOT NULL
);

-- ---------------------------------------------------------------- row-level security
ALTER TABLE catalogue.announcement ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogue.announcement FORCE ROW LEVEL SECURITY;
CREATE POLICY announcement_audience ON catalogue.announcement
  USING (nullif(pg_catalog.current_setting('app.dealer_id', true), '') IS NOT NULL
         AND (audience_all OR EXISTS (
               SELECT 1 FROM dealer.announcement_firm f
                WHERE f.announcement_id = announcement.id
                  AND f.firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid)));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['announcement_firm', 'announcement_dismissal'] LOOP
    EXECUTE format('ALTER TABLE dealer.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE dealer.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY dealer_scope ON dealer.%I
      USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid)$p$, t);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------- grants
GRANT SELECT ON catalogue.announcement, dealer.announcement_firm TO portal_api;
GRANT SELECT, INSERT (announcement_id, firm_id, person_id) ON dealer.announcement_dismissal
  TO portal_api;
-- The as-of time only (the same for every firm).
GRANT SELECT (id, synced_at) ON catalogue.announcement_sync_state TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.announcement, dealer.announcement_firm,
  catalogue.announcement_sync_state TO portal_sync;
GRANT SELECT, DELETE ON dealer.announcement_dismissal TO portal_sync;

-- ---------------------------------------------------------------- usage events (Ruling 398)
-- Two more kinds, announcement_view (client) and announcement_dismiss (API), and the subject
-- type `announcement`. Ruling 401's letter kinds are listed too, so whichever of 045 and 052
-- runs last keeps both branches' kinds.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_catalog.pg_constraint
            WHERE conrelid = 'analytics.event'::regclass AND contype = 'c'
              AND (pg_catalog.pg_get_constraintdef(oid) LIKE '%session_resume%'
                   OR pg_catalog.pg_get_constraintdef(oid) LIKE '%''notification''%') LOOP
    EXECUTE format('ALTER TABLE analytics.event DROP CONSTRAINT %I', c.conname);
  END LOOP;
END
$$;
ALTER TABLE analytics.event ADD CONSTRAINT event_kind_check
  CHECK (kind IN (
    'login', 'session_resume', 'search',
    'product_view', 'category_view', 'group_view', 'brand_view',
    'offer_view', 'offer_list_view',
    'cart_add', 'cart_remove', 'cart_qty',
    -- Ruling 400 (migration 044): kept
    'wishlist_add', 'wishlist_remove', 'save_for_later', 'move_to_cart',
    'order_placed', 'order_view',
    'document_view', 'document_download', 'ledger_view', 'ledger_download',
    'outstanding_view', 'notification_open',
    -- Ruling 401 (migration 045, letters)
    'letter_view', 'letter_download',
    -- Ruling 411 (this migration)
    'announcement_view', 'announcement_dismiss',
    'scheme_view', 'scheme_join', 'scheme_progress_view'));
ALTER TABLE analytics.event ADD CONSTRAINT event_subject_type_check
  CHECK (subject_type IN ('product', 'category', 'group', 'brand', 'offer', 'order', 'document',
                          'notification', 'scheme', 'letter', 'announcement'));
