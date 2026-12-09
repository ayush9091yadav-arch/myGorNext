# Account deletion contract: the partner portal and Xcelerate (Sales Connect)

A partner person asks for their myGroNext login to be deleted, from the app (You → Delete my account) or from the
public web page `https://my.gronext.in/delete-account` (Google Play asks for one outside the app). GroNext checks the
request in Sales Connect: the **Sales Manager reviews**, then the **Credit Head approves or rejects** (with a
reason). On approval the portal erases the person's login data. The firm's business records (orders, invoices,
payments, documents) are kept: they belong to the firm and the law requires them, and they live in SAP anyway.

Apple (guideline 5.1.1(v)) and Google Play accept a reviewed deletion as long as the request starts in the app or on the
web page, the person is told what happens and how long it takes, and the login is **deleted**, not only disabled.

When this file and a plan disagree on a wire detail, this file wins.

## 0. What the partner sees

1. "Delete my account" screen: what is deleted (login, mobile number, name, devices, settings, cart, wishlist, saved
   searches, notifications) and what is kept (the firm's orders, invoices, payments and documents, which other people
   of the firm still see; GroNext keeps them as the law requires). "Usually done within 30 days."
2. Confirm with a fresh login code (OTP) sent to the person's own mobile. A trusted device alone is not enough.
3. Then the request shows its state: **Requested** (can be cancelled), **Being reviewed**, **Rejected** (with
   GroNext's reason; the person may ask again), **Approved** (the login is erased within minutes; every session ends).
4. The person keeps full use of the app while the request waits. One open request per person.

## 1. Transport and signing

Exactly the transport, signing, answer and refusal rules of `docs/order-request-contract.md` section 1, with **its own
keys**: `ACCOUNT_DELETION_KEYS` (Ruling 155: one key, one job; the worker refuses a key equal to any other feed's key).
Header names are the same `X-Portal-*`.

- `ACCOUNT_DELETION_PUSH_URL`: `POST https://<Sales Connect>/api/method/sales_connect.portal.account_deletion_push`
- `ACCOUNT_DELETION_STATUS_URL`: `POST https://<Sales Connect>/api/method/sales_connect.portal.account_deletion_status`

`ACCOUNT_DELETION` is `off | fake | http` (fake: development and test only; production requires http). Until the URLs
exist, requests wait in their outbox and the partner sees **Requested**.

## 2. The push (`account_deletion_request`)

| Field         | Meaning                                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `v`           | `1`                                                                                                                                |
| `kind`        | `account_deletion_request`                                                                                                         |
| `id`          | the request's uuid; Sales Connect dedupes on it (a repeat answers 409 with the same ack)                                           |
| `personRef`   | the person's Partner User name (`PU-…`), as in `docs/provisioning-contract.md`                                                     |
| `name`        | the person's display name, 1-140 characters                                                                                        |
| `mobileLast4` | the last 4 digits of the person's mobile (never the full number)                                                                   |
| `firms`       | 1-10 objects `{ cardCode, role }` (`owner` / `accounts` / `purchaser` / `viewer`): the person's active memberships at request time |
| `lastOwnerOf` | card codes of the firms where this person is the only active Owner login (so GroNext knows the firm loses its owner access)        |
| `source`      | `app` or `web`                                                                                                                     |
| `reason`      | the partner's optional note, plain text 0-500 characters, or `null`                                                                |
| `createdAt`   | when the request was confirmed (UTC ISO)                                                                                           |

At most 16 KB. Answer: signed `account_deletion_ack` `{ v, kind, id, name }` (`name` = the Sales Connect document)
with 200, or 409 for a duplicate. A signed 400/413/422 is final (e.g. `unknown_person`); the partner then reads "Not
received by GroNext - please call your salesperson".

### Cancel

`{ v: 1, kind: "account_deletion_cancel", id, cancelledAt }` on the same push URL, only while Sales Connect still says
`requested` or `in_review`. Answer: signed `account_deletion_ack`. A signed 409 `already_decided` means it was decided
first; the portal then follows the status pull. Its body is `{ "v": 1, "kind": "account_deletion_error", "id": "<the
request id>", "error": "already_decided" }`, signed like every answer. A cancel for an id Sales Connect does not know
is a signed 422 (final).

#### Golden vector

The signature of a push, as in `docs/order-request-contract.md`. `apps/sync-worker/test/account-deletion.test.ts` reads
this section, checks the body against the portal's shape and signs it with the worker's code, so the two cannot drift.

- Key (base64): `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=` (the 32 bytes `00 01 02 … 1f`)
- Key id: `a1`
- Timestamp: `1795000000`
- Event id: `00000000-0000-4000-8000-000000000005`
- Body: `{"v":1,"kind":"account_deletion_request","id":"00000000-0000-4000-8000-0000000000c1","personRef":"PU-00001","name":"Partner One","mobileLast4":"1234","firms":[{"cardCode":"C00012","role":"owner"},{"cardCode":"C00034","role":"purchaser"}],"lastOwnerOf":["C00012"],"source":"app","reason":"Closing the shop","createdAt":"2026-12-01T06:00:00.000Z"}`
- Signature: `dPVwSGmLVEie+6EJZiGPItwZ6yadeRcwbFs85aw9cf0=`

The signing string is `keyId + "\n" + timestamp + "\n" + eventId + "\n" + body`, HMAC-SHA256, base64. The body is verified
as received (the portal sends these exact bytes: keys in the order above, no spaces).

## 3. The status pull (`account_deletion_status_request` / `account_deletion_status`)

Every 5 minutes the worker asks about up to 50 acknowledged, undecided requests:
`{ v: 1, kind: "account_deletion_status_request", ids }`. The signed answer (at most 256 KB):

| Field         | Meaning                                                                                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`, `kind`   | `1`, `account_deletion_status`                                                                                                                                                                                                  |
| `generatedAt` | when the answer was made                                                                                                                                                                                                        |
| `requests`    | one per known id: `id`, `personRef`, `status` (`requested` / `in_review` / `approved` / `rejected` / `cancelled`), `statusAt`, `reason` (only for `rejected`: plain text 1-500 characters written for the partner; else `null`) |
| `unknown`     | ids Sales Connect does not know                                                                                                                                                                                                 |

Strict shape: an extra field in an entry leaves that entry out (named in `account_deletion_status_refused`, Ruling 549; the rest is applied); one outside the entries refuses the whole answer. An entry whose `personRef` differs from the request's is ignored
and alerted.

- `in_review`: the partner sees "Being reviewed".
- `rejected`: the partner sees the reason and one in-app notice; they may ask again.
- `approved`: the portal **erases** the person (section 4) and stops asking about the id.

## 4. Erasing on the portal

In one transaction, for the `personRef`:

- every session and trusted device ends; push tokens, notification settings and quiet hours, cart, wishlist, saved
  lines, recent views and searches, notifications and read marks, letter and announcement marks, usage events, held
  provisioning changes, admin and membership blocks, every membership, and the sign-in history and message queue of the
  number (`auth.erase_login_data`) are deleted;
- the person row keeps only `personRef` (a tombstone) and `erased_at`; mobile, email and display name are cleared;
- orders and order help the person placed keep `placedBy.ref` but show **"Former user"** instead of the name;
- a `provisioning.user_erased` audit event (personRef, time, the Sales Connect document name; no personal data);
- a later `user.upsert` for an erased `personRef` is rejected `erased` (it can never come back; `user.logout_all` and
  `user.unlock_login` for it are rejected `erased` too). A new login for the same human needs a new Partner User.

## 5. What Sales Connect builds

1. DocType **Partner Account Deletion Request**: request id (unique), person ref, name, mobile last 4, firms (child
   table: card code, role, last owner), source, partner note, status (Requested → In Review → Approved / Rejected /
   Cancelled), reviewed by / on and review note (Sales Manager), decided by / on (Credit Head), partner reason (shown
   to the partner on rejection). Private to Sales Manager, Credit Head and System Manager.
2. Workflow: **Sales Manager** "Review" (Requested → In Review, review note required); **Credit Head** "Approve" or
   "Reject" (In Review → Approved / Rejected; reject needs the partner reason). A person cannot both review and decide
   the same request. A reminder to both roles at day 7 and day 14 while undecided.
3. `account_deletion_push` and `account_deletion_status` as sections 1-3 (signature, replay window, dedupe held by the
   unique request id).
4. When the Partner User module exists: on Approved, set the Partner User to erased and stop provisioning it.

## Never sent

The full mobile number, email, OTPs, device data, push tokens, or anything about stock.
