-- 037: Ruling 345 (23-11-2026). 001-035 are untouched; numbered 037 because 032 (feat/push),
-- 033 (offers-always), 034 (possibly feat/hide-zero-stock) and 035 (fix/sap-address-lines) are
-- taken and 036 holds the document lines (Ruling 346). Additive only; independent of 032-036.
--
-- The dispatch details SAP holds on the invoice header, shown to partners on the invoice (owner
-- 23-11-2026). Only checked references are stored, never typed free text: a transporter is the
-- name of the registered transporter card U_Trnsport points at (OCRD.CardName of a VT card),
-- own_vehicle is U_Trnsport = SELF, the vehicle number and the e-way bill number are checked
-- against their formats. Never the delivery boy, the delivery remark or a freight cost.
ALTER TABLE dealer.document
  ADD COLUMN transporter    text CHECK (transporter ~ '^[A-Za-z0-9][A-Za-z0-9 .&()-]{0,79}$'),
  ADD COLUMN own_vehicle    boolean NOT NULL DEFAULT false,
  ADD COLUMN vehicle_number text CHECK (vehicle_number ~ '^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}$'),
  ADD COLUMN eway_bill_number text CHECK (eway_bill_number ~ '^[0-9]{12}$'),
  ADD COLUMN eway_bill_date date;
