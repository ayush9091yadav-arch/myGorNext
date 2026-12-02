-- 064: a brand offer line's audience (owner 28-11-2026). 001-063 are untouched; additive only.
--
-- Sales Connect's Brand Offer Line has two ticks, "Show to customers" and "Show to partners", both on
-- by default. A line with "Show to partners" off is never sent on (the sync worker drops it); a line
-- with "Show to customers" off is kept with partner_only, so the partner sees it but the customer
-- explainer and share card never do. Lines are replaced whole on every offers run.
ALTER TABLE catalogue.offer_line ADD COLUMN partner_only boolean NOT NULL DEFAULT false;
