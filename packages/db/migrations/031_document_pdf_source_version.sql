-- 031: Ruling 293 (replaces 289). 001-030 are untouched; additive only.
--
-- Inkwell renders a document again under the same key when SAP shows a change (an IRN added
-- after the 3-day grace period, an edit after posting) and the manifest's `uploaded_at` then
-- changes. The portal keeps that value with the published PDF, so a later run can tell a newer
-- upload from the copy it holds and replace it once the new file passes the same checks. NULL
-- for a row published before this migration: re-checked once by the next run. Each replacement
-- is an `audit.event` (`document.pdf_replaced`, ids and hashes only), which portal_sync may
-- already insert (002); the existing grants on dealer.document_pdf (017) cover the new column.
ALTER TABLE dealer.document_pdf
  ADD COLUMN source_uploaded_at text CHECK (length(source_uploaded_at) <= 40);
