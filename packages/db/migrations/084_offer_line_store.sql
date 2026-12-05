-- 084: per-store offer line targeting. 001-083 are untouched; additive only.
--
-- A brand offer line may be limited to named stores (`onlyStores` in the offers feed: store card
-- codes). A line with no row here (selected_only false) is for every store. The sync worker replaces these rows with the
-- lines on every offers run. The API never reads this table directly: it asks
-- catalogue.store_line_ids(), which answers only for the store of the current transaction
-- (app.dealer_id), so no store's code is ever visible to another store.
ALTER TABLE catalogue.offer_line ADD COLUMN selected_only boolean NOT NULL DEFAULT false;

CREATE TABLE catalogue.offer_line_store (
  line_id   uuid NOT NULL REFERENCES catalogue.offer_line (id) ON DELETE CASCADE,
  card_code text NOT NULL CHECK (length(card_code) BETWEEN 1 AND 32),
  PRIMARY KEY (line_id, card_code)
);
CREATE INDEX offer_line_store_code_idx ON catalogue.offer_line_store (card_code);

-- The lines limited to selected stores that include the current store. portal_api has no access to
-- core.firm, so this resolves the store's card code itself. No store key set = no targeted line.
CREATE FUNCTION catalogue.store_line_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.line_id
    FROM catalogue.offer_line_store s
    JOIN core.firm f ON f.card_code = s.card_code
   WHERE f.id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid
$$;
REVOKE ALL ON FUNCTION catalogue.store_line_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalogue.store_line_ids() TO portal_api;

GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.offer_line_store TO portal_sync;
-- Table access is for the sync worker only; the API reads offer_line.selected_only and calls the
-- function above.
