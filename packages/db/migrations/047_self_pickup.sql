-- 047: self-pickup booking (owner 23-11-2026, Ruling 402; contract v2 push, v3 status). 001-046
-- are untouched.
--
-- An order is delivered (as before: a ship-to address) or collected by the partner: a branch, a
-- date and a time slot, and optionally who collects (a name, a mobile number, a vehicle number:
-- typed by the partner for the branch only). The branch name and the slot's words are kept as
-- they were when the partner booked, so a later change of the settings never rewrites an order.
-- Where the pickup stands (booked, ready, collected) comes from Sales Connect (status v3); the
-- worker writes it, the API only reads it. Every existing order is a delivery order.
--
-- The pickup settings (branches, slots, cut-off, open dates) are Sales Connect's: the worker
-- keeps the last good pickup feed in catalogue.pickup_settings (one row), the API reads it.

ALTER TABLE dealer.order_request
  ADD COLUMN fulfilment text NOT NULL DEFAULT 'delivery'
    CHECK (fulfilment IN ('delivery', 'pickup')),
  ADD COLUMN pickup_branch text CHECK (pickup_branch ~ '^[A-Z0-9_-]{1,10}$'),
  ADD COLUMN pickup_branch_name text CHECK (length(pickup_branch_name) BETWEEN 1 AND 40),
  ADD COLUMN pickup_date date,
  ADD COLUMN pickup_slot text CHECK (pickup_slot ~ '^[0-9A-Za-z_-]{1,10}$'),
  ADD COLUMN pickup_slot_label text CHECK (length(pickup_slot_label) BETWEEN 1 AND 30),
  ADD COLUMN collector_name text CHECK (length(collector_name) BETWEEN 1 AND 60),
  ADD COLUMN collector_phone text CHECK (collector_phone ~ '^[6-9][0-9]{9}$'),
  ADD COLUMN collector_vehicle text CHECK (collector_vehicle ~ '^[A-Z0-9 -]{4,15}$'),
  ADD COLUMN pickup_state text CHECK (pickup_state IN ('booked', 'ready', 'collected')),
  ADD COLUMN pickup_state_at timestamptz;

ALTER TABLE dealer.order_request ALTER COLUMN ship_to_address DROP NOT NULL;
ALTER TABLE dealer.order_request
  ADD CONSTRAINT order_request_pickup_check CHECK (
    CASE fulfilment
      WHEN 'delivery' THEN ship_to_address IS NOT NULL AND pickup_branch IS NULL
        AND pickup_date IS NULL AND pickup_slot IS NULL AND pickup_state IS NULL
        AND collector_name IS NULL AND collector_phone IS NULL AND collector_vehicle IS NULL
      ELSE ship_to_address IS NULL AND cardinality(ship_to_lines) = 0
        AND pickup_branch IS NOT NULL AND pickup_branch_name IS NOT NULL
        AND pickup_date IS NOT NULL AND pickup_slot IS NOT NULL
        AND pickup_slot_label IS NOT NULL AND pickup_state IS NOT NULL
    END);

-- The API books (inserts) and reads; it never sets where a pickup stands.
GRANT SELECT (fulfilment, pickup_branch, pickup_branch_name, pickup_date, pickup_slot,
              pickup_slot_label, collector_name, collector_phone, collector_vehicle,
              pickup_state, pickup_state_at),
  INSERT (fulfilment, pickup_branch, pickup_branch_name, pickup_date, pickup_slot,
          pickup_slot_label, collector_name, collector_phone, collector_vehicle, pickup_state)
  ON dealer.order_request TO portal_api;
-- The worker follows Sales Connect: where the pickup stands, and the booking if the branch moved
-- it (never who collects: that is the partner's).
GRANT UPDATE (pickup_state, pickup_state_at, pickup_branch, pickup_branch_name, pickup_date,
              pickup_slot, pickup_slot_label)
  ON dealer.order_request TO portal_sync;

-- The two steps a pickup order reaches after billing, in its past steps and its notices.
ALTER TABLE dealer.order_event DROP CONSTRAINT order_event_state_check;
ALTER TABLE dealer.order_event ADD CONSTRAINT order_event_state_check
  CHECK (state IN ('received', 'part_approved', 'approved', 'confirmed', 'on_hold', 'part_billed',
                   'billed', 'cancelled', 'declined', 'ready_for_pickup', 'collected'));

ALTER TABLE dealer.notification DROP CONSTRAINT notification_order_state_check;
ALTER TABLE dealer.notification ADD CONSTRAINT notification_order_state_check
  CHECK (order_state IN ('received', 'part_approved', 'approved', 'confirmed', 'on_hold',
                         'part_billed', 'billed', 'cancelled', 'declined', 'ready_for_pickup'));

-- The last good pickup feed (one row). Not per firm: every partner books from the same branches.
CREATE TABLE catalogue.pickup_settings (
  id        smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  doc       jsonb NOT NULL,
  synced_at timestamptz NOT NULL
);
GRANT SELECT ON catalogue.pickup_settings TO portal_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue.pickup_settings TO portal_sync;
