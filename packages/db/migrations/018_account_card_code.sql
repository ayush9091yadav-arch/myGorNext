-- 018: the partner's CardCode on the RLS-protected account row. The sync writes it from
-- core.firm.card_code; the API reads the partner's name and code only from dealer.account, so
-- portal_api needs no access to core.firm at all (Dealer tables through RLS only).
-- 001-017 are immutable.
ALTER TABLE dealer.account ADD COLUMN card_code text NOT NULL DEFAULT '';
