-- Partner portal, review Task 11 I1: a block set on the portal side (admin CLI, kill switch 4)
-- must survive Sales Connect. While a row is here, provisioning never unblocks the person: it
-- keeps them blocked, applies the rest of the event and raises `admin_block_kept`. Only the admin
-- CLI (`person:unblock`) removes the row. 001-009 are immutable; this is additive.

CREATE TABLE provisioning.admin_block (
  person_id uuid PRIMARY KEY REFERENCES auth.person (id) ON DELETE CASCADE,
  at        timestamptz NOT NULL
);
GRANT SELECT, INSERT, DELETE ON provisioning.admin_block TO portal_sync;
