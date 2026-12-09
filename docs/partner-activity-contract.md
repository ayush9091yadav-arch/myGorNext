# Partner activity contract: Sales Connect (Xcelerate) reads one person's myGroNext activity

Staff open **Activity** on a Partner User in Sales Connect and see what that person did in myGroNext: when they were last
seen, today at a glance, every recorded event newest first, devices, login history and 30-day counts. It is **read-only**.
Sales Connect asks; myGroNext answers. Nothing is written except one audit event per lookup.

When this file and a plan disagree on a wire detail, this file wins. Code: `apps/sync-worker/src/partner-activity/`
(`contract.ts` the shapes, `query.ts` the reads, `text.ts` the plain-English wording, `route.ts` the route).
Tests: `apps/sync-worker/test/partner-activity.test.ts`; Sales Connect side:
`sales_connect/partner_portal/activity.py`.

## 1. Transport and signing

The route lives on the **provisioning receiver** of portal-core, so it has exactly that receiver's rules: internal network
only, the source IP must be on `PROVISIONING_ALLOWED_IPS` (403 before the body is read), https with the private CA when
`PROVISIONING_TLS_*` are set. Sales Connect already reaches it for provisioning (same address and CA).

`POST https://<portal-core>:<PROVISIONING_PORT>/provisioning/v1/activity`, `Content-Type: application/json`, body at most
2 KB (413 above).

Headers and signing string are those of [provisioning-contract.md](provisioning-contract.md) (`X-Provisioning-Key-Id`,
`-Timestamp` (within 300 s), `-Event-Id` (a UUID), `-Signature`; HMAC-SHA256 over `keyId \n timestamp \n eventId \n rawBody`)
with **its own keys**: `PARTNER_ACTIVITY_KEYS` (`keyId:base64[,keyId:base64]`). One key, one job (Ruling 155): the worker
refuses a key equal to any other channel's, or the shipped dev key. On the Sales Connect side the key is
`partner_portal_activity_keys` in site_config (never a Desk field). Unset `PARTNER_ACTIVITY_KEYS`: the route answers 404
`{"error":"not_found"}` (feature off).

**The answer is signed too**: same four headers, the key id of the request, a fresh timestamp and event id, over the exact
answer bytes. Sales Connect verifies it before showing anything. A 401, 403, 404 (off), 413, 422, 429 or 500 body is not signed.

### Golden vector

Key (base64) `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=` (the 32 bytes `00 01 02 ... 1f`), key id `a1`, timestamp
`1795000000`, event id `00000000-0000-4000-8000-000000000007`, body

`{"v":1,"kind":"partner_activity_request","personRef":"PU-00001","requestedBy":"staff@example.com","store":"C00012","since":"2026-12-08T08:00:00.000Z","type":"all"}`

gives signature `VIz1ltPphK86ZxYkjvUyB7OjLwDC+whrNq+vi4hp6ts=`. Both test suites check it.

## 2. The request

Strict object (an unknown field is 400). Sales Connect sends it compact with sorted keys.

| Field         | Meaning                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `v`           | `1`                                                                                                                       |
| `kind`        | `partner_activity_request`                                                                                                |
| `personRef`   | the Partner User name (`PU-...`), 1-64 of `A-Z a-z 0-9 -`                                                                 |
| `requestedBy` | the Sales Connect user who asked, 1-140 characters (for the audit event)                                                  |
| `store`       | optional card code: only that store's activity (422 `unknown_store` when the person has no such store)                    |
| `type`        | `all` (default), `logins` (sign-ins and app opens), `searches`, `orders` (orders and change requests, problems on orders) |
| `since`       | optional ISO time with milliseconds (`2026-12-08T08:00:00.000Z`): only events **newer** than it. Answer `mode: "delta"`   |
| `before`      | optional ISO time: only events **older** than it ("Load older")                                                           |

The window is always the last 30 days. Comparison is on milliseconds, so two events in the same millisecond as a cursor can
be missed; the 30-second refresh makes that negligible.

## 3. The answer (`200`; `404` with the same shape and `found: false` for an unknown person)

| Field                                       | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`, `kind`                                 | `1`, `partner_activity`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `personRef`, `found`, `mode`, `generatedAt` | `mode` is `full`, or `delta` for a `since` refresh (then only `person`, `today`, `stores` and `timeline` are filled; `devices`, `loginHistory` and `summary` are empty)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `person`                                    | `null` when not found; else `status` (`active`, `blocked`, `erased`), `mobileMasked` (`******1234`, the last four only), `firstLoginAt`, `lastLoginAt`, `privacyAcceptedAt`, `lastSeenAt` (latest sign-in, event or device use), `activeNow` (`lastSeenAt` within 5 minutes), `neverLoggedIn`                                                                                                                                                                                                                                                                                                                                                                                               |
| `today`                                     | India-time day: `from`, `logins`, `searches`, `productsViewed`, `cartAdds`, `orders` (for the store filter, if any)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `stores`                                    | the person's stores: `cardCode`, `name`, `role`, `status` (at most 50)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `storeFilter`                               | the filter in force, or `null`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `devices`                                   | at most 20: `uaFamily`, `label`, `city`, `client` (`app`/`web`/`null`), `addedAt`, `lastUsedAt`. No token or hash. **`label` is the staff-readable name** (09-12-2026): a browser keeps its sign-in label ("Chrome on Android"); an app phone is named from the app's own device report (`auth.device_info`): "iPhone · iOS 18.2 · app 1.0.2", "OnePlus KB2001 · Android 14 · app 1.0.2"; an app phone that has not reported yet is "Phone app (details after next app open)". App phones also carry the optional `os` (`ios`/`android`), `osVersion`, `appVersion`, `model` (absent on browsers and before a report; older readers ignore them). `loginHistory[].device` is the same label |
| `loginHistory`                              | at most 30, newest first: `at`, `result` (`success`, `success_new_device`, `review`, `code_sent`, `wrong_code`, `locked`), `device`, `city`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `summary`                                   | `windowDays` 30, `from`, `items` (`key`, `label`, `count`, `lastAt`: every recorded kind with a count, plus the core rows with zeros, plus `orders`, `order_changes`, `issues`), `searchTop` (at most 10 `{q, count}`), `orders` (at most 20: `ref`, `at`, `store`, `state`, `lines`)                                                                                                                                                                                                                                                                                                                                                                                                       |
| `timeline`                                  | `items` (at most 50: `at`, `store` card code, `kind`, `text` in plain English, `scName` the Sales Connect order name or `null`), `pageSize` 50, `hasMore` (older events exist), `gap` (delta only: more than one page was newer, reload in full)                                                                                                                                                                                                                                                                                                                                                                                                                                            |

An unknown person is **404** with `found: false`, `person: null`, empty lists: Sales Connect shows "Not logged in to
myGroNext yet". A known person with no sign-in has `person.neverLoggedIn: true`.

### What is read (nothing new is tracked)

| Shown as                                                                                                                                                                                                        | Source                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-ins, app opens, searches (with the words), product, category, brand and offer views, cart and wish list changes, documents opened or downloaded, notifications read, letters, announcements, schemes       | `analytics.event` (usage events, kept 24 months)                                                                                                                                                      |
| Signed in on a known or new device, store review sign-in, device removed, switched store, phone notifications on or off, signed out everywhere, session from abroad, document PDF opened, other account actions | `audit.event`, through `auth.person_audit_events` (migration 096). Page loads (`*.view`, `*.list`), cart, wish list, order and issue actions (shown from their own tables) and `admin.*` are left out |
| Login history                                                                                                                                                                                                   | `otp.request_log` (code sent), `otp.fail_log` (wrong code), `otp.lock_log` (locked), through `auth.person_login_log`; and the sign-in audit events                                                    |
| Orders placed, change or cancel requests, problems raised on an order, "Report a problem"                                                                                                                       | `dealer.order_request`, `order_change`, `order_issue`, `partner_issue`                                                                                                                                |
| Devices                                                                                                                                                                                                         | `auth.trusted_device`                                                                                                                                                                                 |

Amounts, prices, stock, note texts, photos, codes and tokens are never in the answer.

## 4. Errors, limits, audit

| Status | Body                                  | Meaning                                                                                                          |
| ------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid_request`, `invalid_event_id` | breaks the contract; final                                                                                       |
| 401    | `unauthorized`                        | missing or unknown key id, stale timestamp, wrong signature                                                      |
| 403    | `forbidden`                           | source address not allowed                                                                                       |
| 404    | `not_found`                           | feature off (no keys); or a signed `found:false` answer                                                          |
| 413    | `too_large`                           | body over 2 KB                                                                                                   |
| 422    | `unknown_store`                       | the person has no such store                                                                                     |
| 429    | `rate_limited`, `Retry-After: 30`     | more than 20 lookups a minute for one Sales Connect user, or 120 in all. One open panel refreshes twice a minute |
| 500    | `internal`                            | read failed                                                                                                      |

Every lookup that is not a live refresh (`since`) writes one `audit.event` with action `partner_activity.lookup` and detail
`{ personRef, requestedBy, store?, type, older }`: ids and the staff login only. Live refreshes are not logged one by one.

## 5. Who may ask

Sales Connect checks that the caller can read that Partner User (Partner User Maker, Credit Head, System Manager) before it
signs anything; myGroNext trusts the signed channel and records `requestedBy`. Access is not widened by this feature.

## 6. Switching it on

1. Make a key: 32 random bytes, base64. Set it as `PARTNER_ACTIVITY_KEYS=a1:<base64>` in the core env file
   ([configuration](reference/configuration.md)) and restart the worker.
2. In Sales Connect: `bench --site <site> set-config partner_portal_activity_keys 'a1:<same base64>'`. The address and CA
   are those of provisioning (myGroNext Settings, `partner_portal_provisioning_ca`).
3. Migration 096 must be applied (two read functions and an index).

Rotation: add the second key id on both sides, then remove the old one.
