# Broadcast stats contract: Sales Connect (Xcelerate) reads who got a notification and what they did

After a GroNext "myGroNext Notification" is sent in Sales Connect, staff open **See results** on its form and see how far
it reached: stores, people, push reached or failed, people with notifications off, who read it, who opened it, and a
per-person table. It is **read-only** and **on demand**: Sales Connect asks when the dialog opens (and on Refresh and on
each page of the table); myGroNext answers from what it already holds. Nothing new is tracked, nothing is stored in Sales
Connect, nothing is written here except one audit event per lookup (Ruling 535).

Code: `apps/sync-worker/src/broadcast-stats/` (`contract.ts` the shapes, `query.ts` the reads, `route.ts` the route).
Tests: `apps/sync-worker/test/broadcast-stats.test.ts`. Sales Connect side: `sales_connect/portal/broadcast_stats.py`.

## 1. Transport and signing

Exactly the [partner activity contract](partner-activity-contract.md) section 1: the route lives on the provisioning
receiver (source-IP check, https with the private CA, same hooks), `Content-Type: application/json`, body at most 2 KB
(413 above), the four signing headers, an HMAC-SHA256 over `keyId \n timestamp \n eventId \n rawBody`, and the answer is
signed the same way (a fresh timestamp and event id, the request's key id).

`POST https://<portal-core>:<PROVISIONING_PORT>/provisioning/v1/broadcast-stats`

**Key: `PARTNER_ACTIVITY_KEYS`, shared with the activity read (Ruling 535).** Both are staff reads of what stores did,
asked by the same Sales Connect process; a second key would only add a second secret to rotate. No new setting: unset
`PARTNER_ACTIVITY_KEYS` and the route answers 404 `{"error":"not_found"}`. Sales Connect uses the same
`partner_portal_activity_keys` site_config value and the same provisioning address.

### Golden vector

Key (base64) `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=`, key id `a1`, timestamp `1795000000`, event id
`00000000-0000-4000-8000-000000000008`, body

`{"broadcastId":"MGN-2026-00002","kind":"broadcast_stats_request","requestedBy":"staff@example.com","v":1,"view":"people"}`

gives signature `uuvUGxPAifTOJrpDna/l3yN2LaYh6GgvBJ8LciRpcVk=`. Both test suites check it.

## 2. The request

Strict object (an unknown field is 400). Sales Connect sends it compact with sorted keys.

| Field         | Meaning                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `v`, `kind`   | `1`, `broadcast_stats_request`                                                                            |
| `broadcastId` | the feed's broadcast id (`MGN-2026-00002`, `ann:PA-...`, `let:...`), 1-56 of `A-Za-z0-9:._-`              |
| `requestedBy` | the Sales Connect user who asked, 1-140 characters (audit)                                                |
| `view`        | `summary` (default) or `people`                                                                           |
| `perStore`    | summary only: include the per-store rows (default true)                                                   |
| `filter`      | people only: `all` (default), `not_read`, `read`, `tapped`, `off` (notifications off or no app)           |
| `q`           | people only: search words, all must match the name, store name, card code or role (at most 60 characters) |
| `sort`, `dir` | people only: `name` (default), `store`, `read`, `push`, `action`; `asc` (default) or `desc`               |
| `offset`      | people only: first row, default 0                                                                         |
| `limit`       | people only: page size 1-100, default 50                                                                  |

## 3. How a broadcast maps to myGroNext rows

The broadcasts sync makes one `dealer.notification` (kind `broadcast`, `event_key = 'broadcast:' || <id>`) per store
(firm). The push fan-out makes one `core.notify_message` (channel `push`) per person with a live phone. The people of a
store are its **active members** (`auth.membership.status = 'active'`, person active): each has the notice in the app's
Notifications. A person in two stores has two notices, so two table rows (a total counts a person once).

| Shown as                                      | Source                                                                                                                                                                                                                                        |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stores, In app                                | the notices; `created_at` is the time it reached the app                                                                                                                                                                                      |
| Push delivered, time, phones                  | `core.notify_message` `state = 'sent'` or `delivered` not empty; the time is the latest value in `delivered`; phones = keys in it                                                                                                             |
| Push failed / waiting / skipped (reason word) | the message `state` (`failed`, `pending`) and `reason` (`type_off`, `daily_cap`, `weekly_cap`, `no_device`, `opted_out`, ...)                                                                                                                 |
| Notifications off                             | no push row and no live phone (a subscription on a device used in the last 90 days): never turned on, or turned off                                                                                                                           |
| No app yet                                    | as above and no device of the person ever reported through `auth.device_info` (web only, or a build older than Ruling 534)                                                                                                                    |
| Not sent                                      | no push row but a live phone (push for that type was off at the time, or the phone was set up after the send)                                                                                                                                 |
| Read                                          | `dealer.notification_read.read_at` (opening the notice, or "Mark all read")                                                                                                                                                                   |
| Tapped                                        | `analytics.event` `notification_open` with `subject_type = 'notification'`, `subject_id` = the notice id: opened in Notifications                                                                                                             |
| Viewed / Added to cart / Ordered (after it)   | `analytics.event` since the notice: `product_view` and `cart_add` of the item the notice opens, an `order_placed` whose lines include that item (product notices); `scheme_view` of the scheme (scheme notices). Other targets: none recorded |

Not recorded today: a tap on the **push itself** (the phone's system banner). Opening the notice in the app's
Notifications is what "Tapped" means; a push tap that opens the target directly leaves no event until the app records
one (a mobile change, not part of this).

## 4. The answers (`200`)

**`view: summary`**: `{v:1, kind:'broadcast_stats', broadcastId, found, generatedAt, firstNoticeAt, totals, stores,
storesTruncated}`. `found` is false until the broadcasts sync (every 2 minutes) has made a notice.

`totals`: `stores`, `people` (distinct), `push` (`people` with a push row, `peopleDelivered`, `peopleFailed`,
`peopleWaiting`, `skipped` word -> people, `phonesSentTo`, `phonesDelivered`, `phonesFailed`, `phonesWaiting`,
`peopleNoPhone`, `peopleNoApp` (of those), `peopleNoPush`), `read` (people), `tapped` (people). Phones **sent to** =
delivered + failed + waiting; for a failed or waiting row, the person's live phones not yet delivered. `stores` rows:
`cardCode`, `name`, `people`, `pushSent`, `read`, `tapped`, largest first, at most 500.

**`view: people`**: `{v:1, kind:'broadcast_people', broadcastId, found, generatedAt, opens, total, counts, offset, limit,
rows}`. `counts` are the chip numbers (`all`, `notRead`, `read`, `tapped`, `off`) before the search; `total` is after
filter and search. A row: `name`, `cardCode`, `store`, `role`, `inAppAt`, `push` (`delivered`, `failed`, `waiting`, `off`,
`no_app`, `not_sent`, `skipped`), `pushAt`, `pushReason`, `readAt`, `tappedAt`, `viewedAt`, `addedToCartAt`, `orderedAt`.

**Privacy.** People are named (internal staff view). Never in an answer: a mobile number, a token, a device id or label,
an amount. The server keeps the rows for 10 seconds per broadcast so paging does not re-read; no copy is stored.

**Errors** (unsigned body): 400 `invalid_request`, 401 `unauthorized`, 403 (source address), 404 `not_found` (feature
off), 413, 429 `rate_limited` (120 lookups a minute in all), 500.

**Audit.** A lookup with `offset` 0 (opening, Refresh, a new filter) writes `broadcast_stats.lookup` to `audit.event`
(who asked, which broadcast, which view); later pages do not.
