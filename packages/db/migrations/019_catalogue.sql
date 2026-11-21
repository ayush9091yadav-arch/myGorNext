-- Plan 6 catalogue (decisions 101-111). 001-018 are immutable; additive only.
-- Numbering: plan 4's paused branch also has a 019/020. Whichever branch merges second renumbers
-- its files (this one would become 021) and notes it here.
--
-- catalogue.*: the listed products from the SC-2 feed, replaced by the sync worker (portal_sync)
-- in one transaction per good run and read by the API (portal_api). They are the same for every
-- partner, so they carry no firm and no RLS. Partners never see stock or availability, so no
-- such column exists anywhere (decision 104); prices are the GST-inclusive partner NLC only.
-- dealer.price_view and dealer.bought_item are per firm: FORCED RLS keyed on app.dealer_id
-- exactly as 017 (one FOR ALL policy, so its USING is also the WITH CHECK on insert).
-- 001's "GRANT ... ON ALL TABLES" covered only the tables that existed then: every grant here is
-- explicit.

CREATE SCHEMA catalogue;

-- Trigram matching for model fragments ("i5 16gb 512", decision 108). pg_trgm is a trusted
-- extension, so portal_owner (CREATE on the database, 000_roles.sql) may install it. It lives in
-- the catalogue schema, which PUBLIC cannot use, so its functions are reachable only by the
-- roles granted USAGE below.
-- Development databases that already had pg_trgm installed in public before this migration
-- keep it there (IF NOT EXISTS does not move an extension), so catalogue.similarity would not
-- resolve on them: drop the extension (or recreate the dev database) and migrate again. Fresh
-- and production databases get it in catalogue.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA catalogue;

CREATE TABLE catalogue.brand (
  id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{1,60}$'),
  name text NOT NULL
);

CREATE TABLE catalogue.item_group (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code     text NOT NULL UNIQUE,
  slug     text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{1,60}$'),
  name     text NOT NULL,
  category text NOT NULL CHECK (category IN ('IT', 'CE', 'SDA', 'OTHER'))
);

-- nlc_incl_gst = the current partner NLC, GST-inclusive; 0 = price on request (decision 7).
-- search = the normalised (lower-case) name, model, part, brand, item group and category text.
CREATE TABLE catalogue.item (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL UNIQUE,
  name         text NOT NULL,
  model        text,
  part_no      text,
  warranty     text,
  brand_id     uuid NOT NULL REFERENCES catalogue.brand (id),
  group_id     uuid NOT NULL REFERENCES catalogue.item_group (id),
  created_on   date NOT NULL,
  nlc_incl_gst numeric(14, 2) NOT NULL CHECK (nlc_incl_gst >= 0),
  nlc_from     date,
  search       text NOT NULL,
  synced_at    timestamptz NOT NULL
);
CREATE INDEX item_search_trgm_idx ON catalogue.item USING gin (search catalogue.gin_trgm_ops);
CREATE INDEX item_group_created_idx ON catalogue.item (group_id, created_on DESC);
CREATE INDEX item_brand_idx ON catalogue.item (brand_id);
CREATE INDEX item_created_idx ON catalogue.item (created_on DESC);

-- Re-encoded WebP photos (decision 105), at most 6 per item. The id changes when the bytes
-- change, so the API can serve them with a day-long private cache (decision 110).
CREATE TABLE catalogue.photo (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id    uuid NOT NULL REFERENCES catalogue.item (id) ON DELETE CASCADE,
  ord        smallint NOT NULL CHECK (ord BETWEEN 0 AND 5),
  sha256     text NOT NULL,
  full_webp  bytea NOT NULL,
  thumb_webp bytea NOT NULL,
  width      int NOT NULL CHECK (width > 0),
  height     int NOT NULL CHECK (height > 0),
  UNIQUE (item_id, ord)
);

-- One row: the last good sync (the catalogue's as-of time, decision 110).
CREATE TABLE catalogue.sync_state (
  id        boolean PRIMARY KEY DEFAULT true CHECK (id),
  synced_at timestamptz NOT NULL,
  items     int NOT NULL CHECK (items >= 0)
);

-- Zero-result searches as normalised text only (no person, no firm), counted per day, for
-- plan 17 (decision 108).
CREATE TABLE catalogue.search_miss (
  day   date NOT NULL,
  query text NOT NULL CHECK (length(query) BETWEEN 1 AND 60),
  count int  NOT NULL DEFAULT 1 CHECK (count > 0),
  PRIMARY KEY (day, query)
);

-- ---------------------------------------------------------------- per-firm tables
-- Prices served to the firm, one row per item per IST day (the price budget, decision 103).
-- Written by the API under RLS; the sync deletes rows older than 31 days.
CREATE TABLE dealer.price_view (
  firm_id   uuid NOT NULL REFERENCES core.firm (id),
  item_id   uuid NOT NULL REFERENCES catalogue.item (id) ON DELETE CASCADE,
  viewed_on date NOT NULL,
  PRIMARY KEY (firm_id, item_id, viewed_on)
);
CREATE INDEX price_view_firm_day_idx ON dealer.price_view (firm_id, viewed_on);

-- Item codes from the firm's own live invoices since DATA_START, with the last invoice date
-- (decision 109). No quantity, price or serial number.
CREATE TABLE dealer.bought_item (
  firm_id   uuid NOT NULL REFERENCES core.firm (id),
  item_code text NOT NULL,
  last_on   date NOT NULL,
  PRIMARY KEY (firm_id, item_code)
);

ALTER TABLE dealer.price_view ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.price_view FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.price_view
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

ALTER TABLE dealer.bought_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.bought_item FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.bought_item
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

-- ---------------------------------------------------------------- grants
GRANT USAGE ON SCHEMA catalogue TO portal_api, portal_sync;

GRANT SELECT ON catalogue.brand, catalogue.item_group, catalogue.item, catalogue.photo,
  catalogue.sync_state TO portal_api;
-- The API only adds to the miss counter: INSERT ... ON CONFLICT (day, query) DO UPDATE SET
-- count = search_miss.count + 1. Postgres needs SELECT on the conflict columns and on count for
-- that, so those three columns are readable (they hold no person or firm); nothing else.
GRANT INSERT (day, query), UPDATE (count), SELECT (day, query, count)
  ON catalogue.search_miss TO portal_api;

GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.brand, catalogue.item_group, catalogue.item,
  catalogue.photo, catalogue.sync_state, catalogue.search_miss TO portal_sync;

GRANT SELECT, INSERT ON dealer.price_view TO portal_api;
-- Retention: DELETE ... WHERE viewed_on < ... needs SELECT on the column it filters by.
GRANT SELECT, DELETE ON dealer.price_view TO portal_sync;

GRANT SELECT ON dealer.bought_item TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON dealer.bought_item TO portal_sync;
