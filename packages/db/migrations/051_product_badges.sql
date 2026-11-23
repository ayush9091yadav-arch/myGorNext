-- 051: Ruling 408 (owner 23-11-2026), product badges. 001-050 are untouched; additive only.
--
-- Bestseller: the worker reads SAP (read-only, the same reader as "bought before") once every
-- 6 hours: units invoiced per item over the last 30 days and how many different firms bought it,
-- with no internal transfer, Replacement, cancelled or zero-price line. That raw aggregate stays
-- with the worker (catalogue.item_sales: the API cannot read it). The worker ranks it within each
-- item group against the listed products and writes only the result (catalogue.bestseller),
-- which is all the API reads. No firm, card code, price or stock figure is stored.
--
-- Back in stock: catalogue.item_presence remembers when an item code left the catalogue (gone
-- from the feed: out of stock under Ruling 340, or hidden) and when it came back. The API reads
-- back_at to show "Back in stock" for 7 days. Only codes and times; never a quantity.
CREATE TABLE catalogue.item_sales (
  item_code text PRIMARY KEY CHECK (length(item_code) BETWEEN 1 AND 64),
  units     numeric(14, 3) NOT NULL CHECK (units > 0),
  buyers    integer NOT NULL CHECK (buyers > 0)
);

-- One row: the last good SAP read (the bestseller as-of; over 2 days old = no bestsellers).
CREATE TABLE catalogue.sales_state (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  computed_at timestamptz NOT NULL,
  since       date NOT NULL,
  items       integer NOT NULL CHECK (items >= 0)
);

CREATE TABLE catalogue.bestseller (
  item_code   text PRIMARY KEY CHECK (length(item_code) BETWEEN 1 AND 64),
  group_rank  integer NOT NULL CHECK (group_rank >= 1),
  computed_at timestamptz NOT NULL
);

CREATE TABLE catalogue.item_presence (
  code    text PRIMARY KEY CHECK (length(code) BETWEEN 1 AND 64),
  gone_at timestamptz,
  back_at timestamptz
);

GRANT SELECT ON catalogue.bestseller, catalogue.item_presence TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.item_sales, catalogue.sales_state,
  catalogue.bestseller, catalogue.item_presence TO portal_sync;
