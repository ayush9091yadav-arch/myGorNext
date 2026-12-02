-- 029: Rulings 279 and 280 (owner 22-11, amending 278 and B2). 001-028 are untouched; additive only.
--
-- A bundle add-on keeps the sales category the SC-2 offers feed sends with it. Sales Connect works
-- it out exactly as its order intake does for an order line (the item group's own category, else
-- the brand's; OTHER when none), so an add-on from an item group the catalogue does not list still
-- has a known category. NULL = the feed did not send one (an older feed): the add-on then counts
-- only when it is a shown catalogue product (Ruling 278's rule). The existing table grants (022)
-- cover the new column.
ALTER TABLE catalogue.bundle_add_on
  ADD COLUMN category text CHECK (category IN ('IT', 'CE', 'SDA', 'OTHER'));

-- From now on the catalogue sync stores only items of an IT, CE or SDA group. Items stored before
-- under an OTHER group go now, exactly as the next run would delete them (photos and price views
-- cascade), with their groups, so none is shown in between.
DELETE FROM catalogue.item
 WHERE group_id IN (SELECT id FROM catalogue.item_group WHERE category = 'OTHER');
DELETE FROM catalogue.item_group g
 WHERE g.category = 'OTHER'
   AND NOT EXISTS (SELECT 1 FROM catalogue.item i WHERE i.group_id = g.id);
