-- 030: Ruling 281 (amends 280). 001-029 are untouched; additive only.
--
-- A catalogue item keeps its own category from the SC-2 catalogue feed (Sales Connect's per-item
-- rule: the item group's own category, else the item's brand's), so the portal judges every item
-- as Sales Connect's order intake does. The sync stores only IT, CE or SDA items (Ruling 280),
-- using the group's category when an older feed sends none. Rows stored before are backfilled
-- from their group (after 029 every stored item's group is IT, CE or SDA); the API reads
-- COALESCE(item, group) so a row is never left without one. The existing grants (019) cover it.
ALTER TABLE catalogue.item
  ADD COLUMN category text CHECK (category IN ('IT', 'CE', 'SDA'));

UPDATE catalogue.item i SET category = g.category
  FROM catalogue.item_group g
 WHERE g.id = i.group_id AND g.category IN ('IT', 'CE', 'SDA');
