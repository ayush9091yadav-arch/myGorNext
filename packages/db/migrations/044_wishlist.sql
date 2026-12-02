-- 044: the Wish List and "Saved for later" (owner 23-11-2026, Ruling 400). 001-043 are untouched.
--
-- Both are per person within the firm, exactly as the cart (028, Ruling 242): FORCED RLS keyed on
-- app.dealer_id (one FOR ALL policy, so its USING is also the WITH CHECK on insert), and the API
-- reads and writes only the session person's rows. A row names the catalogue item by CODE (as
-- cart_line and bought_item do), so a catalogue run never breaks it; when the item is no longer
-- in the catalogue the row stays and is shown as "Currently unavailable" (wish_item) or "No
-- longer offered by GroNext" (saved_line), with the name it had when it was added. Nothing here
-- holds a price, stock or availability. At most 200 rows per person per firm in each table (the
-- API checks it under a lock; see WISHLIST_MAX / SAVED_MAX in @mygronext/shared).

CREATE TABLE dealer.wish_item (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id    uuid NOT NULL REFERENCES core.firm (id),
  person_id  uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  item_code  text NOT NULL CHECK (length(item_code) BETWEEN 1 AND 64),
  -- The name and brand when it was added, shown only once the item has left the catalogue.
  item_name  text NOT NULL CHECK (length(item_name) BETWEEN 1 AND 200),
  brand      text NOT NULL DEFAULT '' CHECK (length(brand) <= 100),
  added_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (firm_id, person_id, item_code)
);
CREATE INDEX wish_item_person_idx ON dealer.wish_item (firm_id, person_id, added_at);

-- A cart line moved out of the cart ("Save for later"), with its units (1-50, as a cart line).
-- "Move to cart" puts it back as a cart line and deletes this row.
CREATE TABLE dealer.saved_line (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id    uuid NOT NULL REFERENCES core.firm (id),
  person_id  uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  item_code  text NOT NULL CHECK (length(item_code) BETWEEN 1 AND 64),
  item_name  text NOT NULL CHECK (length(item_name) BETWEEN 1 AND 200),
  brand      text NOT NULL DEFAULT '' CHECK (length(brand) <= 100),
  units      smallint NOT NULL CHECK (units BETWEEN 1 AND 50),
  saved_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (firm_id, person_id, item_code)
);
CREATE INDEX saved_line_person_idx ON dealer.saved_line (firm_id, person_id, saved_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wish_item', 'saved_line'] LOOP
    EXECUTE format('ALTER TABLE dealer.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE dealer.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY dealer_scope ON dealer.%I
      USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid)$p$, t);
  END LOOP;
END
$$;

-- The API's own, as the cart; the worker only purges them with the firm's account (Ruling 267).
GRANT SELECT, INSERT, UPDATE, DELETE ON dealer.wish_item, dealer.saved_line TO portal_api;
GRANT SELECT, DELETE ON dealer.wish_item, dealer.saved_line TO portal_sync;

-- ---------------------------------------------------------------- usage events (Ruling 398)
-- Four more kinds: wishlist_add, wishlist_remove, save_for_later, move_to_cart.
ALTER TABLE analytics.event DROP CONSTRAINT event_kind_check;
ALTER TABLE analytics.event ADD CONSTRAINT event_kind_check CHECK (kind IN (
  'login', 'session_resume', 'search',
  'product_view', 'category_view', 'group_view', 'brand_view',
  'offer_view', 'offer_list_view',
  'cart_add', 'cart_remove', 'cart_qty',
  'wishlist_add', 'wishlist_remove', 'save_for_later', 'move_to_cart',
  'order_placed', 'order_view',
  'document_view', 'document_download', 'ledger_view', 'ledger_download',
  'outstanding_view', 'notification_open',
  -- reserved for the scheme module (never written until its ruling)
  'scheme_view', 'scheme_join', 'scheme_progress_view'));
