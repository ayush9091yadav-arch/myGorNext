# Provisioning contract: Xcelerate (Sales Connect) to the partner portal

This is the wire contract between the Sales Connect sender (the Partner User module) and the receiver on
portal-core (`apps/sync-worker/src/provisioning/`). When this file and a plan disagree on a wire detail, this file wins.
The code that enforces it is `contract.ts` and `signature.ts`; `test/provisioning-signature.test.ts` reads the golden
vector below from this file, so the two cannot drift apart.

The only source of who may log in, with which mobile, for which firm, is an approved Partner User in Xcelerate. SAP
contact fields never create or change a login, and the portal never writes to SAP. The list of activated firms is kept on
portal-core, so a push cannot add a firm.

## Transport

- `POST https://<portal-core address>:<PROVISIONING_PORT>/provisioning/v1/events`, on the internal network only. It is
  never published through Cloudflare.
- TLS: the receiver serves https when `PROVISIONING_TLS_CERT_FILE` and `PROVISIONING_TLS_KEY_FILE` are both set
  (PEM files, TLS 1.2 or newer; on the R440 the host certificate of the myGroNext private CA, SAN `IP:10.0.0.3`).
  Sales Connect posts only to `https://` off localhost and verifies the certificate, host name/IP included,
  against the private CA in its site_config `partner_portal_provisioning_ca`. Without the two keys the receiver
  speaks plain http (development and the rehearsal only).
- The source IP must be on `PROVISIONING_ALLOWED_IPS`. Any other address gets `403` before the body is read.
- `Content-Type: application/json`. The body is at most 256 KB (larger is `413`).
- Sales Connect encodes the body as `json.dumps(event, separators=(",", ":"), sort_keys=True, ensure_ascii=False)`.
  The receiver verifies the exact bytes it received; it does not re-encode them.

## Headers

| Header                     | Value                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `X-Provisioning-Key-Id`    | The id of the key used, for example `k1`.                                                                       |
| `X-Provisioning-Timestamp` | Unix seconds as a decimal string, set fresh on every attempt. It must be within ±300 s of the receiver's clock. |
| `X-Provisioning-Event-Id`  | A UUID (v4) chosen once per event and kept unchanged across retries.                                            |
| `X-Provisioning-Signature` | base64 of HMAC-SHA256 over the signing string below.                                                            |

## Signing

Signing string: `keyId + "\n" + timestamp + "\n" + eventId + "\n" + rawBody` (the body bytes as sent).

- The key is at least 32 random bytes, kept as base64. Each direction has its own key.
- `PROVISIONING_KEYS` on portal-core is `keyId:base64[,keyId:base64]`. Two keys are allowed during a rotation: add the
  new key, switch Sales Connect to it, then remove the old one.
- Comparison is constant-time. A missing or unknown key id, a stale timestamp or a wrong signature is `401` and nothing
  is recorded.
- The key and the signature are never logged, stored in an event row or put in an error message, on either side.

### Golden vector

Both sides test against this vector.

- Key (base64): `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=`
- Key id: `k1`
- Timestamp: `1795000000`
- Event id: `00000000-0000-4000-8000-000000000001`
- Body: `{"personRef":"PU-00001","seq":7,"type":"user.logout_all"}`
- Signature: `+hXr0IhC7qcjBy0dAauZDcAjyn1an+JTraDWZbgGDac=`

The key is the 32 bytes `00 01 02 … 1f`. The body is `encode_body(user_logout_all("PU-00001", 7))`.

## Events

All objects are strict: an unknown field makes the event invalid.

### `user.upsert` (full current state of one person)

```json
{
  "type": "user.upsert",
  "personRef": "PU-00001",
  "seq": 1,
  "displayName": "Person Name",
  "mobile": "+919000000001",
  "email": "person@example.com",
  "status": "active",
  "memberships": [{ "cardCode": "C-0001", "role": "owner", "status": "active" }],
  "secondApprovalForMoreThan3Firms": false
}
```

- `personRef`: the Partner User name (1-64 characters). It never changes.
- `seq`: a positive integer that must increase for each person.
- `mobile`: `+91` followed by 10 digits starting 6-9. `email`: an address or `null`. An absent email is sent as
  `null` (Python `None`), never `""`: an empty string breaks the contract and is a final `400`.
- `status` and each membership `status`: `active` or `blocked`.
- `role`: `owner`, `accounts`, `purchaser` or `viewer`.
- At most 10 memberships, each `cardCode` once. A firm missing from the list is treated as blocked.

### `user.logout_all`

```json
{ "type": "user.logout_all", "personRef": "PU-00001", "seq": 2 }
```

It ends every session of the person. Trusted devices stay.

### `user.unlock_login` (Ruling 391)

```json
{
  "type": "user.unlock_login",
  "personRef": "PU-00001",
  "seq": 3,
  "unlockedBy": "bo.sda@gronext.in"
}
```

"Unlock myGroNext login" on the Partner User. It lifts the sign-in lock of the person's current number (both lanes)
and forgets the burnt codes, new-device wrong guesses and lock history behind it, like the admin CLI's `number:unlock`.
Sessions and trusted devices stay; the daily code limits still apply. `unlockedBy` (1-140 characters) is the Sales
Connect user who pressed it. portal-core writes a `provisioning.unlock_login` audit event with `unlockedBy`, the time,
the `personRef` and the number's last 4 digits. It is `applied` (recorded as `unlock_login`, or `unlock_login:not_locked`
when nothing was locked), or `rejected` (`stale`, `unknown_person`) as `user.logout_all`. The store events `firm.block` / `firm.unblock` have no `personRef`: they are recorded with their `type` and the store in the event `reason`.

### `firm.block` and `firm.unblock` (a whole store; block-gaps ruling, 08-12-2026)

```json
{ "type": "firm.block", "cardCode": "C-0001", "seq": 1, "blockedBy": "credit.head@example.com", "reason": "Credit stop" }
{ "type": "firm.unblock", "cardCode": "C-0001", "seq": 2, "unblockedBy": "credit.head@example.com", "reason": "Cleared" }
```

"Block store for everyone" and "Unblock store" in Sales Connect (the store's own record, not a person). `cardCode` is the SAP CardCode (1-30 characters); `seq` must increase for each store (an equal or older one is `rejected` `stale`; it is kept in `provisioning.firm_state`, migration 098); `blockedBy` / `unblockedBy` (1-140) is the Sales Connect login; `reason` (1-500) is the staff's text. Sales Connect only sends them for a Credit Head or System Manager (block) and a Credit Head (unblock), after the store code was typed; the receiver trusts the signed event like every other.

- **`firm.block`** switches the store off at once, exactly as the admin CLI's `firm:deactivate`: `core.firm.active = false` (the trigger of migration 069 tells every API replica, so each person of the store gets `401` on the next request), and the store's account data and sync state are purged in the same transaction under the per-firm lock (Ruling 97). It is `applied`. Audit event `provisioning.firm_block` with the store, `blockedBy`, `reason`, and rows purged. The store's active Owners are told (WhatsApp and email) that the store was blocked. A block for a store with no `core.firm` row is `applied` too (`firm_block:not_activated`): nothing to switch off, but the store is recorded as blocked so a later first login cannot activate it. A block cancels a pending unblock.
- **`firm.unblock`** is held like every unblock: `held` for 24 hours (`PROVISIONING_HOLD_HOURS`; 0 answers `applied` and the minute job applies it), with notice to the store's Owners (audit `provisioning.firm_unblock_requested`). When the hold is over the `held_changes` job sets `active = true` (audit `provisioning.firm_unblocked`, Owners told). It switches nothing else on: a person's membership that Sales Connect blocked stays blocked until Sales Connect sends the person's own unblock (which is held 24 hours too, and needs the store active, so Sales Connect gives people the store back only after the store is on). It is `rejected` `not_blocked_here` for a store that was not switched off by a `firm.block` (for example one the admin CLI deactivated): only the CLI's `firm:activate` lifts that. `rejected` `stale` for an old `seq`.
- A store switched off this way is never reactivated automatically: a user event that names it is quarantined `firm_not_activated`, and auto-activation refuses it.

### `brand.upsert` (a brand login, owner 08-12-2026)

```json
{
  "type": "brand.upsert",
  "personRef": "TPE-0001",
  "seq": 1,
  "displayName": "Person Name",
  "mobile": "+919000000002",
  "email": null,
  "status": "active",
  "brands": ["BRAND-A", "BRAND-B"],
  "validUntil": "2027-03-31"
}
```

The full current state of one brand login: a brand's person (a Third Party Employee in Sales Connect, `TPE-` ref,
approved by the Credit Head) who sees only the products and brand pages of `brands` in the app, and nothing of any
store. No memberships.

- `personRef`: `TPE-` and 1-60 of `A-Z a-z 0-9 . _ -`. It never changes.
- `brands`: 1-20 brand codes (`catalogue.brand.code`, the SAP brand name as the catalogue feed sends it), each once.
  The list replaces the stored one.
- `validUntil`: the last day the person may sign in (IST, `YYYY-MM-DD`), or `null`. From the next day every session
  ends and no code is sent.
- `mobile`, `email`, `status`, `seq`, `displayName`: as `user.upsert`.
- A `personRef` that is a store login (or the other way) is `rejected` with `kind_mismatch`: a person never changes kind.
- `user.logout_all`, `user.unlock_login` and `status.list` work on a `TPE-` ref as on a store login.

### `status.list` (every 15 minutes)

```json
{
  "type": "status.list",
  "generatedAt": "2026-11-18T08:30:00Z",
  "users": [{ "personRef": "PU-00001", "seq": 2, "status": "active" }]
}
```

- At most 1000 users per event; Sales Connect sends larger lists in chunks, each a new event id.
- Only `blocked` entries act. They block an active person whose last applied `seq` is not newer than the entry. A list
  never unblocks or creates anyone.
- If no list arrives for 2 hours, portal-core raises a severity-2 alert, at most once every 2 hours.

## Responses and retries

| Response                                       | Meaning                                                                                                                                           | Sales Connect                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `200 {"outcome":"applied"}`                    | Applied now.                                                                                                                                      | Delivered.                                                           |
| `200 {"outcome":"held"}`                       | Accepted; part of it waits 24 h (see Holds).                                                                                                      | Delivered, shown as held.                                            |
| `200 {"outcome":"duplicate"}`                  | This event id was already handled.                                                                                                                | Delivered (a retry of an applied event).                             |
| `200 {"outcome":"quarantined","reason":"…"}`   | Refused by a rule; staff fix the cause.                                                                                                           | Quarantined, notify.                                                 |
| `200 {"outcome":"rejected","reason":"stale"}`  | `seq` is not newer than the last applied one (or `unknown_person` for a logout).                                                                  | Rejected, notify.                                                    |
| `200 {"outcome":"rejected","reason":"erased"}` | The person was erased after an approved account deletion (`docs/account-deletion-contract.md`). Any event for that `personRef` but a status list. | Rejected, notify. Never retry: a new login needs a new Partner User. |
| `400`, `401`, `403`, `413`                     | Invalid body or event id, bad signature, wrong source, too large. Final.                                                                          | Failed, notify; never retried.                                       |
| `5xx` or network failure                       | The portal did not finish.                                                                                                                        | Retry with backoff, the same event id and a fresh timestamp.         |

- `401` and `403` are final **for that event** even when their cause is passing (clock skew gives `401 stale`, a
  changed source address gives `403`). Do not make them retryable. A lost Block is still landed by the backstop: the
  `status.list` every 15 minutes carries the person as `blocked` and the portal applies it once the cause is fixed,
  and the portal's 2-hour watchdog alerts while no list gets through.
- Every 2xx carries the outcome in its JSON body. A 2xx whose body is not JSON or has an unknown outcome is retried.
- A signed body that breaks this contract is recorded as `rejected` (`invalid_event`) and answered `400`.
- A quarantined event does not use up the `seq`. To release a quarantine, staff fix the cause (for example the firm is
  activated on portal-core, or a new day resets a cap) and use **Resend current state** in Sales Connect, which sends a new
  event with the next `seq`. There is no release on the portal side.

## Rules applied by portal-core

| Change                                                                                               | Effect                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New person                                                                                           | Applied at once and announced to the Owners of the person's firms (WhatsApp, and email when on record). Over **10 new users in 24 h**: quarantined (`new_user_cap`).                                                                                                                                                                              |
| Firm deactivated on purpose (`active = false`, never reactivated automatically), or in group 109/110 | Quarantined (`firm_not_activated`).                                                                                                                                                                                                                                                                                                               |
| Firm with no `core.firm` row yet (first approved login)                                              | Activated automatically from SAP (customer, not group 109/110), in the same transaction; group = the person's other activated stores', else the lowest CardCode. Not in SAP: quarantined (`firm_unknown_in_sap`). SAP unreachable: the receiver answers 500 and Sales Connect retries the same event id ("Resend current state" also re-applies). |
| Firms from different groups                                                                          | Quarantined (`firm_groups_differ`).                                                                                                                                                                                                                                                                                                               |
| More than 3 active firms without `secondApprovalForMoreThan3Firms`                                   | Quarantined (`second_approval_required`).                                                                                                                                                                                                                                                                                                         |
| Mobile already on another person (or waiting in another person's held change)                        | Quarantined (`mobile_in_use`).                                                                                                                                                                                                                                                                                                                    |
| Mobile or email change                                                                               | Over **3 in 24 h**: quarantined (`contact_change_cap`). Otherwise the new contact applies after **24 h**, with notice to the old mobile and email; a **mobile** change also removes every trusted device and ends every session **now** (an e-mail change alone does not).                                                                        |
| Person or membership blocked                                                                         | Applied at once. More than 10 blocks in 1 hour raises a severity-1 alert. A block cancels a pending unblock.                                                                                                                                                                                                                                      |
| Unblock (person or membership)                                                                       | Held 24 h, with notice to the person and the firm Owners.                                                                                                                                                                                                                                                                                         |
| Owner added or a role changed to Owner                                                               | Held 24 h with notice, unless the firm has never had a membership in any status and has no pending Owner change: only that first Owner applies at once (Ruling 43). The notice also goes to the firm's Owners blocked or demoted in the last 30 days, so removing the Owners first cannot hide a replacement.                                     |
| Owner demoted to another role                                                                        | Applied at once, logged for 30 days, and told to the person and the firm's Owners.                                                                                                                                                                                                                                                                |
| Other role changes, a new non-Owner firm, a name change                                              | Applied at once. A role change signs the person out; a new store or a name change does not.                                                                                                                                                                                                                                                       |
| `user.logout_all`                                                                                    | Every session ends at once.                                                                                                                                                                                                                                                                                                                       |
| `brand.upsert`: new brand login                                                                      | Applied at once; counts against the same **10 new users in 24 h** cap (`new_user_cap`). A mobile on another person: `mobile_in_use`.                                                                                                                                                                                                              |
| `brand.upsert`: brands, last day or status blocked                                                   | Applied at once and the person is signed out (their sessions end).                                                                                                                                                                                                                                                                                |
| `brand.upsert`: mobile or email change, unblock                                                      | As for a store login: held 24 h with notice (a mobile change also ends every device now; an e-mail change alone does not).                                                                                                                                                                                                                        |
| `user.unlock_login`                                                                                  | The number's sign-in lock is lifted at once (Ruling 391). Audited with who and when.                                                                                                                                                                                                                                                              |
| `firm.block` (whole store)                                                                           | The store is switched off at once and its data purged, like `firm:deactivate`; everyone of the store gets 401. Audited; the Owners are told.                                                                                                                                                                                                      |
| `firm.unblock` (whole store)                                                                         | Held 24 h with notice to the Owners, then the store is switched on. Only for a store `firm.block` switched off.                                                                                                                                                                                                                                   |

- Ruling 49 (amended 09-12-2026): an event signs the person out (raises `version`, which ends every session of the
  person) only for a security-relevant change: the person's status (block), a block of or removal from a store, a
  role change on an active membership, the start of a **mobile number** hold, `user.logout_all`, or a status-list
  block (for a brand login also its brands or last day). A name change, an **e-mail change**, a **store added**, an
  identical resend or a change that is only held keeps the sessions. When a held change applies, a new mobile number,
  an unblock and a role change sign the person out; an e-mail change or a store added (or unblocked) does not. An
  e-mail change is still held 24 h with notice, but devices stay (sign-in is by the mobile number only; migration
  100 lets the e-mail change without a version bump). The last applied `seq` is kept in `provisioning.person_seq`.
- The "never reactivated" rule lives in the store's `core.firm` row (`active = false`). After a restore from an older backup, or from an empty database, that row is gone or old, so a store switched off on purpose can be activated again by the next approved login. Switch it off again after any restore ([disaster recovery](operations/disaster-recovery.md)).
- A person blocked on the portal side (admin CLI `person:block`, kill switch 4) stays blocked whatever Sales Connect
  sends: the rest of the event applies, no unblock is planned, and an `admin_block_kept` alert is raised. Only the
  portal's `person:unblock` lifts it; after that a Sales Connect `active` takes the usual 24 h unblock.
- A newer event replaces an older pending hold that it no longer asks for. An identical pending hold keeps its
  original 24 h clock.
- Every quarantine stores the event and raises a severity-2 alert. Every applied change writes an audit event with ids
  only.
- At 08:00 IST portal-core emails a digest of the last 24 hours of events (counts by type and outcome, each event with
  its `personRef` and the mobile masked to the last 4 digits) to `DIGEST_EMAILS`.

## Local development

`apps/sync-worker/.env.example` ships a development key with id `dev`. Production refuses that key.
`pnpm --filter @mygronext/sync-worker dev:seed --mobile <10 digits> --role owner` (reads `apps/sync-worker/.env`;
only with `NODE_ENV=development`) creates the test firm `C-DEV-0001` "Sample Electronics" (group `dev`) and posts a signed
`user.upsert` to the local receiver.
