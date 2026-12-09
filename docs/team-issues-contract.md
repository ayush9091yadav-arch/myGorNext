# Team and issues contract (SC-6): Xcelerate (Sales Connect) and the partner portal

This is the wire contract for two things the portal needs from Sales Connect in plan 9 (roadmap plan 8, rulings
139-150 in `docs/decisions.md`):

1. **The team feed** (Sales Connect to the portal): who a partner calls per category, the territory name, and the
   status of the partner's portal issues.
2. **The issue push** (the portal to Sales Connect): one "Report a problem" message, which Sales Connect stores as a
   Partner Issue with the source "Partner portal".

When this file and a plan disagree on a wire detail, this file wins. The code that enforces it is `TeamFeed`,
`IssuePush`, `IssuePushAck`, `resolveTeam` and `teamNameProblem` in `packages/shared/src/team.ts`, the worker's
`apps/sync-worker/src/team/` and `apps/sync-worker/src/issues/`. `test/issue-push.test.ts` reads the golden vector below
from this file, so the two cannot drift apart.

The Sales Connect side (SC-6) is a separate task: the endpoint and the receiver do not exist yet. Until they do, the
worker reads the feed from `team.json` in the catalogue fixture directory and sends issues to an in-memory fake
receiver (development and test only). Sales Connect stays the master of salespeople, territories and issues; the
portal never writes to Sales Connect except through the issue push, and never to SAP.

## 1. The team feed

### Transport and signing

- `GET https://<Sales Connect address>/api/method/<SC-6 team endpoint>?v=1`, internal network only, pulled by the sync
  worker every 15 minutes and once at start. Never published through Cloudflare.
- Exactly the catalogue feed's scheme (`docs/catalogue-contract.md`, "Request authentication" and "Signing"): the
  worker signs its GET with `X-Catalogue-*` over an empty body; the response is signed with `X-Catalogue-*` over the
  exact body bytes; the same keys (`CATALOGUE_KEYS`) and ±300 s window. The body's `"kind": "team"` binds the document
  to this endpoint, so a catalogue or offers document can never pass as the team feed.
- One JSON document, at most 20 MB, encoded as the catalogue feed
  (`json.dumps(feed, separators=(",", ":"), sort_keys=True, ensure_ascii=False)`).
- A rejected document (bad signature, bad shape, a stock-like key, a duplicate card code, a 4xx answer) changes
  nothing: the portal keeps the last good data and raises `team_feed_rejected` (key paths, never values) at most once a
  day. A 5xx or a network error just fails the run; once the last good run is over 2 hours old the portal raises
  `team_stale` once a day, and over 24 hours it shows desk-only cards (never an old name).

### The document (v1)

All objects are strict: an unknown field anywhere makes the whole document invalid.

```json
{
  "v": 1,
  "kind": "team",
  "generatedAt": "2026-11-22T06:00:00Z",
  "firms": [
    {
      "cardCode": "C00012",
      "territory": "Ahmedabad West",
      "buys": ["IT", "CE"],
      "salesPerson": { "name": "Ravi Patel" },
      "territoryOwners": { "IT": { "name": "Meera Shah" }, "CE": null, "SDA": null },
      "issues": [
        {
          "id": "0b6f2a52-4d1e-4c1a-9b3e-0d5c6f7a8b90",
          "status": "in_progress",
          "updatedAt": "2026-11-22T05:00:00Z"
        }
      ]
    }
  ]
}
```

Sales Connect sends one entry for **every customer that has at least one approved Partner User** (it is the master of
who may log in). The portal ignores card codes it has not activated, and a firm missing from a good document falls back
to desk-only cards.

| Field             | Source in Sales Connect                                                                                                                                                      | Rule                                                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `cardCode`        | Customer name (the SAP CardCode)                                                                                                                                             | 1-32 characters, unique in the document.                                                                                         |
| `territory`       | `Customer.territory` (SC-4 syncs it from `OCRD.Territory`)                                                                                                                   | The territory's display name, 1-80, or `null` while unknown (empty for all customers today).                                     |
| `buys`            | The categories the partner buys                                                                                                                                              | Subset of `IT`, `CE`, `SDA`. Sales Connect decides (category dealership, else the last 12 months of invoices).                   |
| `salesPerson`     | `Customer.custom_sales_person` -> Sales Person / Employee name                                                                                                               | `{ "name": … }` (display name, 1-80) or `null`. `null` also when a bought category cannot be named, so that card shows the desk. |
| `territoryOwners` | The salesperson per category: Customer Category Sales Person, else `custom_sales_person` (the same lookup as a myGroNext order's owner), until the SC-4 territory map exists | One `{ "name" }` or `null` per category; `null` for the whole object only from older Sales Connect builds.                       |
| `issues[]`        | Partner Issues with source "Partner portal" for this customer                                                                                                                | At most 500: every open one, plus those closed in the last 90 days. See "Status" below.                                          |

**A person is a name and nothing else.** The schema has no phone, mobile, e-mail or WhatsApp field, and must never get
one: partners call the desk lines only (ruling 139). The portal refuses a name that holds markup, a link, an e-mail or
a phone-like number (`teamNameProblem`): that name is dropped (the card falls back one step) and one
`team_text_refused` alert a day names the card codes, never the text. For a name and for `territory` the check is
strict (ruling 151): letters of any script, spaces and `. , ' ( ) & / -` only, and **at most 4 digits in the whole
text**, counted in any script and however they are spaced or separated. So send "Ravi Patel", not "Ravi Patel
98250 12345", "Ravi (98250/12345)" or "Ravi +91…".

The desk numbers are **not** in the feed: they are the portal's configuration (`TEAM_DESK_IT_PHONE`,
`TEAM_DESK_CE_SDA_PHONE` on the API), so a missing feed can never leave a partner without a number.

### Shrink guard and `emptyConfirmed` (Ruling 549)

The document may carry `"emptyConfirmed": true` at the top level (optional; leave it out normally).

- A run that would leave **no** team cards where team cards are stored now, or **under half** of them when at least 4 are
  stored, is held back: nothing is written, the last good copy stays on every screen, and `team_feed_rejected`
  (reason `shrunk`, detail `before` and `kept`) is raised once a day. The next run tries again.
- Only stored team cards the new list would still keep count as `before` (cards of active stores), so ordinary expiry never trips it.
- An **empty** list is applied only when the document says `"emptyConfirmed": true` (Sales Connect really has nothing to
  show). It never lets a shrunken, non-empty list through.
- `CATALOGUE_ALLOW_SHRINK=true` on the worker switches the guard off for every feed, for one deliberate clear-out; set it
  back after.

### How the portal uses it (rulings 139-140)

Per category (IT, CE, SDA), in this order:

1. the territory + category owner, when `territoryOwners` names one;
2. else the salesperson;
3. else "GroNext IT desk" / "GroNext CE & SDA desk".

Steps 1 and 2 apply only to a category in `buys`; any other category shows the desk. When Sales Connect uses
`territoryOwners` for the salesperson of each category (ruling 303), it names every bought category it knows: a bought
category left `null` falls back to `salesPerson`. Every card carries its category's
desk line (IT line; CE & SDA line) with a `tel:` button. Home shows one card per category (CE and SDA merged when the
same); the product and offer pages show the card of that product's or offer's category.

### Status of issues

| `status`      | Sales Connect Partner Issue                               | Partner sees |
| ------------- | --------------------------------------------------------- | ------------ |
| `open`        | `status = Open`, nobody has picked it up                  | Open         |
| `in_progress` | `status = Open`, assigned or answered (a comment, a call) | In progress  |
| `resolved`    | `status = Closed`                                         | Resolved     |

`id` is the portal's issue id (the push's `id`, stored in Partner Issue `client_request_id`). `updatedAt` is the Partner
Issue's `modified`; the portal keeps it between the time the partner sent the report and the time of the run (a wrong
clock cannot show a future date). The portal applies a status only to an issue of the **same** firm (an id under another card code is
ignored), and never shows Sales Connect's comments or closing note: the partner sees the status only, and the reply
comes by call or e-mail from the person who owns it.

## 2. The issue push

### Transport

- `POST https://<Sales Connect address>/api/method/<SC-6 issue receiver>`, internal network only, from the sync worker
  (portal-core). `Content-Type: application/json`, body at most 16 KB, one issue per request.
- The worker sends pending issues every 30 seconds, at most 20 a run, oldest first.
- Body bytes are the worker's `JSON.stringify` of the object below; Sales Connect verifies the exact bytes received and
  does not re-encode them.

### Headers and signing

**The push has its own keys** (`ISSUE_PUSH_KEYS` on portal-core; "each direction has its own key", as in
`docs/provisioning-contract.md`). The worker refuses to start with a push key that equals a provisioning or catalogue
key.

| Header               | Value                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------- |
| `X-Portal-Key-Id`    | The id of the key used, for example `p1`.                                             |
| `X-Portal-Timestamp` | Unix seconds, set fresh on every attempt, within ±300 s of the receiver.              |
| `X-Portal-Event-Id`  | A new UUID per attempt (replay protection only; dedupe is on the body `id`).          |
| `X-Portal-Signature` | base64 HMAC-SHA256 over `keyId + "\n" + timestamp + "\n" + eventId + "\n" + rawBody`. |

The response is signed the same way (`X-Portal-*` over the exact response bytes, same keys). A response the worker
cannot verify counts as not delivered, and the issue is sent again later.

#### Golden vector

- Key (base64): `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=` (the 32 bytes `00 01 02 … 1f`)
- Key id: `p1`
- Timestamp: `1795000000`
- Event id: `00000000-0000-4000-8000-000000000002`
- Body: `{"v":1,"kind":"issue","id":"00000000-0000-4000-8000-0000000000aa","firm":"C00012","user":{"ref":"PU-00001","name":"Partner One","role":"owner"},"type":"other","text":"Please call me about the bill.","createdAt":"2026-11-22T06:00:00.000Z"}`
- Signature: `TJ3UqxYU2o8kJjK6YpqmnJZkWGwCVP22lMeZqLhruKU=`

### The body (v1)

```json
{
  "v": 1,
  "kind": "issue",
  "id": "00000000-0000-4000-8000-0000000000aa",
  "firm": "C00012",
  "user": { "ref": "PU-00001", "name": "Partner One", "role": "owner" },
  "type": "other",
  "text": "Please call me about the bill.",
  "createdAt": "2026-11-22T06:00:00.000Z"
}
```

| Field       | Rule                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------- |
| `id`        | The portal's issue id (UUID). **Sales Connect dedupes on it** (`client_request_id`): a repeat returns the same ack. |
| `firm`      | The partner's card code.                                                                                            |
| `user.ref`  | The Partner User name the provisioning push used (`personRef`), or `null` for a person provisioned by other means.  |
| `user.name` | The person's display name. `user.role`: `owner`, `purchaser`, `accounts` or `viewer`.                               |
| `type`      | `ledger_mismatch`, `document_missing`, `delivery`, `login`, `privacy`, `other`.                                     |
| `text`      | Plain text, 10-1,000 characters, line breaks kept. **Store and show it as plain text only, never as HTML.**         |
| `createdAt` | When the partner sent it (UTC).                                                                                     |

Nothing else is sent: no mobile number, no device, no IP, no ledger or document data.

### Answers

| Answer                                                                                                                                                                | Worker                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `200` with a signed `{"v":1,"kind":"issue_ack","id":"<same id>","name":"PI-…"}`                                                                                       | Delivered; keeps `name` as the Sales Connect reference.                                                                                     |
| `409` (already have it), with the same signed ack body                                                                                                                | Delivered.                                                                                                                                  |
| `400`, `413` or `422`: **the body itself is refused**, signed like an ack and with the request's `X-Portal-Event-Id` in the answer's `X-Portal-Event-Id` (Ruling 549) | Refused: not sent again. Unsigned, or signed for another event id (a proxy, WAF or framework page, a replay): tried again like any failure. |
| anything else: another `4xx` (`401`, `403`, `404`, `429` …), `5xx`, a network error, a bad or missing signature                                                       | Tried again after 1, 5, 30, then every 60 minutes; `issue_push_failing` alert (daily) after 6 tries.                                        |

Rules for the receiver (ruling 152):

- Answer `400`/`422` **only** when this body can never be accepted (wrong shape, unknown firm). A key that does not
  verify is `401`, too many requests is `429`, anything temporary is `5xx`: the portal keeps trying those, so a wrong
  key or an endpoint that is not deployed yet never loses a report.
- Refuse a timestamp outside ±300 s, and an `X-Portal-Event-Id` already seen inside that window (replay). Compare the
  signature in constant time (`hmac.compare_digest`). The same `id` again is not an error: answer `409` with the ack.
- The portal gives up after about a week of failed tries (170) and marks the report refused. While any refused report
  is not resolved, the portal raises `issue_push_refused` once a day with the count and the oldest ids, so the back
  office can call the partner. To send refused reports again once the cause is fixed (portal database, `portal_sync`):
  `UPDATE dealer.partner_issue SET push_state = 'pending', push_tries = 0, next_push_at = now() WHERE push_state = 'refused' AND status <> 'resolved';`

### The text is the partner's: plain text everywhere (ruling 141)

`text` is whatever a partner typed (it may hold `<script>`, a link, `=HYPERLINK(...)`). The portal stores it and shows
it as a text node only. Sales Connect must do the same on **every** surface:

- a **Small Text / Long Text** field, never Text Editor, HTML or Markdown Editor;
- escaped in every list view, form, timeline comment, notification, e-mail and print format (in Jinja: `{{ text | e }}`,
  never `| safe`); never put into an e-mail subject, a URL or a file name;
- in a report or an export to Excel/CSV, a value that starts with `=`, `+`, `-` or `@` is written with a leading `'`;
- `user.name` is the same kind of value (a display name): escape it the same way.

## 3. What Sales Connect does with an issue (SC-6, not the portal)

The portal sends type, text, firm and user only. Routing and follow-up are entirely Sales Connect's (ruling 141):

| Type                                  | Goes to                                                                          |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| `ledger_mismatch`, `document_missing` | Credit Head                                                                      |
| `delivery`                            | Back office                                                                      |
| `login`, `privacy`                    | System Manager                                                                   |
| `other`                               | The category head of the partner's category (from `buys`; IT first when several) |

- Every category head gets a **read-only** copy (a list) of all issues of the partners in their category.
- The portal limits reports: 5 a person per IST day and 10 open per firm (`ISSUE_DAILY_PER_PERSON`, `ISSUE_OPEN_PER_FIRM` in `packages/shared/src/team.ts`); beyond that the partner gets `issue_limit` (429).
- An issue with no answer (no comment, no status change) after **2 working days** escalates to the System Manager.
- The partner sees "We reply within 1 working day" ("Acknowledged within 1 working day" for a privacy request) and the
  status only. No countdown, no names of the staff handling it.
- Partner Issue changes needed: a `source` field ("Partner portal"), the six portal types in `issue_type` (or a new
  `portal_type` field), an "In progress" state (assigned/answered while Open), `client_request_id` = the portal id,
  and the portal user (`user.ref`, name, role) shown on the form.

## Never sent, in either direction

- a salesperson's or staff member's personal mobile, e-mail or WhatsApp; any WhatsApp link;
- stock, quantity, warehouse or availability of any kind (the stock-key walk runs on the feed);
- credit limit or available credit; schemes; prices;
- Sales Connect comments, closing notes or internal assignment details (the partner sees the status only).
