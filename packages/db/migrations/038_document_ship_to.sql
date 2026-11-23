-- 038: Ruling 351 (23-11-2026). 001-037 are untouched; additive only.
--
-- The ship-to address an invoice, credit note or goods return names in SAP (OINV/ORIN.ShipToCode:
-- the name of one of the card's CRD1 ship-to addresses, as dealer.ship_to.sap_address holds it).
-- Only the name is stored; the address lines are read from dealer.ship_to, so no typed address
-- text of the document (Address2) is ever copied. Null when SAP holds none or a fixture written
-- before 351 has none.
ALTER TABLE dealer.document
  ADD COLUMN ship_to_name text CHECK (length(ship_to_name) BETWEEN 1 AND 50);
