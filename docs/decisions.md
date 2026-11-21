# myGroNext decisions

Rulings and owner decisions made while building the foundation (plan 1) and login (plan 2), November 2026, in plain words. Later plans add to this file; a decision is changed only by a new numbered entry that says what it replaces.

## Owner decisions (18-11-2026)

1. **Brand grey is #888888**, the logo grey (the website's #7C7C7C differs slightly). It is a brand token only; body text stays #5C5C5C.
2. **Formal, compact look.** Radius 3/4/6 px, 14 px body text, 12-13 px for tables and labels, 1 px lines, no shadows, denser spacing, 2 px focus ring. Amber (#F8A90D) only for the primary button and the active nav item. Form inputs stay 16 px on phones so iOS Safari does not zoom on focus.
3. **Light mode only for launch.** Web sets `color-scheme: light`; the app sets `userInterfaceStyle: 'light'` and a dark status bar. Token names are kept so a dark theme can return later.
4. **Partners never see a credit limit or available credit.** The API sends only outstanding, overdue and as-of. The `credit_limit` column was dropped from `dealer.credit_snapshot` (Ruling 35), so the portal database never holds it.
5. **Font is Inter** (as in Sales Connect), self-hosted: `@fontsource/inter` on web and `@expo-google-fonts/inter` in the app, weights 400/500/600 only (Ruling 36).
6. **Partners never see stock**: no quantity, no warehouse, no on-hand. The sync must not copy stock into partner-readable tables, and no API contract has a stock field. `packages/shared/test/no-stock-fields.test.ts` fails if an exported schema gains one.
7. **Every partner-facing price includes GST.** API price fields are GST-inclusive and named `*_incl_gst`. A `partner_nlc` of 0 means "price on request", never ₹0 (`PRICE_ON_REQUEST_NLC` in `packages/shared/src/constants.ts`).

## Owner decisions on the login (18-11-2026)

8. **Phone login is design D**: the hero slides first, the sign-in sheet below; swipe and dots, no auto-rotate. On a computer the login is a simple card (logo, one card, footer) with no slides (`docs/design/login.html`, Rulings 51-54).
9. **No WhatsApp in the interface.** No WhatsApp buttons, links or icons anywhere. The code is still delivered on WhatsApp, and one plain line says "Sent on WhatsApp to +91 …". Help is a phone call (`tel:`), and "Not registered" offers "Call sales team".
10. **The code stays 8 digits** (6 was offered and declined), and **a number locks for 24 hours** after wrong tries use up 3 codes in a day. An admin can unlock it (`number:unlock`). See Rulings 57, 61 and 62.

## Rulings

1. All four database roles (`portal_owner`, `portal_api`, `portal_auth`, `portal_sync`) can log in, each with its own password, and none is a superuser. Which host may use which role is enforced by `pg_hba` at deploy (plan 5).
2. `portal_auth` may read `core.firm`, because the firm picker needs firm names and `core.firm` holds no dealer financial data.
3. The twelve foundation tasks ran one after another, never in parallel, to avoid lockfile conflicts.
4. Commits use the owner's identity with no AI attribution lines.
5. Work happens on the `feat/foundation` branch, not on `main`.
6. `asOf` is always sent as a UTC ISO time (`toISOString`), because the contract rejects offsets.
7. Any task whose package uses another workspace package makes `test` and `typecheck` depend on `^build`, so the consumer sees the built `dist`.
8. Bootstrap runs `000_roles.sql` as the database superuser (creating roles needs that); every later migration runs as `portal_owner`, which owns the tables.
9. Roles SQL re-asserts NOCREATEDB, NOCREATEROLE and NOREPLICATION, refuses any role membership for `portal_*`, revokes everything on the database from PUBLIC, and gives TEMP to no API or auth role.
10. The `person_changed` notification fires on every insert, update or delete of a membership and on every update or delete of a person, so a revocation clears the cache at once.
11. In plan 1 `portal_auth` only reads `auth.person` and `auth.membership`. Plan 2 adds column-level grants for OTP and device needs.
12. A catalog guard test enforces: no materialised views in `dealer`, the exact RLS policy expression, no extra permissive policy; `portal_sync` gets SELECT/INSERT/UPDATE/DELETE, not ALL.
13. "`portal_sync` core only" means it runs on the core VM; it still writes the core, dealer and auth schemas.
14. The logger masks child-logger bindings too, not only log records.
15. A blocked firm loses access within the 15-second cache time (no `core.firm` trigger). Blocking a person or a membership is instant.
16. The permission check takes the role as its fourth argument; the role from the database wins.
17. `DealerDb` checks that `app.dealer_id` is empty before a connection goes back to the pool, and destroys the connection otherwise. A session read returns nothing when the idle-touch fails.
18. Route test coverage is checked at run time: the run fails unless every required route test actually ran and passed. The static check stays as a fast pre-check.
19. The API test gate fails closed: `pnpm test` cleans the results file, runs vitest with a JSON report, and a script checks the report; a missing, partial or filtered run fails. Focused local runs use `vitest` directly.
20. The gate also fails on any skipped, pending or todo test, rejects `-t` filters, and requires the route-coverage gate tests to be present and passing.
21. The logger is copied into the sync worker rather than shared, for now. A test keeps the two files byte-identical; a later plan may move it into a shared package.
22. The SAP SQL guard allows exactly one `SELECT` (or `WITH ... SELECT`) statement and rejects every other statement keyword, lock hint, `NEXT VALUE FOR` and names with more than three parts. The reader sets `XACT_ABORT ON`, checks `@@TRANCOUNT` after each query, and destroys the connection on any open transaction, error or timeout.
23. GroNext brand colours from the logo and gronext.in: amber #F8A90D (fills, with black text), logo gold #FFCC00, black #171717; light theme background #F5F5F4, surface #FFFFFF, text #171717, muted #5C5C5C, lines #E2E2E2, links #8A5A00, danger #D92D20. (The dark palette and Montserrat in the original ruling were later replaced by owner decisions 3 and 5.)
24. Brand grey is the logo's #888888 (owner decision 1).
25. Formal, compact look (owner decision 2).
26. Light mode only for launch (owner decision 3).
27. Never show a credit limit or available credit to partners (owner decision 4).
28. CI runs `semgrep scan --error --metrics=off` instead of `semgrep ci`; it gates the same rules without an account token.
29. The audit gate stays strict. Only GHSA-fc5q-39xc-vjpf (picomatch, used by Expo build tooling, not shipped at run time) is ignored, with a review date of 31-01-2027.
30. Branch protection is not available on the GitHub Free plan for a private repo. It needs GitHub Team; until then, "merge only on green" and owner review are not enforced by GitHub.
31. Font is Inter, replacing Montserrat (owner decision 5).
32. Partners never see stock (owner decision 6).
33. Partner prices include GST (owner decision 7).
34. No Redis traffic crosses the VM boundary: the sync worker has its own Redis on the core VM, and the DMZ Redis is private to the API (the API never enqueues to the worker).
35. The `credit_limit` column is dropped from `dealer.credit_snapshot` by editing migration 001 in place (nothing was deployed). After merge, migrations are immutable.
36. Inter comes from maintained packages (`@fontsource/inter`, `@expo-google-fonts/inter`) rather than copies of the Sales Connect font files; glyphs may differ slightly from Inter v3.12.
37. The items below are carried to later plans, not done in plan 1.
38. ioredis is aligned on ^5 in both apps, because bullmq pins ioredis 5.11.1.
39. The logger redacts every key ending in "code" (except `statusCode` and an error's own `code`). This also hides business codes such as `cardCode` and `itemCode` in logs; when debugging sync, log them under another key name.
40. Local API runs need `NODE_ENV=development` (or `test`) to allow an `http://localhost` origin in `PORTAL_ORIGINS`; otherwise origins must be exact https origins.
41. Every admin and provisioning action writes an audit event. `portal_sync` may insert into `audit.event` but not read it.
42. The app sends its session as `Authorization: Bearer` and never as a cookie. A request without cookies carries no ambient authority, and the `X-Portal-CSRF` header forces a CORS preflight that the API never grants, so a page on another site cannot use the app's session.
43. The owner's open questions 1-8 were taken as the plan's recommendations: people are provisioned only through the Sales Connect maker-checker contract (no back door); a factual tagline; the privacy texts are the owner's to write; the first Owner of a firm that has never had a user applies at once; OTPs come from a dedicated WhatsApp number on a new WhatsApp Business account; the app uses a hidden WebView only to get the Turnstile token; a 4th trusted device drops the least recently used one with an alert; Inter 400/500/600 with the token radii, unless the owner approves an exception.
44. The login screens (UI tasks 12-15) wait until the owner picks the login design. The backend tasks go ahead.
45. A stranger who knows a mobile number cannot void a login challenge that is tied to a trusted device. The security design overrides the task brief here.
46. The login slides (image, two-line headline, order, active from and to) come from the portal through a public pre-login endpoint, with at most 5 slides; uploads are PNG, WebP or JPEG only and are resized and re-encoded. The app and web ship a bundled default set for when the fetch fails. The editing screen comes later, in Sales Connect with maker-checker.
47. A login flow and a trusted-device token are bound to the client type (web or app), so a device token stolen from the web cannot be used as the app.
48. Only the portal's own `__Host-` cookies count for the "ambiguous credentials" and CSRF cookie rules. Other cookies, such as Cloudflare's `__cf_bm`, never break app login.
49. A provisioning event signs a person out only when the person's access changes now: the person's status, a membership added or changed in role or status, the start of a contact-change hold, "log out all", or a block from the status list. An identical resend, a name change or a change that is only held keeps the sessions; a held change signs the person out when it applies. To make that possible, the per-person provisioning `seq` moves from `auth.person` to `provisioning.person_seq` (migration 007), and `display_name` no longer needs a version bump. This replaces the global-constraint line "any change to an `auth.person` row other than `privacy_*` or `last_login_at` must raise `version`": `display_name` is now also exempt.
50. Login slide pictures, and later product pictures, are stored in AWS S3 behind CloudFront in Mumbai (ap-south-1): a private bucket reached only through CloudFront, with uploads re-encoded on the server. The bucket and its infrastructure code come in plan 5; no AWS resources exist yet.
51. The code stays 8 digits on WhatsApp (owner decision 10). On a computer the login is a simple card with no slides; phones keep the slides.
52. The owner delegated the phone layout. Option E was chosen first and then replaced by D (Ruling 54).
53. The Fable design review of the login was accepted in full; the build follows it (`login-design-changes.md` in the plan folder).
54. The owner picked design D for phones and removed the WhatsApp interface (owner decisions 8 and 9).
55. The trust line under the code is "GroNext will never ask for this code on a call." It has no WhatsApp wording; "Sent on WhatsApp to +91 …" is the only mention.
56. The resend text is "Resend code in 0:59", as in the design.
57. A number locks for 24 hours after wrong tries use up 3 codes within 24 hours (`login_locked`, with Retry-After and an alert). The admin CLI `number:unlock` lifts it (migration 011). This replaced "6 wrong guesses a day".
58. The bundled fallback slides promise only what the read-only pilot has: "All our brands, one partner", "Live offers and cashback", "New launches as they land", "Your ledger and invoices, anytime", "Your GroNext team, one call away". Server slides (Ruling 46) can change later.
59. Two tasks were added before the final one: 12b (the 24-hour number lock) and 12c (the public login-slides route).
60. The test suites share one locked, retried database bootstrap (`@mygronext/db/testing`), and `roles.test.ts` holds the role-drift lock for the whole file, so the gate does not fail on its first run.
61. The number lock is kept per lane. Wrong guesses from new devices lock only new-device sign-in, so a stranger cannot lock out a partner's trusted device; a trusted device that uses up 3 of its own codes locks only its own lane.
62. The new-device lane also locks after 9 new-device wrong guesses within 24 hours (counted from `otp.fail_log`), so guessing twice per code and letting it expire cannot get around Ruling 57 (migration 013). `number:unlock` also clears that number's new-device wrong guesses. Two used-up codes still do not lock.
63. In the app, SecureStore holds the session and device tokens only (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`, kept out of Android backups). Nothing else is stored on the device, and one file may import SecureStore (`test/no-device-storage.test.ts`).
64. The login code is made in the sync worker's memory (`randomInt`) and sent on WhatsApp. The database keeps only its HMAC. No runtime role has USAGE on the `otp` schema: the API reaches it only through SECURITY DEFINER functions. Statement and parameter logging in Postgres must stay off (plan 5), because the code passes through a function argument.
65. A new code for the same lane cancels the live one and inherits its remaining tries, so asking for a new code never buys more guesses (migration 003).
66. App sessions use the phone lifetimes (7 days idle, 30 days absolute) until plan 3 decides otherwise; a computer's session has 2 hours idle and 12 hours absolute.
67. Where the built login differs from the design mock, the security rules win. The reasons are listed in `docs/design/login-values.md`:
    - "Not registered" is never said on the number step (anti-enumeration).
    - The number is masked in "Sent on WhatsApp to".
    - The paste offer appears on phones only.
    - Slides are pictures (`{image, alt, order}`).
    - The privacy notice opens in place.
    - The done step names the firm.
68. Login slides (Task 12c) are served at `GET /v1/public/login-slides` (public, no cookies, `Cache-Control: public, max-age=300`) from `content.login_slide` (migration 012). The admin CLI sets them with `slides:set`, `slides:disable` and `slides:list`.
    - Pictures must be https PNG, WebP or JPEG on `SLIDES_CDN_ORIGIN`.
    - While `PILOT_READ_ONLY` is on, alt text may not mention ordering, carts, tracking, delivery, payment or shopping.
    - The API re-checks every row when serving it. An empty or invalid table returns no slides, and the web and app show the bundled set; a picture that fails to load shows the bundled one in its place.
    - The web CSP's `img-src` allows that origin (an nginx template), and nginx refuses to start if the value is unsafe.
69. Local web sign-in runs the vite dev server on https (`DEV_TLS_CERT`, `DEV_TLS_KEY`), because Chromium does not keep the API's `__Host-` cookies on `http://localhost` (found in the Task 16 end-to-end run). The cookie rules are unchanged.
70. The app's production EAS build refuses the placeholder help number, an empty privacy data contact, and missing Gujarati or Hindi texts, as the web's `build:release` does. The checks live in `@mygronext/shared` (`release.ts`).
71. The plan 2 brief numbered its own rulings 41-48. Here they are 41, 42, 63 (SecureStore), 64 (code in worker memory), 65 (inherited tries), 43 (fourth device and hidden WebView), 66 (app lifetimes) and 43 again. The numbers above are the ones that count.
72. Final review fix wave (19-11-2026, migration 014):
    - A code sent to a number that is no longer the person's answers `expired` and is voided; the login ticket carries the person's version, so a number change or block between verify and the last step ends that login (security I1).
    - A failed WhatsApp send leaves the code live (`send_state` failed), so a stranger's guess on a registered and an unregistered number both answer `wrong` (security M1).
    - Login alerts go only through `auth.queue_login_alert`: a fixed device-label vocabulary, a plain city of up to 40 letters, at most 10 per person and 500 overall a day, with one severity-1 alert. The worker refuses any other label or city (security I2, M3).
    - A session whose trusted device is gone is refused by the guard; adding or removing a device notifies `person_changed` (security M2, code M11).
    - Response schemas drop unknown keys and carry numbers; request bodies stay strict (code I4).
    - Migration 015 (re-review R1, O1): `auth.queue_login_alert` and `auth.request_otp` raise unless the transaction is READ COMMITTED, so a caller with an older snapshot cannot count past the caps and limits. The API and worker use the default level.
73. Accepted risks and owner calls from the final review (19-11-2026):
    - **Session lifetime follows the client's own claim** (security M4): any client that says `app` or sends a phone user agent gets the phone lifetimes (7 days idle, 30 days absolute). Accepted until app attestation in P3.
    - **Code comparison** (security M9): not literally constant time (bytea `=`), but not exploitable (keyed HMAC, 3 tries, a global lock). Optional to change.
    - **Unlock and the request limits** (code M5): `number:unlock` clears the lock, burnt codes and wrong guesses, not `otp.request_log`; the CLI now says the request limits (3 in 15 minutes, 5 in 24 hours) still apply for up to 24 hours. Owner call whether unlock should also clear that number's requests.
    - **Bundled slide 3** (design M8): its bag tile suggests ordering, which the read-only pilot does not have. Owner call; the fix is a one-icon re-render of the web and app picture.

## Plan 3 (account data)

74. Scope: in = migrations, full-refresh sync, API, web Home/Outstanding/Ledger/Documents, PDF store+stream, ledger PDF, tests. Deferred: Expo screens, deliveries, incremental sync, real S3 copy. Cut order: PDF polish → ledger PDF → document search/filters → document PDFs. Never cut: two-firm leak tests, role tests, as-of, SQL guard, reconciliation gate.
75. PDFs: no signed URLs. Worker copies into `dealer.document_pdf` only when the manifest row's `card_code` = the firm, status `uploaded`, and pdfjs text contains the document number AND the firm's GSTIN; otherwise unpublished ("PDF not available yet"). No bypass flag. Firm without GSTIN → never published. Source tonight: filesystem fake of Inkwell's layout.
76. Free text: never SAP memos/comments/remarks/contra names. Narration only from structured fields (see Task 4 table). Cheque number digits only; bank code only if in SAP's bank list (ODSC); transfer ref only if `^[A-Za-z0-9]{6,22}$`.
77. Outstanding: port `weekly_os.py` (`OS_SQL` tab 1 + tab 2, `summarise`) unchanged minus CreditLine, e-mail filter and memo. Buckets: Overdue / Due in 7 days / Due later / Cheques in hand; computed at read time from stored open rows. Home: Outstanding, Overdue, Due in 7 days, as-of, links. SQL guard refuses `CreditLine`, `OnHand`, `IsCommited`, `OnOrder`, `OITW`, `OIBT`, `OSRN`, `OBTN`.
78. Sync: full refresh per activated firm, one transaction per firm, every 15 min; window 1 April of the previous FY → today (IST); opening = JDT1 sum before window start; publish gate: opening + Σ(debit−credit) = SAP all-time balance (to the paisa) else keep old data + severity-2 alert `sync_mismatch`. SAP group 109/110 and inactive firms refused. As-of = firm's last successful run; banner after 60 min; figures hidden after 24 h.
79. Ledger PDF: server-side, pdfkit, Inter embedded, same builder as the screen; letterhead, partner name, code, GSTIN, period, opening, lines, totals, closing, as-of, "Page x of y"; no ageing; `ledger.pdf`; audited.
80. Documents: IN, CN, GR only (no RCT). Fields: date, code + number, total (GST-inclusive, `DocTotal`), due date (IN only), Cancelled tag, PDF available. No open amount. Filters: type, date range; search: document number. Cancellation documents themselves (`CANCELED='C'`) are not listed. Viewer: list without PDFs.
81. Dev data: synthetic fixtures in git; live SAP read only via the existing read_gronext path (python in the xcelerate backend container), SELECT only, 2-3 external partners by CardCode, date-bounded; real data only in local Postgres + scratchpad, never git/logs/test snapshots; compare with Sales Connect. If SAP is unreachable: fixtures only, marked "not verified against SAP".
82. Expo: not in this plan.
83. Display: money `numeric(14,2)`, sent as strings with 2 decimals; shown with Indian grouping and `Dr`/`Cr`; a credit balance reads "₹x Cr" and overdue is 0. Dates `dd-MM-yyyy`; "today" in IST. Empty states "No transactions in this period", "Nothing outstanding", "No documents found". Firm switch clears every cached query. No CSV/Excel.

84. **Owner decision 20-11-2026: data starts 01-04-2026.** Everything a partner sees starts on `DATA_START` (`packages/shared/src/money.ts`, the only copy): the sync window starts at `DATA_START` and stays fixed (it does not roll forward each year; ruling 87.1), and rows dated before it are dropped by the next full refresh; the ledger opening as on 01-04-2026 is carried from SAP (all-time balance before it) and the gate is unchanged; a ledger or ledger PDF range starting earlier is 400 `bad_range` and the picker starts there; older open amounts are one "Opening balance (before 1-Apr-2026)" line, counted overdue, so the total still equals SAP; documents and their PDFs dated earlier are never listed, served or published. Why: owner rule. Undo: change the constant and resync.
85. Controller rulings during plan 3 (each: why; cost if wrong):
    - P1: the sync stores ledger lines from the window start with no end date; the API cuts at IST today, so post-dated lines are stored but shown only from their date. Why: keeps the gate exact. Cost: one query parameter.
    - P2: money formatters throw on a string that is not a 2-decimal amount. Why: the plan says invalid. Cost: none.
    - R1: the repo-local git identity is the owner's, as in all earlier commits. Cost: one config line.
    - R2: `dealer.open_item.id` defaults to a random UUID like the other tables (017 was unmerged). Cost: none.
    - R3: `document_pdf` has a composite FK to `document(id, firm_id)`. Why: a PDF can never attach to another firm. Cost: tiny.
    - R4: the open-items query drops the contra-account GROUP BY keys (checked equal on live data; a rare +x/-x merge on one document accepted). Why: no contra names. Cost: re-add two keys.
    - R5: an open goods return is coded GR, as in the ledger and documents. Why: codes are user-visible. Cost: small.
    - R6: alerts are de-duplicated (same code and firm once in 24 h) and `ACCOUNT_SYNC_ENABLED` defaults to false (plan 5 sets it). Why: about 96 alerts a day otherwise; fail-safe. Cost: one line each.
    - R7: an account route runs all its reads in one REPEATABLE READ READ ONLY transaction. Why: one snapshot per page. Cost: small.
    - R8: parallel implementers only on disjoint packages. Cost: a gate re-run.
    - R9: the API reads the card code from `dealer.account` (written by the sync); `portal_api` has no access to `core.firm`. Why: RLS only (security design §5). Cost: small.
    - R10: a credit balance rolls forward over overdue as in `weekly_os.summarise` (matches the partners' e-mails); "overdue 0" holds when the roll-forward zeroes it. Cost: one line if a hard zero is wanted.
    - R11: test-side cleanup of `login_alert` rows in the shared dev database. Why: merge only on green. Cost: small.
    - R12: viewers see no PDF column at all. Why: they can never download; the text would mislead. Cost: one condition.
    - R13: the plan's SDD workspace (git-ignored) is kept for audit. Cost: none.
    - R14: `GET /v1/home/credit` stays, with the same not-synced (404) and stale (503 after 24 h) rules; its numeric contract is unchanged. Why: no figure is ever shown stale. Cost: small.
    - R15 (on the owner's behalf): Outstanding keeps four buckets and the e-mail total, labelled "Total outstanding (incl. cheques in hand)", with one line "Less cheques in hand, already credited in ledger: ₹x = Ledger balance ₹y". Why: e-mail-identical numbers; the line explains the gap to the ledger. Undo: copy only.
    - R16 (on the owner's behalf): the ledger defaults to this FY on all sizes; a phone shows the latest 25 lines with "Load more"; the table has Opening balance first and Total + Closing balance last, as the PDF. Why: the screen ties to the PDF. Undo: trivial.
    - R17 (on the owner's behalf): the Home H1 is "Account summary"; the firm name stays in the bar. Undo: nil.
86. Live check (read-only, via the existing read-only SAP login, three external partners, nothing kept in git): every account query ran on real SAP; opening + lines equalled the all-time balance for all three; open-item rows and buckets equalled Sales Connect's outstanding for all three.

87. Re-review rulings (decided for the owner, 20-11-2026; each: why; undo):
    1. The sync window stays fixed at `DATA_START`, also after April 2028. Why: the owner said data starts 01-04-2026, and a rolling window would hide data and make the rolled opening label wrong. Undo: bring back the rolling previous-FY window in `windowStart`.
    2. The documents list leaves out older documents without an error, while a ledger range starting too early is 400. Why: leaving rows out of a list is safe; a statement must never quietly change the range that was asked for. Undo: add a 400 in `parseDocumentsQuery`.
    3. The rolled "Opening balance (before 1-Apr-2026)" line always counts as overdue. Why: it is at least seven months old, and overdue is the conservative reading. Undo: give it a due date in `build.ts`.
    4. The firm switcher shows each firm's name and role, without the card code. Why: not worth changing the login/me contract now; add `cardCode` the next time that contract changes. Undo: nil.
    5. On the phone ledger, "Load more" sits above the latest 25 lines. Why: the list stays in date order and matches the PDF. Undo: move one row.
    6. `sync_failed` alerts keep the `firm_id` key even though the alert dispatcher drops it from the message. Why: de-duplication depends on it. Undo: revert the regex.
    7. A `synced_at` time in the future still counts as fresh. Why: same rule as the account routes, only the sync writes it, and clock skew is small. Undo: add an upper bound in both places.
    8. PDFs dated before 01-04-2026 are never published. Why: owner decision 84, and it means less data is held. Undo: change the constant and resync.

88. **Owner decision 21-11-2026: the ledger runs up to yesterday only** (India time); today's entries are still being posted in SAP. `ledgerLastDay(today)` (`packages/shared/src/money.ts`) is the one rule: the API clamps every ledger and ledger PDF range to it (a later `to` becomes yesterday, not an error, as before with today), and the web Ledger picker stops at yesterday ("Choose a date up to yesterday"). Home figures, Outstanding and Documents are unchanged (still up to today). Undo: return `today` from `ledgerLastDay`.

## Light theme and logo (21-11-2026)

89. **Owner decision 21-11-2026: a super-light look, and the myGroNext logo (option A) everywhere.** The owner asked for colours "like Amazon, super light and attractive" and left the rest to the build. Only the patterns and lightness are borrowed: no Amazon name, logo, smile or teal. This replaces decision 2's colours, radii and "no shadows" for the account pages; type sizes, Inter, light mode and the 16 px inputs are unchanged. Values (`apps/web/src/styles/tokens.css`, mirrored in `apps/mobile/src/theme.ts`):
    - Page #F7F8F8; cards white with a #E3E6E6 hairline, 8 px radius and a 0 1px 2px rgba(15,17,17,.08) shadow; bands inside cards #F0F2F2.
    - Text #0F1111, secondary #3D4141, muted #565959 (6.6:1 on the page); field edges #888C8C.
    - Top bar: a pale gold-to-cream gradient (#FFF1C2 to #FFF6D9) with dark text, running into the tab row (#FFF6D9 to #FFFAEB); the open tab has a 3 px #B87400 bar (3.6:1). No search field, because the portal has no search across pages.
    - Buttons are pills: gold #FFCC00 (hover #F7C300) for the main action, amber #F8A90D for a strong call to action, white with a #D5D9D9 edge for quiet actions; danger keeps red #B42318. Selected chips are #FFF4CC with a #8A5A00 edge. Links are dark amber #8A5A00 (5.9:1).
    - Home's three figures are separate tiles on wider screens; the links under them are white pills (rows in one card on a phone). Statement tables are one white card with a grey head band; they stay dense.
    - The sign-in screens are unchanged (owner-approved direction F) except for the logo.
    - Logo option A (`docs/brand/mygronext-logo-A/`): the light lockup in the account bar and the sign-in bar and card, the dark lockup on the phone hero, alt text "myGroNext"; the 1024 icon for the app icon (adaptive foreground on #171717), favicon and touch icon; a 600 px PNG of the light lockup on the ledger PDF.

## Amazon-style screens (22-11-2026)

90. **Owner instruction 21-11-2026: rebuild the account screens taking Amazon as inspiration; decide on the owner's behalf.** The spec is the design study (`partner-portal/design/2026-11-21-amazon-study/study.md`, outside git). Only patterns are borrowed (warm band, search in the band, small number cards on the band, rails, "See all" headers, bottom tab bar with a top-edge marker); no Amazon name, logo, smile, teal or exact colour codes. This replaces decision 89's colours for the account pages; the sign-in screens and the logo are unchanged. Each ruling: why; undo.
    1. **Document status (amends Ruling 80).** Each document row carries a server-worked `status` (paid, part_paid, due, overdue, credit, cancelled), the list takes `status=paid|part_paid|due|overdue`, and `GET /v1/documents/summary?from&to` returns counts and totals per type and counts per status (`documents.list`, same RLS and stale rules). Due on or before today, or with no due date, is overdue. Still no open amount on Documents. Why: Amazon-style status chips need a status; the open amount stays on Outstanding only. Undo: drop the field and the route.
    2. **Inter 700 (amends Ruling 43).** Section titles and the lead figure use 700. Why: the study's hierarchy needs one heavier step. Undo: remove the import; titles fall back to 600.
    3. **Tabs: Home, Outstanding, Ledger, Documents, Account.** Devices moves into Account (also in the account menu and Home's quick actions); `#devices` still opens Account at the devices section. The tab is "Outstanding", not "Dues", so the ledger never shows the word "due". Why: five tabs fit a phone; Devices is rare. Undo: put Devices back as a tab.
    4. **Offers rail shows only the portal's own login slides** and renders nothing when there are none (the pilot has none). Why: no invented offers. Undo: nil.
    5. **Short amounts** use "₹8.05 L" and "₹1.20 crore" (crore spelt out, never "Cr", which means credit here); the full figure is always there for screen readers. Undo: one function (`shortInr`).
    6. **The data-age note** (over 60 minutes) is a tinted box with a clock icon, not a coloured side bar; under that, a quiet "Updated dd-mm-yyyy, hh:mm" line. Over 24 hours the figures still go (Ruling 78). Undo: CSS only.
    7. **Layout:** phone = white sheets parted by 8 px floor bands; computer = a 1240 px, 12-column grid with 8/4 rows of bordered cards. Tokens in `apps/web/src/styles/tokens.css` (study values: ink #171717, floor #F7F3EA, band #FFF6DE, amber #F8A90D as the only filled button with black text, gold #FFCC00 for highlights only). Undo: tokens.
    8. **Ageing buckets on Home and Outstanding:** not due, 1-30, 31-60, 61-90, over 90 days; due today counts in 1-30 (as Ruling 77 makes it overdue) and an item with no due date in over 90. Each segment is labelled with its amount. Undo: `ageingOf`.
    9. **Status chips only for invoices:** hidden when Documents shows CN or GR, which are credits. Undo: one condition.
    10. **Search in the band** looks up IN / CN / GR numbers only (it opens Documents with the number); there is no search across other data. Undo: remove the form.
    11. **Mobile app:** the same tokens and screens; document PDFs are not in the app yet (it would need new file and share dependencies). Undo: add them in a later plan.

## Plan 6 (catalogue)

91-100 are plan 4's, on its own branch (`feat/plan4-account-hardening`, paused); this plan records 101-113 so the two never collide when both merge. Decided on the owner's behalf 22-11-2026; each: why; undo.

101. **Scope.** In: SC-2 contract + fixture source + HTTP client (unused until SC-2 exists), catalogue tables, photo re-encode and storage in Postgres (S3 in plan 5a), bought-before from SAP invoice lines, API catalogue routes with the price budget, web Shop tab / list / product page / band search / Home rails. Out: SC-2 itself (Sales Connect companion plan, own process), the Expo app (plan 3b/11), offers and bundles (plan 7), schemes (none exist; owner 22-11), any cart, ordering or "add" button (P3), S3. Roadmap defaults B1-B4, B14, B15 are in force. Why: finishable locally. Undo: nil.

102. **Price (B1).** One figure: the item's current `partner_nlc` as "₹x incl. GST", with "Indicative · invoice price is final" and "Price from dd-mm-yyyy" (the NLC History effective date). `partner_nlc` is taken as GST-inclusive (decision 7 treats it so); confirmed by the owner 21-11-2026 (114). NLC 0 shows "Price on request". Only roles with the new permission `catalogue.price` (Owner, Purchaser) receive a price; Accounts and Viewer get products without any price field and one quiet line "Prices are shown to Owner and Purchaser logins". No price list, download, print view, CSV or export. Why: roadmap B1 + security role matrix. Undo: the permission map.

103. **Price budget.** _(Superseded by 114: no price-view limit, owner 21-11-2026.)_ Per firm, distinct items whose price was served: at most **150 per IST day, 500 per 7 days, 1,000 per 30 days** (decision 14 default). Lists serve at most 25 items per page. Each served price is recorded in `dealer.price_view (firm_id, item_id, viewed_on)` under RLS; an item already priced for the firm that day costs nothing. When an item would break a budget, it is served without a price and with `priceWithheld: 'limit'` ("Daily price limit reached"); a severity-2 `price_budget` alert is raised at most once a day per firm. Why: price scraping by a valid login. Undo: the three constants.

104. **Which products (B2).** Every item that is Enabled + in a listed item group + of a listed brand, **whether or not in stock**. The feed schema is strict: any stock-like key (`qty`, `quantity`, `stock`, `warehouse`, `on_hand`, `open_box`, `available`) anywhere rejects the whole run (`catalogue_feed_rejected` alert, old data kept). The sync never filters or orders on anything stock-related, the API has no such sort, and the `no-stock-fields` test covers every catalogue contract. Items missing from a good feed are deleted with their photos on that run. Why: hiding zero stock would itself leak availability. Undo: nil.

105. **Specs, brands, photos (B3, B4).** Specs = model no, part no, warranty, brand, category, item group only; nothing parsed from names; no free text from Sales Connect beyond the item name. Brands are shown as text names (no logos) until a brand confirms. Photos: only `https` URLs on the feed's allow-listed photo host (fixture: local files), at most 6 per item, ≤ 10 MB input, JPEG/PNG/WebP only; re-encoded by `sharp` to WebP (1200 px max side and a 400 px thumb), metadata stripped; a photo that fails is skipped (item shown with a neutral glyph). Real product photos are used only in local dev data and screenshots, never committed. Why: roadmap B3/B4, photo rights. Undo: per rule.

106. **Categories.** Category (IT / CE / SDA) comes from the item group's brand category in the feed; anything else is "Other" and listed last. The Shop tab is the Amazon menu pattern: a left rail of categories and a grid of item groups with a count and a photo (the group's newest item photo, else a glyph). Why: study §1.18. Undo: nil.

107. **Navigation (amends decision 90.3 and 90.10).** Phone tabs: **Home · Shop · Outstanding · Ledger · Documents · Account** (six, as Amazon's app; Ledger stays reachable for accounts roles). Desktop tab row adds Shop. The band search now searches **products**; when the text looks like a document number (digits, 5-12 long) the results also offer "Find document <n>" (opens Documents as before). Home keeps the account modules and adds, after the summary cards: "Shop by category" (3×3 tiles), "New launches" (2-column product cards rail) and "Bought before" (rail). Why: the owner's focus is sales; catalogue is the long-term main focus. Undo: tabs array + one form.

108. **Search.** Tolerant of model fragments ("i5 16gb 512"): the query is lower-cased and split into at most 6 tokens of 1-40 characters; every token must appear in the item's normalised search text (name, model, part, brand, item group, category) using a `pg_trgm` GIN index; ranking: exact model/part token hit, then trigram similarity, then newest. Zero-result queries are logged as normalised text (≤ 60 characters, no person or firm) in `catalogue.search_miss` with a daily count, for plan 17. Sort keys are an allow-list: `relevance`, `newest`, `name`, and for price roles only `price_asc` / `price_desc`. No sort by popularity, sales velocity or availability. Why: roadmap plan 6. Undo: per rule.

109. **Rails.** "New launches" = items Sales Connect created in the last 60 days, newest first (max 20). "Bought before" = distinct items from the firm's own invoices since `DATA_START`, newest purchase first (max 20): the account sync adds a read-only `invoiceItems` SAP query (`INV1.ItemCode`, last `OINV.DocDate`, live invoices only; no quantity, price or serials) stored in `dealer.bought_item` (RLS). Only items still in the catalogue show. Why: Amazon's personal rails make the page full (study §2.1). Undo: drop the rail.

110. **Freshness and photos.** The catalogue as-of is the last good sync. Over 60 minutes: a quiet "Catalogue updated <time>" note; over 24 hours: prices are withheld (`priceWithheld: 'stale'`, "Prices are being updated") while products stay visible. Photos are served by the API to signed-in users only (`GET /v1/catalogue/photos/:id?size=thumb|full`, `Cache-Control: private, max-age=86400`, the id changes when the bytes change); no hot-linking of Sales Connect URLs from the browser. Why: stale prices mislead; photos stay behind login. Undo: per rule.

111. **Not shown in the pilot.** No "Add to cart", "Buy", "Order", quantity stepper, wishlist, ratings, "N bought", stock or delivery words, MRP strike-through or discount badges, and nothing about schemes (owner 22-11). Owner rule 21-11-2026: never a "coming soon", "soon", "launching", teaser, disabled button or empty placeholder slot for any module not built yet (schemes, ordering, payments, offers before plan 7, anything); modules arrive later as complete features. A web copy test bans those words on the catalogue pages. The code keeps a `ProductExtras` slot on the product page and a rail registry on Home so plan 7 (offers, bundles) and a later schemes module can add blocks without layout changes; empty slots render nothing. Why: Rulings 58/68 and the owner. Undo: nil.

112. **Home rails carry no price (amends 102, 107, 109).** _(Amended by 115: the rails carry the price for price roles.)_ The Home and Shop rails (Shop by category tiles, New launches, Bought before, and the Bought before page) are served without prices for every role and cost no price budget; prices appear on the product list pages and the product page only. Price-sorted lists are refused (`price_sort_unavailable`) whenever a price on the page would be withheld (budget or stale), so the order never leaks a withheld price; the web then falls back to the default order and says "Price order is not available right now". Decided on the owner's behalf 22-11-2026 (final review). Why: opening Home must not spend an honest partner's daily budget (40 items a visit). Undo: price the rails again.

113. **Photo rate limit.** Catalogue photos (`GET /v1/catalogue/photos/:id`) have their own per-session limit of 600 a minute; every other route keeps 120 a minute. Decided on the owner's behalf 22-11-2026 (final review). Why: one product list loads 25-50 photos, so photos would use up the 120 of every other route in two pages. Undo: one constant.

## Plan 7 (offers and bundles)

Recorded 22-11-2026 on branch `feat/plan7-offers-bundles` (from `feat/plan6-catalogue`). 114 records the owner's answers of 21-11-2026; the rest were decided on the owner's behalf. Each: why; undo.

114. **Owner answers 21-11-2026 (owner).** (a) `partner_nlc` in SAP is GST-inclusive: Ruling 102's assumption is confirmed and its "carried" note is closed. (b) Brand product photos may be used in the portal (amends 105: photos from the brand are allowed; brand logos stay text names until a brand confirms). (c) **No price-view limit** (supersedes 103): an Owner or Purchaser may see as many prices as they want ("that is our objective"). Removed: the 150 / 500 / 1,000 caps, `priceWithheld: 'limit'` and its "Daily price limit reached" text, the `price_budget` alert, the per-firm advisory lock and the refusal of an empty price-sorted page. Kept: a price only for `catalogue.price` roles (102), no price list, download, print view or export, at most 25 items per page, the per-session rate limits (120 a minute; photos 600, 113), the stale rule (110: over 24 hours prices are withheld and price orders refused) and `dealer.price_view` as an audit and analytics log only (one row per firm, item and IST day, kept 31 days; a failed log write is logged and never withholds a price). Undo: restore the budget from plan 6's commits.

115. **Prices on the rails (amends 112).** The only reason for price-free rails was the budget. New launches, Bought before (rail and page) and the Bundles rail (plan 7) carry the price for price roles, exactly as the list pages; the category tiles and offer cards carry none (they are not products). Why: the owner's sales focus; Amazon's rails show the price. Undo: plain cards on the rails.

116. **Scope.** In: the offers feed contract + fixture source + HTTP client (unused until SC-2 has it), migration 022, the offers sync, API offers routes + offer/bundle fields on products, web rails/pages/blocks, the SC-2 companion plan doc. Out: see "Out of scope". Why: finishable locally. Undo: nil.

117. **Offers feed (SC-2 offers v1).** One signed JSON document per run at its own SC-2 address, same HMAC scheme and keys as the catalogue feed (`CATALOGUE_KEYS`), body `kind: "offers"` so a catalogue body can never pass as offers. Strict everywhere; the raw-key stock walk (decision 104) runs first; a bad document rejects the whole run (`offers_feed_rejected` alert, old data kept). Sales Connect sends only submitted (approved) Brand Offers whose new "Show to partners" tick is set and whose status is Live or Scheduled, and only active Sales Bundles ticked "Show to partners"; the worker keeps only `showToPartners: true` again (defence in depth). Offer lines are the structured fields only; "Rule text" lines, `rule_text`, printed codes, PDF pages, flags and the PDF are never sent. Item lines arrive as item codes Sales Connect already resolved (model match, series), so the portal never guesses. Bundle add-ons carry a name and a unit count (`units`, never a stock-like key) and no price. Why: roadmap plan 7 risks (AI text, unapproved offers). Undo: nil.

118. **Plain-text checks.** Every free-text field (title, partner note, card label, UPI note, EMI tenures, banks, benefit text, add-on names) must be plain text: an offer or bundle whose text holds markup (`<` or `>`), a link (`http`, `www.`), an e-mail, a phone-like number (10+ digits once spaces, hyphens, dots and brackets are removed, or a 1800/1860 number), or the stock, quantity, delivery, shipping, WhatsApp, pre-booking, ordering or scheme words of decision 111 (final review) is dropped from the run (the rest of the run goes on) and one `offers_text_refused` alert (codes only, never text) is raised a day. Control characters are removed and spaces collapsed. Why: no AI-extracted or brand text may carry a link, a contact, a stock hint or a scheme claim to partners. Undo: per rule.

119. **Live only.** An offer shows only while today (IST) is within its dates, and each line only while today is within the line's own dates when it has them. Scheduled, expired and withdrawn offers never show; an offer with no live line does not show; partners get no past offers. Status is worked out when read, so an offer drops off at midnight without a job; the sync also drops what is already over. Why: roadmap "expired offers drop off". Undo: nil.

120. **How an offer is worded.** Brand name as text, the offer title as approved, the offer type ("Card cashback", "UPI cashback", "EMI", "Exchange", "Brand offer"), the audience label ("For your customers" for consumer offers, the default, B5; "For partners" when Sales Connect marks it so), "Valid dd-mm-yyyy to dd-mm-yyyy", the structured benefits ("₹2,000 cashback on credit cards", "No-cost EMI · 3, 6, 9 months", "On bills of ₹40,000 or more", "Up to ₹5,000", "Banks: …") and the category head's partner note. Every offer carries the fixed line "<Brand>'s offer. <Brand>'s terms and dates apply." GroNext never adds a promise: no "guaranteed", "assured", "instant", no "% off", no MRP, no countdown, no "claim" or "apply" button. A headline ("Up to ₹5,000 cashback", "Up to 10% card cashback", "No-cost EMI") is derived from the structured fields only (`offerHeadline`). On a product page the headline uses only the lines that cover that product (final review). Why: brand material shown as data; B5; resale-price care (blueprint 4.6). Undo: copy only.

121. **Which products an offer covers.** A live line covers catalogue items of the offer's brand only: the items Sales Connect listed (by code), every item of the line's item group, or every item of the brand. Resolved when read, so a new listed item of the group shows the offer at once. An offer whose brand is not in the catalogue, or that covers no listed product today, is not shown (and a line that covers none is left out). Why: the Sales Connect item-page rule, without its free text. Undo: nil.

122. **Bundles (roadmap).** A bundled model is shown as the bundle: "<main item> + <add-on>" with the add-ons by name (and "2 ×" when more than one unit), one GST-inclusive bundle price = the main item's current NLC (Sales Connect rule #429), shown only to price roles exactly as the product price (NLC 0 = Price on request), never an add-on price or a saving. A bundle shows while active in its dates (an open end date = no end) and its main item is in the catalogue; when two are live the latest start wins. Add-ons need not be listed products (a bag group may be unlisted): their names come from the feed. Why: roadmap, #429. Undo: nil.

123. **Freshness.** Offers and bundles carry their own as-of (the last good offers run). Over 60 minutes the Offers page shows the quiet "Offers updated <time>" line; **over 24 hours no offer and no bundle is shown anywhere** (a withdrawal in Sales Connect could not have reached the portal). Before the first offers run there are simply none (the catalogue works without them). An unreachable feed raises one `offers_stale` alert a day once the last good run is over 2 hours old (final review). Why: fail closed on withdrawn brand material. Undo: one constant.

124. **Where it shows (amends 107).** No new tab (six are enough). Home: "Brand offers" rail (offer cards, ending soonest first, at most 12) right after Shop by category, and a "Bundles" rail (product cards) after New launches; both render nothing when empty. Shop: two link tiles "Brand offers" and "Bundles" above the category menu, only when there are any. `#offers` (category chips IT / CE / SDA and brand chips, offers grouped by brand), `#offer/<id>` (the offer and the products it covers, as a product list with prices per role), `#products?has=bundle` ("Bundles"), the product page (bundle block above the offers block, inside `ProductExtras`) and product cards ("Bundle" tag and "+ <add-on>" line; "Brand offer" line when an offer covers it). All roles with `catalogue.view` see offers and bundle contents; prices follow 102/114. Why: owner's sales focus, study 1.10/2.6. Undo: per block.

125. **Order and limits.** Offers are listed ending soonest first, then brand, then title (never by popularity); at most 200 offers in a list, 30 lines an offer, 20 offers on a product, 2,000 items named by one line. Why: bounded pages. Undo: constants.

126. **Not shown.** No schemes of any kind, no coupon, "claim", "apply", "activate", cart, order, WhatsApp or "Pay now" control, no PDF of the brand's offer (owner may allow it later), no brand logos, no stock, delivery or availability words, no "coming soon" or placeholder for anything missing. A web copy test covers the offers pages and blocks. Why: Rulings 58, 111; owner 21-11. Undo: nil.

## Home, shop first (owner 21-11-2026)

127. **Home is shop first (amends 90, 107 and 124).** Owner 21-11-2026, on the money band at the top of Home: "lets not keep these at top!" The portal's focus is sales. Home now opens, under the band search, with the commerce rails in this order: **Brand offers · Shop by category · Bundles · New launches · Bought before** (decided on the owner's behalf). Why this order: brand offers are dated and are what a dealer sells with this week, so they lead (Amazon's deals hero); the category tiles are the main way into the catalogue; bundles are GroNext's own push and sit next to the offers; new launches come next; "Bought before" is the firm's own reference list and goes last. Then the account part: **one compact "Your account" card** (total outstanding with Dr/Cr, the overdue amount in red only when there is any, "Amounts include GST" and a "View outstanding" link; no ageing bar, no number cards), then Open bills, Your documents this month, Recent activity / Recent documents, the GroNext team and the slide-table offers as before. On a computer the rails stay full width and the account card heads the side column of the account part. The **money band moves to Outstanding**: the total, the ageing bar and the four number cards (Overdue, Due in 7 days, Last payment for ledger roles, Cheques in hand) now sit at the top of Outstanding (Last payment and the cards' notes were only on Home; Last payment reads the ledger to yesterday). The **quick actions row is removed**: Outstanding, Ledger and Documents are tabs, search is in the band, Call GroNext is the team card, Devices and Statements are on the Account page and the ledger's PDF is on the Ledger page. The page heading (screen readers) is "Home". The Expo app has no catalogue yet, so its Home starts with the same account card and its Outstanding carries the band and the four cards. Every empty rail renders nothing, so with no catalogue or offer data the account card is simply the first module. Unchanged: no stock or availability, prices only for Owner/Purchaser, no credit limit, ledger to yesterday, no ordering, Pay now or WhatsApp, no schemes, no "coming soon" or empty slot. Undo: the rail array order, and the band back into Home.

128. **No live offers (amends 124).** Decided by Fable for the owner 21-11-2026: the `#offers` page with no live offers keeps the line "No brand offers right now." and adds a plain "Browse Shop" link (`#shop`) under it; no redirect. Why: the dealer is not left at a dead end, and the address they opened stays put. Undo: one link.

## Plan 8 (mobile Shop parity)

Recorded 22-11-2026 on branch `feat/mobile-shop` (from `feat/home-shop-first`). Plan: `plans/2026-11-22-plan8-mobile-shop.md` (outside git). Decided on the owner's behalf; each: why; undo.

129. **Scope.** In: the app's Shop tab (category menu, offers and bundles links, product list with search, brand and sort chips and Show more, product page with bundle and offers blocks), the Offers list and the offer page, Home in Ruling 127's order, a firm switcher, and the ledger and document PDFs. No new API: the app reads the web's routes with its bearer. The pure catalogue view helpers (paths, sort allow-list, price words, offer benefit rows) move to `packages/shared/src/catalogue-view.ts` and the web re-exports them. Out: Deliveries, notifications, schemes, the per-category team card, the screenshot block (FLAG_SECURE) and store builds (plan 11). Why: the owner's sales focus reaches the phone without waiting for new server work. Undo: nil.

130. **Phone tabs (amends 90.3 for the app, as 107 did for the web).** Home · Shop · Outstanding · Ledger · Documents · Account. Shop needs `catalogue.view` (every role today), Ledger `ledger.view`. Labels shrink to at most 85 % before they would be cut, so "Outstanding" fits six tabs at 390 pt. Why: the same six as the web. Undo: the tabs array.

131. **Shop navigation.** The Shop tab keeps one in-memory screen stack (Shop, product list, product, offers, offer, bought before), at most 20 deep. Every screen on it stays mounted and only the top one shows, so Back returns to the same list, scroll and pages. Android Back and the "‹ label" row pop it; tapping the open Shop tab returns to the Shop menu; a Home rail or search opens its screen on the Shop tab and its Back row says "Home". Nothing is kept across a firm switch or sign-out (the tree remounts). Why: an app has no address bar; this is the web's hash history in memory. Undo: one component.

132. **Search on the phone (amends 107's band search for the app).** One search field at the top of Home and of the Shop menu, products only; it opens "Results for …". The app does not offer "Find document <n>" (its Documents has no number search). Why: one search, one meaning, on a small screen. Undo: add the offer to the list screen.

133. **Catalogue photos in the app.** The app loads `/v1/catalogue/photos/:id` with the bearer in the image request headers; the phone's image cache may keep them (the API sends `private, max-age=86400`). Photos are the same for every firm and are not partner data, so Ruling 43 still holds. A missing or failed photo shows the category glyph. Why: photos stay behind login (110) without a file store of our own. Undo: drop the headers (no photos).

134. **Sort on the phone.** Sort chips instead of a select: Best match (search only), Newest, Name, and for price roles "Price: low to high" / "Price: high to low"; the brand and the order change in place on the list screen. A price order the API refuses (prices being updated) falls back to the default order with "Price order cannot be shown right now", and the price chips then hide, as on the web. Why: a select is clumsy on a phone. Undo: chips to a picker.

135. **PDFs in the app (amends 90.11 and, for one file, Ruling 43's storage rule).** The ledger PDF (the period on screen) for `ledger.pdf` roles, and a "PDF" control on each document row that has a PDF for `documents.pdf` roles; a row without a PDF shows no control (no placeholder). The PDF is fetched with the bearer and opened in the phone's own viewer (`File.preview` of `expo-file-system`, bundled with Expo). Only `src/account/pdf.ts` may import `expo-file-system`; it writes only into `cache/pdf/` with a plain file name, and empties that folder before each PDF, on a firm switch, at sign-out and when the app starts (the storage test checks the one file). A 429 says "Too many downloads. Try again later."; anything else "The PDF could not be opened. Try again." Why: a viewer app needs a file, and the cache folder is not backed up and is cleared often. Undo: remove the controls and the dependency.

136. **Firm switcher in the app.** "Switch firm" on the firm strip only when the person has 2 or more firms; it opens the list of their firms with the role in each ("Open now" on the current one). Picking one calls `POST /v1/me/firm`; the rotated bearer goes straight to the secure store, `/me` is read again and the signed-in tree remounts on the new firm, so nothing of the old firm stays in memory. Failure: "The firm was not switched. Try again." Why: the web has it; partners with two firms use the phone too. Undo: one control.

137. **Home in the app (Ruling 127 now applies to the app).** The product search, then Brand offers (offer cards 260 pt wide in a rail), Shop by category (the nine biggest item groups, 3 across), Bundles, New launches and Bought before (2-up product rails with the next card peeking, prices for price roles per 115), each with "See all"; then the account part unchanged (Your account card, Open bills, documents this month, recent activity, the GroNext team). Every empty rail renders nothing, so with no catalogue data the account card is the first module, as before. Unchanged: no stock or availability, prices only for Owner and Purchaser, no credit limit, no ordering, cart, Pay now or WhatsApp, no schemes, no "coming soon" or empty slot. Why: the owner's shop-first Home, on the phone. Undo: the rails line in `HomeScreen`.

138. **Firm switch and PDFs under a race (whole-branch review, decided on the owner's behalf 22-11-2026; tightens 135 and 136).** (a) Once `POST /v1/me/firm` has rotated the bearer, the old firm's signed-in tree is dropped at once, before `/me` is read again (`openFirm`, `apps/mobile/src/auth/firm-switch.ts`); when `/me` then fails the app shows "The partner portal could not be reached" with Try again, never the old firm's screens on the new firm's session. (b) A PDF still being fetched or written when the folder is cleared from outside (sign-out, firm switch) is dropped: not written, not opened; a PDF the viewer could not open is removed. (c) A 401 for a bearer that has since been replaced (a call sent just before the switch) does not end the new session. (d) A "Show more" answer for an earlier brand or order is ignored. Why: one firm's data must never show for another, and a Viewer in one firm must not see what an Owner sees in the other. Undo: nil.

## Plan 9 (team card and Report a problem; roadmap Plan 8)

Recorded 22-11-2026 on branch `feat/team-and-issues` (from `feat/mobile-shop`). Plan: `plans/2026-11-22-plan9-team-and-issues.md` (outside git). Wire contract: `docs/team-issues-contract.md` (SC-6). 139-142 are the owner's rulings (decided by Fable on the owner's behalf, brief of 22-11-2026); 143-150 are design choices made while building. Each: why; undo.

139. **The team card: names and desk lines only.** "Your GroNext team" shows, per category (IT, CE, SDA), the salesperson's display NAME and the category's DESK LINE (IT line; CE & SDA line) with a tap-to-call `tel:` button, and the territory name when known. Never a personal mobile, no WhatsApp, no e-mail. The feed has no phone field for a person, and a name that looks like a phone number, link, e-mail or markup is dropped (`teamNameProblem`; that category falls back one step). The desk numbers are configuration (`TEAM_DESK_IT_PHONE`, `TEAM_DESK_CE_SDA_PHONE` on the API): synthetic +9100 numbers in development and test; required, E.164 and not +9100 in production. Shown on Home (compact, one card per category, CE and SDA merged when the same) and on the product and offer pages (the card of that category). Why: partners reach the right person, while staff mobiles stay private and calls stay on lines GroNext controls. Undo: config values.
140. **Fallback order.** Per category: the territory + category owner (when the territory map exists) -> `Customer.custom_sales_person` -> "GroNext IT desk" / "GroNext CE & SDA desk" (desk line only). A named card only for categories the partner buys (Sales Connect's `buys`); any other category shows the desk. Never an empty card or "Not assigned". One pure function (`resolveTeam`, `packages/shared/src/team.ts`) so the API, web and app agree. Until the team read answers, or if it fails, the general help card stands in; a product in Other keeps the general help card. Why: there is always someone to call. Undo: nil.
141. **Report a problem.** Text only: plain text, 10 to 1,000 characters after cleaning (controls removed, spaces collapsed, line breaks kept), never rendered as HTML (React and React Native text nodes only). Types: Ledger mismatch, Document missing, Delivery, Login, Privacy request, Other. Statuses: Open / In progress / Resolved. Reply line: "We reply within 1 working day" ("Acknowledged within 1 working day" for a privacy request), shown until resolved; no countdowns, no staff names, no Sales Connect comments. Routing happens in Sales Connect (SC-6): ledger mismatch and document missing to the Credit Head, delivery to the back office, login and privacy to the System Manager, other to the category head; each category head gets a read-only copy of their partners' issues; no answer after 2 working days escalates to the System Manager. Why: one place for partner problems, routed by people who own them. Undo: nil.
142. **Who may report and see the team.** All four roles (`team.view`, `issues.report`). Why: a Viewer or Accounts login meets the same problems. Undo: the role matrix.
143. **Own reports only.** `GET /v1/issues` lists the caller's own reports in the session firm (newest first, the last 180 days, at most 50); another person in the same firm does not see them. The firm and the person always come from the session, never the body; the API can insert five columns only (firm, person, role, type, text) and never sets the status or the times. Why: a report may be personal (a login or privacy request). Undo: drop the person filter.
144. **Stale team data shows desks.** A team row older than 24 hours, or none, gives desk-only cards (never an old name); the worker raises `team_stale` once a day after 2 hours without a good run. Why: a salesperson who left must not stay on the card. Undo: the constant.
145. **Limits.** At most 5 reports a person per IST day and 10 open (not resolved) a firm; over either: 429 `issue_limit`, "You have sent as many reports as we can take for now. Please call your GroNext team." The day and the count use the database clock under a per-firm advisory lock. Why: no flood of tickets from one login. Undo: the constants.
146. **The team feed.** One signed JSON document (`kind: "team"`) from Sales Connect over the catalogue feed's transport and keys (`CATALOGUE_KEYS`, `X-Catalogue-*`, ±300 s), every 15 minutes and at start; strict schema, stock-key walk, duplicate card codes refused; a rejected document changes nothing (`team_feed_rejected`, at most daily). One transaction per run; firms missing from a good feed lose their row (desks). Locally: `team.json` in the catalogue fixture directory. Why: one more signed feed of the same kind, no new key to manage. Undo: own keys.
147. **Status comes back with the feed, per firm.** The feed lists each firm's portal issues by portal id; the worker applies a status only to an issue of that same firm (an id under another card code is ignored). Why: a wrong mapping in Sales Connect must not change another partner's report. Undo: nil.
148. **The issue push.** The `partner_issue` row is the outbox; the worker sends pending rows every 30 seconds (20 a run, oldest first) as a signed POST with its own keys (`ISSUE_PUSH_KEYS`, refused if equal to a provisioning, catalogue or dev key; `X-Portal-*` headers). A signed ack with the same id (200 or 409) is delivered; another 4xx is refused (not retried, `issue_push_refused` daily); anything else is retried after 1, 5, 30, then every 60 minutes, with `issue_push_failing` after 6 tries. The body carries id, firm card code, user (Partner User ref, name, role), type, text and time; never a mobile, device, IP or account data. `ISSUE_PUSH=fake` in development (shown on `/dev/issues`), http required in production. Why: each direction has its own key, and a report is never lost while Sales Connect is down. Undo: nil.
149. **Firm switch drops contact and issue data (as Ruling 138).** The web's team card and report list are account reads (memory only), cleared on firm switch and sign-out; the app remounts its signed-in tree. Why: one firm's contacts or reports must never show for another. Undo: nil.
150. **No new tab.** The team card sits in Home's existing team module (now always shown, also when the account figures cannot be) and on the product and offer pages; Report a problem lives under the Account tab (`#report` on the web; a screen opened from Account and from Home's team card in the app, Android Back closes it). Why: six tabs already; reporting is occasional. Undo: a tab.
151. **A name on the team card never carries a number (whole-branch review, decided on the owner's behalf 22-11-2026; tightens 139).** The general plain-text check missed a mobile written as "98250/12345", "98250 x 12345", with an en dash, or in Devanagari or full-width digits. A person's name and the territory now pass only when, in NFKC form, they hold letters, spaces and `. , ' ( ) & / -` and at most 4 digits in the whole text, in any script (`teamNameProblem`); anything else is dropped as before (the card falls back one step, `team_text_refused`). The status time from the feed is kept between the report's own time and the run's. Why: staff mobiles must not reach partners by any spelling. Undo: the constant.
152. **A report is never lost quietly, and never retried for ever (whole-branch review; replaces the answers of 148).** Only 400, 413 and 422 (the body itself refused) are final; every other answer, including 401, 403, 404 and 429, is retried on the same backoff, because a wrong key, an endpoint not yet deployed or a proxy's error says nothing about the report. After 170 failed tries (about 7 days) the row is marked refused. While any refused report is not resolved, `issue_push_refused` is raised once a day with the count and the oldest 20 ids (before, a refusal on a day that already had an alert was never named). A receiver error on one report is one failed try of that report, not the end of the run; an answer over 16 KB is cut off while reading. Re-queue by SQL (contract, section 2). Why: the partner sees "We reply within 1 working day", so someone at GroNext must learn of every report that did not arrive. Undo: the constants.

## Carried to later plans

### Plan 2 (login and sessions): done

- OTP (8-digit, WhatsApp, made in the worker), Turnstile, the per-number, per-IP and per-network limits, the 24-hour number lock, 120 requests a minute per session, the device list, binding a session to its transport and to India, and clearing the cookie on a 401.
- The app's token transport: bearer, no cookies, plus the CSRF header (Ruling 42).
- A test that a real POST handler never runs when the CSRF check fails (`apps/api/test/security.test.ts`).
- `destroyAllForPerson` is atomic (one Lua script).
- Login reads the database and evicts the person-version cache; it never uses the 15-second negative cache.
- Provisioning raises `auth.person.version` on access changes (Ruling 49).
- Column-level grants for `portal_auth` (migration 002).
- The login design is 8-digit WhatsApp (owner decision 10).

- Carried minors from the final review: `__Host-sid` has no Max-Age, so it is a browser-session cookie while a phone session lasts 7 days idle on the server; this matches the spec and is a question for the owner (code M12). Evicted devices' sessions now also end through the guard's device check (code M11, closed by Ruling 72).

### Carried to plan 2b (passkeys)

- Passkeys (WebAuthn) as a second way to sign in on trusted devices.
- An Owner removing a staff member's device (security design §2C). In plan 2 a person manages only their own devices.
- The app's new-login notice cannot be answered in the app yet: add "It was me" and "Not you?", as on the web.

### Before the pilot (owner to-do and checks)

- **Owner texts:**
  - The privacy notice in English, Gujarati and Hindi, and the named data contact. The pilot config check and both release builds refuse it until these are given.
  - The terms of use page.
  - The real help number (`packages/shared/src/contact.ts`).
- **Owner accounts:**
  - The Cloudflare Turnstile site key and secret for `my.gronext.in`.
  - A dedicated WhatsApp number on a new WhatsApp Business account, with the approved templates (authentication, `login_alert`, `provisioning_notice`, `security_alert`), then the `WA_*` values.
  - SMTP and `MAIL_FROM`.
  - The alert and digest recipients, and the back-office phone.
- **Owner data:** the pilot CardCodes and their business-group keys, for `firm:activate`.
- **Owner calls:**
  - There is no separate message when a device is evicted; the new-login alert covers it.
  - In the pilot, a new device may remove older devices and log out everywhere (the spec allows it).
  - Whether one lock for both lanes is wanted instead of Ruling 61.
  - Whether `number:unlock` also clears the number's request limits (Ruling 73).
  - Slide 3's bag tile (Ruling 73).
- **Before rollout beyond the pilot:** the spray breaker counts raw failures, so 11 wrong verifies in 10 minutes pause new-device login for everyone for 15 minutes, and that can be done on purpose. Count distinct numbers or IPs instead (security M8).
- **Checks:**
  - Real-device smoke tests of the app on Android and iOS (the Turnstile sheet, the Privacy toggle, the locked screen, safe areas).
  - On an iPhone SE or 13 mini with large text: "Get code" stays reachable with the number pad up (the hero collapses; design C1), VoiceOver reads each new step's title and the messages (design I1, I3), and the status bar is light over the hero (design I2).
  - Re-run `pnpm --filter @mygronext/web fidelity:docker` after any login UI change.
- **Human review:** the security spec's line-by-line human review of `apps/api/src/auth/**`, `packages/db/migrations/00{2,3}_*.sql` (and 011, 013) and `apps/sync-worker/src/provisioning/**` (CODEOWNERS). The automated reviews do not replace it.

### Plan 3 and 4 (SAP sync and data)

- Re-review follow-ups: add "Outstanding total minus cheques in hand = ledger closing" to the live check for the three partners (post-dated receipts are left out of the open-items query, so live data could differ); test the rolled opening line end to end (sync, then DB, then API, then web) and hide a zero-sum roll line; show "Overdue" in the rolled line's due cell; let the alert dispatcher pass `_id`/`_ids` keys; date-filter cheque-in-hand rows dated before `DATA_START`.

- **Carried from plan 3, before the pilot:**
  - Check the PDF text match on real Crystal PDFs (the store tonight is a filesystem fake).
  - The S3 PDF source (the filesystem source refuses to start outside development and test).
  - pdfjs page and time caps, and a size check before a PDF is read.
  - The document-number text match is weak (security review); make it a whole-token match.
  - Purge a firm's data after it is deactivated.
  - Set `ACCOUNT_SYNC_ENABLED=true` in plan 5.
  - Check the native date input on an Indian-locale phone (the chosen dates are also shown as dd-MM-yyyy).
  - Owner wording for the notice shown when data is more than 1 hour old.

- The as-of stale banner and hiding data older than 24 hours; SAP read isolation and locking; the exact SAP queries.
- SAP SQL guard extras (all read-only; the SAP login is the real control): `USE` is over-blocked; `readOnlyIntent`; a read-only second `SELECT` through `x ((SELECT 2))`, `@@SPID (...)` or `APPLY (...)`; `LINENO`.
- Owner: confirm the SAP read login is `db_datareader` only before plan 3.

### Plan 5 (deploy)

- **I7, TLS to Postgres:** production database URLs must use `sslmode=verify-full` with the private CA. Mount the CA into the API and worker containers, and make `loadConfig` refuse a production URL without `sslmode=verify-full`.
- **I8, CI for infra:** add a CI job that builds both images and runs `infra/test/compose.test.sh` and `infra/test/backup-roundtrip.sh`; add an mssql service for the sync worker's `test:integration` (its pinned pool uses undocumented mssql internals), or pin `mssql` exactly.
- Image tags: replace `:latest` (`infra/compose/dmz.yml`, `infra/compose/core.yml`) with per-release tags, and pin base images by digest.
- Postgres in `core.yml` has no `cap_drop` or `no-new-privileges`.
- The backup identity: the in-container socket as `postgres`, or a dedicated backup role; schedule and where the age identity lives (see `infra/README.md`).
- `pg_hba`: the database and user names are hard-coded while compose allows overrides (a mismatch fails closed); the docker bridge IP the worker connects from is not in `CORE_CIDR`.
- SOPS for secrets, firewall tests, Cloudflare setup, and not bootstrapping as superuser in production (PG16+ CREATEROLE rules).
- An empty role password is skipped today (the role then cannot log in); make it a hard failure.
- Owner: `eas init` and the production OTA signing key.
- **Code I3, compose settings:** `dmz.yml` (api) and `core.yml` (sync-worker) do not pass the settings the production config requires, so both containers would refuse to start. Add `COUNTRY_HEADER`, `TURNSTILE_SECRET`, `TURNSTILE_HOSTNAMES` to the API, and `OTP_SENDER`, `MAILER`, the `WA_*` and SMTP values, `PROVISIONING_KEYS`, `PROVISIONING_ALLOWED_IPS`, `BACKOFFICE_PHONE` and an alert recipient to the worker (`${VAR:?}` for the required ones); publish the provisioning port on the core network; have `compose.test.sh` assert they are present.
- **City header (re-review R4):** turn on Cloudflare's visitor location headers transform (it adds `cf-ipcity`) before setting `CITY_HEADER`. Do not trust the header until the transform is on and nginx passes only the value Cloudflare sets. Whatever arrives is still limited to plain letters by `plainCity` and `queue_login_alert`.
- **Plan 9 settings in compose:** the API needs `TEAM_DESK_IT_PHONE` and `TEAM_DESK_CE_SDA_PHONE` (the real desk lines, owner to give), and the worker `ISSUE_PUSH=http`, `ISSUE_PUSH_URL` and `ISSUE_PUSH_KEYS` (its own keys, shared with Sales Connect) and, once SC-6 has the endpoint, `TEAM_FEED_URL`; `${VAR:?}` for the required ones.
- **Security M7, `NODE_ENV`:** the production checks apply only when `NODE_ENV` is exactly `production`. Make them apply to everything that is not `development` or `test`.
- Postgres statement and parameter logging must stay off in production (`log_statement = none`, no `log_min_duration_statement` with parameters): codes and mobiles pass through function arguments (Ruling 64).

### Not in any plan yet

- **SC-6 (Sales Connect, plan 9):** the team feed endpoint and the issue receiver (`docs/team-issues-contract.md`): the Partner Issue changes (source "Partner portal", the six types, In progress, `client_request_id`, the portal user), routing by type, the category heads' read-only list, and the 2-working-day escalation. Until then the worker reads `team.json` and sends to the fake receiver.
- Retention of partner reports: the worker may delete `dealer.partner_issue` rows (grant in migration 023), but no retention job runs yet; decide the period (for example 2 years after resolved) with the privacy notice.

- Tailwind, TanStack Query, OpenAPI, OpenTelemetry and a shared `packages/ui` from the architecture stack. Design tokens are duplicated between web and mobile; a shared package would stop them drifting.
- The security spec's line-by-line human review of auth, RLS and migrations must happen before the pilot; the automated reviews do not replace it.
- The commerce-first direction and the 01-12 schedule are the owner's call.
