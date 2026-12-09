# Order intake contract (SC-7): the partner portal and Xcelerate (Sales Connect)

This is the wire contract for partner orders in plan 13 (rulings 239-277 in `docs/decisions.md`), **version 2**
since Ruling 397 (23-11-2026). It has three parts:

1. **The order push** (the portal to Sales Connect): one order request a partner sent from the cart, which Sales
   Connect stores as a **Sales Order Approval** (SOA) with its lines.
2. **The change push** (the portal to Sales Connect): a partner's "Request cancel" or "Request change" on an order,
   for the salesperson.
3. **The status pull** (the portal asks Sales Connect): where each open order stands, line by line, and its SAP
   invoice numbers.

A portal order is a **request**, never a sale: it goes through Sales Connect's normal per-category and credit
approval, a person punches it in SAP, and the portal never writes to SAP. Partners never see stock, availability, a
credit limit or a reason. When this file and a plan disagree on a wire detail, this file wins. The code that enforces
it is `OrderRequestPush`, `OrderChangePush`, `OrderPushAck`, `OrderStatusRequest` and `OrderStatusAnswer` in
`packages/shared/src/orders.ts` and the worker's `apps/sync-worker/src/orders/`. `test/order-channel.test.ts` reads the
golden vector and the field names below from this file, so the two cannot drift apart.

The Sales Connect side (SC-7) is a separate task: the endpoints do not exist yet. Until they do, the portal runs with
`ORDER_PUSH=off` (orders wait in the outbox) or, in development and test only, `ORDER_PUSH=fake` (an in-memory Sales
Connect on the worker's loopback `/dev/orders`). "What Sales Connect must build" (section 7) is the checklist.

**Version 2 (Ruling 397, owner 23-11-2026)** changes the status pull only, and only by adding two states:
`part_approved` (some of the order's approvals are done, others not) and `confirmed` (the SOA was punched as a SAP
Sales Order, nothing billed yet). **No detail comes with them**: which approval is done or pending is never sent,
stored or shown (owner: "No, I do not want to show which approval is pending"), nor an approver, a reason, a comment,
a credit limit, stock, a warehouse or the SAP Sales Order number. The order push, the change push and the acks stay
`v: 1`. Backward compatibility (section 5, "Versions"): the portal asks with `v: 2`; Sales Connect answers in the
version asked, so a v1 portal keeps getting v1 answers, and the portal still reads a v1 answer.

**Self-pickup (Ruling 402, owner 23-11-2026)**: "While adding order there is option for delivery which he can
choose! Self-pickup booking." Everything is additive:

- **Order push v2**: a self-pickup order is sent as `"v": 2` with `"fulfilment": "pickup"`, `"shipTo": null` and a
  `pickup` booking (branch, date, slot, and optionally who collects). A delivery order is still sent as v1, byte for
  byte as before (the golden vector is unchanged). Sales Connect takes both.
- **Status pull v3**: the portal asks with `v: 3`; a v3 answer is v2 plus `pickup` on every order (where a pickup
  stands: `booked`, `ready`, `collected`; `null` for a delivery order). A billed pickup order is asked about until it
  is collected (at most 30 days after billing).
- **Pickup feed** (section 8): the branches, slots, cut-off and closed dates are Sales Connect's; the worker reads
  them through a signed feed and the portal books against the last good copy (or the defaults).

## 1. Transport and signing (all three parts)

- Two endpoints on Sales Connect, internal network only, called by the sync worker on portal-core; never published
  through Cloudflare:
  - `ORDER_PUSH_URL`: `POST https://<Sales Connect address>/api/method/<SC-7 order receiver>`, takes an
    `order_request` or an `order_change` body (one per request).
  - `ORDER_STATUS_URL`: `POST https://<Sales Connect address>/api/method/<SC-7 order status>`, takes an
    `order_status_request` body.
- `Content-Type: application/json`. A push body is at most 64 KB; a status answer at most 1 MB.
- Body bytes are the worker's `JSON.stringify` of the objects below; Sales Connect verifies the exact bytes received
  and does not re-encode them.

**SC-7 has its own keys** (`ORDER_KEYS` on portal-core, Ruling 261). The worker refuses to start with an order key
that equals a provisioning, catalogue, issue push or delivery feed key, or a list that repeats a key (Ruling 155: one
key, one job). At most two keys (rotation): the first signs; either verifies.

| Header               | Value                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------- |
| `X-Portal-Key-Id`    | The id of the key used, for example `o1`.                                             |
| `X-Portal-Timestamp` | Unix seconds, set fresh on every attempt, within ±300 s of the receiver.              |
| `X-Portal-Event-Id`  | A new UUID per attempt (replay protection; dedupe is on the body `id`).               |
| `X-Portal-Signature` | base64 HMAC-SHA256 over `keyId + "\n" + timestamp + "\n" + eventId + "\n" + rawBody`. |

**Every answer is signed the same way** (`X-Portal-*` over the exact answer bytes, same keys) **and carries the
request's `X-Portal-Event-Id`**. An answer the worker cannot verify, or one signed for another event, counts as not
delivered (a push is sent again later; a status pull changes nothing). In an answer, `X-Portal-Timestamp` is Sales
Connect's own clock when it answers (the worker allows ±300 s) and `X-Portal-Key-Id` is the key it signed with.

**A refusal is signed too.** A `400`, `413` or `422` refuses an order for good only when it is signed for the
request's event like any other answer (its body may be any JSON, for example `{"error":"unknown_item"}`; the worker
reads at most 16 KB and never shows it). An unsigned `400`, `413` or `422` (a proxy, a CSRF or framework error page)
is tried again like a `5xx`, so it can never lose an order. `401`, `403`, `404`, `429` and `5xx` need no signature.

#### Golden vector

- Key (base64): `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=` (the 32 bytes `00 01 02 … 1f`)
- Key id: `o1`
- Timestamp: `1795000000`
- Event id: `00000000-0000-4000-8000-000000000003`
- Body: `{"v":1,"kind":"order_request","id":"00000000-0000-4000-8000-0000000000b1","ref":"MG-00000000","channel":"myGroNext","firm":"C00012","placedBy":{"ref":"PU-00001","name":"Partner One","role":"purchaser"},"createdAt":"2026-11-22T06:00:00.000Z","confirmedByCode":false,"fulfilment":"delivery","shipTo":{"sapAddress":"Shop"},"partnerRef":"PO-77","remarks":"Deliver after 4 pm","lines":[{"lineNo":1,"kind":"item","itemCode":"LP-1","itemName":"Laptop 14","category":"IT","units":2,"unitPriceInclGst":"30500.00","bundle":null},{"lineNo":2,"kind":"bundle","itemCode":"TV-55","itemName":"TV 55","category":"CE","units":1,"unitPriceInclGst":"30500.00","bundle":{"code":"BND-9","addOns":[{"itemCode":"WB-1","name":"Wall bracket","units":1}]}}],"totalInclGst":"91500.00"}`
- Signature: `WP41QcQNmKJ9dq4Jfrr7nPVkuK3muGY5tmTgxY0T91U=`

Rules for the receiver (as SC-6, Ruling 152):

- Refuse a timestamp outside ±300 s and an `X-Portal-Event-Id` already seen inside that window (replay). Compare the
  signature in constant time (`hmac.compare_digest`).
- A key that does not verify is `401`; too many requests is `429`; anything temporary is `5xx`. Answer `400`, `413` or
  `422` **only** when this body can never be accepted (wrong shape, unknown firm, unknown ship-to name, an item code
  SAP does not have). The portal keeps trying everything else, so a wrong key or an endpoint not yet deployed never
  loses an order.
- The worker waits 20 seconds for an answer and then tries again later with the same body `id`. A second delivery can
  arrive while the first is still being stored, so the dedupe must hold in the database (a unique `client_request_id`
  on the SOA, a unique id on the change request), not only in a check before the insert.

## 2. Money, ids and words

- Money is a decimal string with exactly two places, GST-inclusive, in rupees: `"30500.00"`. Never a number.
- `id` is the portal's UUID. `ref` (`MG-` and the first 8 hex digits of `id`, upper case) is what the partner sees
  and quotes on a call; show it on the SOA.
- Lengths are in characters (Unicode code points). `remarks` and a change request's `text` may hold line breaks
  (`\n`); no other control character is sent.
- Text from a partner (`remarks`, `partnerRef`, a change request's `text`, `placedBy.name`) is plain text. **Store and
  show it as plain text only, never as HTML**: a Small Text / Long Text field (never Text Editor, HTML or Markdown);
  escaped in every list, form, timeline, notification, e-mail and print format (in Jinja `{{ value | e }}`, never
  `| safe`); never in an e-mail subject, a URL or a file name; in an export, a value starting with `=`, `+`, `-` or
  `@` gets a leading `'`.

## 3. The order push (`order_request`)

The portal sends each order once Sales Connect has acknowledged none: every 30 seconds, at most 20 a run, oldest first.

```json
{
  "v": 1,
  "kind": "order_request",
  "id": "00000000-0000-4000-8000-0000000000b1",
  "ref": "MG-00000000",
  "channel": "myGroNext",
  "firm": "C00012",
  "placedBy": { "ref": "PU-00001", "name": "Partner One", "role": "purchaser" },
  "createdAt": "2026-11-22T06:00:00.000Z",
  "confirmedByCode": false,
  "fulfilment": "delivery",
  "shipTo": { "sapAddress": "Shop" },
  "partnerRef": "PO-77",
  "remarks": "Deliver after 4 pm",
  "lines": [
    {
      "lineNo": 1,
      "kind": "item",
      "itemCode": "LP-1",
      "itemName": "Laptop 14",
      "category": "IT",
      "units": 2,
      "unitPriceInclGst": "30500.00",
      "bundle": null
    },
    {
      "lineNo": 2,
      "kind": "bundle",
      "itemCode": "TV-55",
      "itemName": "TV 55",
      "category": "CE",
      "units": 1,
      "unitPriceInclGst": "30500.00",
      "bundle": {
        "code": "BND-9",
        "addOns": [{ "itemCode": "WB-1", "name": "Wall bracket", "units": 1 }]
      }
    }
  ],
  "totalInclGst": "91500.00"
}
```

All objects are strict: an unknown field anywhere is a different version.

| Field             | Meaning                                                                                                                                                      | Sales Connect                                                                                                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`, `kind`       | `1`, `"order_request"`.                                                                                                                                      | Anything else: `422`.                                                                                                                                                                                                                                                                         |
| `id`              | The portal's order id (UUID).                                                                                                                                | **Dedupe on it**: SOA `client_request_id`. The same `id` again answers `409` with the same `name`; never a second SOA.                                                                                                                                                                        |
| `ref`             | The partner's reference for the order, `MG-XXXXXXXX`.                                                                                                        | Shown on the SOA form and list (a new read-only field), so a salesperson can find the order the partner quotes.                                                                                                                                                                               |
| `channel`         | Always `"myGroNext"`.                                                                                                                                        | SOA `order_source` = `Customer Portal` and a channel tag `myGroNext` (new field). `employee` stays empty, as Customer Portal requires.                                                                                                                                                        |
| `firm`            | The partner's SAP card code.                                                                                                                                 | SOA `customer`. An unknown or inactive card: `422`.                                                                                                                                                                                                                                           |
| `placedBy`        | The partner person who sent it.                                                                                                                              | New "Placed by (partner)" fields: `ref` is the Partner User name the provisioning push used (`personRef`, or `null`); `name` the display name; `role` `owner` or `purchaser` (only those may order, Ruling 241). `raised_by` is a fixed system user for the portal, never a GroNext employee. |
| `createdAt`       | When the partner sent it (UTC).                                                                                                                              | SOA order date/time.                                                                                                                                                                                                                                                                          |
| `confirmedByCode` | `true` when the partner entered a fresh WhatsApp code to send it (above the value threshold).                                                                | Shown on the form (read-only). Informational: the portal already checked it.                                                                                                                                                                                                                  |
| `fulfilment`      | `"delivery"` in v1 (Ruling 247). In v2 (Ruling 402) `"pickup"`: the partner collects.                                                                        | SOA `delivery_type` = `delivery`, or `pickup` with the booking below.                                                                                                                                                                                                                         |
| `shipTo`          | `sapAddress`: the SAP name (CRD1 `Address`, AdresType `S`) of one of the firm's ship-to addresses, as the portal read it from SAP. `null` for a pickup (v2). | A new SOA ship-to field; it becomes the SAP Sales Order `ShipToCode` when punched. A name the card no longer has: `422`.                                                                                                                                                                      |
| `pickup`          | v2 only (Ruling 402): the booking, see below.                                                                                                                | The SOA pickup fields; shown on the SOA and in the Pickups report.                                                                                                                                                                                                                            |
| `partnerRef`      | The partner's own reference (their PO number), 1-30 characters of `A-Z a-z 0-9 space / . _ -`, or `null`.                                                    | A new field, shown on the form; may go to SAP `NumAtCard` when punched. Plain text.                                                                                                                                                                                                           |
| `remarks`         | The partner's remarks, plain text, at most 300 characters (cleaned by the portal), or `null`.                                                                | SOA `order_remarks`. **Plain text, escaped everywhere** (section 2).                                                                                                                                                                                                                          |
| `lines`           | 1 to 40 lines.                                                                                                                                               | SOA `items`, one child row per line, frozen after insert (as basket lines are).                                                                                                                                                                                                               |
| `totalInclGst`    | The sum of `units × unitPriceInclGst` over the lines.                                                                                                        | Check it equals the lines' sum; else `422`.                                                                                                                                                                                                                                                   |

Each line:

| Field              | Meaning                                                                                                                      | Sales Connect                                                                                                                                                                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lineNo`           | 1-40, unique in the order.                                                                                                   | Keep it on the child row: the status pull names lines by it.                                                                                                                                                                                                                                                  |
| `kind`             | `"item"` or `"bundle"`. Never manual, FOC or anything outside the catalogue (Ruling 244).                                    | `item`: a stock-item basket line. `bundle`: a bundle line (`bundle_id`, `sales_bundle`, `bundle_price`) with its add-ons as `is_add_on` rows, as the basket's checkout builds it. The line type the approver picks (stock item / back-to-back) is Sales Connect's own and **never** comes back to the portal. |
| `itemCode`         | The SAP item code (the main item for a bundle).                                                                              | Child `item`. An unknown code: `422`.                                                                                                                                                                                                                                                                         |
| `itemName`         | The item's name as the partner saw it.                                                                                       | Display only; Sales Connect's own item name wins.                                                                                                                                                                                                                                                             |
| `category`         | `IT`, `CE`, `SDA` or `OTHER`, from the catalogue item group.                                                                 | Decides which category approval (`it_`, `ce_`, `sda_`, `cooler_approval_status`) the line goes to. Sales Connect's own item category wins when they differ.                                                                                                                                                   |
| `units`            | 1 to 50 (a fixed cap per line, never a stock figure).                                                                        | Child `qty`.                                                                                                                                                                                                                                                                                                  |
| `unitPriceInclGst` | The GST-inclusive unit price the partner saw (the catalogue NLC on the day; a bundle's price is the same).                   | Child `deal_price` (and `bundle_price` for a bundle). At or above NLC with no CD, the category auto-approves as in `basket/api.py`.                                                                                                                                                                           |
| `bundle`           | For `kind: "bundle"`: `code` (the SC Sales Bundle) and `addOns` (1-5: `itemCode`, `name`, `units` 1-20). `null` for an item. | `bundle_id` / `sales_bundle` = `code`; one add-on row per `addOns` entry. A bundle that is no longer live: `422`.                                                                                                                                                                                             |

**The pickup booking** (v2, Ruling 402). `pickup` is strict: exactly these keys.

```json
"fulfilment": "pickup",
"shipTo": null,
"pickup": {
  "branch": "SRT",
  "date": "2026-11-25",
  "slot": "12-14",
  "collector": { "name": "Ramesh", "phone": "9876543210", "vehicle": null }
}
```

| Field       | Meaning                                                                                                                                                                            | Sales Connect                                                                                                                                                                                                          |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branch`    | A branch code from the pickup feed (`SRT`, `AHM`, `BARODA` today), 1-10 of `A-Z 0-9 _ -`.                                                                                          | SOA pickup branch. A code it does not have (or has disabled): signed `422` `unknown_branch`.                                                                                                                           |
| `date`      | `YYYY-MM-DD`, IST: an open date the portal offered (today before the cut-off, up to `daysAhead`; never a closed day).                                                              | SOA pickup date. Shape-checked only (not before the IST day of `createdAt`, at most 15 days after it): a day closed after the portal booked is **taken** and stored; the branch calls the partner. Never `422` for it. |
| `slot`      | A slot code from the feed (`10-12`, `12-14`, `14-16`, `16-18`, `18-19` today).                                                                                                     | SOA pickup slot. An unknown code: signed `422` `unknown_slot`.                                                                                                                                                         |
| `collector` | `null`, or who collects: `name` (1-60, letters, spaces and `.'-`), `phone` (10 digits, 6-9 first) and `vehicle` (4-15 of `A-Z 0-9 space -`), each `null` or set, at least one set. | The SOA collector fields. **Plain text everywhere** (section 2). The partner typed it for the branch only: never in an e-mail, a list export or a message.                                                             |

In v2, `fulfilment: "delivery"` with `pickup: null` and a `shipTo` object is also valid (the portal never sends it).
The ack stays `v: 1`.

**Not sent, decided by Sales Connect** (Ruling 251): payment terms, payment days, CD percent, discounts, schemes and
free items. The salesperson completes them on the SOA as for any order; the partner never chooses them.

**Sales credit** (Ruling 253): the SOA's salesperson per category is Sales Connect's `resolve_sales_person`
(`Customer.custom_category_sales_persons` for the line's category first, then `custom_sales_person`), the same as an
order the salesperson punches. Full credit goes to that owner; the portal never names one.

**Approval** (Ruling 253): every portal order goes through the normal per-category approval and the credit approval
(Sales Order Approval Log), as any Customer Portal order; nothing is auto-punched because it came from the portal.

### Answers to a push

| Answer                                                                                                     | Worker                                                                                                  |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `200` with a signed `{"v":1,"kind":"order_ack","id":"<same id>","name":"SOA-…"}`                           | Received: keeps `name` (the SOA name); the partner sees **Received** and gets a notice.                 |
| `409` (already have it), with the same signed ack body                                                     | Received.                                                                                               |
| a **signed** `400`, `413` or `422`: **the body itself is refused**                                         | Refused: never sent again; the partner sees **Not received by GroNext** and is asked to call.           |
| anything else (`401`, `403`, `404`, `429`, `5xx`, a network error, a bad or missing signature, another id) | Tried again after 1, 5, 30, then every 60 minutes; `order_push_failing` alert (daily) from the 6th try. |

The portal gives up after about a week of failed tries (170) and marks the order refused. While an order of the last
14 days is refused, the portal raises `order_push_refused` once a day with the count and the ids. To send refused
orders again once the cause is fixed (portal database, `portal_sync`):
`UPDATE dealer.order_request SET push_state = 'pending', push_tries = 0, next_push_at = now() WHERE push_state = 'refused' AND created_at > now() - interval '14 days';`

## 4. The change push (`order_change`)

A partner may ask to cancel or change an order until it is billed, at most 3 times per order (Ruling 257). The portal
sends the request only after Sales Connect acknowledged the order (same endpoint, same answers and retries; the ack
`kind` is `order_change_ack`).

```json
{
  "v": 1,
  "kind": "order_change",
  "id": "00000000-0000-4000-8000-0000000000c1",
  "orderId": "00000000-0000-4000-8000-0000000000b1",
  "firm": "C00012",
  "placedBy": { "ref": "PU-00001", "name": "Partner One", "role": "purchaser" },
  "type": "change",
  "text": "Make the TV two units",
  "createdAt": "2026-11-22T08:00:00.000Z"
}
```

| Field       | Meaning                                                                        | Sales Connect                                                                                                 |
| ----------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `id`        | The portal's change request id. **Dedupe on it** (`409` with the same `name`). | A Comment on the SOA plus a ToDo for the owning salesperson of the order (and the category head on a cancel). |
| `orderId`   | The order's `id` (the SOA's `client_request_id`).                              | An order that is not this firm's: `422`.                                                                      |
| `firm`      | The partner's card code (must be the order's).                                 |                                                                                                               |
| `placedBy`  | As in the order push.                                                          |                                                                                                               |
| `type`      | `cancel` or `change`.                                                          | A request only: Sales Connect never cancels or edits an SOA because of it; the salesperson decides and acts.  |
| `text`      | Plain text. A `change`: 10-300 characters. A `cancel`: `null` or 1-300.        | Plain text, escaped everywhere.                                                                               |
| `createdAt` | When the partner sent it.                                                      |                                                                                                               |

## 5. The status pull (`order_status_request` / `order_status`)

Every 5 minutes the worker asks about up to 100 orders that Sales Connect acknowledged and that are not final
(billed, cancelled, declined), the least recently checked first.

Request (`v` is the highest answer version the portal reads: `3` since Ruling 402):

```json
{ "v": 3, "kind": "order_status_request", "ids": ["00000000-0000-4000-8000-0000000000b1"] }
```

Answer (`200`, signed for the same event):

```json
{
  "v": 2,
  "kind": "order_status",
  "generatedAt": "2026-11-22T09:00:00.000Z",
  "orders": [
    {
      "id": "00000000-0000-4000-8000-0000000000b1",
      "firm": "C00012",
      "state": "part_billed",
      "stateAt": "2026-11-22T08:55:00.000Z",
      "lines": [
        {
          "lineNo": 1,
          "outcome": "accepted",
          "approvedUnits": 2,
          "approvedUnitPriceInclGst": "30500.00"
        },
        { "lineNo": 2, "outcome": "declined", "approvedUnits": 0, "approvedUnitPriceInclGst": null }
      ],
      "invoices": [{ "docNum": "26110042", "docDate": "2026-11-22" }],
      "changes": [{ "id": "00000000-0000-4000-8000-0000000000c1", "state": "done" }]
    }
  ],
  "unknown": []
}
```

All objects are strict. **No reason, comment, approver, line type, warehouse, stock or availability field exists, and
none may be added**: the worker walks the whole answer for a stock-like key (`qty`, `quantity`, `stock`, `warehouse`,
`on_hand`, `open_box`, `available`). Since Ruling 549 the answer is read **entry by entry**: an entry with a
stock-like key or an unknown field (or any other shape fault) is left out and named in `order_status_stock_refused` or
`order_status_refused` (`count`, the order ids, the paths), and every other entry is applied; the batch moves on
instead of being asked again for ever. A fault outside the entries (version, `kind`, `unknown`, a stock-like key at the
top) still refuses the whole answer and changes nothing. The same holds for the help-request (`order_issue_status`,
section 9.2) and account-deletion status answers.

| Field         | Meaning                                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `generatedAt` | When Sales Connect built the answer.                                                                                               |
| `orders`      | One entry per asked id Sales Connect has (at most 100).                                                                            |
| `unknown`     | Asked ids Sales Connect has no order request for (the portal alerts `order_status_unknown`).                                       |
| `id`          | The order's `id`.                                                                                                                  |
| `firm`        | The SOA's card code. **An entry whose `firm` is not the order's firm is ignored** and alerted (`order_status_wrong_firm`).         |
| `state`       | See the mapping below.                                                                                                             |
| `stateAt`     | When the SOA entered that state.                                                                                                   |
| `lines`       | Per line (`lineNo` as pushed): `outcome`, `approvedUnits` (0-50, or `null` while pending), `approvedUnitPriceInclGst` (or `null`). |
| `invoices`    | The SAP A/R invoices punched from this SOA: `docNum` (OINV DocNum, digits) and `docDate` (`YYYY-MM-DD`). At most 20.               |
| `changes`     | The order's change requests: `id` and `state` `open`, `done` or `declined`.                                                        |

Rules for the answer:

- Answer `200` for a request it can read, even when it knows none of the ids (they go in `unknown`). Any other status
  changes nothing and the worker asks again at the next pull.
- `lines`: every line of the order, in every answer. A line left out keeps what the portal stored last.
- `approvedUnits` and `approvedUnitPriceInclGst` are `null` while the line is `pending`. For `accepted` and `changed`
  they are the units and the GST-inclusive unit price approved. For `declined`, `approvedUnits` is `0` and the price
  is `null`, never `"0.00"` (the portal reads a zero price as no price).
- `invoices` and `changes`: all of them so far, in every answer. The portal adds invoice numbers and never removes one.
- **The answer that reports `billed`, `cancelled` or `declined` is the last one the portal reads for that order**
  (it stops asking). It must already carry the final line outcomes, every invoice and the change request states.
- `stateAt` is the time the partner sees for that step.

### Versions

| Request `v` | Sales Connect answers                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| `1`         | `v: 1`, the seven v1 states only: `part_approved` is sent as `received` and `confirmed` as `approved`.                    |
| `2`         | `v: 2`, all nine states. Same fields as v1: **no** approval list, approver, reason, credit figure or SAP document number. |
| `3`         | `v: 3` (Ruling 402): v2 plus `pickup` on every order (below). Nothing else.                                               |

**`pickup` (v3)**: `null` for a delivery order; for a pickup order, strict
`{ "state": "booked" | "ready" | "collected", "at": "<UTC>" | null, "branch": "SRT", "date": "2026-11-25", "slot": "12-14" }`:
where it stands and the booking as Sales Connect holds it now (the branch may move it; the portal follows). `at` is
when it became `ready` or `collected`, `null` while `booked`. Sales Connect marks `ready` only once the SOA is punched
(`docstatus = 1`) and `collected` only after `ready`. Never who marked it, an approver, a reason, a staff name or phone.
The portal shows "Ready for pickup" (one notice) and then "Collected", and asks about a billed pickup order until
it is collected (at most 30 days after billing). A v1 or v2 answer has no `pickup` key; a v3 answer without it is
refused (strict shape).

The portal reads both: a v1 answer with a v2 state, or an answer of any other version, is refused (`order_status_refused`).
Deploy Sales Connect first (it answers both); the portal then asks with `v: 2`.

### States

The SOA fields that decide the state (read on the local Sales Connect, SOA `g6mm21jl33`, 23-11-2026): `docstatus`,
`order_status` (Pending / Approved / Rejected / Punched), `on_hold`, `portal_terms_pending`, the per-category
approvals `it_approval_status`, `ce_approval_status`, `sda_approval_status`, `cooler_approval_status`
(N/A / Pending / Approved / Rejected; a basket category at or above NLC is auto-approved, one below NLC waits for its
category head: that is the price approval) and `credit_approval_status` (Pending / Approved / Rejected), plus the
SAP invoices of the SOA (Delivery Orders whose `u_xid` is the SOA). The first row that matches wins:

| `state`         | Sales Connect SOA                                                                                                                                                                                                                                    | Partner sees           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `cancelled`     | `docstatus = 2` (cancelled, on the partner's request or by GroNext)                                                                                                                                                                                  | Cancelled              |
| `declined`      | `order_status = Rejected`                                                                                                                                                                                                                            | Declined by GroNext    |
| `billed`        | `docstatus = 1` (`Punched`), and SAP invoices cover every approved line                                                                                                                                                                              | Billed                 |
| `part_billed`   | `docstatus = 1` (`Punched`), and SAP invoices cover only part of the approved lines                                                                                                                                                                  | Billed in part         |
| `confirmed`     | **v2**: `docstatus = 1` (`order_status = Punched`, a SAP Sales Order made) and no SAP invoice yet. A v1 answer says `approved`.                                                                                                                      | Order confirmed, dated |
| `on_hold`       | **New in SC-7**: `on_hold = 1` (the approver puts the SOA on hold for a credit or a price question)                                                                                                                                                  | On hold                |
| `approved`      | `order_status = Approved` (every category and credit approved), not yet punched                                                                                                                                                                      | Approved               |
| `part_approved` | **v2**: `order_status = Pending`, the salesperson entered the terms (`portal_terms_pending = 0`), and of the approvals needed (credit and every category not `N/A`) at least one is `Approved` and one still `Pending`. A v1 answer says `received`. | Being approved         |
| `received`      | `order_status = Pending` otherwise (no approval done yet, or the terms still to enter)                                                                                                                                                               | Received               |

The portal shows each state with one fixed sentence and **never a reason**: an on-hold or declined order reads "Your
GroNext team will call you"; a partially approved one "Some approvals are done. We'll update you soon." (never which).
Dispatched and Delivered are not part of this contract: while deliveries are on, the portal derives them from the
delivery state of the order's invoices (`docNum`).

The order page shows the steps Received → Approved → Order confirmed → Billed → Delivered (Delivered only while
deliveries are on), the done ones dated by `stateAt`; "Being approved" (Ruling 548; was "Partially approved") and "On hold" are the label of the
Approved step and "Billed in part" of the Billed step, with nothing under them. An order billed under v1 (approved,
then billed) shows Order confirmed as passed, without a time.

### Line outcomes

| `outcome`  | When                                                      | Partner sees          |
| ---------- | --------------------------------------------------------- | --------------------- |
| `pending`  | Not yet decided.                                          | (nothing)             |
| `accepted` | Approved as sent.                                         | (nothing)             |
| `changed`  | Approved with other units or another price.               | "Changed at approval" |
| `declined` | Removed at approval (for any reason, including no stock). | "Declined by GroNext" |

A line declined because nothing is in stock is `declined` like any other: the reason never reaches the portal.

## 6. Limits the portal enforces before anything is sent

- One cart per person per firm; at most 40 lines and 50 units a line (Ruling 243).
- Prices are recomputed by the portal from the catalogue at the moment of sending (Ruling 244); an item with no price
  ("Price on request") cannot be ordered.
- Per order at most ₹10,00,000; per firm per IST day at most ₹20,00,000; 20 orders a person a day (Ruling 252,
  configurable on the API).
- No code is asked to place an order, whatever its value (owner 23-11-2026, Ruling 372; Ruling 250 undone).
  `confirmedByCode` stays in the payload and is `false` for every new order.
- Only Owner and Purchaser may order (Ruling 241).

## 7. What Sales Connect must build (SC-7)

Ruling 402 adds: accept order push v2 (the pickup booking on the SOA), answer status v3 (`pickup`), mark Ready /
Collected for the branch's warehouse roles, a Pickups report, and the pickup feed (section 8).

1. **Order receiver** (`ORDER_PUSH_URL`): verify the signature (section 1); dedupe on `id` (`client_request_id`);
   create one SOA per order with `order_source` Customer Portal, channel tag `myGroNext`, `raised_by` a portal system
   user, empty `employee`, the placed-by partner fields, `ref`, `partnerRef`, `confirmedByCode`, `delivery_type`
   delivery, and the lines as basket lines (item and bundle with add-ons, `deal_price` = `unitPriceInclGst`); answer
   the signed ack with the SOA name and the request's event id.
2. **Ship-to on the SOA**: a field holding `shipTo.sapAddress`, validated against the card's CRD1 ship-to names, and
   carried to the SAP Sales Order `ShipToCode` when punched.
3. **Salesperson and approvals** exactly as for any order: `resolve_sales_person` per category, per-category and
   credit approval, payment terms and CD completed by the salesperson. The status reports only whether some, all or
   none of them are done (`part_approved` / `approved` / `received`, v2), never which.
4. **On Hold**: a new SOA state an approver can set and clear.
5. **Line outcomes**: per child row, an outcome (accepted / changed / declined) and the approved units and price,
   kept even when the row is removed at approval.
6. **The SAP invoice link**: the DocNum and date of each A/R invoice punched from the SOA (from the SO's target
   documents).
7. **Change receiver** (same endpoint, `kind: "order_change"`): a Comment on the SOA and a ToDo for the owning
   salesperson; a done / declined state the salesperson sets.
8. **Status endpoint** (`ORDER_STATUS_URL`): the signed answer of section 5 for up to 100 ids, only for SOAs of the
   named ids, with the request's event id.
9. **Keys**: one SC-7 key pair shared with portal-core (`ORDER_KEYS`), never reused for another channel.
10. **Plain text everywhere** for remarks, references, change text and names (section 2).
11. **Never** send which approval is done or pending, a reason, a comment, the approver, the line type (stock item / back-to-back), a warehouse, stock or
    availability, a credit limit, or a staff member's phone, e-mail or WhatsApp.

## 8. The pickup feed (Ruling 402)

`GET /api/method/sales_connect.portal.pickup_feed?v=1`, signed exactly like the catalogue and offers feeds (the
catalogue feed keys, `X-Catalogue-*` over an empty body, decision 117); the worker reads it every 30 minutes
(`PICKUP_FEED_URL`; `PICKUP_SOURCE=fixture` reads `pickup.json` in development and test).

```json
{
  "v": 1,
  "kind": "pickup_settings",
  "generatedAt": "2026-11-23T04:30:00.000Z",
  "branches": [
    { "code": "SRT", "name": "Surat" },
    { "code": "AHM", "name": "Ahmedabad" },
    { "code": "BARODA", "name": "Baroda" }
  ],
  "slots": [{ "code": "10-12", "label": "10 AM - 12 PM", "start": "10:00", "end": "12:00" }],
  "sameDayCutoff": "12:00",
  "leadMinutes": 120,
  "daysAhead": 7,
  "openDates": ["2026-11-23", "2026-11-24"]
}
```

| Field           | Meaning                                                                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branches`      | 1-10 enabled branches in display order: `code` and `name` only (no address, phone or person).                                                               |
| `slots`         | 1-12 enabled slots in time order: `code`, `label`, `start` < `end` (`HH:MM`, IST).                                                                          |
| `sameDayCutoff` | Today can be booked only before this time (IST).                                                                                                            |
| `leadMinutes`   | A slot today must start at least this long after the order is placed.                                                                                       |
| `daysAhead`     | Dates from today to today + `daysAhead` (0-14) can be booked.                                                                                               |
| `openDates`     | Those dates that are open: not a Holiday row (weekly offs included) of the Holiday List that covers the date. No list covers a date: only Sunday is closed. |

All objects are strict; a stock-like key refuses it as the other feeds. The portal keeps the last good copy and uses
it for 36 hours; without one it books against the defaults (the values above, every day but Sunday open). Owner values
(23-11-2026): branches Surat (`SRT`), Ahmedabad (`AHM`), Baroda (`BARODA`, the owner's "BRD"); pickup hours 10:00-19:00
in the slots 10-12, 12-2, 2-4, 4-6, 6-7 PM.

## 9. Help with an order (`order_issue`, Ruling 405)

A partner (Owner or Purchaser) asks GroNext for help with one of the firm's orders. Sales Connect makes a **Partner
Issue** (source Partner Portal) linked to the customer, the order's SOA and its salesperson. It is never an RMA.
Two sibling endpoints use the same SC-7 keys (`ORDER_KEYS`) and the same signing and answer rules as section 1:
`ORDER_ISSUE_PUSH_URL` (`sales_connect.portal.order_issue_push`) and `ORDER_ISSUE_STATUS_URL`
(`sales_connect.portal.order_issue_status`). The worker runs these jobs only when both URLs are set. Until then,
requests for help wait in their outbox.

### 9.1 The push (`order_issue`)

| Field       | Meaning                                                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`         | `1`                                                                                                                                                                   |
| `kind`      | `order_issue`                                                                                                                                                         |
| `id`        | the issue's uuid; Sales Connect dedupes on it (a repeat answers 409 with the same ack)                                                                                |
| `orderId`   | the order's `id` (section 3). The worker sends an issue only after its order is acknowledged                                                                          |
| `firm`      | the card code; Sales Connect checks that the order's SOA belongs to it                                                                                                |
| `placedBy`  | `ref`, `name`, `role` (`owner` / `purchaser`) of the partner who asked, as in section 3                                                                               |
| `type`      | `missing_item`, `damaged_item`, `wrong_item`, `delivery_delay`, `invoice_price` or `other`                                                                            |
| `text`      | the partner's note, plain text of 1-500 characters, or `null`                                                                                                         |
| `photos`    | 0-4 objects `{ contentType, data }`: `contentType` is `image/jpeg`, `image/png` or `image/webp`; `data` is base64 of at most 1 MB decoded, checked by its first bytes |
| `createdAt` | when the partner asked (UTC ISO)                                                                                                                                      |

The body is at most 7 MB. The answer is a signed `order_issue_ack` `{ v, kind, id, name }` (`name` is the Partner
Issue's name) with 200, or with 409 for a duplicate. A signed 400, 413 or 422 is final, for example
`unknown_order` when the SOA of `orderId` is not known for `firm`; the partner then reads "Not received by
GroNext". Anything else is retried with the backoff of section 1, for about a week at most. After the ack the
portal deletes its copy of the photos, because Sales Connect keeps them as the issue's private files.

### 9.2 The status pull (`order_issue_status_request` / `order_issue_status`)

Every 5 minutes the worker asks about up to 20 acknowledged issues: open ones, and closed ones for 7 days after
they close. It sends `{ v: 1, kind: "order_issue_status_request", ids }`. The signed answer, at most 2 MB, is:

| Field         | Meaning                                                                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`, `kind`   | `1`, `order_issue_status`                                                                                                                                                        |
| `generatedAt` | when the answer was made                                                                                                                                                         |
| `issues`      | one entry per known id: `id`, `firm` (card code), `status` (`open` / `closed`), `statusAt` (when it last changed), `replies`                                                     |
| `replies`     | only the comments a GroNext person marked **visible to partner**, oldest first, at most 50: `id` (the Comment name, stable), `text` (plain text, at most 1,000 characters), `at` |
| `unknown`     | the ids Sales Connect does not know                                                                                                                                              |

The shape is strict. An extra field (an author, an internal comment, a closing note) or any stock-like key refuses
the whole answer. An entry naming another firm's card is ignored and alerted. Every new reply, and the move to
`closed`, makes one in-app notice for the firm's Owner and Purchaser. It names only the order.

### 9.3 What Sales Connect builds

1. `order_issue_push`: verify the signature, dedupe on `id`, find the SOA by `orderId` for the card, and create the
   Partner Issue. Use source Partner Portal, map the type, and set the customer, the SOA, the salesperson
   resolved from it, the partner's name and role, the note, and the photos as private files. Answer the signed ack.
2. A **Visible to partner** tick on Comments of a Partner Issue, off by default. Internal comments never leave
   Sales Connect.
3. `order_issue_status`: the signed answer of 9.2 for up to 100 ids, only for Partner Issues created by this
   channel for the named card.

## Never sent, in either direction

- stock, quantity on hand, warehouse or availability of any kind (the stock-key walk runs on every answer);
- a credit limit or available credit; payment terms or CD chosen by the partner; schemes;
- a reason for a hold, a decline or a change; approver names; Sales Connect comments; which approval (credit,
  price, category) is done or pending (Ruling 397);
- a partner's or staff member's mobile, e-mail or WhatsApp; a device or an IP address. The one exception (Ruling 402)
  is the optional phone of whoever collects a pickup, which the partner types for the branch.
