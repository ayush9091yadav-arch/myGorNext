-- Partner portal, re-review Task 10: a demotion out of the Owner role is logged like a block, so
-- demoting the real Owner first cannot hide a later Owner change from them. 001-008 are
-- immutable; this is additive. The log keeps 30 days; the worker's daily purge deletes older rows.

ALTER TABLE provisioning.membership_block
  ADD COLUMN reason text NOT NULL DEFAULT 'block' CHECK (reason IN ('block', 'demote'));
ALTER TABLE provisioning.membership_block ALTER COLUMN reason DROP DEFAULT;
CREATE INDEX membership_block_at ON provisioning.membership_block (at);
GRANT DELETE ON provisioning.membership_block TO portal_sync;
