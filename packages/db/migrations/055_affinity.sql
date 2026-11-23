-- 048: "Frequently bought together" (owner 23-11-2026). 001-043 are untouched; additive only.
-- Numbered 048 because 044-047 are taken on other branches.
--
-- The SC-2 affinity feed (docs/affinity-contract.md): which items and item groups dealers buy
-- together, computed nightly by Sales Connect from real SAP invoices. Replaced whole by the sync
-- worker (portal_sync) in one transaction per good run, read by the API (portal_api). The same for
-- every partner, so no firm and no RLS, as the catalogue. Item and group CODES (the catalogue
-- feed's), never ids: an item that leaves the catalogue and comes back still matches. No
-- customer, basket count or stock-like column exists, and none may be added.

CREATE TABLE catalogue.item_affinity (
  item_code  text NOT NULL CHECK (length(item_code) BETWEEN 1 AND 64),
  rank       smallint NOT NULL CHECK (rank BETWEEN 1 AND 8),
  with_code  text NOT NULL CHECK (length(with_code) BETWEEN 1 AND 64),
  confidence numeric(6, 4) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  lift       numeric(12, 4) NOT NULL CHECK (lift >= 0),
  PRIMARY KEY (item_code, rank),
  UNIQUE (item_code, with_code),
  CHECK (with_code <> item_code)
);

CREATE TABLE catalogue.group_affinity (
  group_code text NOT NULL CHECK (length(group_code) BETWEEN 1 AND 64),
  rank       smallint NOT NULL CHECK (rank BETWEEN 1 AND 5),
  with_group text NOT NULL CHECK (length(with_group) BETWEEN 1 AND 64),
  confidence numeric(6, 4) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  lift       numeric(12, 4) NOT NULL CHECK (lift >= 0),
  PRIMARY KEY (group_code, rank),
  UNIQUE (group_code, with_group),
  CHECK (with_group <> group_code)
);

-- Per item group, its most bought items (the group fallback picks from these).
CREATE TABLE catalogue.group_top (
  group_code text NOT NULL CHECK (length(group_code) BETWEEN 1 AND 64),
  rank       smallint NOT NULL CHECK (rank BETWEEN 1 AND 10),
  item_code  text NOT NULL CHECK (length(item_code) BETWEEN 1 AND 64),
  PRIMARY KEY (group_code, rank),
  UNIQUE (group_code, item_code)
);

-- One row: the last good run, and when Sales Connect computed the pairs (null = never).
CREATE TABLE catalogue.affinity_sync_state (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  synced_at   timestamptz NOT NULL,
  computed_at timestamptz,
  items       int NOT NULL CHECK (items >= 0),
  groups      int NOT NULL CHECK (groups >= 0)
);

GRANT SELECT ON catalogue.item_affinity, catalogue.group_affinity, catalogue.group_top,
  catalogue.affinity_sync_state TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.item_affinity, catalogue.group_affinity,
  catalogue.group_top, catalogue.affinity_sync_state TO portal_sync;
