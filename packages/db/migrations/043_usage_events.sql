-- 043: usage events (owner 23-11-2026, Ruling 398). 001-042 are untouched.
--
-- GroNext's own record of what partners do in myGroNext (which products, offers and documents
-- are viewed, what is searched, carts and orders), for analysis later. Business-level only.
-- Never stored here: a price, stock, cost or amount, a location, contacts, a device fingerprint
-- or an IP address (the IP stays only in the normal access logs), and no free text except the
-- normalised search words (props.q, at most 120 characters).
--
-- Who may do what:
--   portal_api   INSERT only (the API's writer and POST /v1/events). No SELECT, UPDATE or
--                DELETE: a partner session can never read an event, its own included.
--   portal_sync  the reporting role: reads the table and the views (the CSV export, later
--                dashboards) and deletes rows older than USAGE_RETENTION_MONTHS (default 24).
--   portal_auth, portal_owner: nothing (FORCE RLS with no policy for them).
-- Not partitioned: a few hundred dealers make a small table; the two indexes serve the
-- per-firm and per-kind reads and the monthly purge. Partition by month if it ever grows.

CREATE SCHEMA analytics;

CREATE TABLE analytics.event (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Server time: when the API received it (a phone's queued event: minus the time it waited).
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  firm_id      uuid NOT NULL REFERENCES core.firm (id) ON DELETE CASCADE,
  person_id    uuid NOT NULL REFERENCES auth.person (id) ON DELETE CASCADE,
  -- The login's device record (myGroNext's own id, not a fingerprint); no FK, devices expire.
  device_id    uuid,
  client       text NOT NULL CHECK (client IN ('web', 'app')),
  kind         text NOT NULL CHECK (kind IN (
                 'login', 'session_resume', 'search',
                 'product_view', 'category_view', 'group_view', 'brand_view',
                 'offer_view', 'offer_list_view',
                 'cart_add', 'cart_remove', 'cart_qty',
                 'order_placed', 'order_view',
                 'document_view', 'document_download', 'ledger_view', 'ledger_download',
                 'outstanding_view', 'notification_open',
                 -- reserved for the scheme module (never written until its ruling)
                 'scheme_view', 'scheme_join', 'scheme_progress_view')),
  subject_type text CHECK (subject_type IN ('product', 'category', 'group', 'brand', 'offer',
                                            'order', 'document', 'notification', 'scheme')),
  subject_id   text CHECK (subject_id ~ '^[A-Za-z0-9-]{1,64}$'),
  props        jsonb NOT NULL DEFAULT '{}'::jsonb
               CHECK (jsonb_typeof(props) = 'object' AND octet_length(props::text) <= 1024),
  request_id   text CHECK (request_id ~ '^[A-Za-z0-9-]{1,64}$'),
  CHECK ((subject_type IS NULL) = (subject_id IS NULL))
);
CREATE INDEX event_firm_time_idx ON analytics.event (firm_id, occurred_at);
CREATE INDEX event_kind_time_idx ON analytics.event (kind, occurred_at);
CREATE INDEX event_time_idx ON analytics.event (occurred_at);

ALTER TABLE analytics.event ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics.event FORCE ROW LEVEL SECURITY;
-- The API may add rows and nothing else; there is no SELECT policy for it at all.
CREATE POLICY api_insert ON analytics.event FOR INSERT TO portal_api WITH CHECK (true);
-- portal_sync bypasses RLS (000_roles.sql); grants below limit it to read and delete.

GRANT USAGE ON SCHEMA analytics TO portal_api, portal_sync;
GRANT INSERT ON analytics.event TO portal_api;
GRANT SELECT, DELETE ON analytics.event TO portal_sync;

-- ---------------------------------------------------------------- reporting starter views
-- Read-only, for later dashboards; portal_sync only. security_invoker: the reader's own
-- rights and RLS apply (portal_sync), never the view owner's.

-- Dealers (firms) and people active per IST day.
CREATE VIEW analytics.daily_active_dealers WITH (security_invoker = true) AS
SELECT (occurred_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
       count(DISTINCT firm_id)   AS firms,
       count(DISTINCT person_id) AS people,
       count(*)                  AS events
  FROM analytics.event
 GROUP BY 1;

-- Searches that found nothing, last 30 days, most asked first.
CREATE VIEW analytics.zero_result_searches WITH (security_invoker = true) AS
SELECT props ->> 'q'               AS query,
       count(*)                    AS searches,
       count(DISTINCT firm_id)     AS firms,
       max(occurred_at)            AS last_at
  FROM analytics.event
 WHERE kind = 'search' AND (props ->> 'results')::int = 0
   AND occurred_at >= now() - interval '30 days'
 GROUP BY 1;

-- Per product, last 30 days: views, cart adds, and orders that carried it.
CREATE VIEW analytics.product_views_vs_orders WITH (security_invoker = true) AS
WITH v AS (
  SELECT subject_id::uuid AS item_id,
         count(*) FILTER (WHERE kind = 'product_view') AS views,
         count(DISTINCT firm_id) FILTER (WHERE kind = 'product_view') AS viewing_firms,
         count(*) FILTER (WHERE kind = 'cart_add') AS cart_adds
    FROM analytics.event
   WHERE kind IN ('product_view', 'cart_add') AND subject_type = 'product'
     AND occurred_at >= now() - interval '30 days'
   GROUP BY 1
), o AS (
  SELECT i.id AS item_id, count(DISTINCT e.subject_id) AS orders
    FROM analytics.event e
    JOIN dealer.order_line l ON l.order_id = e.subject_id::uuid
    JOIN catalogue.item i ON i.code = l.item_code
   WHERE e.kind = 'order_placed' AND e.occurred_at >= now() - interval '30 days'
   GROUP BY 1
)
SELECT it.id AS item_id, it.code AS item_code, it.name,
       coalesce(v.views, 0) AS views, coalesce(v.viewing_firms, 0) AS viewing_firms,
       coalesce(v.cart_adds, 0) AS cart_adds, coalesce(o.orders, 0) AS orders
  FROM catalogue.item it
  LEFT JOIN v ON v.item_id = it.id
  LEFT JOIN o ON o.item_id = it.id
 WHERE v.item_id IS NOT NULL OR o.item_id IS NOT NULL;

-- Cart abandonment per IST day: people who added to a cart, and how many of them placed an
-- order within 7 days after their first add that day.
CREATE VIEW analytics.cart_abandonment WITH (security_invoker = true) AS
WITH adds AS (
  SELECT person_id, (occurred_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
         min(occurred_at) AS first_add
    FROM analytics.event WHERE kind = 'cart_add'
   GROUP BY 1, 2
)
SELECT a.day,
       count(*) AS people_adding,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM analytics.event o
          WHERE o.kind = 'order_placed' AND o.person_id = a.person_id
            AND o.occurred_at >= a.first_add
            AND o.occurred_at < a.first_add + interval '7 days')) AS people_ordering,
       count(*) FILTER (WHERE NOT EXISTS (
         SELECT 1 FROM analytics.event o
          WHERE o.kind = 'order_placed' AND o.person_id = a.person_id
            AND o.occurred_at >= a.first_add
            AND o.occurred_at < a.first_add + interval '7 days')) AS abandoned
  FROM adds a
 GROUP BY a.day;

GRANT SELECT ON analytics.daily_active_dealers, analytics.zero_result_searches,
  analytics.product_views_vs_orders, analytics.cart_abandonment TO portal_sync;
