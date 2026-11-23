-- 052: Ruling 415 (owner 23-11-2026). 001-051 are untouched; additive only.
--
-- An item's key specs, read by the catalogue sync from its SAP item name with the shared readers
-- (`parseSpecs` in @mygronext/shared: Sales Connect's it_specs rules for laptops, desktops, AIOs
-- and workstations; the portal's own for refrigerators, ACs, TVs, washing machines, monitors,
-- printers, air coolers and ceiling fans). NULL when the group has no reader or the name says
-- nothing; every sync run writes it again for every item, so a reader change needs no backfill
-- here. Used for the spec chips on the product page, spec-based "Similar products" and the
-- search's "gaming". Never stock, price or availability (decision 104). The existing grants
-- (019) cover the new column.
ALTER TABLE catalogue.item
  ADD COLUMN specs jsonb
    CHECK (specs IS NULL OR (jsonb_typeof(specs) = 'object' AND octet_length(specs::text) <= 1024));
