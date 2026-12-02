-- 033: Ruling 337 (owner 23-11-2026). 001-031 are untouched; numbered 033 because 032 is plan 15's
-- (feat/push). Independent of 032: either may be applied first.
--
-- Every benefit line of a brand offer is shown (HP sends 42), so an offer may hold up to 100 lines
-- (OFFER_LIMITS.lines), not 30. Only the bound widens: every stored row already fits.
ALTER TABLE catalogue.offer_line DROP CONSTRAINT offer_line_ord_check;
ALTER TABLE catalogue.offer_line ADD CONSTRAINT offer_line_ord_check CHECK (ord BETWEEN 0 AND 99);
