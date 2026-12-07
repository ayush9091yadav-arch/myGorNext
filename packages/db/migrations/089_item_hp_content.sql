-- 089: HP product content on a catalogue item (catalogue feed v1.1). 001-088 are untouched;
-- additive only.
--
-- `hp` is the optional `hp` object of a feed item (packages/shared/src/hp-content.ts): HP's
-- overview, key selling points, specifications, in-the-box text, picture, gallery, document and
-- video links (HP hosts only, checked by the worker), our own companion item codes and the date
-- HP's data was read. NULL when HP has nothing for the item. Every sync run writes it again for
-- every item, so an item the feed no longer sends it for loses it; the item's own delete removes
-- it with the row. Never a price, stock or PLC. Shown on the product page only (the API reads it
-- for the detail route, never the list). The existing grants (019) cover the new column:
-- portal_sync writes it, portal_api reads it. Not a per-store column, so no row-level security.
ALTER TABLE catalogue.item
  ADD COLUMN hp jsonb
    CHECK (hp IS NULL OR (jsonb_typeof(hp) = 'object' AND octet_length(hp::text) <= 65536));
