# Announcements contract (SC-9, v1, Ruling 411)

The announcement bar: one short line from GroNext to its dealers (launch-week issues, order cut-offs,
holidays), made in Sales Connect by the back office and approved by another person (maker-checker), pulled
by the myGroNext sync worker. When this page and the Sales Connect page (`docs/sales-connect/partner-
announcements.md` in the Sales Connect repository, not in this one) differ, this page wins.

## 1. Transport

`GET <ANNOUNCEMENTS_FEED_URL>?v=1`, the SC-2 signed feed scheme exactly as the catalogue, offers and letters
feeds (`docs/catalogue-contract.md`, sections "Request authentication" and "Signing"): the catalogue feed's keys (`CATALOGUE_KEYS` here,
`partner_portal_feed_keys` in Sales Connect), X-Catalogue-* headers, an empty request body, +-300 s, a fresh
event id, the answer signed with the request's key. Sales Connect endpoint:
`/api/method/sales_connect.portal.announcements_feed`. 401 (empty) for any authentication failure, 400 for
`v` other than 1. Read-only: a feed request writes nothing.

## 2. Body

```json
{
  "v": 1,
  "kind": "announcements",
  "generatedAt": "2026-11-30T10:00:00Z",
  "announcements": [
    {
      "code": "PA-2026-00001",
      "text": "Surat branch: orders after 6 PM are processed next working day",
      "priority": "normal",
      "link": { "target": "orders", "ref": null },
      "validFrom": "2026-11-30",
      "validTill": "2026-12-07",
      "publishedAt": "2026-11-30T09:12:00Z",
      "audience": "firms",
      "firms": ["C00012", "C00345"]
    }
  ]
}
```

| Field                    | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code`                   | `[A-Za-z0-9._-]{1,64}`, unique in the document                                                                                                                                                                                                                                                                                                                                                                                            |
| `text`                   | plain text, 1 to 140 characters (UTF-16 units) after cleaning; no markup, e-mail, link or phone number (the decision 118 checks); never a price or amount (the `₹` sign, `Rs` / `Rs.` / `INR` before a number, a number then `/-`); never a percentage (a number then `%`, `percent`, `per cent`). Unlike an offer text, order, delivery, dispatch, warehouse, stock and scheme words ARE allowed: a cut-off or holiday notice needs them |
| `priority`               | `urgent` or `normal`                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `link`                   | `null`, or `{ "target", "ref" }`: `product` (ref = item code), `offer` (offer code), `brand` (brand code), `letter` (letter code), `orders` (ref null), `outstanding` (ref null), `help` (ref = a help page: `report`, Report a problem)                                                                                                                                                                                                  |
| `validFrom`, `validTill` | `YYYY-MM-DD`, India days, both inclusive, both required; `validTill - validFrom` at most 30 days                                                                                                                                                                                                                                                                                                                                          |
| `publishedAt`            | when it was approved, UTC                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `audience`               | `all` (every myGroNext firm, now and later) or `firms`                                                                                                                                                                                                                                                                                                                                                                                    |
| `firms`                  | with `firms`: 1 to 10000 card codes (worked out by Sales Connect at every feed: branch and category); `[]` with `all`                                                                                                                                                                                                                                                                                                                     |

Sent: approved by someone other than its maker, not withdrawn, `validTill` today or later (India). A future
one (`validFrom` after today) is sent so it shows on its first day without waiting. At most 200. Never sent:
who made or approved it, the withdrawal reason, the audience rule (branches, category), any firm outside the
audience.

## Shrink guard and `emptyConfirmed` (Ruling 549)

The document may carry `"emptyConfirmed": true` at the top level (optional; leave it out normally).

- A run that would leave **no** announcements where announcements are stored now, or **under half** of them when at least 4 are
  stored, is held back: nothing is written, the last good copy stays on every screen, and `announcements_feed_rejected`
  (reason `shrunk`, detail `before` and `kept`) is raised once a day. The next run tries again.
- Only stored announcements the new list would still keep count as `before` (announcements not yet ended), so ordinary expiry never trips it.
- An **empty** list is applied only when the document says `"emptyConfirmed": true` (Sales Connect really has nothing to
  show). It never lets a shrunken, non-empty list through.
- `CATALOGUE_ALLOW_SHRINK=true` on the worker switches the guard off for every feed, for one deliberate clear-out; set it
  back after.
- A announcement refused for its text is **not deleted**: its last good stored copy (and who dismissed it) stays, and only the update is skipped. One that was never stored is not added.

## 3. myGroNext

- The worker pulls the feed every 5 minutes (and at start). A document that breaks this contract (bad
  signature, bad shape, a duplicate code, a stock-like key) is refused whole: nothing changes and one
  `announcements_feed_rejected` alert is raised a day. An announcement whose text breaks the text rule is
  dropped on its own (one `announcements_text_refused` alert a day, codes only).
- A good feed replaces the set: an announcement no longer listed (withdrawn, expired) is deleted with its
  dismissals, so it leaves the app at the next poll.
- The app shows ONE announcement: among those of the firm's audience, current today (India), and not
  dismissed by this person, the highest priority (urgent before normal), then the newest `publishedAt`, then
  the code. Nothing when the feed has not been confirmed for 24 hours.
- A link is kept only when its target is in the catalogue the firm sees (product, offer, brand), is a letter
  the firm may read, and the person's role may open that page; otherwise the bar shows the text alone.
