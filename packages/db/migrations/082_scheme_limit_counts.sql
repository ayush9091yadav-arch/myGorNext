-- 082: what a scheme's limit counts (the feed's limit.counts, added 04-12): units or orders.
-- Old feeds without it count units. Display only in myGroNext: Sales Connect's engine applies the limit.
ALTER TABLE catalogue.scheme
  ADD COLUMN limit_counts text NOT NULL DEFAULT 'units' CHECK (limit_counts IN ('units', 'orders'));
