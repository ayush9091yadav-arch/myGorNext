-- 094: the store's own cost of a finance (EMI) offer line, "Your cost" (owner 08-12-2026). Sales Connect sends dbdPct on a line
-- only while its "Send DBD" switch is on (docs/offers-contract.md). The brand's MBD is never sent and has no column here.
-- 001-093 are untouched; additive only. catalogue.offer_line keeps the grants and row-level security it already has.
ALTER TABLE catalogue.offer_line ADD COLUMN dbd_pct numeric(5,2);
