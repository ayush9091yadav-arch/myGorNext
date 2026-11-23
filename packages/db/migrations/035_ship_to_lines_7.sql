-- 035: Ruling 341 (23-11-2026). 001-031 and 033 are untouched; numbered 035 because 032 is plan
-- 15's (feat/push), 033 is offers-always's and 034 may be taken by a concurrent branch
-- (feat/hide-zero-stock). Independent of 032-034: any order of applying them works.
--
-- GroNext's SAP keeps the main address lines in CRD1.Address2 and Address3, which the account
-- sync now reads too. A ship-to address may so hold up to 7 lines (SHIP_TO_MAX_LINES: Address2,
-- Address3, Street, Block, Building, "City – PIN", state), not 4; an order keeps the lines it was
-- sent with. Only the bound widens: every stored row already fits.
ALTER TABLE dealer.ship_to DROP CONSTRAINT ship_to_lines_check;
ALTER TABLE dealer.ship_to ADD CONSTRAINT ship_to_lines_check CHECK (cardinality(lines) <= 7);
ALTER TABLE dealer.order_request DROP CONSTRAINT order_request_ship_to_lines_check;
ALTER TABLE dealer.order_request
  ADD CONSTRAINT order_request_ship_to_lines_check CHECK (cardinality(ship_to_lines) <= 7);
