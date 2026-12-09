# Sales Connect settings

Who this is for: the operator who pairs myGroNext with Sales Connect (the internal GroNext tool on Xcelerate), changes a key, or finds out why a feed or a login event does not arrive. No value appears on this page: only names.

Sales Connect and myGroNext talk over the office network in both directions. Every call is **signed** with a shared key (HMAC). A key is 32 random bytes in base64. **Each direction has its own key.** Sales Connect switches a receiver off when its key equals another direction's key.

```mermaid
flowchart LR
  subgraph sc["Sales Connect on Xcelerate (10.0.0.2)"]
    sender["Partner User sender"]
    feeds["feeds: catalogue, offers, team, contact,<br/>settings, broadcasts, pickup, letters, announcements"]
    recv["receivers: reports, orders, deletions,<br/>letter reads"]
  end
  subgraph mg["myGroNext worker on the R440 (10.0.0.3)"]
    rcv["provisioning receiver :4102 (https)"]
    pull["feed pulls (https)"]
    push["report / order / deletion pushes (https)"]
  end
  sender -->|"signed events, key sc1"| rcv
  pull -->|"signed GET, key cat1"| feeds
  push -->|"signed POST"| recv
```

## Where each setting lives

| Side                                           | Where                                                                                                     | How you change it                                                                                                                |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| myGroNext                                      | `/srv/mygronext/config/r440.env` (names listed below)                                                     | edit, `check-config`, recreate the worker ([Release](release.md))                                                                |
| Sales Connect: secret keys and a few options   | `site_config.json` on the Xcelerate bench host                                                            | `bench --site <site> set-config <name> '<value>'`, then restart the workers; values are never typed into Desk, chat or documents |
| Sales Connect: everything that is not a secret | the single Desk page **myGroNext Settings** (earlier versions put these fields in Sales Connect Settings) | edit in Desk                                                                                                                     |

## Key pairing

The keys are made once by `/srv/mygronext/deploy/gen-keys.sh` and applied on both sides. Key ids on the live pairing are `sc1`, `cat1`, `ip1`, `o1`, `d1`, `lr1`, `ad1`.

| Sales Connect `site_config` key                 | myGroNext setting                    | Key id                                        | Direction and what it protects                                                                                                 | On live (4 Dec 2026)                              |
| ----------------------------------------------- | ------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `partner_portal_provisioning_key` (bare base64) | `PROVISIONING_KEYS` (`keyid:base64`) | `sc1` (the id is typed in myGroNext Settings) | Sales Connect to myGroNext. Who may log in.                                                                                    | On                                                |
| `partner_portal_feed_keys`                      | `CATALOGUE_KEYS`                     | `cat1`                                        | myGroNext pulls. One key for catalogue, offers, team, contact, settings, broadcasts, pickup, letters, announcements, affinity. | On                                                |
| `partner_portal_issue_push_keys`                | `ISSUE_PUSH_KEYS`                    | `ip1`                                         | myGroNext pushes "Report a problem".                                                                                           | On (`ISSUE_PUSH=http`)                            |
| `partner_portal_order_keys`                     | `ORDER_KEYS`                         | `o1`                                          | Order requests, status pulls, help requests.                                                                                   | Off (`ORDER_PUSH=off`: orders wait in the outbox) |
| `partner_portal_delivery_feed_keys`             | `DELIVERY_FEED_KEYS`                 | `d1`                                          | Delivery states.                                                                                                               | Off (`DELIVERY_SOURCE=off`)                       |
| `partner_portal_letter_reads_keys`              | `LETTER_READS_KEYS`                  | `lr1`                                         | Letter read counts.                                                                                                            | Off (`LETTER_READS=off`)                          |
| `account_deletion_keys`                         | `ACCOUNT_DELETION_KEYS`              | `ad1`                                         | Delete-my-account requests.                                                                                                    | Off (`ACCOUNT_DELETION=off`)                      |

All seven were set on both sides on 3 December 2026 (`AUDIT-LOG.md`). Sales Connect's `site_config` was backed up first. During a rotation both sides accept two entries (`id1:key1,id2:key2`).

Other `site_config` options on the Sales Connect side:

| Key                               | Meaning                                                                                                                                                                                                               |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `partner_portal_photo_host`       | The host item photos are served from. Must equal `CATALOGUE_PHOTO_HOSTS` on myGroNext (`xcelerate.gronext.in`). The catalogue feed stays off without it.                                                              |
| `partner_portal_feed_allowed_ips` | Optional: the address the worker calls from (this site's public egress address). Applies to every feed and receiver.                                                                                                  |
| `partner_portal_provisioning_ca`  | The file name (in the site's `private` folder) of the private CA certificate, so Sales Connect can verify the receiver at `https://10.0.0.3:4102`. Not a secret. See [TLS and the private CA](tls-and-private-ca.md). |

Until a key is set, a feed or receiver on Sales Connect answers `401` with an empty body and nothing is sent.

### Apply the keys

`apply-sc-config.sh` runs on the Xcelerate bench host, after the Sales Connect release is deployed. It reads the JSON made by `gen-keys.sh` and runs `bench set-config` once per key without printing values.

```sh
./apply-sc-config.sh <site> sales-connect-site-config.json [bench-dir]
bench restart        # or restart the workers and web as your process manager does
```

Then delete the JSON from both machines. On 3 December the file was streamed from the R440 through the Xcelerate host into the backend container, and the copies were deleted.

### Rotate a key

1. Make a new key (`openssl rand -base64 32`). Add it on myGroNext **next to** the old one, under a new id: `PROVISIONING_KEYS=sc1:<old>,sc2:<new>`. Recreate the worker.
2. Set the new key on Sales Connect (`set-config`), restart its workers. For provisioning also set the new key id in myGroNext Settings.
3. Wait until events and feeds go through with the new key, then remove the old entry on myGroNext.
4. Rotate every 180 days and whenever someone who knew a key leaves (Sales Connect's own rule).

## myGroNext Settings page (Sales Connect Desk)

Staff-editable fields, by section:

| Section                     | Field                                              | What it does                                                                                                                                      |
| --------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Call GroNext                | myGroNext contact number                           | The one GroNext number the apps show as "Call GroNext". Reaches myGroNext through the contact feed (5 minutes).                                   |
| Notifications               | Notification types table                           | Per type: push on or off, in-app on or off, amounts on or off. Feeds `SETTINGS_FEED_URL`.                                                         |
|                             | Quiet hours start and end                          | No push in between (India time).                                                                                                                  |
|                             | Messages per partner per day                       | Cap for Send notification, announcement and letter pushes.                                                                                        |
| App store review            | Allow app store reviewer login, and the until-date | Turns the review login on for a few days; effective within 5 minutes. See [Mobile app release](mobile-release.md#reviewer-sign-in).               |
| Partner portal provisioning | Provisioning enabled                               | Master switch for the sender.                                                                                                                     |
|                             | Portal provisioning URL                            | `https://10.0.0.3:4102/provisioning/v1/events` on live. https only.                                                                               |
|                             | Provisioning key id                                | `sc1` on live.                                                                                                                                    |
|                             | Provisioning key set                               | Read-only tick: the key is in `site_config.json`.                                                                                                 |
|                             | New users per day, Contact changes per day         | Caps checked at approval (10 and 3). myGroNext checks the same caps again (`PROVISIONING_DAILY_NEW_USERS`, `PROVISIONING_DAILY_CONTACT_CHANGES`). |
|                             | Status list last sent / last error                 | Read-only: when the 15-minute status list last went out and why it failed.                                                                        |
| Partner portal reports      | Delivery issues role                               | Who receives a store's Delivery report.                                                                                                           |

Provisioning went live on 4 December 2026 at 17:15 over https. The first status list was accepted at 17:12.

Other Sales Connect pages for myGroNext (see Sales Connect's own `docs/sales-connect/partner-provisioning.md`): **Partner User Request** (raised by the maker, approved by the **Credit Head** or a **System Manager**), **Partner User** (one-person actions: Block user, Block firm, Log out everywhere, Resend current state, Unlock myGroNext login), **myGroNext Dashboard**, **Stores** (block and unblock a store) and the **Partner logins** report. What each event means is in the [provisioning contract](../provisioning-contract.md).

## Feed addresses on myGroNext

All feed URLs are `https://xcelerate.gronext.in/api/method/sales_connect.portal.<name>?v=1`. The `?v=1` is **required**: without it the feeds answer 400 (found on 3 December 2026). All feeds except delivery, issue push and orders use `CATALOGUE_KEYS`.

| myGroNext setting                                                                               | Sales Connect method                                                                                            | How often                                          | Switch                      |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------- |
| `CATALOGUE_FEED_URL`                                                                            | `catalogue_feed`                                                                                                | every 30 minutes                                   | `CATALOGUE_SOURCE=http`     |
| `OFFERS_FEED_URL`, `LETTERS_FEED_URL`, `LETTER_FILE_URL`, `PICKUP_FEED_URL`, `SCHEMES_FEED_URL` | `offers_feed`, `letters_feed`, `letter_file`, `pickup_feed`, `schemes_feed` (photos: `scheme_photo`, same host) | right after each catalogue run                     | same                        |
| `TEAM_FEED_URL`                                                                                 | `team_feed`                                                                                                     | every 15 minutes                                   | same                        |
| `CONTACT_FEED_URL`                                                                              | `contact_feed`                                                                                                  | every 5 minutes                                    | same                        |
| `ANNOUNCEMENTS_FEED_URL`                                                                        | `announcements_feed`                                                                                            | every 5 minutes                                    | same                        |
| `SETTINGS_FEED_URL`                                                                             | `settings_feed`                                                                                                 | every 5 minutes                                    | same                        |
| `BROADCASTS_FEED_URL`                                                                           | `broadcasts_feed`                                                                                               | every 2 minutes                                    | same                        |
| `AFFINITY_FEED_URL`                                                                             | affinity feed                                                                                                   | every 6 hours                                      | empty = off (empty on live) |
| `DELIVERY_FEED_URL`                                                                             | `delivery_feed`                                                                                                 | with the account sync (15 min) and every 2 min     | `DELIVERY_SOURCE=http`      |
| `ISSUE_PUSH_URL`                                                                                | `issue_push` (myGroNext posts to it)                                                                            | every 30 seconds when something is waiting         | `ISSUE_PUSH=http`           |
| `ORDER_PUSH_URL`, `ORDER_STATUS_URL`, `ORDER_ISSUE_PUSH_URL`, `ORDER_ISSUE_STATUS_URL`          | `order_push`, `order_status` and the help endpoints                                                             | push every 30 seconds, status pull every 5 minutes | `ORDER_PUSH=http`           |
| `ACCOUNT_DELETION_PUSH_URL`, `ACCOUNT_DELETION_STATUS_URL`                                      | the deletion endpoints                                                                                          | push every 30 seconds, status pull every 5 minutes | `ACCOUNT_DELETION=http`     |
| `LETTER_READS_URL`                                                                              | `letter_reads` (myGroNext posts to it)                                                                          | after each catalogue run (not verified)            | `LETTER_READS=http`         |

Account data (invoices, credit notes, receipts, outstanding) does **not** come from Sales Connect. It comes from SAP with a read-only SQL login every 15 minutes, and the best-seller lists every 6 hours. The worker's egress must reach `xcelerate.gronext.in` (or `10.0.0.2`) and the SAP SQL host.

The wire shape of each feed is in its contract: [catalogue](../catalogue-contract.md), [offers](../offers-contract.md), [team and reports](../team-issues-contract.md), [announcements](../announcements-contract.md), [letters](../letters-contract.md), [delivery](../delivery-contract.md), [orders](../order-request-contract.md), [settings and broadcasts](../notify-settings-contract.md), [account deletion](../account-deletion-contract.md), [partner activity](../partner-activity-contract.md) (key `PARTNER_ACTIVITY_KEYS` on the portal, `partner_portal_activity_keys` in Sales Connect site_config; address and CA as provisioning), [broadcast stats](../broadcast-stats-contract.md) (same key and address: the notification's See results; no new setting).

## When something does not arrive

| Symptom                                                                                                                      | Look at                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A feed has not updated                                                                                                       | `./dc.sh logs --since 1h sync-worker \| grep -E '<name>_sync'`. A `<name>_feed_rejected` alert (once a day) names the reason: bad signature, unknown field, a shrink guard. The old data stays shown.                                                                                                                                |
| Every feed fails with 401                                                                                                    | The key on one side is missing or differs. Compare ids; do not print values.                                                                                                                                                                                                                                                         |
| 400 on every feed                                                                                                            | `?v=1` is missing from the URL.                                                                                                                                                                                                                                                                                                      |
| A catalogue run refuses a large drop                                                                                         | The shrink guard. `CATALOGUE_ALLOW_SHRINK=true` switches it off for one run; set it back after.                                                                                                                                                                                                                                      |
| A feed (offers, letters, announcements, team, schemes) stops updating after Sales Connect sent an empty or much smaller list | The shrink guard (Ruling 549): alert `<feed>_feed_rejected`, reason `shrunk`, with `before` and `kept`. If the list really is empty now, have Sales Connect send `"emptyConfirmed": true` in the document; for a deliberate large drop set `CATALOGUE_ALLOW_SHRINK=true` for one run, then set it back.                              |
| Provisioning events stay Retrying in Sales Connect                                                                           | Receiver unreachable (host down, firewall, certificate) or the source address is not in `PROVISIONING_ALLOWED_IPS` (answers 403, never retried). See [TLS and the private CA](tls-and-private-ca.md).                                                                                                                                |
| `provisioning_status_list_missing` alert                                                                                     | No status list for 2 hours. See [Monitoring and alerts](monitoring-and-alerts.md).                                                                                                                                                                                                                                                   |
| An event is Quarantined                                                                                                      | Read the reason code in Sales Connect; fix the cause; use **Resend current state**. Codes: `firm_not_activated`, `firm_unknown_in_sap`, `firm_groups_differ`, `second_approval_required`, `mobile_in_use`, `new_user_cap`, `contact_change_cap` ([provisioning contract](../provisioning-contract.md#rules-applied-by-portal-core)). |

## Related

- [Operations overview](README.md)
- [Install the R440, step 8](install-r440.md#step-8-connect-sales-connect)
- [TLS and the private CA](tls-and-private-ca.md)
- [Monitoring and alerts](monitoring-and-alerts.md)
- [Provisioning contract](../provisioning-contract.md)
- [Notify settings contract](../notify-settings-contract.md)
