# Delivery feed contract (SC-3): partner portal to Xcelerate (Sales Connect)

This is the wire contract for the delivery feed: portal-core asks Sales Connect for the delivery state of a partner's
invoices. It is version 1, read-only and signed. When this file and a plan disagree on a wire detail, this file wins.
The code that enforces it is `packages/shared/src/deliveries.ts` (`DeliveryFeedRequest`, `DeliveryFeedResponse`) and,
on the portal side, the worker's `HttpDeliverySource` (`apps/sync-worker/src/deliveries/source.ts`).

SC-3 is built on Sales Connect branch `feature/portal-delivery-feed` (Ruling 345, 23-11-2026):
`POST /api/method/sales_connect.portal.delivery_feed`, keys in site_config `partner_portal_delivery_feed_keys`. Until it
is deployed the worker uses `DELIVERY_SOURCE=off` (the default) or, in development and test only, `fixture`.

Dispatch facts (LR number and LR date; since Ruling 345 also the VT transporter's name, the vehicle number and the
e-way bill) do not come through this feed: the sync reads them from the SAP invoice (`OINV.U_LrNo`, `OINV.U_LRDate`,
`U_Trnsport` → `OCRD.CardName`, `U_Vehicle`, `U_EWayBillNo`, `U_EWayBillDat`; Rulings 93, 345). The feed carries only what Sales Connect alone knows: whether the
Delivery Order is out for delivery or delivered, and since when.

## Transport

- `POST https://<Xcelerate address>/<SC-3 path>` (the path is fixed when SC-3 is built), called only by the
  sync worker, which is the only part allowed to reach Sales Connect (on the R440 at Sales Connect's https address, with the
  signature below as the authentication). Outside development and test the URL must be `https`.
- The direction is portal-core to Xcelerate: the portal asks, Sales Connect answers. Sales Connect never pushes.
- `Content-Type: application/json`. The request body is at most 200 invoices; the answer body is at most 256 KB
  (a larger answer is refused by the portal without being parsed).
- Redirects are refused (`redirect: 'error'`). The call times out after 10 seconds.

## Headers

| Header               | Value                                                                        |
| -------------------- | ---------------------------------------------------------------------------- |
| `X-Portal-Key-Id`    | The id of the key used, for example `k1`.                                    |
| `X-Portal-Timestamp` | Unix seconds as a decimal string, fresh on every call. Accept within ±300 s. |
| `X-Portal-Event-Id`  | A UUID (v4), new for every call.                                             |
| `X-Portal-Signature` | base64 of HMAC-SHA256 over the signing string below.                         |

## Signing

The scheme is the provisioning one (`apps/sync-worker/src/provisioning/signature.ts`, `sign()`), as the issue push of
`docs/team-issues-contract.md` uses it (Ruling 177).

Signing string: `keyId + "\n" + timestamp + "\n" + eventId + "\n" + rawBody` (the body bytes as sent).

- The keys are `DELIVERY_FEED_KEYS`: `keyId:base64[,keyId:base64]`, at most two (one rotation), each at least 32 random
  bytes. The first one signs. They are the feed's own keys: the worker refuses a key that is also a provisioning,
  catalogue or issue push key, the shipped development key, or one key under two ids (Ruling 155).
- **The answer is signed too**: Sales Connect sends the same four headers on its `200`, signed over the exact answer
  bytes with a key from the same list, and `X-Portal-Event-Id` equal to the request's. The portal throws away an answer
  that is unsigned, stale (±300 s), wrongly signed or signed for another request.
- Sales Connect verifies the exact bytes it received, compares in constant time and answers `401` to a missing or
  unknown key id, a stale timestamp or a wrong signature.
- The key and the signature are never logged, stored or put in an error message, on either side.
- The provisioning golden vector (`docs/provisioning-contract.md`) also checks this scheme: the same key, key id,
  timestamp, id and body give the same signature.

## Request

```json
{ "v": 1, "cardCode": "C-0001", "invoices": [4101, 4102, 4107] }
```

- Strict: an unknown field makes the request invalid.
- `v`: always `1`.
- `cardCode`: the firm's SAP CardCode (1-50 characters).
- `invoices`: 1 to 200 `OINV.DocEntry` values (positive integers), the firm's live invoices of the last 90 days. The
  worker sends larger sets in batches of 200.

## Answer

`200` with:

```json
{
  "v": 1,
  "cardCode": "C-0001",
  "deliveries": [
    { "invoiceDocEntry": 4101, "status": "delivered", "statusOn": "2026-11-18" },
    { "invoiceDocEntry": 4102, "status": "out_for_delivery", "statusOn": "2026-11-20" },
    { "invoiceDocEntry": 4107, "status": "pending", "statusOn": null }
  ]
}
```

- `cardCode` must equal the asked card. Any other card makes the portal throw the whole answer away.
- `deliveries`: at most 200 rows, one per asked invoice that has a Delivery Order. An invoice with no Delivery Order is
  left out. Rows for an invoice that was not asked are ignored by the portal.
- `invoiceDocEntry`: the `Delivery Order.sap_docentry` (`OINV.DocEntry`).
- `status`: the Delivery Order `delivery_status`, mapped: Pending → `pending`, Out For Delivery → `out_for_delivery`,
  Delivered → `delivered`, Cancelled → `cancelled`.
- `statusOn`: the date (`YYYY-MM-DD`, India time) the Delivery Order reached its current status, or `null`. The doctype
  has no delivered-on field, so SC-3 must take the time of the status change. A `delivered` row without `statusOn` is
  dropped by the portal.
- Unknown fields are dropped by the portal, never stored or shown.

What the portal does with an answer: `out_for_delivery` and `delivered` are stored (`dealer.delivery_state`);
`pending`, `cancelled` and a missing row clear any state stored earlier for that invoice. The partner sees only past
facts (Ruling 92).

**An answer with no row at all is "no news"** (Ruling 549): it clears nothing, so one empty answer (a glitch, a
half-restored database, a wrong filter) never takes "Delivered" off a store's screens. To clear a state, answer with at
least one row for the store (the invoice as `pending` or `cancelled`). When the feed fails for every store the fast pass
asks, the worker raises `delivery_feed_failing` once a day.

## Errors

| Answer                          | Meaning                                              | Portal                                                       |
| ------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| `200` matching the contract     | The states of the asked invoices.                    | Applied.                                                     |
| `200` not matching the contract | A wrong `v`, card, shape or more than 200 rows.      | Thrown away, logged with the firm id only.                   |
| `400`                           | The request broke the contract.                      | Logged; no retry until the next sync.                        |
| `401`                           | Missing or unknown key id, stale timestamp, bad MAC. | Logged; no retry until the next sync.                        |
| `404`                           | The card is unknown to Sales Connect.                | Logged; stored states stay (a wrong setup never wipes them). |
| `5xx`, timeout, network failure | Sales Connect did not answer.                        | Logged; the next sync asks again. Stored states stay.        |

A feed failure never fails the firm's account sync.

## Limits

- At most 200 invoices per request and 200 rows per answer; at most 256 KB per answer.
- The portal calls once per batch per firm per sync run (every 15 minutes, all invoices of the last 90 days), and a fast pass every 2 minutes (job `delivery_fresh`) that asks only about invoices of the last 30 days that are not yet delivered, one call per store that has any. Sales Connect should expect that rate; a push signal from Sales Connect is a possible later option.
- Read-only: SC-3 changes nothing in Sales Connect or SAP.

## What SC-3 must never send

- Free text of any kind: remarks, addresses, driver or transporter names, phone numbers, `delivery_mode` (Ruling 93).
- An expected, estimated or promised date, an ETA or "arriving" of any kind, or a tracking link (Ruling 92). The portal
  bans keys matching `eta|expected|estimat|promise|arriv` in every delivery contract.
- A POD file or link (not in v1; no POD field exists and the owner's OK is still needed).
- Serial numbers, stock, quantities or warehouses.
- Any row for another card, or for an invoice that was not asked.
