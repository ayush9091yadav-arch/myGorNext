-- 036: Ruling 346 (23-11-2026). 001-035 are untouched; numbered 036 as the coordinator assigned
-- (032 feat/push, 033 offers-always, 034 possibly feat/hide-zero-stock, 035 fix/sap-address-lines).
-- Additive only; independent of 032-035 and of 037.
--
-- The product lines and tax totals of each invoice, credit note and goods return, from SAP
-- (INV1/INV4 for an invoice, RIN1/RIN4 for a CN or GR), shown on the document's detail (owner
-- 23-11-2026). Never a serial number, a warehouse, stock, a cost, a margin or a remark: a line
-- holds only the item, units billed, rate, discount, taxable value and GST (the count is `units`:
-- no dealer column is named like a stock figure, decision 104).

-- The document's totals, as SAP holds them on the header and its tax rows. Nullable: rows
-- stored before 036 carry none until the next sync run.
ALTER TABLE dealer.document
  ADD COLUMN taxable       numeric(14, 2),
  ADD COLUMN discount      numeric(14, 2),
  ADD COLUMN other_charges numeric(14, 2),
  ADD COLUMN cgst          numeric(14, 2),
  ADD COLUMN sgst          numeric(14, 2),
  ADD COLUMN igst          numeric(14, 2),
  ADD COLUMN round_off     numeric(14, 2);

-- One row per document line. The composite FK binds a line to its document's own firm (as
-- document_pdf in 017), so RLS here scopes exactly as RLS on document; lines go with their
-- document.
CREATE TABLE dealer.document_line (
  document_id  uuid NOT NULL,
  firm_id      uuid NOT NULL REFERENCES core.firm (id),
  line_no      int NOT NULL CHECK (line_no >= 0),
  item_code    text CHECK (item_code ~ '^[A-Za-z0-9_./-]{1,50}$'),
  item_name    text NOT NULL CHECK (length(item_name) BETWEEN 1 AND 200),
  units        numeric(14, 3) NOT NULL,
  rate         numeric(14, 2) NOT NULL,
  discount_pct numeric(6, 2) NOT NULL DEFAULT 0,
  taxable      numeric(14, 2) NOT NULL,
  gst_pct      numeric(5, 2) NOT NULL,
  gst_amount   numeric(14, 2) NOT NULL,
  line_total   numeric(14, 2) NOT NULL,
  PRIMARY KEY (document_id, line_no),
  FOREIGN KEY (document_id, firm_id) REFERENCES dealer.document (id, firm_id) ON DELETE CASCADE
);
CREATE INDEX document_line_firm_idx ON dealer.document_line (firm_id);

ALTER TABLE dealer.document_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE dealer.document_line FORCE ROW LEVEL SECURITY;
CREATE POLICY dealer_scope ON dealer.document_line
  USING (firm_id = nullif(pg_catalog.current_setting('app.dealer_id', true), '')::uuid);

GRANT SELECT ON dealer.document_line TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON dealer.document_line TO portal_sync;
