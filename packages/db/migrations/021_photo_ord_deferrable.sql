-- Plan 6 review (I4): a photo reorder in one sync run (two kept photos swapping places, or a
-- rotation) must not trip the (item_id, ord) unique check row by row. The constraint becomes
-- DEFERRABLE INITIALLY DEFERRED, so the sync moves photos with a plain UPDATE and Postgres
-- checks uniqueness once, at COMMIT. Nothing uses it as an ON CONFLICT arbiter (a deferrable
-- constraint cannot be one). Numbering: plan 4's paused branch also has a 019/020; whichever
-- branch merges second renumbers its files and notes it here.
ALTER TABLE catalogue.photo DROP CONSTRAINT photo_item_id_ord_key;
ALTER TABLE catalogue.photo
  ADD CONSTRAINT photo_item_id_ord_key UNIQUE (item_id, ord) DEFERRABLE INITIALLY DEFERRED;
