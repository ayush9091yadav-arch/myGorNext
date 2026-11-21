-- Plan 7 brand offers and bundles (decisions 116-126). 001-021 are immutable; additive only.
-- Numbering: plan 4's paused branch has a 019/020; whichever branch merges second renumbers its
-- files and notes it here.
--
-- The SC-2 offers feed (docs/offers-contract.md), replaced by the sync worker (portal_sync) in one
-- transaction per good run and read by the API (portal_api). Only offers and bundles Sales Connect
-- marked "Show to partners" are stored (decision 117). They are the same for every partner: no
-- firm, no RLS. They join the catalogue by CODE (brand, item group, item), never by id, so a
-- catalogue run never breaks them and an item listed later is covered at once (decision 121).
-- No stock-like column exists: a bundle add-on's count is `units` (decision 104). No price is
-- stored for a bundle or an add-on: the bundle price is the main item's NLC (decision 122).

CREATE TABLE catalogue.offer (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL UNIQUE CHECK (length(code) BETWEEN 1 AND 64),
  brand_code   text NOT NULL,
  category     text NOT NULL CHECK (category IN ('IT', 'CE', 'SDA')),
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 140),
  offer_type   text NOT NULL
               CHECK (offer_type IN ('card_cashback', 'upi_cashback', 'emi', 'exchange', 'other')),
  audience     text NOT NULL CHECK (audience IN ('customers', 'partners')),
  valid_from   date NOT NULL,
  valid_to     date NOT NULL,
  partner_note text CHECK (length(partner_note) <= 300),
  CHECK (valid_to >= valid_from)
);
CREATE INDEX offer_brand_idx ON catalogue.offer (brand_code);
CREATE INDEX offer_valid_to_idx ON catalogue.offer (valid_to);

-- The structured benefit fields of one line (decision 120); amounts are whole rupees.
CREATE TABLE catalogue.offer_line (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id          uuid NOT NULL REFERENCES catalogue.offer (id) ON DELETE CASCADE,
  ord               smallint NOT NULL CHECK (ord BETWEEN 0 AND 29),
  applies_to        text NOT NULL CHECK (applies_to IN ('items', 'group', 'brand')),
  group_code        text,
  upi_cashback      numeric(14, 2) CHECK (upi_cashback >= 0),
  upi_note          text CHECK (length(upi_note) <= 140),
  card_cashback     numeric(14, 2) CHECK (card_cashback >= 0),
  card_cashback_pct numeric(5, 2) CHECK (card_cashback_pct BETWEEN 0 AND 100),
  card_label        text CHECK (length(card_label) <= 80),
  emi_type          text CHECK (emi_type IN ('no_cost', 'low_cost')),
  emi_tenures       text CHECK (length(emi_tenures) <= 60),
  banks             text CHECK (length(banks) <= 300),
  min_bill          numeric(14, 2) CHECK (min_bill >= 0),
  slab_cashback     numeric(14, 2) CHECK (slab_cashback >= 0),
  max_amount        numeric(14, 2) CHECK (max_amount >= 0),
  benefit_text      text CHECK (length(benefit_text) <= 300),
  line_from         date,
  line_to           date,
  UNIQUE (offer_id, ord),
  CHECK ((applies_to = 'group') = (group_code IS NOT NULL)),
  CHECK ((line_from IS NULL) = (line_to IS NULL) AND (line_to IS NULL OR line_to >= line_from))
);
CREATE INDEX offer_line_group_idx ON catalogue.offer_line (group_code);

-- The item codes an `items` line names (resolved by Sales Connect).
CREATE TABLE catalogue.offer_line_item (
  line_id   uuid NOT NULL REFERENCES catalogue.offer_line (id) ON DELETE CASCADE,
  item_code text NOT NULL,
  PRIMARY KEY (line_id, item_code)
);
CREATE INDEX offer_line_item_code_idx ON catalogue.offer_line_item (item_code);

-- A main item sold with add-ons (decision 122). valid_to NULL = open-ended.
CREATE TABLE catalogue.bundle (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE CHECK (length(code) BETWEEN 1 AND 64),
  main_item_code text NOT NULL,
  valid_from     date NOT NULL,
  valid_to       date,
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX bundle_main_item_idx ON catalogue.bundle (main_item_code);

-- Add-ons by name and unit count only: never a price.
CREATE TABLE catalogue.bundle_add_on (
  bundle_id uuid NOT NULL REFERENCES catalogue.bundle (id) ON DELETE CASCADE,
  ord       smallint NOT NULL CHECK (ord BETWEEN 0 AND 4),
  item_code text NOT NULL,
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  units     smallint NOT NULL CHECK (units BETWEEN 1 AND 20),
  PRIMARY KEY (bundle_id, ord)
);

-- One row: the last good offers run (decision 123: over 24 hours old, nothing is shown).
CREATE TABLE catalogue.offer_sync_state (
  id        boolean PRIMARY KEY DEFAULT true CHECK (id),
  synced_at timestamptz NOT NULL,
  offers    int NOT NULL CHECK (offers >= 0),
  bundles   int NOT NULL CHECK (bundles >= 0)
);

GRANT SELECT ON catalogue.offer, catalogue.offer_line, catalogue.offer_line_item,
  catalogue.bundle, catalogue.bundle_add_on, catalogue.offer_sync_state TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.offer, catalogue.offer_line,
  catalogue.offer_line_item, catalogue.bundle, catalogue.bundle_add_on,
  catalogue.offer_sync_state TO portal_sync;
