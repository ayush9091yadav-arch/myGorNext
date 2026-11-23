-- 042: order steps (owner 23-11-2026, Ruling 397; contract v2). 001-041 are untouched.
--
-- Two new states Sales Connect may report: part_approved (some of the order's approvals are
-- done, others not; which ones is never stored or shown, owner) and confirmed (the SOA was
-- punched as a SAP Sales Order and nothing is billed yet). They are allowed in the order's
-- state, its past steps and its notices. Nothing else is added: no approval detail, reason,
-- approver or SAP document number.

ALTER TABLE dealer.order_request DROP CONSTRAINT order_request_state_check;
ALTER TABLE dealer.order_request ADD CONSTRAINT order_request_state_check
  CHECK (state IN ('received', 'part_approved', 'approved', 'confirmed', 'on_hold', 'part_billed',
                   'billed', 'cancelled', 'declined'));

ALTER TABLE dealer.order_event DROP CONSTRAINT order_event_state_check;
ALTER TABLE dealer.order_event ADD CONSTRAINT order_event_state_check
  CHECK (state IN ('received', 'part_approved', 'approved', 'confirmed', 'on_hold', 'part_billed',
                   'billed', 'cancelled', 'declined'));

ALTER TABLE dealer.notification DROP CONSTRAINT notification_order_state_check;
ALTER TABLE dealer.notification ADD CONSTRAINT notification_order_state_check
  CHECK (order_state IN ('received', 'part_approved', 'approved', 'confirmed', 'on_hold',
                         'part_billed', 'billed', 'cancelled', 'declined'));
