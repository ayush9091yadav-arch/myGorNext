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
29. The audit gate stays strict: no advisory is ignored. (The picomatch advisory GHSA-fc5q-39xc-vjpf that was ignored until 05-12-2026 was withdrawn upstream, so its ignore was removed.)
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

## Plan 4 (account hardening, incremental sync, deliveries)

Decided on the owner's behalf 22-11-2026 (owner instruction 21-11-2026). Each ruling: why; undo.

91. **Scope and roadmap defaults.** In: incremental sync + nightly full, PDF hardening, purge on deactivation, rolled lines, the Outstanding-to-ledger check, alert ids, deliveries data path + API + web page behind a flag. Out: SC-3 itself (a Sales Connect companion plan with its own process: branch off `develop`, local-test, access matrix, rehearsal, deploy on the owner's go), deliveries in the Expo app (plan 3b), POD photos, the live checks (owner's go). Roadmap defaults B14 and B15 are in force (build on the pending branches; the pilot goes live with what is merged and reviewed); B1-B13 are recorded when the plan that uses them starts. Why: keep this repo's plan local and finishable. Undo: nil.

92. **Deliveries and the read-only pilot (Rulings 58, 68).** Deliveries are built but **off**: `DELIVERIES_ENABLED` defaults to false, and the API refuses to start with it true while `PILOT_READ_ONLY` is true. When off, `GET /v1/deliveries` answers 404 and `/me` says `features.deliveries: false`, so the web shows no entry point. When on, only past facts are shown: "Invoiced", "Dispatched on <date> · LR <no>", "Out for delivery" (as reported, no time), "Delivered on <date>". Never an ETA, expected date, "arriving", a step tracker with future steps, a tracking link, a transporter phone, a POD, serials or stock. A contract test bans `eta|expected|estimat|promise|arriv` keys; a web copy test bans those words on the page. Why: Ruling 58 lets the pilot promise only what it has; delivery is not on that list. Undo: set both flags after the owner's OK.

93. **Dispatch facts come from the invoice (OINV), not ODLN.** GroNext bills straight from invoices and Sales Connect's Delivery Order keys on `OINV.DocEntry`, so "Dispatched" = a live invoice with an LR date or LR number. `U_LrNo` is typed text: shown only when it matches `^[A-Za-z0-9/-]{1,30}$`, else dropped (Ruling 76). `U_DeliveryMode` (the closest thing to a transporter) is typed text with no known vocabulary, so the transporter is **not shown** in v1; carried: the owner or SAP admin lists its values for an allow-list. Why: no free text to partners. Undo: add an allow-list.

94. **SC-3 contract, not SC-3.** The delivery feed is a versioned, signed, read-only contract (`packages/shared/src/deliveries.ts` `DeliveryFeedRequest`/`DeliveryFeedResponse` v1, described in `docs/delivery-contract.md`): core → Xcelerate POST with the provisioning HMAC scheme (key id, timestamp, request id, body), at most 200 invoices per call, answers only the asked card's invoices. The worker has `HttpDeliverySource` (unused until SC-3 exists) and `FixtureDeliverySource` (development/test only); `DELIVERY_SOURCE=off|fixture|http`, default off. SC-3 must add a delivered-on date (the doctype has none; use the status change time) and never send free text. POD files are not in v1 (no POD field exists; owner OK still needed). Why: the roadmap's "fake delivery API in the worker tests"; SC work has its own process. Undo: nil.

95. **Incremental sync is a change probe, not a delta merge.** Each 15-minute tick runs one SELECT per firm (`probe`): counts, max keys and `CHECKSUM_AGG(BINARY_CHECKSUM(...))` over the card's JDT1 lines, ITR1 reconciliations, OINV/ORIN/ORCT headers (incl. `UpdateDate`, `PaidToDate`, `CANCELED`, LR fields), undeposited cheques, the party row and the bank list. The SHA-256 of that row is the fingerprint, kept in `core.account_sync_state` (portal_sync only). Same fingerprint and the last full refresh was today (IST) → no refresh; the firm's as-of moves to the probe time (its inputs were checked unchanged). Otherwise → the plan 3 full refresh with the gate. The first run after IST midnight is therefore a full refresh for every firm (the nightly refresh; it also picks up post-dated receipts whose date has come, which `GETDATE()` drives). `ACCOUNT_SYNC_MODE=full` turns the probe off. The probe is not verified against SAP in this plan (Ruling 81; added to the live check). Why: a delta merge of a running-balance ledger with cancellations and reconciliations is fragile; the probe cuts SAP load from 15 queries to 1 per quiet firm and keeps the gate on every change. Cost if wrong: an edit outside the probe shows up at the nightly refresh. Undo: `ACCOUNT_SYNC_MODE=full`.

96. **PDF check hardening (security M3, M4, M6).** (a) The document number must appear as a whole token (not touched by a letter, digit, `/`, `-`, `.` or `,`) within 40 characters after a document label (`Invoice`, `Tax Invoice`, `Credit Note`, `Document`, `Doc`, `Bill`, `Voucher`, followed by `No`, `No.`, `Number` or `#`, case-insensitive); the GSTIN must be a whole token too. (b) pdfjs: at most 50 pages and 10 seconds per file, else no match. (c) `PdfSource.size(key)` is checked against 5 MB before `get`, and the manifest CSV is refused over 10 MB. The real Crystal PDF check stays a pre-pilot item. Why: a short number matched quantities and HSN fragments; a crafted file could stall the worker. Undo: the label list is one constant.

97. **Purge on deactivation.** `firm:deactivate` deletes the firm's `dealer.*` rows (document PDFs, deliveries, documents, ledger lines, open items, credit snapshot, account) and its sync state in the same transaction, audited as `admin.firm_deactivate` with `purged: true`. The sync also purges any inactive or internal-group firm that still holds rows (`firm.data_purged` audit event, ids only), as a safety net for a deactivation made another way. Reactivation starts from an empty firm and a full refresh. Why: data minimisation (security design §10). Undo: drop the deletes.

98. **Rolled lines.** (a) A zero-sum "Opening balance (before 1-Apr-2026)" line is not stored. (b) Cheques in hand dated before `DATA_START` are one "Cheques in hand (before 1-Apr-2026)" line with no number or bank (a zero sum is not stored); the cheque total is unchanged. (c) The rolled line's due cell reads "Overdue" on web and app (it has no due date and counts overdue, Ruling 87.3). (d) End-to-end proof: an API test runs the worker's `AccountSync` against the local database and reads the result through the API; a web test renders that same body. Why: carried items from plan 3. Undo: per item.

99. **Outstanding-to-ledger check.** The builder compares open items less cheques in hand with the ledger balance up to IST today (opening + lines dated up to today). The result is stored (`dealer.account.ledger_today`, `os_ties`) and the API sends `ledgerBalance` and `tiesToLedger` with Outstanding. The R15 line "Less cheques in hand … = Ledger balance ₹y" shows only when it ties, with y = the real ledger figure; otherwise the line is left out (no partner-facing explanation) and a severity-3 `os_ledger_gap` alert is raised at most once a day per firm. It never blocks publishing (post-dated receipts can make a real gap). Why: the line asserted an equality it never checked. Undo: show the line always.

100.  **Alert ids.** The alert e-mail passes snake-case id keys (`firm_id`, `document_id`, `*_ids`) as well as `Id`/`Ids`/`Ref`. Why: the account alerts use snake case and arrived with no ids. Undo: the regex.

Plan 4 was finished after plans 5a-9 (branch `feat/account-hardening` from `e987af6`, 22-11-2026). Its one migration is **024** (`024_account_hardening.sql`, the old 019 and 020 merged; 001-023 are immutable). Rulings 91-100 kept their numbers (they were reserved); the decisions it needed against the later plans are 176-178. The review of the branch (22-11-2026) added 179-182.

176. **Purge covers the later plans' firm tables (amends 97).** Deactivation and the sync's purge of inactive firms also delete the firm's `dealer.bought_item` (plan 6), `dealer.price_view` (plan 7) and `dealer.team_contact` (plan 9) rows and its `core.account_sync_state`. A firm's `dealer.partner_issue` reports are **not** purged: they follow their own retention (Ruling 157), because Sales Connect may still be answering them. Why: a deactivated firm must leave no account or catalogue data behind; reports are a conversation with GroNext. Undo: the purge list.
177. **The delivery feed follows the later signing rules (amends 94).** (a) The feed has its own keys, `DELIVERY_FEED_KEYS` (`keyId:base64` list, rotation as 148), refused if equal to the development, provisioning, catalogue or issue-push key and inside Ruling 155's one-key-one-job check; the request carries `X-Portal-Key-Id`, `-Timestamp`, `-Event-Id`, `-Signature` (as 148), and the answer must be signed with the same scheme **and the same event id**, fresh, at most 256 KB, with no redirects; anything else fails that firm's delivery sync (stored states kept, the account sync still succeeds). (b) `DELIVERY_SOURCE` is `off` (default), `fixture` (development and test only) or `http`; `http` is refused while `PILOT_READ_ONLY` is true, in every environment, so the pilot never calls the feed. (c) A feed state dated after IST today, or "delivered" without a date, is ignored and the earlier state kept; `pending`, `cancelled` or a missing row clears it. The API also hides an LR date or a state dated after today. (d) The change probe (95) also checksums invoice lines (INV1), credit-note lines (RIN1) and receipt applications (RCT2): the account queries read them, so a change there must start a full refresh. OJDT, OACT and OITR are not probed (header data the ledger lines and reconciliations already change). Why: the feed is the fourth signed channel; keys and replies must match the other three. Undo: per item.
178. **The ledger figure for the tie is read live.** The API computes `ledgerBalance` from the stored opening and ledger lines up to IST today at read time, and `tiesToLedger` is true only when the sync's stored `os_ties` is true **and** Outstanding less cheques equals that live figure. A firm with no account row answers `not_synced` as before. Why: a line dated today can arrive between the sync's check and the read; the line must never assert an equality that does not hold now. Undo: use the stored `ledger_today`.
179. **The change probe hashes each row with SHA-256 (amends 95, 177d; review 22-11-2026).** Every probe checksum is `CHECKSUM_AGG` over the first 4 bytes of `HASHBYTES('SHA2_256', CONCAT(...))` of the row's keys, dates (as ISO text), amounts and flags; `BINARY_CHECKSUM` is no longer used. Why: `BINARY_CHECKSUM` is a rotate-and-XOR of the bytes and `CHECKSUM_AGG` is an XOR, so the same edit made to two rows of one card (one due date moved on two invoices, one LR typed on two invoices) cancelled out exactly and the probe saw nothing until the next day; counts and sums do not catch an edit in place. Needs SQL Server 2012 or later; still not verified against live SAP (Ruling 81, on the live check). Undo: `ACCOUNT_SYNC_MODE=full`.
180. **The change probe carries SAP's own date (amends 95).** The probe row has `GETDATE()` as a date, so the fingerprint changes when SAP's day turns. Why: the open-items query hides a receipt post-dated after SAP's `GETDATE()`; the nightly full refresh was timed by the worker's clock alone, so a run a few seconds before SAP's midnight stored the old answer and every later run that day was "unchanged". Cost: at most one extra full refresh per firm a day. Undo: drop the column.
181. **A failed probe is a full refresh (amends 95).** When the probe query fails (a column live SAP does not have, a type it cannot hash, a timeout) the firm is refreshed in full as in mode `full`, the stored fingerprint is left alone, and a severity-3 `probe_failed` alert (firm id and error class, once a day per firm) is raised when that refresh publishes. If SAP itself is down the refresh fails too and that is `sync_failed`, as before. Why: the probe only saves SAP load and is the one query not yet run on live SAP; with the default mode a broken probe would have failed every firm on every tick. Cost: a broken probe means the full set of queries per firm on every tick until it is fixed or `ACCOUNT_SYNC_MODE=full` is set. Undo: rethrow.
182. **The purge safety net looks at every purged table (amends 97, 176).** Each sync run purges an inactive firm that still holds a row in any purged table, not only one with an account row: a served price (`dealer.price_view`) or a team card can exist for a firm that never synced. An active firm in an internal group is still purged on its account row only (the team feed may write its team card again; purging it every run would only fill the audit log). Tests pin the list: every `dealer` table with a `firm_id` is purged except `dealer.partner_issue`, which both purge paths leave (Ruling 157). Why: "leaves no account or catalogue data behind" must hold for a deactivation made another way. Undo: the `EXISTS` list.

## Plan 6 (catalogue)

91-100 are plan 4's, on its own branch (`feat/plan4-account-hardening`, paused); this plan records 101-113 so the two never collide when both merge. Decided on the owner's behalf 22-11-2026; each: why; undo.

101. **Scope.** In: SC-2 contract + fixture source + HTTP client (unused until SC-2 exists), catalogue tables, photo re-encode and storage in Postgres (S3 in plan 5a), bought-before from SAP invoice lines, API catalogue routes with the price budget, web Shop tab / list / product page / band search / Home rails. Out: SC-2 itself (Sales Connect companion plan, own process), the Expo app (plan 3b/11), offers and bundles (plan 7), schemes (none exist; owner 22-11), any cart, ordering or "add" button (P3), S3. Roadmap defaults B1-B4, B14, B15 are in force. Why: finishable locally. Undo: nil.

102. **Price (B1).** One figure: the item's current `partner_nlc` as "₹x incl. GST", with "Indicative · invoice price is final" and "Price from dd-mm-yyyy" (the NLC History effective date). `partner_nlc` is taken as GST-inclusive (decision 7 treats it so); confirmed by the owner 21-11-2026 (114). NLC 0 shows "Price on request". Only roles with the new permission `catalogue.price` (Owner, Purchaser) receive a price; Accounts and Viewer get products without any price field and one quiet line "Prices are shown to Owner and Purchaser logins". No price list, download, print view, CSV or export. Why: roadmap B1 + security role matrix. Undo: the permission map. **Amended 09-12-2026 (Ruling 548):** the "Indicative" line left the product page on 23-11; the phone's review page now says "Prices shown are today's. The approved order or invoice price can differ; the invoice price is final.", and "Price from" reads "Price since".

103. **Price budget.** _(Superseded by 114: no price-view limit, owner 21-11-2026.)_ Per firm, distinct items whose price was served: at most **150 per IST day, 500 per 7 days, 1,000 per 30 days** (decision 14 default). Lists serve at most 25 items per page. Each served price is recorded in `dealer.price_view (firm_id, item_id, viewed_on)` under RLS; an item already priced for the firm that day costs nothing. When an item would break a budget, it is served without a price and with `priceWithheld: 'limit'` ("Daily price limit reached"); a severity-2 `price_budget` alert is raised at most once a day per firm. Why: price scraping by a valid login. Undo: the three constants.

104. **Which products (B2).** Every item that is Enabled + in a listed item group + of a listed brand, **whether or not in stock**. The feed schema is strict: any stock-like key (`qty`, `quantity`, `stock`, `warehouse`, `on_hand`, `open_box`, `available`) anywhere rejects the whole run (`catalogue_feed_rejected` alert, old data kept). The sync never filters or orders on anything stock-related, the API has no such sort, and the `no-stock-fields` test covers every catalogue contract. Items missing from a good feed are deleted with their photos on that run. Why: hiding zero stock would itself leak availability. Undo: nil. **Amended by Ruling 280 (owner 22-11):** the group must also have an IT, CE or SDA category, else the item is not shown at all.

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

## Plan 5a (deploy readiness, local part of plan 5)

Recorded 22-11-2026 on branch `feat/deploy-readiness` (from `feat/team-and-issues`). Plan: `plans/2026-11-22-plan5a-deploy-readiness.md` (outside git). Runbooks: `docs/deploy/`. Decided on the owner's behalf; each: why; undo.

153. **Production is everything that is not development or test (security M7), and its database links are TLS with the private CA.** Every `NODE_ENV` other than exactly `development` or `test` (unset, `staging`, `prod` ...) gets the production checks. In production the API, the worker and the migrations runner refuse: a database URL without `sslmode=verify-full` and a readable `sslrootcert` (the private CA; `system` is refused), a URL whose user is not that pool's role (`portal_api`, `portal_auth`, `portal_sync`, `portal_owner`, the superuser for bootstrap), a password that ships in git (`dev_`, `ci_`, `test_`, `restore_test_`, `rehearsal_` prefixes, `postgres`, `password` ...) or is shorter than 16 characters, a Redis URL without such a password, and Cloudflare's Turnstile test secrets. `node dist/check-config.js` in each image prints the same problems by key, never a value, and exits 1. Why: plan 5 items I7 and M7; a misspelt `NODE_ENV` must never relax a check. Undo: nil.
154. **Placeholder SAP and contact values never go live.** In production the worker refuses a SAP host ending `.invalid` or naming `example`, the SAP users `none`, `x` and `sa`, a SAP password under 8 characters, a non-E.164 back-office phone, and synthetic +9100 numbers for alerts and the back office (as 139 does for the desk lines). Why: the local placeholders are valid-looking strings. Undo: per rule.
155. **One key, one job.** A key that appears twice in one list (`PROVISIONING_KEYS`, `CATALOGUE_KEYS`, `ISSUE_PUSH_KEYS`) is refused in every environment; the cross-list rules (117, 146, 148: never a provisioning key for the feeds, never either for the push, never the shipped dev key outside development) stay. Why: a rotation slot holding the same key twice hides a missed rotation. Undo: nil.
156. **Role passwords.** `bootstrap()` refuses an unset or empty role password (it used to skip it, leaving a role that cannot log in; plan 5 carried item). In production the runner also requires the four role passwords to differ and to pass 153. Passwords are made with `openssl rand -hex 32` (Ruling 164) so compose can put them into URLs unescaped. Why: fail at deploy, not at the first login. Undo: nil.
157. **Retention of partner reports (closes the "not in any plan" item).** A report Sales Connect marked resolved is deleted `ISSUE_RETENTION_DAYS` (default **730**, at least 30, at most 3,650) days after it was resolved (`status_at`), daily at 03:15 IST by the worker as `portal_sync`. Open and in-progress reports, and reports Sales Connect never acknowledged (never resolved), are kept. Other retention is unchanged (security design 10: OTP 24 h, devices 90 days, sent outbox 30 days, Owner-loss log 30 days, price views 31 days). The owner confirms the period with the privacy notice (go-live checklist A4). Why: a partner's report is personal data with no use after two years. Undo: the setting.
158. **Migrations runner and fresh install.** `node node_modules/@mygronext/db/dist/cli.js [all|bootstrap|migrate|status]` in the worker image, run as the one-off `migrate` service of `core.yml` (profile `tools`): `all` = bootstrap (roles, passwords, database grants; the superuser over TLS from the pinned core bridge only, 160) then every migration as `portal_owner`, idempotent, run before every release start; on an empty volume it is the fresh-install bootstrap. `status` exits 1 while any migration is pending. Bootstrapping without the superuser (PG16 `CREATEROLE` rules) stays carried. Why: one tested path for install and upgrade, no ad-hoc SQL on the day. Undo: nil.
159. **The provisioning receiver on the core network (plan 5 code I3).** The worker has a fixed address (`CORE_WORKER_IP`, default 172.30.0.10) on the pinned core network; `PROVISIONING_HOST` is that address (never 0.0.0.0, as before) and compose publishes `CORE_VM_ADDR:4102` only. Traffic from Xcelerate is DNAT-ed with its source address kept, so `PROVISIONING_ALLOWED_IPS` is Xcelerate's address; the FortiGate rule limits 4102 to it as well. Why: the receiver must be reachable from Sales Connect and from nothing else. Undo: nil.
160. **Core compose: pinned network, fixed database, hardened Postgres (closes the plan 5 pg_hba and Postgres items).** The core compose network is pinned (`CORE_DOCKER_SUBNET`, default 172.30.0.0/24) and `pg_hba` names it for `portal_sync`, `portal_owner` and the bootstrap superuser (`hostssl` + SCRAM); `CORE_CIDR` is gone (Postgres sees the bridge address, never the LAN one). The DMZ roles stay limited to `DMZ_CIDR`. Plain `host` connections and `hostssl` from anywhere else are rejected. The database is always `mygronext` and the superuser `postgres` (no compose override), so `pg_hba` cannot drift from compose. Postgres runs as uid 999 from the start with `cap_drop: ALL` and `no-new-privileges`, TLS 1.2 or later, and with statement and parameter logging off (`log_statement=none`, `log_min_duration_statement=-1`, `log_min_error_statement=panic`, `log_parameter_max_length[_on_error]=0`; Ruling 64); connections are logged. Why: the carried items, and codes must never reach a log. Undo: nil.
161. **The web image.** `apps/web/Dockerfile` builds `mygronext-web`: nginx-unprivileged (uid 101) with the built web, the CSP template and the slides-origin check baked in, replacing the bind mount of `apps/web/dist`. The default is the release build (`build:release`: real Turnstile site key, help number, privacy texts); `WEB_BUILD=check` (Cloudflare's test key) is for CI and the local rehearsal only, and the label `in.gronext.web-build` says which, so the runbook refuses a check image. Why: the image that was tested is the image that runs. Undo: the bind mount.
162. **Images: pinned bases, release tags, no registry.** Third-party images are pinned by digest: `postgres:19.0`, `redis:8.12.0-alpine`, `nginxinc/nginx-unprivileged:1.30.6-alpine3.24` (the 1.28 tags stop at nginx 1.28.2, which has fixable critical CVEs; 1.30 is the current stable line; updated 05-12-2026) and `node:26.13.1-alpine` for the builds. The api and worker images delete the bundled npm, npx, corepack and yarn from the runtime stage (nothing runs them). Our three images carry a release tag `YYYYMMDD-<short sha>` (`MYGRONEXT_TAG`, required by compose; no `:latest`). They are built on the build PC from a clean committed tree and moved to the VMs with `docker save | gzip` plus a SHA-256 file, then `docker load`; there is no image registry for the pilot. `compose.test.sh` fails on any unpinned image. Why: plan 5 image item; an on-site pilot needs no registry. Undo: a registry later.
163. **Compose drift guard (plan 5 code I3).** A test in the API and the worker reads `dmz.yml` / `core.yml` and fails when a setting the schema reads is not passed by compose (except the development-only fixture directories and the loopback health host), when compose passes a key the service does not read, or when a required production setting is not `${VAR:?}`. Every setting the production checks need is now passed: the API's headers, Turnstile and desk lines; the worker's providers, `WA_*`, SMTP, recipients, back-office phone, provisioning keys and allow-list, account sync (required, explicit), feeds, the issue push and retention. Why: the roadmap risk "drift between compose and the config checks". Undo: nil.
164. **Secrets for the pilot without SOPS.** Each VM keeps its own env file outside git: `/etc/mygronext/{dmz,core,backup}.env`, root, mode 0600, from `infra/env/*.env.example`; secrets made with `openssl rand -hex 32`; the DMZ file holds no SAP, superuser or provisioning value. SOPS (or another secret store) is deferred until there is more than one operator. Why: two VMs and one operator; SOPS adds a key to lose. Undo: adopt SOPS.
165. **Backups.** Nightly at 02:30 IST (systemd timer `mygronext-backup`): `pg_dump -Fc` inside the core Postgres container as `postgres` over its local socket (the backup identity: no network role, nothing leaves the VM in plain text; `BACKUP_CONTAINER`), piped to `age` with the public key; files mode 0600; then `rsync` to an off-box target (the R440 has one disk) and pruning after 30 days, always keeping the newest 7. The age identity never lives on the core VM: it sits on the drill machine with an offline copy. Why: plan 5 backup item. Undo: the timer.
166. **Restores.** The weekly drill (`mygronext-restore-drill`, Sunday 06:00 IST, on the identity machine) decrypts the newest off-box copy into a throwaway container **with its owners and grants** and runs `restore-check.sh`: migrations present, forced RLS on every `dealer.*` table, core/dealer/auth owned by `portal_owner`, key grants and refusals, a no-firm read as `portal_api` returns nothing, firms present. A real restore (`pg-restore.sh`) writes only into a **new** database, never over `mygronext`; switching is a manual runbook step. Why: a backup never restored is not a backup, and a restore must not destroy the database it might be needed to compare with. Undo: nil.
167. **The local rehearsal.** `infra/rehearsal/run.sh` runs the production compose files and images on one machine with synthetic secrets, a local CA and one docker network standing in for the VLANs (both CIDRs on it: the VLAN split itself is the FortiGate's and is not rehearsed). Phase A is strict production mode. Phase B recreates only the API and the worker in development mode (`dev-mode.*.yml`) for the fake WhatsApp sender, Turnstile and issue receiver, because production refuses every fake and a rehearsal must not call Meta or Cloudflare; then the smoke test, a backup and two restores. Phase C switches to the previous tag and back. Why: deploy day must not be the first time these files run together. Undo: nil.
168. **Monitoring stays parked (owner 14-11).** Only: `/v1/health` (public liveness), `/v1/ready` (in-VM only, nginx answers 404), the worker's loopback `/health` with Redis and database booleans, Docker healthchecks on every service, logs to stdout through the `json-file` driver rotated at 10 MB x 5, and the worker's existing alert e-mails and WhatsApps. No monitoring stack. Why: owner. Undo: the monitoring plan.
169. **Out of plan 5a (carried).** The S3 PDF and photo source with a MinIO stand-in: product photos stay in Postgres (Ruling 101); document PDFs show "PDF not available yet" until the S3 source exists, while the ledger PDF works (owner to accept for the pilot, checklist A4). Also carried: SOPS (164), FortiGate firewall tests, the non-superuser bootstrap (158), an mssql service in CI (the worker's `test:integration` stays local), and `CITY_HEADER` (re-review R4). Why: each needs owner accounts or live network, or is not needed for a read-only pilot. Undo: nil.
170. **The owner's texts are a content commit before the day.** The privacy notice (en/gu/hi, data contact), the help number and the terms stay code constants checked by the release build (Ruling 70); they land as one reviewed commit before deploy day, so the day itself has no code change. Why: they are versioned with the privacy-acceptance logic; a config value could change silently. Undo: move them to config.
171. **Edge.** `gronext.in` moves its DNS to Cloudflare (GoDaddy stays the registrar); `my.gronext.in` is a public hostname of one **remote-managed** Cloudflare tunnel (`cloudflared service install <token>` on the DMZ VM, ingress `http://localhost:80`), so no port is open on the FortiGate. `infra/cloudflared/config.example.yml` stays for a locally managed tunnel. Route 53 failover stays an option for later (owner 14-11). Why: the tunnel needs the zone on Cloudflare; a token is one secret instead of a credentials file. Undo: a locally managed tunnel.
172. **The gate runs in parallel and stays green (whole-branch review of plan 5a).** Three causes of the flaky parallel gate, each fixed at its cause, with no timeout raised. (a) The db suite's roles test holds the role-drift lock exclusively; while it waited, every new API and worker test file queued behind it and their 10 s set-up hooks ran out. turbo now runs a package's tests after those of the packages it depends on (`test` depends on `^test`), so the db suite ends before the API and worker suites start. (b) The three database suites together reached 84 to 92 of the dev Postgres's 100 connections. The API and worker suites now run at most 4 test files at once (`maxWorkers: 4`, the same on a 16-core PC as on the CI runner); the measured peak is about 45. (c) The ledger PDF's 3 s budget is wall-clock time: about 1.1 s alone, 2 to 4 s beside other suites. The budget stays 3 s and the test gets up to three tries; a real slowdown fails all three (process CPU time was tried and is no measure: the render uses helper threads). Also: the API test helper bootstraps a new database in a cluster that already has the roles, and the "no amount in the logs" checks ignore log times, process ids and UUIDs (a time ending in 4132 failed one run). Two gates of two worktrees at once still share one Postgres and its roles: run one at a time. Why: a gate that fails at random gets ignored. Undo: the turbo line and the two `maxWorkers`.
173. **A production database URL carries only `sslmode` and `sslrootcert`, once each (tightens 153).** node-postgres lets a query parameter replace the user, password, host, port or TLS setting of the URL (`?user=postgres`, `?ssl=0`), and the last of a repeated parameter wins (`sslmode=verify-full&sslmode=disable`), so a URL could pass the check of 153 and still connect in plain text or as another role. Every other parameter and every repeat is refused in production, in the API, the worker and the migrations runner. Why: a refusal that a typing slip or a pasted URL can get round is no refusal. Undo: nil.
174. **Checking settings on a running stack; development and CI name their environment.** `core.yml` has a one-off `check-config` service (profile `tools`): the worker image with the worker's settings (one YAML anchor, so they cannot drift), no network and no fixed address. `compose run sync-worker` cannot do this once the worker is up, because the worker's fixed address (159) is taken. The DMZ check stays `run --rm --no-deps api node dist/check-config.js`. The migrations runner applies the production checks when `NODE_ENV` is unset (153), so both CI jobs run it with `NODE_ENV=test` and local use takes `NODE_ENV=development` from `infra/dev/.env`; when it refuses with `NODE_ENV` unset it says so. Why: the check must work before every settings change and release, not only before the first start; CI was refused its own passwords. Undo: nil.
175. **Runbook corrections.** The rehearsal runs after the build (it needs the three images) and on the images that will be deployed. The deploy runbook has a "Later releases" section (backup, new `infra/`, env copy, both checks, `migrate`, `up`). Postgres and Redis are not in the image tarball: both VMs pull them from Docker Hub by digest at the first start, so each needs outbound 443 then (checklist A1). Why: each step must match what the scripts do. Undo: nil.

## Plan 10 (notifications; roadmap Plan 9)

Decided on the owner's behalf from the roadmap defaults (B7, B14, B15). Contract: `docs/notifications-contract.md`.

183. **Scope.** In: notices derived from the existing syncs; the in-app centre (bell, list, read marks) on web and app; per-person message settings (groups, quiet hours); the message outbox behind a sender interface (a fake in development and test, a Meta Cloud API client behind config); STOP and START through the Meta webhook; an optional e-mail copy. Out: Expo push, new SAP reads, amounts in messages, a schemes notice, the Meta templates and their approval (owner), any Sales Connect change. Why: finishable locally. Undo: nil.
184. **An invoice notifies on first sight, not on IRN.** The document sync does not know the IRN and no new SAP read is allowed, so "Invoice IN x raised" fires when the invoice first appears and never mentions e-invoicing. Why: the only fact the sync has. Undo: derive from `dealer.document_pdf`.
185. **Kinds.** `invoice`, `credit_note` (CN "issued", GR "Goods return ... recorded"), `receipt` ("Payment received: RCT x"), `offer`, `launch`, and `dispatched` / `delivered` only while deliveries are on. Cancelled documents and lines never notify. Why: roadmap list. Undo: the kind list.
186. **De-dup, baseline, recency.** Event keys are unique per firm (`core.notify_seen`). A firm's first derive is a silent baseline (`core.notify_firm_state`); later a new key notifies only when dated within 7 IST days. Offers and launches have their own seen list and baseline (`core.notify_global_*`) and fan out to firms already baselined. Why: no flood on the first sync, a reactivation or a wider window. Undo: the 7-day constant.
187. **My categories.** Offers and launches go to firms whose team-feed `buys` has the category (no row or empty `buys`: all). Launches: created within 7 days, IT/CE/SDA, at most 10 a firm per IST day. Offers: live, covering a listed product, and only while the offers feed is fresh (Ruling 123). Why: relevant and bounded. Undo: constants.
188. **Role map.** `NOTIFICATION_PERMISSION`: invoice and credit note `documents.list`; receipt `ledger.view`; offer and launch `catalogue.view`; dispatched and delivered `deliveries.view` plus the feature. The list, the count and the messages use the same map. No kind carries a price or an amount; a test refuses a price-bearing kind unless it needs `catalogue.price`. Every role has `notifications.view` (the centre). Why: prices only for Owner and Purchaser; the rest follows the role matrix. Undo: the map.
189. **The list.** `GET /v1/notifications`: newest 50 of 90 days, words from `notificationText` (structured fields only), hidden at read time while the thing is gone (document cancelled or gone, receipt line gone, offer not live or not covering or feed stale, item not listed). `GET /v1/notifications/count` capped at 99. `POST /v1/notifications/read` takes ids or all, for the caller only. Read marks are per person. Why: honest and complete. Undo: constants.
190. **Off in the pilot.** Worker `NOTIFY_WHATSAPP=off|fake|meta` (default off; fake development and test only; meta refused while `PILOT_READ_ONLY` in every environment). `NOTIFY_EMAIL=on` refused in production while `PILOT_READ_ONLY`. API `NOTIFY_MESSAGES_ENABLED` (the settings routes and `features.messages`) refused while `PILOT_READ_ONLY`. The in-app centre is on. Why: the read-only pilot sends nothing new to partners (Rulings 58, 92). Undo: the flags, after the owner's OK.
191. **Sender.** `NotifySender` with `FakeNotifySender` (refuses to exist outside development and test) and `MetaCloudNotifySender` (the OTP sender's Cloud API call, its own `NOTIFY_WA_*` settings, a template per kind in `NOTIFY_WA_TEMPLATES`). The notification number must differ from `WA_PHONE_NUMBER_ID`. Parameters must pass `messageParamsProblem`, else the message fails with a `notify_params_refused` alert (ids only). Why: system values only (B7). Undo: nil.
192. **Who gets a message.** Active person, active membership, active non-internal firm, a role that may see the kind, the group on in their settings (Documents, Payments, Deliveries on by default; Offers and New launches opt-in, at most 2 a person a week), number not stopped. Quiet hours default 21:00-09:00 IST and hold a message until they end. Settings and role are checked again at send time. A message expires 24 hours after its notice; 5 tries with backoff (1, 5, 30, 60 minutes), then `notify_send_failed` (once a day). Why: roadmap defaults. Undo: constants.
193. **STOP.** _(Superseded by Ruling 531: the webhook is removed; opt-out is staff-run.)_ The Meta webhook at `/v1/public/whatsapp` (GET verify, POST events) answers 404 unless `WA_WEBHOOK_APP_SECRET`, `WA_WEBHOOK_VERIFY_TOKEN` (16+ characters) and `NOTIFY_WA_PHONE_NUMBER_ID` are all set; refused while `PILOT_READ_ONLY`. `X-Hub-Signature-256` is checked on the raw body (Nest `rawBody`); the CSRF check skips this one matched route when no portal cookie is sent. Only events for the notification number count. STOP, UNSUBSCRIBE or "Stop promotions" alone stops every message alert to that number, START resumes, through `core.record_wa_keyword` (SECURITY DEFINER, portal_auth only); the reply is always 200 and nothing of the message is logged. Why: STOP must work without the app. Undo: nil.
194. **E-mail copy.** When on, each recipient with an e-mail gets the in-app words as plain text, no links or amounts, subject "myGroNext: <title>". The nightly invoice e-mail from Sales Connect stays (decision 31). Undo: the flag.
195. **Where it shows.** Web: a bell before "Call GroNext" with the unread count ("9+" past 9, no badge at 0), asked on open, every 60 s while visible and when the tab returns; a failed ask keeps the last count and never shows an error. `#notifications` sits under the Home tab with unread dots and "Mark all as read"; opening a notice marks it read and opens Documents with the number, Ledger, the offer, the product or Deliveries. App: the same bell and a Notifications screen under Home (Android Back closes it). The message settings show only when `features.messages`. A firm switch or sign-out drops the list and count (memory only). Why: Amazon-style bell. Undo: per block.
196. **Purge and retention (amends 176, 182).** Deactivation and the purge safety net delete the firm's `dealer.notification`, `dealer.notification_read`, `dealer.notify_pref`, `core.notify_message`, `core.notify_seen` and `core.notify_firm_state`. Ended messages go after 30 days and notices after 90 (daily 03:30 IST). `core.wa_stop` is kept (the person's choice). Why: data minimisation. Undo: the lists.
197. **The message settings may name WhatsApp (amends 58 after the pilot).** Ruling 58's wording test forbids "WhatsApp" in account screens. The message settings (web section, app `MessageSettings.tsx`) are the one place that names it, and they render only when `features.messages` is true, which the API refuses while `PILOT_READ_ONLY`; so the pilot still never shows WhatsApp. The wording test exempts that one app file from "whatsapp" only. Why: a setting must say which channel it controls. Undo: the exemption.

The review of the branch (22-11-2026) added 198-207, decided on the owner's behalf. Its migration is **026** (`026_notifications_review.sql`; 001-025 are immutable).

198. **One message run at a time.** The message run (fan-out and sends) holds a session advisory lock, as the other outboxes do; a second worker's run returns `busy`. Every end state is written only while the row is still pending. Why: two workers (a deploy overlap, a dev script beside the worker) both read the same pending rows and each sent them, so a partner got the same WhatsApp message twice. Undo: nil.
199. _(Webhook removed, Ruling 531; the staff command ignores message order.)_ **STOP and START count in message order (amends 193).** `core.record_wa_keyword(mobile, stop, at)` takes the message's own time (Meta's `timestamp`) and applies a keyword only when it is newer than the last one applied for that number (`core.wa_keyword_seen`, kept 8 days); at the same second STOP wins. A message with no time, a time over 10 minutes ahead or over 8 days old is ignored. The two-argument function is dropped. Why: Meta delivers an event again, late and in any order, and a signed body can be replayed; a late START undid a later STOP and messages resumed against the person's wish. Undo: nil.
200. _(Removed with the webhook, Ruling 531.)_ **The webhook applies at most 50 keywords a request.** The rest of an oversized batch is dropped with a `whatsapp_webhook_capped` warning. The body limit stays 1 MB (API and nginx). Why: 100 entries x 100 changes x 100 messages could become a million database calls from one signed body. Undo: the constant.
201. **A silent baseline per feed (amends 186).** Offers and launches each record what exists, without a notice, on the first run that sees their own feed fresh (`core.notify_global_state.offers_baseline_at`, `launches_baseline_at`). Why: with one global baseline, a feed that was stale, empty or not yet started on the worker's first run announced every live offer (and ten launches a firm) to every firm the day it arrived. Undo: nil.
202. **Delivery notices start on the switch-on day (amends 186).** `core.notify_firm_state.deliveries_from` holds the IST day the delivery source was first seen on for the firm (null while it is off; a new day when it comes back). A dispatch or delivery dated before it is recorded and never announced. Why: switching deliveries on announced a week of past dispatches and deliveries to every firm, and, with messages on, sent them. A date floor holds whatever order the delivery sync and the deriver run in. Undo: nil.
203. **An odd catalogue row is skipped.** An offer or item becomes an event only when its code is 1-64 characters with no space and its brand and name are not blank. Why: one such row failed the insert, and with it the whole offers-and-launches run, for every firm, on every run. Undo: nil.
204. **No figure in an offer notice; system values only in the e-mail copy (amends 189, 194).** An offer notice shows the brand's title only when the title holds no digit, currency word or per cent; otherwise the brand and "Valid to" alone. The e-mail copy of an offer or a launch names the brand (and the offer's last day) only, and every e-mail copy must pass `messageParamsProblem` like the WhatsApp message. Why: the plan's rule is that no notice carries an amount, and an offer title is the brand's free text ("Up to Rs 5,000 cashback"); the e-mail leaves the app. The offer page still shows the full offer (Ruling 120). Undo: the rule.
205. **The e-mail copy is off in the pilot everywhere (amends 190).** `NOTIFY_EMAIL=on` is refused while `PILOT_READ_ONLY` is true in every environment unless the mailer is the fake (development and test only). Why: 190 refused it only in production, so a development worker with a real SMTP server could mail partners during the pilot. Undo: the check.
206. **The notification sender's settings have Meta's shape.** `NOTIFY_WA_PHONE_NUMBER_ID` is digits, `NOTIFY_WA_API_VERSION` is `vN.N`, `NOTIFY_WA_LANGUAGE` is a language code; the Cloud API call (OTP and notifications) never follows a redirect. Why: the three values are put into the request address as they are, and the access token must reach graph.facebook.com only. Undo: nil.
207. **Left as they are.** (a) Read marks and message settings are scoped to the firm by RLS and to the person by the API's own `person_id` filter, as every other per-person table. (b) A delivery notice on the phone marks itself read and stays on the list, because the phone has no Deliveries screen yet (carried). (c) A message is sent at least once: a worker that dies between the provider's OK and the database write sends it again on the next run. (d) A launch past the 10-a-day cap is not announced later; it is in the New launches rail. Why: each is small, off in the pilot, or already the house pattern. Undo: per item.

## Plan 11 (mobile parity, store builds, screenshot block; roadmap Plan 3b/11)

Recorded 22-11-2026 on branch `feat/mobile-parity` (from `feat/notifications`, `340cbc4`). Plan: `plans/2026-11-22-plan11-mobile-parity.md` (outside git). No migration. Decided on the owner's behalf from the roadmap defaults (B9, B10, B14, B15). Each: why; undo.

208. **Scope.** In: the web-to-app gaps found by the audit in the plan file (Documents, Ledger, Home, search, the new-login banner, Account, small fixes) except Deliveries; the tab bar per the kit; `packages/ui`; EAS profiles, OTA channels and code signing by key path; `MIN_APP_VERSION` and the upgrade screen; the screenshot block, detection, audit and watermark; the review demo seed. Out: Deliveries on the phone (209), Expo push (229), the reviewer's sign-in path (231), passkeys and device attestation (plan 2b), store listings, `eas init` and real signing keys (owner). Why: finishable locally and safe while the pilot is read-only. Undo: nil.
209. **No Deliveries screen in the app while deliveries are off.** `DELIVERIES_ENABLED` is refused while `PILOT_READ_ONLY` (Ruling 92), so `features.deliveries` is false for the whole pilot and a phone screen would be unreachable code. The app builds none; a delivery notice keeps Ruling 207b (marked read, stays on the list). Why: no screen for a feature that cannot be switched on; no placeholder. Undo: build it in the plan that switches deliveries on (the web page is the spec).
210. **Design tokens in `packages/ui` (closes the "not in any plan" item).** `@mygronext/ui` holds the token values as plain TypeScript (brand, account `t`, radii, sign-in `ink`, shadows, type scale); the app's `theme.ts` re-exports them. The web keeps `tokens.css` (CSS custom properties are its native form), and a test in `packages/ui` reads `apps/web/src/styles/tokens.css` and fails when a mapped variable differs from the package value. No shared components: React Native and DOM elements differ. The existing drift is fixed to the web's values (`red-50` #FDECEA, `green-50` #E7F3EC). Why: one source of values without a CSS build step on the web. Undo: inline the values back into `theme.ts`.
211. **Tab bar per the kit (study 1.19, amends the C23 bar of plan 8).** Inactive icon and label black (#171717, the kit's black), the open tab a filled icon, semibold label and a 4 × 43 pt amber (#F8A90D) bar with rounded ends on the top edge; white, 56 pt plus the inset, 1 pt top hairline. The label stays black on the open tab (amber text on white is 2.1:1). Six tabs as Ruling 130. Why: the kit; contrast. Undo: the style block.
212. **Period picker on the phone (Ledger and Documents).** One control: the period as a button that opens a sheet with the web's presets (This month, Last month, This quarter, This financial year, Last financial year; the ledger's also clamped to `DATA_START` and to yesterday, presets wholly before `DATA_START` dropped) and two typed date fields (dd-mm-yyyy, number pad), checked with the web's `rangeProblem` words, moved to `packages/shared`. No native date-picker dependency. Why: parity without a new native module. Undo: presets only.
213. **Documents parity.** Search by number (letters, digits, `/` and `-`, 300 ms after the last key, "Use letters, numbers, / or - only."), the due date on invoice rows, "PDF not available yet" for `documents.pdf` roles on a row without a PDF (amends Ruling 135's "no control": this is text, not a control, as on the web; the app wording test exempts this one phrase from "availab"), and an initial number when opened from a notice or "Find document". Why: parity. Undo: per item.
214. **"Find document" on the phone (amends 132).** A product search whose term matches `DOC_NUMBER_RE` also offers "Find document <n>" on the results screen; it opens the Documents tab searched for the number. A document notice opens Documents searched for its number. Why: the web has both; the Documents screen now searches. Undo: drop the offer.
215. **Home parity.** Statement tile (ledger roles), Recent documents (roles without the ledger), the "From GroNext" slide rail (login slides only, nothing when none, Ruling 90.4) and the web's due-card wording. Why: parity. Undo: per block.
216. **The new-login banner acts in the app.** "Not you? Log it out" (`DELETE /v1/me/devices/:id`) and "It was me" (`POST /v1/me/devices/:id/ack`), then `/me` again; failure "That did not go through. Try again." Closes the carried plan 2 item. Why: parity, and the security design wants the answer where the alert is. Undo: text only.
217. **Account shortcuts.** A row of shortcuts at the top of Account: Statements (Ledger tab, ledger roles), Documents, Your devices (scrolls to the list), Report a problem, Call GroNext, and Switch firm when 2+ firms. Why: parity with the web's Account. Undo: the row.
218. **Small parity fixes.** The stale note says "They were last updated <dd-mm-yyyy, hh:mm>"; Report's failed list has "Try again"; the offers help card reads "Questions on an offer?"; quiet-hours start and end are editable (HH:MM, as the web, still only when `features.messages`). Why: parity. Undo: per item.
219. **PDF share and save.** The ledger PDF and each document PDF get "Share" beside "Open": the same fetch into `cache/pdf/` (Ruling 135), then the system share sheet (`expo-sharing`), where the partner can save it to Files/Drive or send it. The app never writes outside `cache/pdf/` and never asks for storage permission; `src/account/pdf.ts` stays the only file-system importer and is now also the only `expo-sharing` importer. Why: "save" through the system keeps Ruling 43. Undo: remove the control and the dependency.
220. **Screenshot block with `expo-screen-capture` (B9).** The official Expo module, not react-native-capture-protection: on Android it sets `FLAG_SECURE`; on iOS 13+ it uses the secure-layer method for screenshots and blanks recordings (best effort, unofficial on Apple's side, must be proven on a real iPhone on the current iOS: owner check). It is on while a protected screen is open: Home (account figures and priced rails), every Shop screen, Outstanding, Ledger and Documents; off on Account, Report, Notifications, the upgrade screen and the sign-in. The iOS app-switcher blur is on while a protected screen is open. The module's `READ_EXTERNAL_STORAGE` and `READ_MEDIA_IMAGES` permissions are blocked in `app.config.ts` (`DETECT_SCREEN_CAPTURE` stays, Android 14+), so the store sees no media permission. Web: none (B9). Why: B9; the official module is maintained with the SDK. Undo: drop the hook.
221. **Screenshot detection and its audit log.** A screenshot detected on a protected screen (iOS; Android 14+) sends `POST /v1/me/screen-capture` `{ screen }` (a fixed list: home, shop, product, offers, outstanding, ledger, documents); the API writes `audit.event` `app.screenshot` with person, firm, screen and platform only, at most 20 a session per hour (more answer 204 and are not written). The partner sees nothing (no warning): the watermark is the control. Why: B9's "detection, logging". Undo: drop the route.
222. **Firm-code watermark.** Protected screens carry a tiled, faint (#171717 at 4.5 %, 12 pt, two to a row, clipped to the screen area under the band), rotated line "<card code> · <dd-mm-yyyy>" behind touch (pointer events off, hidden from screen readers). `/me` gains `firm.code` (the card code; amends 87.4 for the open firm only, the firm list still has none). Why: B9 says the watermark is the real control where the block fails. Undo: drop the overlay.
223. **EAS build profiles (B10).** `eas.json`: `development` (internal, Android debug APK, iOS simulator, `APP_ENV=development`), `preview` (internal, channel `staging`, `APP_ENV=staging`) and `production` (store, channel `production`, `APP_ENV=production`); `appVersionSource: local`. The API address per profile comes from `API_BASE_URL` (required for preview and production). Why: the roadmap's three profiles and two channels. Undo: the file.
224. **OTA updates signed by a key path from the environment.** `app.config.ts` reads `OTA_CERTIFICATE_PATH` (default the committed dev certificate) and `EAS_PROJECT_ID` (sets `extra.eas.projectId` and `updates.url`; absent = updates off). A production build is refused without a project id or with the dev certificate (`CN=myGroNext dev OTA`). `scripts/ota-publish.mjs <staging|production>` runs `eas update --channel <c> --private-key-path "$OTA_PRIVATE_KEY_PATH"` only when that path is set, outside the repository, a regular file and not readable by group or others; production starts with `--rollout-percentage 10` (`OTA_ROLLOUT` to change). No key is in git (`.gitignore` already blocks `certs/*.key` and `*private*`). Why: B10; signing key loss is the roadmap risk, so the key stays off the repo and off EAS. Undo: nil.
225. **`min_app_version` enforced by the API.** The app sends `X-App-Version: <x.y.z>` on every request. The API has `MIN_APP_VERSION` (x.y.z, default `0.1.0`): a request whose `X-App-Version` is lower, or that carries a bearer without the header, gets 426 `app_upgrade_required`, before any route (health and ready exempt). The web sends no header and is never affected. `0.0.0` turns the whole check off (also the bearer-without-header rule). Why: a native fix must be able to retire old builds. Undo: set `MIN_APP_VERSION=0.0.0`.
226. **The upgrade screen.** Any 426 `app_upgrade_required` replaces the app with one screen: "Update myGroNext", "This version of the app is no longer supported. Update it to keep using myGroNext.", an "Open Play Store" button on Android (`market://details?id=in.gronext.my`), an "Open App Store" button on iOS only when the build has `IOS_APP_STORE_ID`, and Call GroNext. Nothing else is reachable; signing out is not needed (the session is kept for after the update). Why: the store link is the only useful action. Undo: nil.
227. **Screens stay protected after an OTA.** `runtimeVersion` stays `appVersion`, so an OTA never reaches a build whose native modules differ (screen capture and sharing are native). Why: an OTA cannot add a native module. Undo: nil.
228. **Staged rollout.** Staging first (preview builds), then production at 10 %, raised by `eas update:edit` after a day without reports; rollback with `eas update:republish` of the previous group. Written in `docs/deploy/app-release.md`. Why: the roadmap's staged rollout. Undo: nil.
229. **Expo push is deferred.** A push token needs `eas init` (project id) and FCM/APNs credentials from the store accounts, none of which exist; the read-only pilot sends nothing new to partners (Ruling 190); and a permission prompt or a stored push token with nothing behind it would be a placeholder and personal data kept for no use. The in-app centre (195) stays the channel. Why: cannot be built and tested end to end, and must not ship half on. Undo: a push plan after the store accounts (client registration, `dealer.push_token`, a worker sender behind `NOTIFY_PUSH=off|fake|expo` refused while `PILOT_READ_ONLY`).
230. **Review demo firm seed.** `apps/sync-worker/scripts/review-demo-seed.ts` creates one synthetic firm ("Demo Partner", card code `C-REVIEW-0001`, a reserved prefix), one Owner, and synthetic account rows from the dev fixture builder through the normal account sync of that one firm (so the reconciliation gate applies); nothing real. It refuses unless `NODE_ENV` is development or test, or `REVIEW_DEMO_ALLOW_PRODUCTION=yes` is set explicitly, and it refuses any card code outside `C-REVIEW-nnnn`. In development the Owner's number is from the dev test series (98765xxxxx); outside development `--mobile` must name a number GroNext holds (a `+919100…` number was rejected as "synthetic": 9100 is a live Indian series). Why: Apple review needs a login with content; synthetic data only. Undo: delete the script.
231. **The reviewer's sign-in path is the owner's step.** A reviewer cannot receive the WhatsApp code; a fixed code for the demo number touches the login code path (CODEOWNERS human review) and would be a standing exception on production. Carried to the store-submission step with the owner: either a review stack (its own database with only the demo firm, `OTP_SENDER=fake` read by GroNext staff during review) or a reviewed fixed-code exception for `C-REVIEW-` only. Why: no new way into production is built without the human security review. Undo: nil.
232. **Android compile check (done 22-11-2026).** `expo prebuild --platform android` on the host, then `./gradlew :app:assembleDebug` in the `reactnativecommunity/react-native-android:v22.0` container (JDK 17, SDK 37, x86_64 only) built `app-debug.apk` (package `in.gronext.my`, version 0.1.0, target SDK 36) with every native module of this plan (expo-screen-capture, expo-sharing). `aapt2 dump permissions`: INTERNET, network state, VIBRATE, DETECT_SCREEN_CAPTURE, and from expo-secure-store USE_BIOMETRIC / USE_FINGERPRINT; no storage or media permission (220 holds); SYSTEM_ALERT_WINDOW is the debug build's dev menu. No emulator was run (this PC has KVM, but no emulator, system image or adb set up; installing one was left out of a local compile check), so behaviour (FLAG_SECURE, the share sheet, Back) rests on the tests, the Expo web captures and the owner's real-device checks. Carried: block USE_BIOMETRIC / USE_FINGERPRINT in the release config if the store review asks (the app uses no biometrics). Why: prove the native set compiles. Undo: nil.

### Review of plan 11 (22-11-2026)

233. **Account is a protected screen (amends 220).** Account shows this financial year's purchases, credit notes and payments, the recent receipts and the cheques in hand, so it gets the screenshot block, the report (`account` joins the fixed screen list of 221) and the watermark, as the other account screens do. Report a problem (under Account) and Notifications stay unprotected: a report is the partner's own words, and a notice never carries an amount (Ruling 188). The block now follows only whether the open screen is protected, so it is not lifted for a moment between two protected screens. Why: 220's own rule is "every screen with prices, ledger or documents"; Account was listed as off by mistake. Undo: drop `account` from the list.
234. **The review demo seed also checks the database (adds to 230).** Without `REVIEW_DEMO_ALLOW_PRODUCTION=yes`, the seed refuses, before its first write, a database that holds any firm whose card code is not `C-DEV-nnnn` or `C-REVIEW-nnnn`. Why: `NODE_ENV=development` says nothing about where `DATABASE_URL_SYNC` points; a restored live backup or a wrong URL would otherwise get a demo firm and an Owner on a 98765 number, which outside development somebody may hold. Undo: drop the check.
235. **No biometric permission on Android (closes the item carried in 232).** `USE_BIOMETRIC` and `USE_FINGERPRINT`, declared by expo-secure-store for a feature the app does not use, are blocked in `app.config.ts`; a test fails if any code starts to ask for biometrics while they are blocked. The store build then asks for INTERNET, network state, VIBRATE and `DETECT_SCREEN_CAPTURE` only. Not re-compiled in this review: the next Android build must repeat the `aapt2 dump permissions` check of 232. Why: minimal permissions before the first store review, not after it asks. Undo: remove the two lines.
236. **The production build rules follow `APP_ENV` too (adds to 224).** A build whose environment has `APP_ENV=production` is held to the production rules (EAS project id, an OTA certificate that is not the dev one, the real help number and privacy texts) whatever its profile is called. Why: the rules keyed on the profile name `production` only, so a profile extending it under another name would have shipped with the dev certificate. Undo: key on the name again.
237. **The rehearsal smoke test sends `X-App-Version` (adds to 225).** `infra/rehearsal/smoke.mjs` signs in "as the app does" with a bearer; without the header every call after sign-in was answered 426 under the default `MIN_APP_VERSION`. It now sends the version in `apps/mobile/app.config.ts` (or `SMOKE_APP_VERSION`), so a rehearsal also fails when the app about to ship is below the stack's minimum. Not run in this review (the rehearsal needs a live backup). Undo: nil.
238. **Left as built after review.** (a) A PDF opened in the phone's viewer or handed to the share sheet is outside the app, so the block and the watermark do not cover it: the partner is entitled to the file, and the PDF routes keep their own rate cap and audit. (b) "PDF not available yet" stays (Rulings 75, 169): it is true while the S3 source is not built, and will show on every document row in the pilot (owner checklist A4). (c) The version check trusts the header: a changed client can claim any version; it retires honest old builds, not attackers (device attestation is plan 2b). (d) The watermark stays at 4.5 %: it must not get in the way of reading; whether it survives a photo of the screen is the owner's real-phone check. (e) On iOS the upgrade screen has no store button until the build is given `IOS_APP_STORE_ID`; not enforced, because the first TestFlight build may precede the id. (f) `ota-publish.ts` runs `npx eas-cli` unpinned: pin the version when the company Expo account exists. Why: each is either the design or cannot be closed locally. Undo: nil.

## Plan 13 (ordering; owner change 22-11-2026)

239. **Ordering is in the pilot (owner, 22-11-2026; amends 58, 68, 101, 111, 126, 127 and 137 as far as ordering goes).** Partners may put catalogue products in a cart and send an order request. Payments, Pay now, WhatsApp ordering, schemes, stock, availability and the credit limit stay out. No passkeys and no second-device or trusted-device approval: the login stays the WhatsApp code, and a large order asks for a fresh code (250), the Amazon pattern the owner named (decided by Fable on the owner's behalf). Why: the owner's change of scope. Undo: `ORDERING_ENABLED=false`.
240. **The spray breaker counts numbers and networks (security M8; migration 027).** Ported alone from the parked passkeys branch (its commit c57d5a8): `otp.challenge` and `otp.fail_log` gain `net_key`, and new-device login pauses only when more than 10 distinct numbers failed from at least 3 networks in 10 minutes, so one office behind one IP can no longer pause every new login. `request_otp` and `verify_otp` are otherwise unchanged (checked by diff against 015/016); the rest of the passkeys branch stays parked and is not used. Why: the fix is independent, reviewed, and closes a real denial of service. Undo: a migration restoring 015/016.
241. **Who may order: Owner and Purchaser.** Two permissions, `orders.place` and `orders.view`, held by Owner (all permissions) and Purchaser; Accounts and Viewer neither see nor reach the cart or orders (security design 5: "Catalogue, price, orders: Owner, Purchaser"). Why: the people who already see prices. `/me` says `features.ordering` only when the flag is on and the role may order. Undo: change the map.
242. **A server-side cart per person per firm.** `dealer.cart` / `dealer.cart_line` (forced RLS), lines by catalogue item code, a `version` that rises on every change. The client holds no prices. Why: one truth across web and app; the review hash can pin a version. Undo: nil.
243. **Caps: 40 lines, 50 units a line.** Static caps, never a stock figure; adding more raises the line to 50. Why: bound the payload and mistakes. Undo: change the constants and the DB checks.
244. **Prices are recomputed by the server on every read, GST-inclusive.** The price is the catalogue NLC (incl. GST) as the price block shows it. NLC 0 is "Price on request" and cannot be added (`price_on_request`); a catalogue older than 24 hours holds every price (decision 110): lines may still be added, but review and submit answer 422 `cart_not_ready`; a product no longer listed must be removed. Why: the partner never sends a price; Sales Connect approves the real one. Undo: nil.
245. **A price change is shown, not hidden.** The price when added is kept; when today's differs the line says what it was. Why: no surprise at review. Undo: nil.
246. **Bundles go as bundles.** A product with a live bundle is sent as that bundle (main item at its price plus the add-ons), resolved live at review; the payload hash covers the bundle. Why: Sales Connect's basket already has bundle lines. Undo: nil.
247. **Ship-to only from SAP; delivery only.** The firm's ship-to addresses come from SAP (CRD1, AdresType 'S') through the account sync into `dealer.ship_to`, default = OCRD.ShipToDef; the partner picks one, never types one. A row keeps its id while SAP keeps the address name (so a review stays valid across syncs); at most 4 lines of 100 characters and one default. Counter pickup is not offered in v1 (`fulfilment` is the literal `delivery`, so a later version can add it). Why: no free-text address reaches SAP. Undo: nil.
248. **Review pins a hash; submit is idempotent.** Review returns a sha256 over the cart id and version, the lines with prices and bundles, the ship-to, remarks and reference; submit recomputes and answers 409 `cart_changed` on any difference. (firm, person, hash) is unique, so a replayed submit answers the same order. The cart is deleted when its order is stored. Why: what the partner saw is exactly what is sent. Undo: nil.
249. **Remarks and reference.** Remarks are plain text, cleaned as a report's text, at most 300 characters; the partner's own reference (PO number) is optional, 30 characters of letters, digits, space and `/ . _ -`. Why: plain text only crosses to Sales Connect. Undo: nil.
250. **A fresh WhatsApp code above a value.** _Undone by Ruling 372 (owner 23-11-2026): no code to place an order._ When the order, or the person's orders of the IST day with it, exceed `ORDER_CONFIRM_ABOVE_INR` (default ₹1,00,000), submit needs a 6-digit code sent to the person's own number with the login template; 5 minutes, 3 tries, at most 5 a person a day, 60 seconds apart; bound to person, device, firm and the payload hash (so it confirms only that order); HMAC only in the DB (`auth.order_confirm`, functions only, as Ruling 64). The code is used up when verified, so a refusal after it (a limit) needs a new code; only the hash of the person's latest review (30 minutes) can get a code. The session is not rotated. Why: a stolen session alone cannot send a large order. Undo: raise the threshold.
251. **No payment terms or CD from the partner.** The request carries none; the salesperson completes the terms in Sales Connect. Why: terms are GroNext's decision. Undo: nil.
252. **Value and count limits.** At most `ORDER_MAX_VALUE_INR` (₹10,00,000) an order, `ORDER_DAY_MAX_VALUE_INR` (₹20,00,000) a firm per IST day (orders not declined or cancelled), and 20 orders a person per day; checked under a firm lock at submit. Why: bound a mistake or a stolen session. Undo: change the settings.
253. **Every portal order goes through the Sales Order Approval.** Sales Connect files it as a Sales Order Approval with `order_source` "Customer Portal", channel "myGroNext", the placing partner person, and the owning salesperson by its own `resolve_sales_person` per category (full credit to the territory+category owner, B12/B13); it then takes the normal per-category and credit approval. Nothing is auto-punched. Why: the owner's rule; the portal never writes to SAP. Undo: nil.
254. **States and words.** Received, Approved, On hold, Billed in part, Billed, Cancelled, Declined by GroNext, Not received by GroNext; Dispatched and Delivered only while deliveries are on. A line reads "Changed at approval" or "Declined by GroNext"; no reason and no stock word ever reaches the partner. Why: Ruling 58's "no stock" survives ordering. Undo: nil.
255. **The orders list is firm-wide.** Owner and Purchaser see all of the firm's orders (newest 50 of 180 days) with who placed each. Why: a purchaser and the owner act on the same orders. Undo: filter by person.
256. **Status comes back by a signed pull (SC-7).** The worker asks Sales Connect for the state of up to 100 open orders every 5 minutes; the answer is signed with the same event id, walked for stock keys and parsed strictly; unknown ids and a wrong firm raise an alert. Why: the same signed pattern as SC-6; no inbound port on the core. Undo: nil.
257. **Request cancel or change, until billed.** Allowed while billed in part; closed when billed, cancelled, declined or not received. At most 3 per order, sent only after Sales Connect took the order, through the same outbox to Sales Connect for the salesperson; a change needs text. Why: the partner asks; people decide. Undo: nil.
258. **Buy again.** From an order (and add-to-cart on Bought before). Per-invoice buy-again is deferred: invoice lines are not stored. Why: the data that exists. Undo: nil.
259. **Order notices in the in-app list only.** New kind `order`, one per state (`order:<id>:<state>`), permission `orders.view`, never a message alert in v1 (no template). Why: no new WhatsApp template before the switch-on. Undo: nil.
260. **`ORDERING_ENABLED` (default false), independent of `PILOT_READ_ONLY`.** While off every ordering route is 404 and nothing shows; it may be on while `PILOT_READ_ONLY` is on, which still holds back messages, deliveries and payments. `/me` carries `features.ordering`. Why: the owner wants ordering in the pilot without the other switch-ons. Undo: false.
261. **The order channel has its own keys (one key, one job; Ruling 155).** Worker `ORDER_PUSH=off|fake|http` (fake in development and test only), `ORDER_PUSH_URL`, `ORDER_STATUS_URL`, `ORDER_KEYS`, refused if any key repeats another list's. A refused push shows "Not received by GroNext". In production the worker allows `off` or `http`; it cannot see the API's flag, so the go-live checklist switches the core on first. Every SC-7 answer must carry the request's event id or it counts as not delivered. Why: a leaked issue key must not place orders. Undo: nil.
262. **The contract is "SC-7 order intake"** (`docs/order-request-contract.md`, v1, with a golden HMAC vector a test checks). SC-6 is the team and issues contract. Why: Sales Connect builds from it alone. Undo: nil.
263. **Screens.** Add to cart on product, offer, bundle and Bought before; cart; review and send (ship-to picker); code confirm; success; Orders; order detail. "Add to cart" and "Buy again" join the catalogue's allowed words only while ordering is on; "Buy now" and "Order now" stay banned (an order is a request). Why: Amazon patterns, GroNext's words. Undo: nil.
264. **Cart and order screens are protected in the app.** They join the screenshot block, report and watermark list. Why: they show prices. Undo: drop them from the list.
265. **Audit.** cart.add, cart.update, cart.remove, cart.buy_again, order.review, order.confirm_code, order.submit, order.submit_refused, order.confirm_wrong, order.change_request; ids only. Why: every action is traceable. Undo: nil.
266. **Access matrix.** A test pins every route's access per role as it was before this plan and adds only the new routes. Why: prove no existing access changed. Undo: nil.
267. **Retention.** Carts and ship-to addresses are purged with the firm's account data on deactivation; orders are kept like reports (they are Sales Connect's records too) and deleted 3 years after they were placed. Why: the partner's own history, bounded. Undo: change the period.
268. **Deferred.** Counter pickup, per-invoice buy again, order messages on WhatsApp, payment, partner-chosen terms, items outside the catalogue, and the Sales Connect side (SC-7), which Sales Connect builds from the contract. Why: out of the owner's scope for the pilot. Undo: nil.
269. **Alerts of the order channel** (each at most daily, `audit.alert`): `order_push_refused`, `order_push_failing`, `order_status_refused`, `order_status_stock_refused`, `order_status_wrong_firm`, `order_status_unknown`, `order_status_stale` (an open order not checked for 2 hours). Why: a silent channel is a lost order. Undo: nil.
270. **Who wrote what in an order.** The API writes the order and its lines under RLS and nothing else of it; the worker writes the steps (the first, Received, only when Sales Connect acknowledges), outcomes, invoices and notices, never what the partner sent (column grants, migration 028). Dispatched and Delivered are derived from the linked IN documents while deliveries are on and are not stored as steps. Why: the partner's words and the GroNext answer cannot be mixed up. Undo: nil.
271. **One submit at a time; the code is checked last (review of plan 13; amends 248 and 250).** The whole submit is one transaction under the firm lock: it first answers the order already stored for that hash, then prices the cart, checks the limits and only then checks the WhatsApp code. Two posts of the same order at once (a double tap, a second tab, a retry) both answer the one order (201 and 200); before, the second could answer `confirm_expired` or `cart_empty` although the order was placed. A code is now used up only by the post that stores the order, so a limit or a changed cart no longer costs the partner a code. Why: an order must never look failed when it was sent. Undo: nil.
272. **A cart change and a submit lock the cart row first (review).** Every cart change takes the cart row before its lines, and the submit holds the cart row while it prices and stores the order. A change racing a submit is either in the order's hash (409 `cart_changed`) or finds the cart gone (404); before, the two could deadlock (500) or both succeed with the change lost. Why: what the partner saw is what is sent (248). Undo: nil.
273. **No order status is lost silently (review; adds to 269).** An approved price of 0.00 from Sales Connect is stored as no price (a declined line), and an entry the database refuses raises `order_status_not_applied` with the order ids; before, such an entry was rolled back with only a log line and the order stayed on its old state. Why: a silent channel is a lost order. Undo: nil.
274. **Only a signed refusal ends an order (review; amends 261).** A 400, 413 or 422 marks an order "Not received by GroNext" only when Sales Connect signed it for that request, as the contract asks of every answer; an unsigned one (a proxy, a framework error page, anyone on the network without the key) is tried again and alerted like any other failure. Why: nothing without the key may lose an order. Undo: nil.
275. **Contract SC-7 clarified, still v1 (review).** No field changed. The contract now says: a refusal is signed (274); the dedupe on `id` must hold in the database; text lengths are characters and text may hold line breaks; a cancel request's text is null or 1-300 characters; a status answer lists every line, invoice and change request each time, a declined line has no price (never 0.00), and the answer that reports a final state is the last one read. Why: Sales Connect builds from the contract alone. Undo: nil.
276. **Review on a wide screen is two columns (review; adds to 263).** The form and the code step on the left; on the right the cart before "Continue" and the server's review with "Send order request" after, kept in view under the band. The example for "Your reference" is a hint line, not a placeholder. Phones are unchanged in order. Why: the right half was empty and the total sat below the fold. Undo: drop the two-column rules.
277. **"Received" means the portal has the order (review; reads 254 and 270 together).** A new order shows "Received" at once, before Sales Connect acknowledges it (normally within 30 seconds); the notice "received by GroNext" and the stored first step are written only on the acknowledgement. While Sales Connect cannot be reached the partner keeps seeing "Received", operations get `order_push_failing` from the 6th try (about 2.5 hours), and after about a week the order reads "Not received by GroNext". No separate "Sending" state in v1. Why: one less state for the partner, and the delay is GroNext's to fix, not theirs. Undo: add a `sending` state shown while the push is pending (owner item below).
278. **An item with no IT, CE or SDA category cannot be ordered; the partner never sees why in stock words.** Sales Connect's order intake (SC-7) refuses a whole order with a signed 422 `item_no_category` when a line's item has no category there. The portal knows a category only from the catalogue feed: `groups[].category` (item group `custom_brand_category`), stored as `catalogue.item_group.category`; anything but IT, CE or SDA is stored `OTHER`. The feed carries no category on an item itself, nor on a bundle add-on (an add-on is a code and a name). So the rule is: an item is orderable only when its group's category is IT, CE or SDA, and, when it has a bundle in its dates, every add-on is a catalogue item with such a category. An add-on missing from the catalogue has no known category and counts as none (the safest choice: one bad line would lose the whole order). Effects: the catalogue (cards and product page) carries `orderable` (false for these) and web and app show no Add to cart for it, with no extra wording (like price on request); `POST /v1/cart/lines` answers 422 `not_orderable`; a line that became uncategorised after it was added has the problem `not_orderable`, and review and submit answer 422 `not_orderable` (before `cart_not_ready`); buy again skips it. The worker already treats any signed 422 as final: the order is `refused` and the partner reads "Not received by GroNext" (state `not_sent`) with the fixed note to call; the code `item_no_category` is never shown and no stock wording exists (tested). Why: the partner gets the refusal at the cart, not days later as a lost order. Undo: show Add to cart again for `OTHER` once Sales Connect takes such items. Owner / Sales Connect: bundle add-ons from unlisted groups are not in the catalogue and so block their bundle; if that hides real bundles, SC-2 should send the add-ons' category (a contract change). **Amended by Rulings 279 and 280:** the add-on category now comes from the feed, and such products are not shown at all rather than shown without Add to cart.

279. **A bundle add-on's category comes from the offers feed (amends 278).** Ruling 278 judged an add-on by its catalogue group, so a bundle whose add-on came from an item group the catalogue does not list was blocked although Sales Connect would take it. SC-2's offers feed now sends `category` on each add-on (`IT`, `CE`, `SDA` or `OTHER`), worked out by Sales Connect exactly as SC-7's `item_no_category` check works out an order line, add-ons included (`basket.category.item_categories`: the item group's own category, else the brand's). Contract: an optional field in v1 (`FeedBundleAddOn.category`, `docs/offers-contract.md`); the version stays 1. The worker stores it in `catalogue.bundle_add_on.category` (migration 029; null when the feed did not send it). An add-on counts as IT, CE or SDA by the feed's value; only when that is null (an older feed) is it judged as in 278 (it must be a catalogue product of such a group). The feed's value wins over the catalogue's both ways: Sales Connect is the one that refuses the order. Deploy order: the portal first (its feed objects are strict, so an older portal would reject a feed with the new field and keep the old offers, with an `offers_feed_rejected` alert), then Sales Connect. How the result is used is Ruling 280.

280. **Not shown at all, instead of shown but not orderable (owner 22-11; amends 278, 279 and B2 / decision 104).** The owner: "If product is enabled like item and category etc is enabled then show else not show." So a product appears on any partner surface (catalogue, search, category tiles, product page, offers, new launches, bought before, notices, buy again) only when the item is Enabled, its item group is listed, its brand is listed **and its group's category is IT, CE or SDA**. The catalogue sync enforces it where it already enforced B2: an item of any other group is not stored at all (one stored before is deleted like an item gone from the feed, its photos and price views with it, and its group when empty; migration 029 does the same once for rows already stored), so a hidden product is exactly a product that never existed: no card, no count, no search hit, no tile, the product page and its photos answer 404, offers and notices do not cover it. A bundle is shown only when its main item is a shown product and every add-on is IT, CE or SDA (Ruling 279's category; for an older feed, the add-on is itself a shown product); any other bundle is treated as if it did not exist (`liveBundleSql`), and its main item shows and is ordered on its own. A cart line whose product stops being shown is the existing `not_listed` line, now reading "No longer offered by GroNext" (never a stock or availability word: "available" is a banned order word), and review and submit refuse while it is in the cart (`cart_not_ready`). Ruling 278's visible "no Add to cart" state is removed, as nothing else used it: the `orderable` card field, the `not_orderable` cart problem and error code, and their web and app branches. Kept from 278: a signed 422 `item_no_category` from Sales Connect is final and reads "Not received by GroNext". Known limit: the portal judges an item by its group's category as the catalogue feed sends it (the group's own, else the one category all its sent items' brands share); Sales Connect judges per item (group's own, else the item's brand's), so a group without its own category whose items span two brand categories is hidden although each item has a category in Sales Connect. Sending a per-item category would be a catalogue contract change (not made). **Closed by Ruling 281.** Sales Connect has no "not orderable" wording. Undo: store OTHER items again (the visible-but-not-orderable state would have to come back too).

281. **Each item's own category from the catalogue feed (amends 280; closes its known limit).** SC-2's catalogue feed now sends an optional `category` on every item (`IT`, `CE`, `SDA` or `OTHER`), from `basket.category.item_categories`: the item group's own category, else the item's brand's, exactly what SC-7's `item_no_category` check uses. The version stays 1 (`CatalogueFeedItem.category`, `docs/catalogue-contract.md`). The sync judges an item by that value when present, else by its group's (an older feed), stores only IT, CE or SDA items (Ruling 280) and keeps the value in `catalogue.item.category` (migration 030, backfilled from the group for rows already stored). Everything that read the group's category for an item now reads `COALESCE(item, group)`: the product page, the category filter, the category tiles (a group whose items span categories shows under each, with its count there), the cart line's category (and so the order push), new-launch notices and a bundle add-on that is a catalogue product. A group is still stored with its own category (it may be `OTHER` when its items span brands); it is shown only through its items. Deploy order: the portal first (strict feed objects), then Sales Connect.

282. **The production PDF store is Inkwell's bucket (amends 169 and 238b).** GroNext's invoice and credit note PDFs already exist: Inkwell (`gronext/inkwell`, PowerShell on the SAP app server) renders every A/R invoice and credit note hourly with SAP's own Crystal layouts (copied for e-mail without the serial-number line), B2B after its IRN, and PUTs them to the private AWS S3 bucket `gronext-sap-documents` (ap-south-1, versioned, SSE-S3) with a put-only key, plus `manifest/<FY>/documents.csv`: exactly the layout `parseManifest` reads. The sync worker reads that bucket with its own read-only key (`S3PdfSource`). No store runs on the portal's VMs: MinIO stands in for S3 in development, tests and the rehearsal only, never in production compose (tests fail if it appears). Inkwell stays the only uploader; nothing new is built on Windows. Contract: `docs/pdf-store-contract.md`. Why: the PDFs, the bucket and the uploader exist and are live; a second store would be a second copy to secure. Undo: `PDF_SOURCE=off`.
283. **`PDF_SOURCE` = `off` (default) or `s3`.** `s3` requires `PDF_S3_BUCKET`, `PDF_S3_REGION`, `PDF_S3_ACCESS_KEY_ID` and `PDF_S3_SECRET_ACCESS_KEY`; `PDF_S3_ENDPOINT`, `PDF_S3_PATH_STYLE` and `PDF_S3_CA_FILE` are for an S3-compatible store (MinIO, on-prem). Any `PDF_S3_*` while `PDF_SOURCE` is not `s3` is refused, and so is `s3` together with `PDF_SOURCE_DIR`. Production compose requires the value explicitly (`${PDF_SOURCE:?}`); `core.env.example` ships `s3` with the documented bucket and OWNER keys. Why: a missing key must stop the worker, not silently publish nothing. Undo: nil.
284. **The endpoint cannot be turned against the network (SSRF).** Bucket: a lower-case DNS label without dots (virtual-hosted TLS works). Region: AWS shape. `PDF_S3_ENDPOINT`: an origin only (no user, password, path, query or fragment); outside development and test https only and never a loopback, link-local (169.254.169.254, `fd00:ec2::254`), unspecified or multicast address nor an `.invalid` / `example` host. `PDF_S3_CA_FILE` must be readable and only goes with an endpoint. The secret passes the shipped-password check in production. Why: the endpoint and the CA decide where the worker's credentials are sent. Undo: nil.
285. **The client.** AWS SDK v3 (`@aws-sdk/client-s3` 3.1163.0, exact). Static credentials from the settings only: the SDK's default chain (instance metadata, profile files) is never asked. Region redirects are off and the Node handler follows no HTTP redirect. Every request, on every attempt, is pinned to the one host, protocol and port worked out from the settings (`<bucket>.s3.<region>.amazonaws.com:443` on AWS); a middleware refuses anything else before the wire (`PdfSourceRefused`), so an `AWS_ENDPOINT_URL*` in the environment or an SDK rewrite cannot send the key elsewhere. TLS 1.2 or later with the optional private CA. Connect 5 s, socket idle 20 s, 30 s per call; 3 attempts (standard retry: 5xx, throttling, network); checksums only when required. Why: the source must fail closed and never hang a sync run. Undo: nil.
286. **Bounded reads; 404 vs 403.** `manifest(fy)` GETs `manifest/<FY>/documents.csv`, refused over 10 MB by Content-Length before the body is read and by a byte cap while streaming (Ruling 96c); it is reused for 60 s and then revalidated by ETag, so one sync run of many firms costs about one GET per year. `size(key)` is a HEAD. `get(key)` is refused over 5 MB by Content-Length and by a streaming cap (`ObjectTooLarge`, a mismatch like an oversized `size`, never read in full). A 404 is "not there" (quiet, retried); a 403 or any other answer is an error. A key must be `[A-Za-z0-9._-]` segments joined by `/`, no `.` or `..`, at most 512 characters; anything else is `InvalidObjectKey` (a mismatch, as for the filesystem source). Why: Ruling 96 for a network source; a wrong key must look wrong, not like "not uploaded yet". Undo: nil.
287. **The portal's own key.** IAM user `mygronext-reader`: `s3:GetObject` on `invoices/*`, `credit-notes/*` and `manifest/*`, and `s3:ListBucket` on the bucket only so that a missing object answers 404 rather than 403. Never Put or Delete. Not Inkwell's key (put only) nor Sales Connect's (its own reader). Why: one key, one job (Ruling 155); the portal can neither change a PDF nor read anything else in the bucket. Undo: nil.
288. **`pdf_source_failing`.** A manifest that cannot be read (key, network, bucket, TLS) raises a severity-2 `pdf_source_failing` alert, at most once a day, with the error class only; that firm's PDFs wait for the next run. Why: without it a broken source would leave every document "PDF not available yet" with only a log line. Undo: drop the alert.
289. **Published once stays (Ruling 75). Replaced by Ruling 293.** A copy Inkwell renders again later (an IRN added after the 3-day grace period, an edit in SAP) is not picked up by the portal in the pilot; the first published copy stays. Why: the pilot keeps the rule that was reviewed, and the case is rare (Inkwell waits for the IRN). Undo / follow-up: store the manifest's `uploaded_at` with the PDF and re-check a newer upload by the same rules.
290. **Every publish rule is kept.** Unchanged and tested through the S3 source: manifest `card_code` = the firm, status `uploaded` with a key, the manifest number = the document's, at most 5 MB, `%PDF-`, the firm has a GSTIN, and pdfjs text with the number as a whole token within 40 characters after a document label and the GSTIN as a whole token. No bypass flag. Why: Ruling 75. Undo: nil.
291. **Owner checks.** `node dist/cli/pdf-source.js check` (inside the running worker) reads the current year's manifest and HEADs one uploaded PDF, printing counts only; `node dist/cli/pdf-source.js match <file.pdf> <number> <gstin> [--show-text]` says which part of the in-file check passes for one file. The owner runs `match` on one real invoice and one real credit note on the build PC before the pilot (the carried "real Crystal PDF" check, Ruling 96); no real file or value goes into git. Why: whether the Crystal layouts print extractable text with the label is only knowable on a real file. Undo: nil.
292. **MinIO stand-in and the rehearsal.** MinIO's own images left Docker Hub and quay (checked 22-11-2026), so Chainguard's builds (`cgr.dev/chainguard/minio`, `minio-client`) are used, pinned by digest, in `infra/dev/compose.yml` (profile `pdf-store`) and `infra/rehearsal/pdf-store.yml`, with `infra/pdf-store/minio-init.sh` making the bucket, a put-only writer and a get+list reader as in AWS. The dev fixtures now use Inkwell's keys (`invoices/<FY>/<DocNum>-<DocEntry>.pdf`). `scripts/pdf-upload.ts` is the writer side in Node (refuses any AWS endpoint). Rehearsal phase A: MinIO over TLS with the rehearsal CA, the writer cannot read and the reader cannot write or delete, and the production-mode worker image reads the store (`pdf-source check`); four more unsafe settings are refused by the image. Phase B: the synthetic PDFs are uploaded with the writer key, published through `S3PdfSource` with the reader key, and `smoke.mjs` must open a document PDF through nginx and the API. Why: the brief's end-to-end proof without touching AWS. Undo: nil.
293. **A newer upload replaces the published PDF after the same checks (replaces 289).** Review of plan 14 found the case is not rare: Inkwell renders a document again under the same key whenever SAP shows a change (`UpdateDate` + `UpdateTS`): an IRN added after the 3-day grace period (`grace_expired`, then the IRN) and edits after posting (637 invoices so far, Inkwell `docs/hourly-upload.md`). With "published once" a B2B invoice published without its IRN stayed that way for good. Now the manifest's `uploaded_at` is stored with the copy (`dealer.document_pdf.source_uploaded_at`, migration 031). On every run, for each published document whose manifest row is still this firm's, `uploaded` and has a key: if `uploaded_at` or the key differs from the stored one, the file is read and replaces the copy only if the manifest number is the document's and every in-file check of Ruling 290 passes (5 MB, `%PDF-`, the number next to its label, the GSTIN). A file that fails leaves the published copy in place and raises `pdf_mismatch`; one that cannot be read is retried. The same bytes (uploaded again unchanged, or a copy from before 031) only update the stored value. Each replacement is an `audit.event` `document.pdf_replaced` (firm id, document id, old and new SHA-256; no number, name or amount); the older file stays in S3 (bucket versioning). At most 25 newer uploads are read per firm and run, the newest documents first; the rest follow next run. A row that is no longer `uploaded` (a failed re-upload, a cancellation) changes nothing. Why: the partner must get the valid tax invoice (with its IRN), and the same rules guard a replacement as a first copy, so nothing new can be published through it. Undo: skip the second loop in `publishFirmPdfs` (the column stays).
294. **A PDF store that is down is asked once, and the idle limit is real (amends 285).** (a) With the store unreachable (FortiGate rule, DNS, AWS), every firm's publish waited out its own 3 attempts, 15 to 30 s each, inside the account sync run: hundreds of firms would hold the run for over an hour. `S3PdfSource` now holds the source for 5 minutes after a failed manifest read (any reason) or an unreachable store during a PDF read (no answer, 429, 5xx): the same failure is handed back without a request, so `pdf_source_failing` still names the first cause. A single refused or missing PDF does not hold it. After fixing the key or the firewall, wait 5 minutes or restart the worker; `pdf-source.js check` is its own process and asks at once. (b) The 20 s idle limit was set as the handler's `requestTimeout`, which in this SDK version only logs a console warning; a stalled response was ended only by the 30 s call limit. It is now `socketTimeout`, which ends the request, also while the body streams (tested). Why: Ruling 285's "never hang a sync run". Undo: `failureHoldMs: 0`.
295. **The resolved address is checked at connect (amends 284).** Ruling 284 looked at the endpoint as written, so a host name that answers with 127.0.0.1, 169.254.169.254 or another forbidden address passed (DNS rebinding, a poisoned or mistaken record), and so did `localhost.` with a trailing dot. Outside development and test the client's sockets resolve through a guard: every address of the DNS answer is checked and the socket dials that same answer (no second lookup). Refused: loopback, link-local (the metadata addresses), unspecified, multicast and IPv4-mapped IPv6; for AWS itself (no `PDF_S3_ENDPOINT`) also private and shared ranges (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7), since S3 is never there. An S3-compatible store on the LAN (an endpoint is set) may resolve to a private address. A refusal is `PdfSourceRefused` and holds the source (Ruling 294). TLS already stopped such a host from being believed; this stops the connection itself. Why: defence in depth for the one outbound path that carries a signing key. Undo: nil.
296. **`s3:ListBucket` stays bucket-wide, and the check proves it (confirms 287).** Review asked whether ListBucket is needed and whether it can be limited by prefix. The code never lists (it reads the manifest and the keys it names; there is no paging to get wrong). ListBucket is needed for one thing: S3 answers a missing object with 404 only for a caller that holds it, and 403 otherwise, which the portal treats as a broken key. A `s3:prefix` condition does not help: a GET or HEAD carries no prefix, so the conditional grant does not apply and the answer is 403 again. The bucket holds only `invoices/`, `credit-notes/` and `manifest/`, all of which the key may read anyway, so the listing shows nothing new. `pdf-source.js check` now asks for a PDF that cannot exist (`invoices/<FY>/not-there.pdf`) and fails, naming ListBucket, unless the answer is "not there". Also recorded: the manifest is about 170 bytes a row and FY 2026-27 held about 8,700 rows after seven months, so the 10 MB cap (Ruling 96) is roughly four years of headroom per file; `ManifestTooLarge` would show as `pdf_source_failing`. Why: least privilege that still tells "not uploaded yet" from "wrong key". Undo: nil.

## Pilot walkthrough fixes (22-11-2026, decided on the owner's behalf)

The local pilot walkthrough (`partner-portal/design/2026-11-22-pilot-walkthrough/WALKTHROUGH.md`, outside git) found these; screenshots in `partner-portal/design/2026-11-22-pilot-fixes/`.

297. **The code step says why it asks (amends 250's copy).** The review now carries `confirmReason` (`order_value`: this order alone is above the threshold; `day_total`: this order takes the person's orders of the IST day above it; null when no code is needed) and `confirmAbove` (the configured threshold). The web and the app say "This order is above ₹1,00,000, so we send a fresh code…" or "With this order, your orders today pass ₹1,00,000, so we send a fresh code…" (`confirmReasonText`, shared). The rule itself (250) is unchanged. The review shape is strict, so an older client would refuse the two new keys; no app build has been released, so nothing in the field breaks. Why: a ₹12,900 order was told "for an order of this value". Undo: drop the two keys and the helper.
298. **A Viewer sees the firm's account amounts; no change.** Security design §5 gives every role, Viewer included, the credit summary and deliveries ("Credit summary, deliveries: Yes" for all four), and the permission map has held `credit.view` for Viewer since plan 3; Outstanding has been in the Viewer's tabs since then, and Home's "Your account" card and Open bills show the same figures. What a Viewer does not get is unchanged: no prices (102), no cart or orders (241), no ledger (§5: "Ledger and ledger PDF: No") and no PDFs (80, R12). Why: a Viewer is someone the Owner has asked GroNext to let see the firm's own position (a partner or a family member who follows up payments); the figures are the firm's own dues, not GroNext's prices or terms. Undo: take `credit.view` out of the viewer's list in `packages/shared/src/roles.ts` (the API, web and app all follow the map; Home, Outstanding and Open bills then disappear for a Viewer) and amend §5 with the owner.
299. **The product page links back to where it was opened from.** The web remembers the page shown before a product page (search results, a list, Home, Bought before, an offer, the cart, an order, notifications) and the crumb names it as the app does ("Results for “probook”", "Home", "Brand offer" …, `backLink` in `useCatalogue.ts`); a list of the product's own type keeps the type's name. Opened directly (a typed link, a reload, another product page) it shows the type crumb as before. A link, not `history.back()`, because the tabs replace history entries. The app already did this with its stack (`backLabel`). Why: "← Laptops" after a search was the wrong way back. Undo: the old crumb.
300. **Shop uses a computer's width with real modules (amends 106 on a computer).** Beside the category rail, the rail now lists the open category's brands with counts (each a list filtered by category and brand, from the same products read's facets), and the panel shows "Newest in <category>" as product cards under the item-group icons: as many as fill two rows (10 at 1280 px and up, 8 at 1024, 6 at 768, 4 on a phone, where the brand list is hidden because the rail is 96 px). Prices only for price roles, with the usual quiet line for the others; nothing shows when the read fails or is empty (no placeholder). One more catalogue read per category opened (the first page, already the list's), logged in `dealer.price_view` like any card. Why: walkthrough issue 12, the Amazon pattern (refinements rail plus results). Undo: remove `shop-brands` and `shop-newest`.
301. **The bundled login slides show drawn, brand-neutral products (amends the slide art of 58; applies 105 and 114(b)).** The five pictures carried real branded products with visible marks (a speaker maker's wordmark, the makers' badges on a water heater, an AC and a soundbar, a laptop maker's lid badge, and a game service's logo and game art on a laptop screen). Ruling 114(b) allows a brand's product photos inside the portal, but brand logos stay text names until a brand confirms (105, B4), and the slides are public, before sign-in, and not from any brand's feed. They are now drawn products on the same direction F hero (same headlines, tiles, pedestal, Inter 800): a water heater, a laptop, a speaker, a split AC, a laptop with an abstract screen, six product tiles and a soundbar with subwoofer, with no name, logo, badge or screen content. The same files ship in the web and the app (a test checks they are identical). The generator (HTML + Playwright) is kept outside git with the screenshots. The old pictures remain in git history and in `docs/design/login.html` and its fidelity screenshots (design records, not shipped); removing them from history is the owner's call. Server slides (68) are unchanged: whoever sets them must follow the same rule. Why: B4; photo rights. Undo: the previous WebP files from git.
302. **"Approved" can take up to 5 minutes to show; the pull stays at 5 minutes and the page says so.** Every open order's page (and the "Order request sent" page) says "Updates from GroNext can take up to 5 minutes to show here." (`ORDER_STATUS_DELAY_NOTE`), not on a billed, cancelled, declined or not-received order. The worker's interval and the copy share one constant (`ORDER_STATUS_PULL_MINUTES`). Not shortened: approvals are people (rep, category heads, credit) and take minutes to hours, so a faster pull saves at most 4 minutes while multiplying signed calls into Sales Connect's web workers (the ERP front end the back office uses all day); and a partner who hears "approved" on a call now knows the page follows. Why: walkthrough issue 14, honest over fast. Undo: change the constant (the copy follows).
303. **Per-category salespeople reach the team card through `territoryOwners`; no portal change.** The Sales Connect fix sends the salesperson of each category in `territoryOwners` (`IT`, `CE`, `SDA`) in the existing v1 shape. The portal already resolves per category in the order of Ruling 140 (owner, else `salesPerson`, else the desk; a named card only for a bought category), stores the three names (`dealer.team_contact.owner_*`, `has_map`), and merges CE and SDA on Home only when both are the same person; a new shared test pins the pilot case (one person for IT and another for CE and SDA: two cards; three different people: three cards). One condition for Sales Connect: a bought category left `null` in the map falls back to `salesPerson`, so it must name every bought category it knows, or the card shows the customer's single salesperson again. Why: walkthrough issue 1. Undo: nil.

## Plan 15 (push notifications: Android, iOS, web; owner 23-11-2026)

Recorded 23-11-2026 on branch `feat/push` (from `feat/pdf-source`, `237a96f`). Plan:
`plans/2026-11-23-plan15-push.md` (outside git). Migration **065** (`065_push.sql`; written as 032 on `feat/push`, renumbered when merged after 064). Contract:
`docs/push-contract.md`. The owner: "Make modules for push notifications for Apple, Android and
web. We will test this later, but make the modules." Decided by Fable on the owner's behalf. Each:
why; undo.

304. **Scope.** In: push as a third channel of the notification outbox for the Expo app (Android, iOS) and the web (browser Web Push); device subscriptions; the switch in the alert settings; the tap that opens the notice; fake senders; config, prod checks, compose. Out: any real send (no Apple, Firebase or Expo account exists), store builds, `eas init`, rich pushes (images, action buttons), badge counts, silent or data-only pushes, a push for login alerts or one-time codes, any new notice kind, any Sales Connect change. Why: finishable and provable locally; the owner tests delivery later. Undo: nil.
305. **Push has its own switches and may be on while `PILOT_READ_ONLY` is true (amends 229's sketch; 190 otherwise stands).** Ruling 229 expected the push sender to be refused in the pilot like WhatsApp. Since then the owner put ordering in the pilot (239, 260) and asked for push. A push goes only to a device on which the person themself switched it on, says nothing the in-app centre does not already say, and costs nothing per message. WhatsApp messages, the e-mail copy, deliveries and payments stay refused while `PILOT_READ_ONLY`. Why: the owner must be able to test push on the pilot stack without lifting the pilot guard for everything else. Undo: add the `PILOT_READ_ONLY` refusal beside the two settings (one check each in the worker and the API config).
306. **The app uses Expo Push Service, not APNs and FCM directly.** One HTTPS call covers both; the APNs key and the FCM service account live in the company EAS account (already needed for builds and OTA, Rulings 223-224), not on our servers; delivery receipts name a dead token (`DeviceNotRegistered`); direct sending would need an HTTP/2 APNs client with signed JWTs, an FCM OAuth client and two key files on the core VM. Cost: Expo sees the title, the body and two ids of every app push, which is why Ruling 318 keeps them to system values. Why: least code, least secret material, same result. Undo: a second `PushSender` for the same subscriptions (the app would then register device tokens instead of Expo tokens).
307. **Worker settings for the app.** `NOTIFY_PUSH=off|fake|expo` (default off; fake only in development and test). `expo` needs `EXPO_ACCESS_TOKEN` (the Expo project must have "enhanced security for push" on, so a leaked device token alone can send nothing); the token is refused when set with any other mode. Our own client (injected `fetch`, 10 s timeout, never follows a redirect, at most 100 messages a call), no Expo server SDK. Why: the house pattern of the Meta client (191, 206). Undo: the setting.
308. **Web Push with VAPID.** `WEB_PUSH=off|fake|vapid` (default off; fake only in development and test). `vapid` needs `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY` (base64url, in `core.env`, never in git) and `WEB_PUSH_SUBJECT`, an https address of the portal (no e-mail address is kept in config; Apple refuses odd subjects). The worker refuses to start when the private key does not make the public key, or when a key is set with another mode. Payloads are encrypted (aes128gcm) with the `web-push` library. `apps/sync-worker/scripts/vapid-keys.ts` prints a new pair. Changing the pair ends every browser subscription (each person switches on again). Why: the web standard; no third party besides the browser's own push service. Undo: the setting.
     Implementation note: the pair is printed by `node dist/cli/vapid-keys.js` (`apps/sync-worker/src/cli/vapid-keys.ts`; the build compiles `src` only, so the planned `scripts/` file would not reach `dist`). Node drops leading zero bytes of the private scalar (about one key in 256), so `vapidPair` pads it to 32 bytes. `web-push` is pinned at 3.6.7, the current 3.x (4.0.0 was 17 days old).
309. **A web endpoint must be a known browser push service.** https, default port, no user part, host exactly `fcm.googleapis.com`, `updates.push.services.mozilla.com` or `web.push.apple.com`, or ending `.notify.windows.com` or `.push.apple.com` (`fake.push.invalid` only while the mode is fake). Checked by the API at registration (422 `push_unsupported`, and a `push_unknown_host` alert with the host name only, at most once a day) and again by the worker before every send; the send never follows a redirect. Why: the worker on the core VM posts to an address a client supplied; without the list that is a request forgery into our network. Undo: add a host to the one constant.
310. **The service worker does push and nothing else.** `apps/web/public/sw.js`: shows the notice, opens it on a click. No `fetch` handler, no cache, no IndexedDB, no offline copy of any page or figure. It is registered only when the person switches push on in that browser, and unregistered when they switch it off or log out. Why: a cached ledger or price page would outlive the session (Ruling 43's rule for the web). Undo: nil.
     Implementation note: checked: the nginx CSP is `default-src 'self'` with no `worker-src`, so the same-origin `/sw.js` needs no CSP change. The web logic takes its provider through `setPushProvider` (tests) rather than a parameter of each function; `startPush(features)` is the one entry after `/me` and does nothing while `features.push` is false.
311. **One subscription per trusted device (migration 065).** `auth.push_subscription`: person, device (`auth.trusted_device`, unique, `ON DELETE CASCADE` through `(device_id, person_id)`), platform (`ios`, `android`, `web`), the sha256 of the token or endpoint (unique), and either the Expo token or the endpoint with its two keys. So at most 3 a person (Ruling on trusted devices), and a revoked or evicted device loses its subscription in the same statement. The API role may insert and delete and may read ids and the hash only: it can never read a token, an endpoint or a key back (column grants). The worker reads and deletes. No row policy: like every `auth` table it has no firm (a subscription is the person's, across their firms), the API filters by the session's person and device (Ruling 207a), and the column grants are the stronger bound. Tokens are not encrypted at rest: an Expo token needs our access token to be used, and an endpoint needs our VAPID private key. Why: the link to the device record is what makes removal automatic. Undo: nil.
     Implementation note: migration 065 bounds the endpoint (1000) and the FCM token (32-1024) with `length()` checks, because Postgres refuses a regex repetition over 255 (the planned `\S{1,992}` would fail at the first insert). The app column is `device_token` (Ruling 328), and there is no `core.push_ticket` (Ruling 330).
     Implementation note: the routes need `notifications.view` (as the contract says; every role has it) and PUT answers `PushStateResponse` (the contract) rather than 204. sync takes no row lock: portal_auth has no UPDATE on the table by design, so the unique keys settle a race. A fake app token starts with `fa4ef00d` (FAKE_APP_TOKEN_PREFIX, hex so it also fits an APNs token) instead of `ExponentPushToken[FAKE-` (Ruling 328). The once-a-day `push_unknown_host` is held by a Redis key, since portal_auth may not read audit.alert.
312. **When a subscription goes.** The switch turned off on that device; log out on that device; "Log out everywhere" (all of the person's); "Log out this device" and eviction of the fourth device (cascade); the push service says the token is dead (Expo `DeviceNotRegistered`, web 404 or 410); the device not used for 90 days (daily purge; the same 90 days after which the device needs a new code); the person deleted (cascade). A blocked person or an inactive firm or membership keeps the row and gets nothing (checked at send). Why: a push must stop when the device stops being the person's. Undo: per item.
313. **A token belongs to one person at a time.** Registering a token or endpoint that another row holds replaces that row. After every sign-in and app start the client tells the server what the device holds (`POST /v1/push/subscription/sync`, never a prompt, never a new subscription): a row for that token under another device is deleted, a changed token is replaced, and a device that holds none loses its row. On the web, a browser that still holds a push subscription while the server says this device has none unsubscribes it. Why: on a shared office PC or a handed-down phone, the next person must not see the previous person's notices on the lock screen. Undo: nil.
314. **The server says whether push is offered; the client shows nothing otherwise.** API `PUSH_APP=off|on` and `PUSH_WEB=off|on` (default off). The worker writes `core.push_channel` every minute (`app` and `web`: `off`, `fake` or `live`, and the VAPID public key). A channel is offered only when the API setting is on, the worker's row is under 5 minutes old and its mode is `live` (or `fake` outside production). `/me` gains `features.push` for the caller's own channel (bearer = app, cookie = web). While not offered every `/v1/push/*` route answers 404, the switch is not rendered, no service worker is registered and no permission is asked. Why: two VMs with two env files cannot see each other (the carried warning of plan 10); with the heartbeat a switch can never promise a push that no sender will send. Undo: read the two settings alone.
     Implementation note: the heartbeat is written at start and every minute even with both senders off (mode `off`), so the API reads a fresh "off" rather than a stale row. `/dev/push` shows the last 20 pushes of both fakes together.
     Implementation note: PUSH_APP and PUSH_WEB take `off|on` (default off). The API reads the heartbeat through the auth pool, cached 30 s; a failed read means not offered. /me `features.push` follows the caller's own channel: bearer = app, cookie = web.
315. **The permission prompt comes only from the switch.** The system prompt (Android 13+, iOS, the browser) is asked when the signed-in person turns the switch on, never on launch or sign-in. Refused: the switch stays off with one line saying notifications are off for myGroNext in the phone's (or browser's) settings, and on the phone an "Open settings" button. The app's build can ask at all only when it was built with `APP_PUSH=on` (323). Why: a prompt on launch is refused by habit and cannot be asked twice on iOS. Undo: nil.
316. **What pushes: the existing notices, by the existing groups.** One set of groups per person per firm (`dealer.notify_pref`) governs every alert channel: Invoices and credit notes, Payments received, Deliveries (while on), Brand offers, New launches, and a new group **Order updates** (kind `order`; amends 259: an order notice now also pushes, still never on WhatsApp or e-mail, which have no template for it). Defaults as Ruling 192: documents, payments, deliveries and orders on; offers and launches only after the person turns them on, at most 2 a week. Quiet hours (default 21:00-09:00 IST) hold a push until they end; a push not sent within 24 hours of its notice is dropped. `/v1/notifications/prefs` answers when message alerts or push are offered; the Order updates group is listed only while push is offered. Why: one place to choose, and order status is the notice a partner most wants on the phone. Undo: the maps in `@mygronext/shared`.
     Implementation note: a save keeps the groups the role may have but that are not shown now (Order updates while push is not offered, Deliveries while off) at their saved or default value, instead of dropping them; so switching push off and on again does not silently switch Order updates off.
317. **Who may get what.** Every role may switch push on (`notifications.view`). What arrives follows `NOTIFICATION_PERMISSION` (188), checked at fan-out and again at send: Owner everything; Purchaser documents, offers, launches, deliveries, orders; Accounts documents, payments, offers, launches, deliveries; Viewer documents, offers, launches, deliveries. No push carries a price to anyone, so the Owner/Purchaser price rule cannot be broken by a push; the test that refuses a price-bearing kind without `catalogue.price` covers push too. Why: the role matrix, unchanged. Undo: the map.
318. **Push words: system values only.** `pushText` in `@mygronext/shared`: the in-app title and body for documents, payments, deliveries and orders ("Invoice IN 12345 raised" / "Dated 20-11-2026. See it in Documents."); for an offer the brand and "Valid to <date>" only; for a launch the brand only (never the offer title or the item name, as the e-mail copy, Ruling 204). `pushTextProblem` must pass before any send (document reference, date and brand by `messageParamsProblem`; an order by its `MG-` reference and a known state; title at most 80 characters, body at most 120), else the message fails with `notify_params_refused`. The data payload is `{ n: <notice id>, firm: <firm id> }` and nothing else. No amount, price, outstanding or ledger figure, stock, firm name, person name, serial or link, ever. Why: a push shows on a locked screen and passes through Expo, Google, Apple, Mozilla or Microsoft. Undo: nil.
319. **A tap opens the notice.** The client takes the notice id, loads the notification list and opens the notice exactly as a tap in the list does (marks it read; Documents with the number, Ledger, the offer, the product, the order, Deliveries). When the notice belongs to another of the person's firms the client switches to it first (the ordinary audited firm switch); a notice that is gone opens the Notifications list. Signed out: the sign-in comes first, the notice after. Web: the service worker focuses an open portal tab or opens `/#notice/<id>/<firm>`. Why: the list already knows where each notice leads, so the push needs to carry no link. Undo: open the list only.
     Implementation note: the help line of both switches says a notice names "the document, the order or the brand"; the app's wording test (Ruling 58) now also scans `push/PushSwitch.tsx` and allows that one phrase (the web's switch carries the same line; the web has no such word scan).
320. **While the app is open it shows no banner.** A push that arrives with the app in front updates the bell count and nothing else. A browser always shows the notice (the push standard requires a visible notice for every push). Why: the bell is already on screen. Undo: the handler.
321. **The outbox.** `core.notify_message` gains channel `push` (one row per notice per person) and `delivered` (which of the person's devices already got it), so a retry sends only to the devices that failed, as `auth.message_outbox` does. Rows are made only for a person with a live subscription on a channel whose sender is on. Per person at most 20 pushes in 24 hours (the rest stay in the in-app list); the marketing cap of 2 a week counts per channel. Backoff and end as Ruling 192 (1, 5, 30, 60 minutes; 5 tries; `notify_send_failed` once a day). The run lock of Ruling 198 covers push. A web push carries a `Topic` (the notice id) so the push service replaces a duplicate. Why: the house outbox, not a second one. Undo: nil.
     Implementation note: the send also checks that the person is still active (the due query joined the membership independently of the person, which WhatsApp covered only through the missing number). A sender that throws counts as every target failed `sender_error`. The plan's "Expo ticket stored" test became "a Retry-After holds the retry" (Ruling 330).
322. **Receipts and failures.** Expo tickets are kept in `core.push_ticket` and their receipts read after 15 minutes (every 15 minutes, 1000 a call): `DeviceNotRegistered` deletes the subscription; `InvalidCredentials`, `MismatchSenderId` or an HTTP 401/403 from Expo or a browser push service raise `push_sender_refused` (severity 2, once a day, the error class and channel only). Tickets go once read or after 24 hours. Why: Expo reports a dead token only in the receipt. Undo: nil.
323. **The app build.** `expo-notifications` is added; app version 0.2.0 (a new native module, Ruling 227). The config plugin, the Android `POST_NOTIFICATIONS` permission, the notification icon and `extra.push` are present only when the build has `APP_PUSH=on`, which needs `EAS_PROJECT_ID` and, for Android, `GOOGLE_SERVICES_FILE` (a path outside the repository, never committed). Without it the push permissions the library declares are blocked (Ruling 235's rule) and the client never asks. One Android channel, "Alerts", default importance. Why: the store must see no notification permission until push really works. Undo: remove the dependency and return to 0.1.0's native set.
     Implementation note: with the owner change (Ruling 328) APP_PUSH=on needs no EAS_PROJECT_ID: the app registers the native token (`getDevicePushTokenAsync`; APNs hex lowercased). The plugin also gets `defaultChannel: alerts` and the iOS `mode` (production for preview and production builds, else development) for the aps-environment entitlement. expo-notifications 58.1.9 declares POST_NOTIFICATIONS and RECEIVE_BOOT_COMPLETED; RECEIVE_BOOT_COMPLETED is blocked always, POST_NOTIFICATIONS while push is off. iOS tap data is the whole APNs payload (expo reads `userInfo`), so the provider takes `n` and `firm` out of it before PushData checks them. The version line stays a literal because infra/rehearsal/smoke.mjs reads it.
     Implementation note: amended by 335: library manifests merge at Gradle time, so the push-off build also blocks WAKE_LOCK and c2dm RECEIVE, every build blocks the badge and install-referrer permissions, and the compile check of both variants is done; by 336b the channel is created at default importance.
324. **Fakes for development and tests.** `FakePushSender` (worker; refuses to exist outside development and test) shows on `GET /dev/push`. When the server reports mode `fake`, the app and the web use a fake provider (a made-up token, no system prompt), so the whole path runs locally and in tests without any account. Production treats a `fake` heartbeat as off. Why: provable now, real delivery later. Undo: nil.
325. **Audit, logs, retention.** `push.on` and `push.off` are written to `audit.event` (person, firm, device, platform). Logs and alerts carry subscription ids, never a token, an endpoint or a key. Push rows follow the outbox's retention (30 days after they end, Ruling 196) and the firm purge; a subscription lives until Ruling 312 removes it. Why: data minimisation. Undo: nil.
326. **The alert settings.** One section, "Alerts", shown when message alerts or push are offered: the push switch ("Notifications on this phone" / "Notifications in this browser") when push is offered on that client, the groups ("Tell me about"), the quiet hours, and the WhatsApp paragraph only when `features.messages` (Ruling 197 stands: the app's `MessageSettings.tsx` stays the one exempt file). Why: one place for alerts. Undo: two sections.
     Implementation note: a link to another firm of mine keeps `#notice/...` while the firm switches (the shell is remounted per firm), and the new firm's page resolves it; a failed switch falls back to `#notifications`. The Task 11 look used the Vite dev server against a small synthetic `/v1` stand-in (fake push mode), not the full dev stack; `/dev/push` is covered by the worker tests (health and push-jobs).
     Implementation note: in the app a tapped push waits in module memory (`push/pending.ts`) until the signed-in Home handles it: the open firm's notice opens through the list's own `open` once the list loads; another firm of mine is switched to first (the notice is only peeked, so it survives the remount) and a failed switch opens the list; a firm that is not mine opens the list. Log out clears it. The tap listener and the in-front listener are attached only in a build that can do push (`APP_PUSH=on`). The Task 13 look is the Expo web render against the same synthetic `/v1` stand-in, with a screenshots-only Metro config (deleted after).
327. **Left as they are.** (a) A push keeps arriving on a device whose session has idled out (2 hours on a PC) until the person logs out, the device is revoked or 90 days pass: the words hold no figure, and opening the notice needs a sign-in. (b) Expo and the browser push services see the title and body of what they carry (Ruling 318 bounds it). (c) A push is sent at least once: a worker that dies between the provider's OK and the database write sends it again (as 207c). (d) No badge number on the app icon. (e) iPhone and iPad browsers get web push only when the portal is added to the Home Screen (iOS 16.4+); elsewhere the switch is simply not shown, with no hint. (f) A browser that silently renews its subscription is picked up at the next open of the portal (the service worker does not call the API). (g) No real delivery was proven: there is no Apple, Firebase or Expo account yet (owner). Why: each is small, bounded by 318, or cannot be closed locally. Undo: per item.

### Owner change: direct FCM and APNs (23-11-2026, during the build)

The owner, through the controller: "the app transport is direct Google FCM (HTTP v1) and Apple APNs (token-based, HTTP/2), not Expo Push Service", for scale and for later marketing alerts (image, action buttons, grouping, own targeting) without a third party. Web Push (VAPID) is unchanged. Commits made before this change are not rewritten; the rulings below amend forward.

328. **The app sends directly to Google FCM and Apple APNs (owner; replaces 306, amends 311, 318 and 323).** The worker posts Android pushes to FCM HTTP v1 (`https://fcm.googleapis.com/v1/projects/<project>/messages:send`, an OAuth 2 access token made from the Firebase service account by a signed JWT at `https://oauth2.googleapis.com/token`, kept until a minute before it ends) and iPhone pushes to APNs over HTTP/2 (`api.push.apple.com`, or `api.sandbox.push.apple.com` for development builds; a provider JWT signed ES256 with the `.p8` key, kept under 50 minutes; `apns-topic` the bundle id, `apns-push-type: alert`, `apns-expiration` the notice's 24-hour end, `apns-collapse-id` the notice id). Node built-ins only (`crypto`, `http2`, `fetch`); no redirect is ever followed. The app registers the device's native token (`getDevicePushTokenAsync`: the FCM registration token on Android, the APNs token in hex on iOS); no Expo project id or Expo push token is needed for push. Cost: Google and Apple see the title, the body and the two ids, as before (318 unchanged); the service account key and the APNs key live on the core VM. Why: no third party between us and the platforms, and the full message options of each. Undo: an Expo `PushSender` for the same subscriptions (the app would register Expo tokens again).
329. **Worker settings for the app (replaces 307).** `NOTIFY_PUSH=off|fake|direct` (default off; fake only in development and test). `direct` needs `FCM_SERVICE_ACCOUNT_FILE` (the Firebase service-account JSON; the project id is read from it) and the APNs settings `APNS_KEY_FILE` (the `.p8`), `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` (`in.gronext.my`) and `APNS_ENV=production|sandbox` (default production); each is refused with another mode. Both platforms are needed together: the app channel is one switch, and a switch shown on an iPhone must have a sender behind it. The two files must be absolute paths outside the repository to readable regular files; in production they may not be readable by group or others (mode `0600` or `0400`), the JSON must be a service account with a project id, client e-mail and private key, and the `.p8` must hold an EC private key. Why: the house pattern for secrets kept as files (OTA key, Ruling 224). Undo: the setting.
     Implementation note: the checks live in `apps/sync-worker/src/notify/push-config.ts` (`pushProblems`), called from the config schema. The key files reach the container through the override `infra/compose/core.push.yml` (`PUSH_KEYS_DIR` mounted read-only at `/run/secrets/push`), used only when push is on, so the stack starts without it. `APNS_ENV` is optional (production when unset) and refused unless `NOTIFY_PUSH=direct`.
330. **Dead tokens without receipts (replaces 322).** FCM answers each send at once: 404 `UNREGISTERED`, or 400 `INVALID_ARGUMENT` naming `message.token`, deletes the subscription. APNs: 410 `Unregistered`, 400 `BadDeviceToken` or `DeviceTokenNotForTopic` deletes it. 401 and 403 from FCM, APNs, the OAuth token endpoint or a browser push service raise `push_sender_refused` (severity 2, once a day, the channel and the error class only) and the message retries. 429 and 5xx retry on the outbox's backoff, never sooner than the service's `Retry-After` (at most an hour). There is no ticket table and no receipt job. Why: both platforms report a dead token in the answer to the send. Undo: nil.
     Implementation note: an FCM 400 counts as a dead token when its details name `message.token` (a `google.rpc.BadRequest` field violation) or carry `UNREGISTERED`; any other 400 is a failure. A target whose stored token or endpoint fails its shape is never sent and comes back gone. `Retry-After` is read as seconds or an HTTP date.
331. **Rich alerts: ready in the sender, not used (owner; amends 318 for images only).** A push may carry an optional image address: https, on one of the configured catalogue photo hosts (`CATALOGUE_PHOTO_HOSTS`, the same check as product photos), no user part or port, at most 500 characters; otherwise the image is dropped and the text is sent. FCM gets it as `notification.image`; APNs as `mutable-content: 1` and an `image` field (an iPhone shows it only with a Notification Service Extension, a native target not built now: owner later). The web push does not carry it. No notice sends an image in this plan; the text rules of 318 stand for every push. Why: the owner wants marketing alerts later without changing the senders. Undo: drop the field.

### Whole-branch review fixes (23-11-2026)

The review of `feat/push` at `4dfd420` (approve with fixes) found four Important points and some minor ones. They are fixed by the rulings below, which amend the earlier ones going forward.

332. **Dead tokens, narrowed (amends 330).** A subscription is deleted only when the service says the token itself is dead:
     - FCM: 404 whose error code is `UNREGISTERED`, or 400 naming `message.token`.
     - APNs: 410, or 400 `BadDeviceToken`.

     These now keep the row instead:
     - Any other FCM 404 (a wrong project id) is an ordinary failure and retries.
     - APNs `DeviceTokenNotForTopic` means `APNS_BUNDLE_ID` is wrong. It becomes a refused-credentials failure (`push_sender_refused`, retry).
     - FCM 403, including `SENDER_ID_MISMATCH`, stays a credentials failure.

     After an APNs 401 or 403 the provider token is made again only when it is at least 20 minutes old. Apple refuses tokens renewed more often (`TooManyProviderTokenUpdates`).

     `BadDeviceToken` is also what APNs answers when `APNS_ENV` does not match the build (a development build against production, or the reverse). The switch-on steps therefore check that `APNS_ENV` matches the build type before the first send.

     Why: a mistyped setting on switch-on day must not delete every subscription. A deleted row comes back only when the person turns the switch on again (313), and nobody is told. Undo: nil.

333. **The APNs connection is never reused once in doubt (amends 328).** The HTTP/2 session is destroyed and the next request opens a new one when any of these happens:
     - a request on it times out (10 s; the transport's own timer, which also covers a peer that never completes the handshake);
     - a request fails at the transport level;
     - Apple sends GOAWAY;
     - the session has had no stream for 5 minutes.

     Tested against a silent peer and an HTTP/2 stand-in on 127.0.0.1.

     Why: the FortiGate drops an idle TCP session silently after about an hour. A stale session would make every iPhone push wait out the timeout until the kernel gave up (about 15 minutes), delaying a notice by about half an hour. Undo: nil.

334. **`push_unknown_host` at most once a day in total (amends 309).** One Redis key for the code, not one per host, and the alert names the first host of the day. Why: per host, a signed-in person could raise any number of alerts with made-up host names, and every alert reaches the alert recipients by WhatsApp and e-mail. Undo: nil.
335. **Android permissions merged by Gradle (amends 323 and 235).**
     - Every 0.2.0 build links `firebase-messaging` and `ShortcutBadger` (through `expo-notifications`' Gradle file). Their manifests merge at Gradle time, which `expo prebuild` cannot show.
     - `blockedPermissions` therefore always blocks ShortcutBadger's 16 launcher-badge permissions (there is no badge, 327d).
     - Without `APP_PUSH` it also blocks `POST_NOTIFICATIONS`, `WAKE_LOCK` and `com.google.android.c2dm.permission.RECEIVE`.
     - With `APP_PUSH=on` exactly those three are allowed.
     - `ACCESS_NETWORK_STATE` stays: React Native's own, already in 0.1.0.
     - The Play install-referrer permission (`com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE`) is blocked in every build. It comes from `expo-application`, which `expo-notifications` pulls in, and the app never reads where it was installed from.
     - **Compile check, done 23-11-2026 (closes the item carried in 232 and 235).** Ruling 232's method: `expo prebuild`, then `./gradlew :app:assembleDebug` in `reactnativecommunity/react-native-android:v22.0`. Maven Central was fetched through Google's public mirror because Central itself was slow here. A dummy `google-services.json` outside the repository was used and deleted after. `aapt2 dump permissions` gave:
       - Without push: INTERNET, ACCESS_NETWORK_STATE, VIBRATE, DETECT_SCREEN_CAPTURE, and `in.gronext.my.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`.
       - With push: the same plus exactly POST_NOTIFICATIONS, WAKE_LOCK and `com.google.android.c2dm.permission.RECEIVE`.
       - Both are debug builds, which also carry SYSTEM_ALERT_WINDOW and ACCESS_LOCAL_NETWORK (the dev menu and dev server, from React Native's debug library). A release build has neither.
       - `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` is the app's own signature permission (androidx.core). It is never shown to the person.
       - No badge permission and no install-referrer permission appear in either build.
       - No emulator was run.

     Why: the store must see no notification permission until push really works, and no permission for a feature the app does not have. Undo: remove the entries.

336. **Smaller fixes from the review.**
     - (a) **App, tapped notice (amends 319's app note).** The tapped notice waits through a sign-in: a cold start without a session, or an expired one. Only a log out clears it.
     - (b) **Android channel.** "Alerts" is created at default importance, as 323 says (it was high).
     - (c) **Caps.** The 20-a-day and 2-a-week caps count a message once it reached the person: sent, or delivered to any device even while another device fails it. A message is never counted against its own retry.

     The other minor points stay as they are:
     - Web: a typed `#notice/<id>/<firm>` link switches firm without asking. Firm ids are random and the switch is audited.
     - Web: a click while the tab is on the sign-in page loses the notice.
     - A failed row delete at log out is logged; the row is removed later by revoke or the 90-day rule.
     - A build without `APP_PUSH` still lists Order updates when the server offers app push. It shows no switch and no prompt.
     - The outbox pace is 20 messages a run.
     - The rehearsal has no push case; the worker config tests cover it.

     Why: the review. Undo: per item.

## Brand offers always shown (owner 23-11-2026)

Numbered 337 because Rulings 304-336 are on `feat/push` (plan 15), not yet merged here.

337. **Brand offers are always shown to partners; there is no "Show to partners" tick on an offer, a brand's own "scheme" wording is allowed, and every benefit line is shown (owner ruling 23-11-2026, binding; amends 111, 117, 118, 125 and 126 for brand offers only).** The owner: brand offers are the brands' own consumer and cashback offers (HP, ASUS, Midea, Toshiba and the rest); once approved in Sales Connect they must always be shown to partners in myGroNext. The "no schemes" rule concerns GroNext's OWN dealer schemes (Scheme Master, not designed yet), not brand offers. So: (a) **No tick.** Sales Connect sends every submitted (approved), Live or Scheduled, not-over Brand Offer and no longer sends `showToPartners` on an offer; `FeedOffer.showToPartners` is optional and ignored (an older v1 feed still parses, the version stays 1) and the worker no longer filters offers by it. Bundles are GroNext's own and keep their tick (`showToPartners` stays required on `FeedBundle`, and the worker still keeps only `true` ones). (b) **"Scheme" in brand text.** `plainTextProblem(text, { brandOfferText: true })` allows "scheme" / "schemes" in the brand's own offer text: the offer `title` and the lines' `upiNote`, `cardLabel`, `emiTenures`, `banks` and `benefitText` (a title like "Dealer Scheme - Midea …" is shown as it is). Every other check stays on that text: markup, links, e-mail, phone numbers and the stock, delivery, ordering and promise words. GroNext's own texts keep the full rule, "scheme" included: the category head's `partnerNote`, bundle add-on names and the team card's names. The offers pages' copy test (`BANNED_OFFER_WORDS`) still checks GroNext's own copy. (c) **Every line.** `OFFER_LIMITS.lines` is 100 (was 30) on the feed and on the API's offer, so HP's 42 distinct benefit lines all show; a cap stays so a page stays bounded, and an offer over 100 lines rejects the run as before. Sales Connect's builder uses the same cap. Unchanged: "Rule text" lines, the PDF, review notes, flags, approver, cost and margin are never sent; links are refused; no GroNext scheme of any kind is shown. Why: the owner's ruling. Undo: a new ruling.
338. **A brand offer's own promise words are allowed too (extends 337; amends 118 and 120 for brand offer text only; decided on the owner's behalf 23-11-2026, consistent with his ruling that brand offers are always shown as the brand wrote them).** In `brandOfferText` mode (an offer's `title` and its lines' `upiNote`, `cardLabel`, `emiTenures`, `banks`, `benefitText`), `plainTextProblem` also allows the promise words of decision 120: "guarantee(d)", "assured", "coming soon", "launching soon", "stay tuned". Example: ASUS's "Assured Buyback up to 45% on your next ASUS purchase", which left the whole ASUS offer out under 337. The brand terms line under every offer ("<Brand>'s offer. <Brand>'s terms and dates apply.") makes it the brand's promise, not GroNext's. Unchanged: markup, links, e-mail, phone numbers and the stock, delivery and ordering words are still refused in brand text; GroNext's own texts (the category head's `partnerNote`, bundle add-on names, team names) keep the full rule, promise words and "scheme" included; GroNext's own page copy still never promises (`BANNED_OFFER_WORDS`). Sales Connect's `plain_text_problem(text, brand_offer_text=True)` is the same. Why: the owner's 23-11 ruling. Undo: a new ruling.

## Home brand offers and Shop filters (owner 23-11-2026)

Numbered 342 to 344: 340 is used on `feat/hide-zero-stock` and 341 on `fix/sap-address-lines`.

342. **Shop list filters, as Sales Connect's Stocks page has them, partner-safe (owner 23-11-2026: "proper filter should be there, you can refer Sales Connect"; amends 103 and 108 for the list query; decided on the owner's behalf where noted).** `GET /v1/catalogue/products` takes, besides `q`, `category`, `offer`, `has` and `sort`: `brand` and `group` as one slug or up to 10 comma separated (any of them matches, like Sales Connect's brand and item group pickers); `minPrice` / `maxPrice` in whole rupees, GST-inclusive (1 to 99,99,99,999), for `catalogue.price` roles only (Owner, Purchaser): another role gets 400 `bad_filter`, a range while prices are withheld as stale gets 400 `price_filter_unavailable` (as the price order, 110/112), a backwards range 400 `bad_query`, and a price range leaves out price-on-request items (NLC 0); `new=1` for new launches only (109). `facets` adds `categories` ({code, count}) and `groups` ({slug, name, count}) beside `brands`; each facet counts the current filter without its own part (categories without the category and group parts), so picking one more value never empties the panel. Clients read the two new facets as empty when an older API leaves them out. The phone and the web show a Filters panel (phone: a full-screen sheet; web: a side panel on a computer, a sheet on a narrow window) with Sort, Category, Item group, Brand, Price (price roles only: five ready-made ranges and a min/max), and "With brand offer", "Bundles", "New launches"; applied filters show as removable chips with "Clear all". The price filter and price orders are never offered to Accounts or Viewer logins, and links carrying them are cleaned (`forRole`). **Never**: a stock, availability, warehouse or "in stock" filter, facet or order (104). **Not done (decided on the owner's behalf):** Sales Connect's spec filters (processor, RAM, storage, graphics, screen; litres, kg, ton, star) are parsed from item names there; decision 105 keeps specs to the listed fields, so they wait for Sales Connect to send them as listed feed fields. A search that finds nothing because of a price or new-launch filter is not logged as a search miss. Why: owner's word. Undo: drop the new keys (old clients send none of them).
343. **A product with a live brand offer carries an offer badge on its photo (owner 23-11-2026: "product brand offer not on home screen!"; the Home part is superseded by 344 the same day).** Every product card with a live offer (Home rails, lists, Bought before), phone and web, shows an amber "Brand offer" / "n brand offers" badge on its photo. Cause of the report, found on 23-11 (demo): the demo's offers feed was empty until 12:43 IST (live has no partner tick, so Sales Connect sent 0 offers and Home showed no rail, which is the rule: an empty rail is left out); from 12:43 the API's Home read carried every live offer and the phone fetched them. The phone's 30-line offer cap (before Ruling 337) does not touch Home (an offer card has no lines), only HP's offer page. Undo: the previous text line under the price.
344. **Brand offers leave Home and show on each product page as an "Offers" row (owner 23-11-2026, with a marketplace screenshot; supersedes the Brand offers rail of 124, 127 and 137 on Home, phone and web).** Home has no Brand offers rail; the Offers page and the offer pages stay. The product page shows "Offers" (a % mark) and a horizontal row of cards, one per benefit of the live brand offers covering that product, then "See all offers" (the one offer, else that brand's offers, else all offers); each card opens its offer. `GET /v1/catalogue/products/:id` now sends, with each offer, the lines covering that product (`lines`, the structured fields of 120 only; the same for every role; an older API's offers read as having none, and the page then lists each offer's headline). A card is worked out on the device from the line and, for a price role only, the product's GST-inclusive price: a cashback (flat, or a percentage within its cap) gives "Buy for ₹(price − cashback)" with the cashback on the right; a UPI cashback its own card; a slab ("₹2,500 on a bill of ₹59,999 or more") applies only when the price reaches it, the highest slab per bank group; a no-cost EMI gives "EMI ₹((price − the line's cashback when it says EMI) ÷ the longest tenure) × nm" with the saving on the right; a low-cost EMI (interest not stated) and text-only lines show the brand's words without a figure. Figures are rounded to rupees; the computed figure sits on a yellow (#FFCC00) mark. Accounts and Viewer (and any stale or price-on-request product) get the same cards without anything derived from a price: the brand's flat amounts, percentages, banks and tenures; slabs collapse to "Cashback on bills from ₹X" with "Up to ₹Y". Undo: the previous offer rows ("Brand offers on this product") and the Home rail.

## Ship-to address lines (23-11-2026)

Numbered 341 because Rulings 337-340 are taken on other branches; migration 035 because 032 (feat/push), 033 (offers-always) and possibly 034 (feat/hide-zero-stock) are taken.

341. **A ship-to address reads Address2 and Address3, as GroNext's SAP holds it (amends 247's line count and order; a fix).** The checkout showed only Street, City, PIN and the state code, because the account sync's `shipTo` query read Address, Building, Street, Block, City, ZipCode and State, while GroNext's SAP keeps the main address lines in CRD1.Address2 and Address3 (C00899 "Ship To-VIP Road,": Address2 "G-4,5, Western Shoppers,", Address3 "Opp. Shyambaba Mandir, Althan,", Street "VIP Road"; the checkout said only "VIP Road · SURAT 395007 · GJ"). Now: (a) `shipTo` also reads `A.Address2, A.Address3` (still never Phone, E_Mail, GSTRegnNo or CntctPrsn), and the change probe's ship-to checksum covers both, so an edit to either alone triggers a full refresh (and the new probe text makes every firm refresh once after the deploy, which rewrites every ship-to). (b) The lines are, in order: Address2, Address3, Street, Block, Building, "City – PIN", the state's name (SAP's OCST codes as GroNext uses them, e.g. GJ → Gujarat, KT → Karnataka, PN → Punjab; an unknown code as SAP holds it). Each part is cleaned (control characters, runs of spaces), loses leading and trailing commas and spaces and any space before a comma, gets a space after a comma that runs into a letter ("Circle,L.P.Savani" → "Circle, L.P.Savani"); an empty part, or one equal to an earlier part ignoring case, is dropped. (c) Up to 7 lines (`SHIP_TO_MAX_LINES`, shared) of 100 characters, not 4: the API's `ShipTo` and the order detail's `shipTo`, and migration 035 widens the CHECK on `dealer.ship_to.lines` and `dealer.order_request.ship_to_lines` to 7. An order already placed keeps the lines it was sent with. (d) The address's NAME is unchanged everywhere it matters: `dealer.ship_to.sap_address`, the review, the stored order and the SC-7 push's `shipTo.sapAddress` stay exactly CRD1.Address ("Ship To-VIP Road,"), which Sales Connect maps back to SAP's ShipToCode. Only the web and the app show it tidied (`shipToLabel`, shared): a leading "Ship To" with its "-" or ":" and trailing commas are dropped ("Ship To-VIP Road," → "VIP Road"), and the plain "Ship To" reads "Main address". The bill-to read (`party`, the probe's party block) takes only GSTRegnNo from CRD1 'B' and shows no address, so it is unaffected; no other query reads CRD1. Why: a partner must recognise the address goods go to. Undo: drop the two columns and the label helper; migration 035 may stay (it only widens a bound).

## Delivery and items on the document (owner 23-11-2026)

Numbered 345 and 346 because Rulings 337-344 are taken on other branches (342-344: feat/home-offers-filters); migrations 036 (lines) and 037 (dispatch details) because 032-035 are taken.

345. **Delivery status and dispatch details on the invoice; deliveries allowed in the read-only pilot (amends 92, 93, 94 and 177).** The owner, 23-11-2026: "show delivery status from Xcelerate to app in invoice", and on the invoice "ALL dispatch details Xcelerate has, not just status", excluding only internal ones (costs, notes, employee names and phones). (a) **Pilot.** `DELIVERIES_ENABLED=true` (API) and `DELIVERY_SOURCE=http` (worker) are no longer refused while `PILOT_READ_ONLY=true`, as ordering was allowed on 22-11 (Ruling 260). Both stay off by default; message alerts stay refused in the pilot (Ruling 190). (b) **Where it shows.** While deliveries are on, each live invoice in `GET /v1/documents` carries `delivery` (`InvoiceDelivery`, shared `dispatch.ts`) for the roles with `deliveries.view` (every role); a CN, a GR and a cancelled invoice carry `null`; with deliveries off the key is absent. The Documents list shows a short chip with a truck ("Dispatched 21-11", "Out for delivery", "Delivered 22-11"; nothing before dispatch) and the document detail (Ruling 346) a timeline and a "Dispatch details" block, on the phone and the web. The Deliveries page stays. (c) **What exists in Xcelerate.** Sales Connect's Delivery Order holds `delivery_status` (Pending, Out For Delivery, Delivered, Cancelled; live 23-11: 2025 Delivered, 10 Out For Delivery, 32 Pending, 4 Cancelled since 05-08-2026), `lr_number`, `lr_date`, `delivery_mode` (typed text that mixes transporters with people, e.g. "Mahendra Kaka", "BIKE", "SELF"), `comments` (internal: "Booking ok"), `employee`, and per warehouse a Delivery Approval Log with `delivery_date` (the day delivered, entered by the warehouse), `approved_by`/`approved_on`. No POD exists (0 of 4061 Delivery Order comments carry an image; no file is attached), no box or package count (SAP `U_TotalDel` is empty), no expected date. SAP's invoice header (which Xcelerate copies LR from) also holds `U_Trnsport` (SELF or a VT transporter card), `U_Vehicle`, `U_EWayBillNo` and `U_EWayBillDat` (since 01-08-2026: e-way bill on 792 of 2781 invoices, vehicle on 473, VT transporter on 378, SELF on 474). (d) **What partners see.** State: Delivered on its date (Sales Connect's latest Approval Log `delivery_date`, else `approved_on`) > Out for delivery (the day the log went out) > Dispatched (an LR, a vehicle, an e-way bill or a transporter on the invoice) > Invoiced. Dispatch details: Transporter (the VT card's `OCRD.CardName`, e.g. "Mark Express Pvt Ltd"; "GroNext vehicle" for SELF; never `delivery_mode` or `U_DeliveryMode`, typed text that holds people's names), Vehicle number (`GJ 05 CU 1767`, only plate-shaped values), LR number (plain references, Ruling 93), LR date, E-way bill number (12 digits) and date, Dispatched on (LR date, else e-way bill date), Delivered on. Every value is checked at the sync (migration 037 CHECKs too); dates after IST today are left out. Never: costs or freight, comments, remarks, the delivery boy (`U_DelBoy`), employee names or phones, a POD, an expected date or a step not reached (the timeline lists only steps that happened, Ruling 92 stands). (e) **Sales Connect.** The SC-3 feed is built on Sales Connect branch `feature/portal-delivery-feed` (`POST /api/method/sales_connect.portal.delivery_feed`, keys in site_config `partner_portal_delivery_feed_keys`, docs/delivery-contract.md v1 unchanged). The vehicle, e-way bill and transporter come through the account sync from SAP (as LR, Ruling 93), not through SC-3. Why: the owner's decision; a partner asks "where are my goods" first, and the invoice is where they look. Undo: `DELIVERIES_ENABLED=false` and `DELIVERY_SOURCE=off`; the refusal can return in `config.ts` of both apps.

346. **Items and totals on every document.** The owner, 23-11-2026: each invoice, credit note and goods return shows its product details (item, code or model, quantity, rate, discount, taxable value, GST % and amount, line total) and its totals (taxable, CGST/SGST or IGST, round-off, grand total), Amazon order-detail style, each line linking to its product when the item is in the catalogue. (a) **Sync.** Two account queries: `documentLines` (INV1 for an invoice, RIN1 for a CN or a GR: GroNext's GR is a credit memo whose journal is the Sales Return account, so both are ORIN) reads ItemCode, the item master's name (`OITM.ItemName`, never the line's typed `Dscription` or `FreeTxt`), Quantity, PriceBefDi, DiscPrcnt, LineTotal, VatPrcnt and VatSum; `documentTaxes` sums INV4/RIN4 per staType (-100 CGST, -110 SGST, -120 IGST). The documents query adds DiscSum, TotalExpns and RoundDif. Never WhsCode, serials, StockPrice, GrssProfit or remarks. Lines and tax rows change only with their header, whose UpdateDate the change probe hashes; OITM gives only the name (a rename shows at the nightly full refresh). Fixtures written before 346 read as no lines. (b) **Storage.** Migration 036: `dealer.document_line` (forced RLS, composite FK to its document, as `document_pdf`; the billed count is the column `units`, as no dealer column may be named like a stock figure) and seven nullable total columns on `dealer.document`. (c) **API.** `GET /v1/documents/:id` (`DocumentDetailResponse`): the row (with its delivery, Ruling 345), the lines and the totals (null until synced). The line count is `units` (what was billed): no contract carries a quantity key (decision 104). A line's `productId` is set when its code is in the catalogue and the role has `catalogue.view`. Permission `documents.pdf` (owner, accounts, purchaser): the lines show what the document's PDF shows, so the viewer, who may list documents but not open the PDF, gets 403 and sees only the summary and the delivery. Another firm's id is 404 as a missing one. (d) **Screens.** Documents rows open the detail (phone: in the Documents tab with a back link; web: in place of the list): summary with status and the PDF button, the delivery block, "N items" with name (a link to the product), "Model … · code", "2 × ₹4,000.00 · 5% off", "Taxable … · GST 18% …" and the line total, then the summary of totals. A charge under ₹1 (SAP's 0.01 rounding expense on most invoices) is shown inside the round-off, not as "Other charges". Why: partners reconcile against the goods they received. Undo: drop the route and the screens; migration 036 may stay.

347. **Bottom bar per Amazon: Home · Shop · Cart · You; the account pages are reached from the You page (amends 130, 131, 211 and 217 on the phone).** The owner, 23-11-2026: "outstanding, ledger and documents can we compact it! and also can we add orders column", then "refer amazon!!". (a) The phone's bottom bar is Home, Shop (catalogue.view, as before), Cart (only while ordering is on and for a role that may order, `mayOrder`: the cart screen as a tab, with a small amber count of its lines) and You (the Account tab, renamed). The cart button in the top band goes. (b) The You page, top to bottom: "Hello, <firm name>" with the person's name and mobile ending (no role), Switch firm for 2+ firms; a 2x2 grid of rounded buttons Your Orders (`mayViewOrders`), Outstanding, Ledger (ledger.view), Documents (a hidden one closes the grid up); a rail of the latest orders (number, date, state; nothing when none or not allowed; "See all" opens the orders list); the Outstanding card (total and overdue; opens Outstanding); a "Recent invoices" rail with the delivery chip (opens the invoice detail; "See all" opens Documents); then, unchanged, this financial year, your payments, your devices; the GroNext team; and a plain list: Your devices, Message settings (while messages are on), Report a problem, Call GroNext, Switch firm (2+ firms), Log out. (c) Outstanding, Ledger, Documents and Your Orders are pages pushed over the You tab with a back arrow, not tabs; every link, notice and "Find document" opens the right page over You (a page the role lacks opens Home); Android Back closes the page first; the screenshot block keeps each page's own name. (d) The three pages are denser: a one-row head with the back arrow, tighter rows and sheets, smaller section titles, second lines at 13pt (never smaller), every target 44pt. No information is removed. The web is unchanged (no parity test ties the two bars); it keeps its tabs until the owner asks. Why: owner's word. Undo: `tabsFor` and the Account screen of git history.

348. **A ledger row opens its document (owner 23-11-2026).** On the phone and the web, an IN, CN or GR line of the ledger is a button with a subtle chevron that opens that document's detail (Ruling 346), with a back arrow to the Ledger at the same place (the phone keeps the ledger mounted under the detail; the web restores the window's scroll). RCT, JE and other lines stay plain. The document is found by its type and number through the documents search (`GET /v1/documents?type=..&q=..`, exact number match, shared `ledgerDocPath` / `pickLedgerDoc`); the ledger response is unchanged. Only roles with `documents.pdf` (the detail's permission) get the button: a role without it sees plain rows, never an error. A line whose document is not in the portal (before the data start, or not found) shows "Details not available for this document" under it; a failed read says "The document could not be opened. Try again.". Undo: drop the button.

349. **The top of the app per Amazon: no logo band (owner 23-11-2026: "Amazon uses more space by removing the top logo").** Under the status bar the phone shows, on Home, the full-width search band (light grey, the existing product search) with the bell beside it, then one thin row "Deliver to <firm name> – <city PIN>" (the default ship-to's line with a 6-digit PIN, read only for a role that may order; else the firm name) that opens the firm switcher for 2+ firms; off Home only the Deliver to row, with the bell at its end. Log out and Call GroNext move to the You page list (348). Home then shows the category rails and a row of up to three small cards: Outstanding (total and what is overdue; hidden at zero), Deliveries (invoices of the last 30 days out for delivery and dispatched; hidden when none; no day is ever promised, Ruling 92) and Your orders ("N awaiting approval", orders received and not yet approved; only with `orders.view`, hidden at zero). The myGroNext logo stays on the login screen and at the foot of the You page only. The web header is unchanged for now. Undo: the band of git history.

350. **The document detail per Amazon's "Order details" (owner 23-11-2026: "this looks very empty on mobile and over here compared to amazon"; amends 80 and 92 for this page only; decided on the owner's behalf where noted).** Only data the portal already holds or can derive honestly. (a) **Status band.** An invoice's detail opens with a big headline ("Delivered 05-11-2026" in green, "Out for delivery", "Dispatched 21-11-2026", "Invoiced 20-11-2026") and a horizontal bar Invoiced, Dispatched, Out for delivery, Delivered (web: full width with the dispatch facts beside it; phone: a compact stepper). Amends 92 and 345: the bar names all four stages, but a stage not reached is grey, says "not yet" to a screen reader and never carries a date, a time or "expected" wording; only past facts have dates. Every dispatch fact SAP and Xcelerate hold is listed (transporter or "GroNext vehicle", vehicle no., LR no. and date, e-way bill no. and date, dispatched on); a delivered day alone is said by the headline, with no near-empty card. (b) **Boxes.** Delivered to: the ship-to address the document names in SAP (`OINV/ORIN.ShipToCode`, synced as `dealer.document.ship_to_name`, migration 038, matched to the firm's synced CRD1 ship-to lines, Ruling 341), else the firm's default ship-to titled "Your delivery address"; address lines only, never the typed `Address2` text; with the detail's permission (`documents.pdf`), as the PDF shows it. Payment (Credit on a CN/GR): amount, due date, and from the Outstanding data the same roles already see there (`credit.view`) what is still due, "Overdue N days" from the open item, Paid / Part paid; a CN/GR shows "Open credit ₹…" or "Adjusted" when it has no open item. Amends 80 for the detail only: the open amount comes from Outstanding, never from the documents contract, and nothing is claimed before Outstanding has loaded. Summary: the totals of 346. (c) **Items** as shipment rows with the catalogue photo (the item's first photo, `photoId`, only with `catalogue.view`; a neutral box otherwise), name (link), model and code, units × rate, GST and the line total. "Buy it again" puts the billed units (whole, capped at the cart's line maximum) of a line whose product is in the catalogue into the cart, only on a live invoice, only while ordering is on and for a role that may order (`mayOrder`); "Buy all N again" on the web for two or more. (d) **Actions:** Download PDF (web: top and in the action column; phone: a bottom bar with Download PDF and Share), "Report a problem with this invoice" (the Report a problem form, opened over the document with its text starting "Invoice 105295 dated 05-11-2026: "; Back returns to the document), and Call for each GroNext team card (desk lines only, Ruling 139). (e) **Related documents:** for an invoice, the CNs and GRs made against it; for a CN or GR, its invoices; derived from the ledger line the sync writes from RIN1's base ("Against IN …"), firm-scoped, only documents in the portal, at most 20; each opens over the current one. Receipts adjusted against an invoice are not shown: the portal does not sync the reconciliation rows (ITR1 per document), so that needs new SAP sync work. (f) **Unchanged:** the viewer gets no lines, prices, address or related documents (no `documents.pdf`): only the status band and the Payment box; no offers on the page; never stock, serials, cost or a warehouse. API: `GET /v1/documents/:id` adds `shipTo`, `related` and a line's `photoId` (all optional in the contract, so older answers parse). Why: owner's word. Undo: the page of git history; migration 038 may stay.

## Carried to later plans

### Plan 2 (login and sessions): done

- OTP (6-digit since Ruling 513, WhatsApp, made in the worker), Turnstile, the per-number, per-IP and per-network limits, the 24-hour number lock, 120 requests a minute per session, the device list, binding a session to its transport and to India, and clearing the cookie on a 401.
- The app's token transport: bearer, no cookies, plus the CSRF header (Ruling 42).
- A test that a real POST handler never runs when the CSRF check fails (`apps/api/test/security.test.ts`).
- `destroyAllForPerson` is atomic (one Lua script).
- Login reads the database and evicts the person-version cache; it never uses the 15-second negative cache.
- Provisioning raises `auth.person.version` on access changes (Ruling 49).
- Column-level grants for `portal_auth` (migration 002).
- The login design is 6-digit WhatsApp (owner decision 10 said 8; Ruling 513 made it 6).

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

- Re-review follow-ups:
  - Add "Outstanding total minus cheques in hand = ledger closing" to the live check for the three partners (post-dated receipts are left out of the open-items query, so live data could differ). The check itself is built by plan 4 (Rulings 99, 178); the live check stays open, together with: the change probe on live SAP (one SELECT per firm, its run time on the largest card, and that a quiet firm stays `unchanged` across ticks; Ruling 95, 177d), and `ACCOUNT_SYNC_MODE=full` as the fallback if it misbehaves.
  - Deliveries (plan 4, built and off): SC-3 on the Sales Connect side (its own plan), the owner's switch-on after the read-only pilot (`PILOT_READ_ONLY=false`, `DELIVERIES_ENABLED=true`, `DELIVERY_SOURCE=http` with the feed URL and keys), the transporter status vocabulary SC-3 will map to the four states, and proof of delivery (POD), which is out until the owner asks.
  - Handled by plan 4: the rolled opening line tested end to end (Ruling 98d), a zero-sum roll line hidden (Ruling 98a), "Overdue" in the rolled line's due cell (Ruling 98c), the alert dispatcher passing `_id`/`_ids` keys (Ruling 100), cheque-in-hand rows dated before `DATA_START` rolled into one line (Ruling 98b).

- **Carried from plan 3, before the pilot:**
  - Check the PDF text match on real Crystal PDFs: the owner runs `pdf-source.js match` on one real IN and one CN (Ruling 291). Still open.
  - Done by plan 14 (Rulings 282-292): the S3 PDF source.
  - Handled by plan 4 (Ruling 96b, 96c): pdfjs page and time caps, and a size check before a PDF is read.
  - Handled by plan 4 (Ruling 96a): the document-number text match is weak (security review); make it a whole-token match.
  - Handled by plan 4 (Ruling 97): purge a firm's data after it is deactivated.
  - Set `ACCOUNT_SYNC_ENABLED=true` in plan 5.
  - Check the native date input on an Indian-locale phone (the chosen dates are also shown as dd-MM-yyyy).
  - Owner wording for the notice shown when data is more than 1 hour old. Owner 11-12-2026 ("No need to show this"): the notice box is removed (app and web); figures over an hour old show only the grey "Updated dd-mm-yyyy, hh:mm" line.

- The as-of stale banner and hiding data older than 24 hours; SAP read isolation and locking; the exact SAP queries.
- SAP SQL guard extras (all read-only; the SAP login is the real control): `USE` is over-blocked; `readOnlyIntent`; a read-only second `SELECT` through `x ((SELECT 2))`, `@@SPID (...)` or `APPLY (...)`; `LINENO`.
- Owner: confirm the SAP read login is `db_datareader` only before plan 3.

### Plan 5 (deploy)

Plan 5a (rulings 153-175) closed every item below except those named in Ruling 169 (S3 source, SOPS, firewall tests, non-superuser bootstrap, mssql in CI, city header) and the owner's items (`eas init`, OTA key, VMs, accounts), which are in `docs/deploy/go-live-checklist.md`.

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

### Plan 10 (notifications)

- Owner: a WhatsApp notification number (not the OTP number), the webhook app secret and verify token, and Meta approval of the seven templates in `docs/notifications-contract.md`.
- Owner: the switch-on after the pilot (`PILOT_READ_ONLY=false`, `NOTIFY_WHATSAPP=meta`, `NOTIFY_MESSAGES_ENABLED=true`, optionally `NOTIFY_EMAIL=on`); whether amounts may ever appear (default no), the marketing cap and the quiet-hours default.
- Expo push (deferred by Ruling 229 until the store accounts exist): built in plan 15 (Rulings 304-327), off until the owner's accounts exist.
- A phone Deliveries screen (Ruling 209: built with the deliveries switch-on).
- Owner, before the switch-on: Documents, Payments and Deliveries messages are on by default (Ruling 192). Meta needs each person's opt-in for business messages; confirm the default or make every group opt-in.
- Owner, at the switch-on: set `NOTIFY_MESSAGES_ENABLED=true` (DMZ) and `NOTIFY_WHATSAPP=meta` (core) together; the two checks cannot see each other, so settings shown with the sender off would promise messages that never come.

### Plan 11 (store builds; owner)

- Company Apple and Google developer accounts (D-U-N-S); `eas init` (`EAS_PROJECT_ID`); the production OTA key pair (private key offline, `OTA_CERTIFICATE_PATH`); `IOS_APP_STORE_ID` once the App Store entry exists (`docs/deploy/app-release.md`).
- A real iPhone on the current iOS: the screenshot block (Ruling 220), the watermark and screenshot report (221, 222), VoiceOver, and the carried iPhone SE checks. A real Android phone: FLAG_SECURE, the share sheet, the PDF viewer.
- Store listing texts, privacy labels / data-safety form and the privacy URL; the reviewer's sign-in path (Ruling 231); TestFlight / Play closed-testing invites.
- Expo push after the accounts (Ruling 229): built in plan 15 (Rulings 304-327), off until the owner's accounts exist.

### Plan 13 (ordering)

- **SC-7 (Sales Connect):** build the order intake from `docs/order-request-contract.md` (section 7): the receiver making a Sales Order Approval (Customer Portal, channel myGroNext, placed-by partner person, `client_request_id` dedupe), ship-to by SAP address name, bundle lines, an On hold state, line outcomes and approved units, the SAP invoice link (DocNum), change requests to the salesperson, the signed status endpoint, and the `ORDER_KEYS` exchange. Until then `ORDERING_ENABLED=false` in production.
- Owner: confirm the limits of Rulings 250 and 252 and the 3-year order retention (Ruling 267) with the privacy notice.
- Owner: on real devices, the screenshot block on the six ordering screens (Ruling 264).
- Deferred (Ruling 268): counter pickup, per-invoice buy again, order messages on WhatsApp, payment, partner-chosen terms.
- Owner (Ruling 277): is "Received" right while Sales Connect has not yet acknowledged an order, or should the partner see "Sending" until it has?
- Owner: the order confirmation code goes out with the login code's WhatsApp template (Ruling 250), so the message reads like a login code. A template of its own ("code to confirm your order") needs Meta approval; wanted before or after the pilot?
- Sales Connect (Rulings 274-275): sign refusals (400, 413, 422) like every other answer; never send an approved price of 0.00; make the dedupe on `id` a database constraint.

### Plan 14 (PDF source)

- Owner: create the IAM user `mygronext-reader` with the policy in `docs/pdf-store-contract.md` (Ruling 287) and put its key into `core.env`; FortiGate: core VM outbound 443 to `gronext-sap-documents.s3.ap-south-1.amazonaws.com`.
- Owner: the real Crystal PDF check with `pdf-source.js match` (Ruling 291), on one IN and one CN; if the label line says NO, show the text to the team (the label list is one constant).
- Done in the plan 14 review (Ruling 293): a newer upload replaces the published copy after the same checks. Migration 031 goes with the deploy.
- Owner: FortiGate and the core VM must use the same DNS answers for the bucket's FQDN rule (go-live checklist A1).
- Not done (minor): the publisher does not require an INV row's key to sit under `invoices/` and a CN row's under `credit-notes/`; the in-file checks and the reader key's three prefixes bound it.
- Chainguard's free MinIO images keep only `latest`: if the pinned digest is ever gone, re-pin `infra/dev/compose.yml` and `infra/rehearsal/pdf-store.yml` together (development and rehearsal only).

### Plan 15 (push)

- Owner, to switch push on: the list in `docs/push-contract.md` section 6 (Firebase project, its service-account JSON and `google-services.json`; Apple Developer account and the APNs `.p8` key with its key id and team id; VAPID pair; FortiGate egress; the switches on each VM). Ruling 328: direct FCM and APNs, no Expo push.
- Owner (Ruling 331): to show images on an iPhone, an iOS Notification Service Extension (a native target) is needed; not built.
- Owner: real-device checks: Android 13+ prompt and channel, iPhone prompt, lock-screen words, the tap opening the notice, a revoked device going quiet, Safari on a Mac, an iPhone with the portal on the Home Screen.
- Owner: name push tokens in the privacy notice and in the stores' data-safety and privacy-label forms.
- Owner (Ruling 305): confirm push may be on while `PILOT_READ_ONLY` is true.
- Owner (Ruling 316): confirm Order updates pushes by default.
- The Android notification icon is drawn from the mark (white on transparent): owner's eye on a real phone.

### Not in any plan yet

- **SC-6 (Sales Connect, plan 9):** the team feed endpoint and the issue receiver (`docs/team-issues-contract.md`): the Partner Issue changes (source "Partner portal", the six types, In progress, `client_request_id`, the portal user), routing by type, the category heads' read-only list, and the 2-working-day escalation. Until then the worker reads `team.json` and sends to the fake receiver.
- Retention of partner reports: done in plan 5a (Ruling 157, 730 days after resolved by default); the owner confirms the period with the privacy notice.

- Tailwind, TanStack Query, OpenAPI and OpenTelemetry from the architecture stack. (The shared `packages/ui` for design tokens is done: Ruling 210.)
- The security spec's line-by-line human review of auth, RLS and migrations must happen before the pilot; the automated reviews do not replace it.
- The commerce-first direction and the 01-12 schedule are the owner's call.

339. **No watermark (supersedes 222).** The tiled "<card code> · <dd-mm-yyyy>" line over protected screens is removed from the app (the web never had one). Owner, 23-11-2026: "Amazon never does it; I do not want to see it" (asked why the firm code and a date showed on every screen). The screenshot block (Ruling 220), the screenshot report (221) and the app-switcher blur stay; they do not depend on the watermark. `/me` still returns `firm.code` (unused by the app now). Where 238 and 264 say the watermark covers a screen, read: the block and the report. Why: owner's word. Undo: restore `security/Watermark.tsx` and its mount in `Home.tsx` (git history, Ruling 222).

## Ruling 347 (owner 23-11-2026): brand offers are consumer offers, no computed price

The product page's offer cards never show a figure worked out from GroNext's price to the dealer
("Buy for ₹12,800 with cashback", "EMI ₹X a month"): the cashback goes to the reseller's
customer, so subtracting it from the dealer price misleads. Each card states only what the brand
stated: the cashback ("₹1,500 cashback"), how the customer gets it ("to your customer on UPI
payment"), the bill it needs, the banks or UPI apps, the EMI type and tenures, and the last day.
Same for every role. The row is titled "Customer offers". Cost if wrong: dealers lose a quick
"customer pays" figure; a later calculator on the dealer's own selling price can add it back.

## Ruling 370 (owner 23-11-2026): many offer lines are summed up into a few simple cards

HP has 42 lines (bank groups x bill slabs) and Midea one per model, which made a long row of
near-identical cards. The product page now shows at most one card per way the customer pays:
card cashback ("Up to ₹4,000 cashback · bills from ₹39,999 · Axis Bank, HDFC Bank, SBI Card"),
UPI cashback, no-cost EMI, low-cost EMI ("up to 9 months"), then each other benefit in the
brand's words. Lines of several offers on one product are summed the same way, never added
together. A line's "max amount" is not shown until the brands confirm whether it caps the
cashback or the bill (brand-offers research, 23-11). "See all offers" still opens every line.

## Ruling 371 (owner 23-11-2026): You page tiles instead of outlined pills

The owner found the four outlined pill buttons on the You page (Your Orders, Outstanding, Ledger,
Documents) did not look good. They are now 2x2 tiles: white card with a soft shadow, an amber
icon disc, the title, and one line under it. Outstanding shows its live total (red when part is
overdue); the others say what they hold. Same role rules; a hidden tile closes the grid up.

## Ruling 372 (owner 23-11-2026): no code to place an order; Ruling 250 undone

Owner 23-11-2026: "why is otp required to order product!!! donot do that!!!!" Placing an order
never asks for a code, whatever its value or the person's day. Review, then "Send order request"
places it. Gone: `POST /v1/orders/confirm-code`, the code check in submit, the
`ORDER_CONFIRM_ABOVE_INR` setting, the review's `confirmNeeded`/`confirmReason`/`confirmAbove`,
the submit's `code`, the worker's sending of order codes, the `order_confirm` protected screen,
and (migration 040) `auth.order_confirm` with its five functions. The per-order and per-day value
limits stay (`ORDER_MAX_VALUE_INR`, `ORDER_DAY_MAX_VALUE_INR`, Ruling 252), as do 20 orders a
person a day. `dealer.order_request.confirmed_by_code` and the push payload's `confirmedByCode`
stay for the orders placed before; new orders carry `false`. Login codes are unchanged. Undo: git
history (Ruling 250, migration 028).

## Ruling 373 (owner 23-11-2026): a Shop category is a landing page; the filter panel's rows fixed

Owner 23-11-2026: "the IT / CE / HA page is looking very empty", then a screenshot of IT > Aio
at 1500 px with a broken filter panel. Amends 300 (and 106 for the panel). Real data only: every
module comes from `GET /catalogue/products` with filters (shared `shop-landing.ts`, the web and
the app build the same page); no banner art, no stock photo, no invented copy.
(a) **Category page, web and phone.** A band on a light gold wash: the category's name,
"56 products · 4 brands · 44 with customer offers" (the offers part once its read is in, left
out at 0), "See all N products", and on a computer real product photos of its three biggest
item groups. "Shop by type": every item group as a tile with a real product photo of the group
(the icon when none). "Shop by brand": the brand's name as text with its count (decision 105:
no logos), each a list filtered by category and brand. "Shop by price", price roles only: the
ready-made ranges of Ruling 342 that hold at least one product the page has read (both ends
count, as the API filters), GST-inclusive, each opening the list with `minPrice`/`maxPrice`.
Then product rails, each with its count and "See all" to the same list: New arrivals (the
first page's new launches), the biggest item group, With customer offers (`has=offer`), every
other group of 3 or more products (at most 6 group rails), brand rails ("HP in IT") while the
page has fewer than 4 group and brand rails (never a brand that is the whole category), and
"Sold as a bundle" only when the catalogue has bundles. Each rail opens on products not shown
higher up; a rail whose products are all shown above is left out (IT's five new launches are
all laptops, so the Laptop rail opens on other laptops). Cards are the usual product cards:
price for price roles only, "Brand offer" badge, no MRP or discount mark (111), no figure
worked from an offer (347). On a computer the category list is a sticky card and the modules
fill the width, two short rails (3 cards or fewer) sharing a row; on the phone the band and the
type tiles sit in the menu panel and brand, price and rails follow as full-width sheets. About
4 to 9 list reads per category (at most 25 cards each), well inside 120 a minute.
(b) **More under a short list.** A list of one category with a filter and 10 products or fewer
on one page (IT > Aio: 5) shows "More in IT" and "Customer offers in IT" under it, without the
cards already listed; nothing for a search, an offer's products or the whole category.
(c) **Filter panel (web).** The section headings were floated full width, so each row beside
them (its own formatting context) was squeezed to no width: the IT box sat at the Category
heading's right edge with its label wrapped a letter a line (the panel ran down the page), the
price chips and boxes were pushed out of the panel. Headings are now blocks; min and max sit
on one row with Go under them.
(d) **API.** An item group's photo on `/catalogue/home` is the newest item's photo among the
items that have one (was: the newest item's, null when it had none). No shape change.
Why: owner's word. Undo: the Shop panel and the filters.css of git history.

## Ruling 380 (owner 23-11-2026): a cashback by bill slab shows the slab the product reaches

HP's card cashback goes by bill slab (₹1,500 from ₹39,999 … ₹15,000 from ₹1,79,999). Summing it
as "Up to ₹15,000" on a ₹64,000 laptop misled. For a price role the card now shows the slab the
product's GST-inclusive price reaches ("₹2,500 cashback · bills from ₹59,999") and the next one up
("₹4,000 on bills from ₹89,999"); below every slab, or for a role without prices, the lowest
slab. The price only picks the slab; nothing is worked out from it (Ruling 347). The benefit is
now a rounded gold badge on its own line, with the details below (owner: "the yellow marking is
not proper"). A percent cashback is its own card.

## Ruling 385 (owner 23-11-2026): an Outstanding row opens its document, as a ledger row does

On Outstanding (web and phone) an IN, CN or GR row ("IN 105067 · 28-10-2026 · Due 12-12-2026 ·
₹2,71,800.00") opens that document's detail page (status bar, Delivered to / Payment / Summary,
items with photos), exactly as a ledger row does (Ruling 349). The Home "Open bills" cards open it
too; the You page Outstanding card shows totals only and still opens Outstanding.

- Only documents.pdf roles; for others the rows stay plain (no chevron, no request, no error).
- Cheques in hand, receipts, journals and the rolled-up opening lines (Ruling 98) never open.
- A row that opens has a subtle chevron; on the web a hover tint and a pointer cursor, and a click
  anywhere on the row opens it.
- Back returns to Outstanding (or Home) at the same scroll position: the page stays mounted under
  the detail.
- A document not in myGroNext shows the same small line in the row: "Details not available for
  this document".
- The open item's `id` is the open item's own, not the document's (OutstandingResponse carries no
  document id), so the document is found by type and number through the documents search, the
  same look-up as the ledger.
- The shared helpers now take anything with a type and number: `docRowOpens`, `docSearchPath`,
  `pickDoc`, `openItemOpens`, `DOC_MISSING`, `DOC_FAILED`; the Ruling 349 `ledger*` names are
  kept as aliases.

## Ruling 386 (owner 23-11-2026): a few search results are wide rows, with rails under them

Owner 23-11-2026, a screenshot of the search "883tu" at 1500 px (one narrow card, a Filters panel
with only Price, a big empty page): "this looks a lot empty". Amends 373 (b) and 342 for a short
list. Real data only; shared `shop-landing.ts` and `product-offers.ts`, the web and the app alike.
(a) **Wide rows.** A list of 1 to 4 products on one page (`FEW_RESULTS`) shows each as a wide
row instead of a grid card: a big photo, the full name (never cut), brand, item group (a link to
its list) and category, model, part number (when it differs from the model), warranty (left out
when the item master holds a placeholder such as "#"), the bundle's add-ons, one "Customer
offers" line, the price for price roles (GST-inclusive) and Add to cart; "Showing 1 of 1" is
dropped. 5 or more keep the grid. The group, part number, warranty and offers come from the
product's own read (`GET /catalogue/products/:id`, the product page's read and in-memory copy),
so the list API is unchanged: at most 4 extra reads, the product page then opens at once. The
offers line is the shared offer cards (Rulings 370, 380) summed to one line, at most 3 parts then
"+N more" ("₹2,500 card cashback · No-cost EMI"): only what the brand stated, never a figure
worked from the dealer price (347). Before the read is in, the row says "N brand offers".
(b) **Rails under a few results.** "Similar products" (the results' biggest item group, the
first result's brand first, then the nearest price for price roles), "More from <brand>" (the
biggest brand) and "Customer offers in <group>", each with "See all". Ruling 373's "More in
<category>" still serves a short list of one category (no duplicate rails). No rail repeats a
listed product, each opens on products not shown above, and a rail with fewer than 2 products of
its own is left out (this now holds for 373's rails too). Nothing for an offer's products.
(c) **No results.** A search with no results (and no filters) says what to try, then shows the
biggest item groups (Home read), the biggest brands (the list of all products) and New arrivals,
each a ready-made list. A filtered list with no results keeps its line.
(d) **Filters (web).** A list of 4 products or fewer has no side panel on a computer; the
Filters chip and the quick toggles stay on top, and Filters opens the sheet.
No stock, no MRP or discount marks, no role words. Undo: git history of these files.

## Ruling 387 (owner 23-11-2026): a white page, a fuller product page, SAP placeholders hidden

Owner 23-11-2026 on the web product page of HP 15-FD1652TU at 1500 px: "This is empty" (the
photo alone in the left column, Warranty "#") and "Should we change the background to the same
as Amazon, white?". Decisions taken for the owner (owner autonomy, 19-11). Amends 89, 90 and 350
(colours only) and 105 (one point, below). Real data only; the web and the app alike.
(a) **White page.** Through the tokens (`packages/ui` and the web's `tokens.css`, the drift test
green): the page and the app floor are white (`--color-bg`, `--floor-100`, `t.floor`
#FFFFFF); the top bar is white with a hairline under it (no cream band); section bands (the
money band) and filled tiles are a light neutral grey (`--band`, `--tile-50` #F5F5F5); lines are
neutral (`--line-300` #DDDDDD, `--line-200` #EBEBEB) and every card keeps its `line-300` border.
On a phone, white sheets are parted by a `line-300` hairline instead of cream floor bands.
Amber and gold stay as accents only (the logo's "my", the open tab, badges, buttons). Text stays
AA on every surface (tested); the sign-in screens are unchanged.
(b) **Product page.** On a computer two balanced columns: left the photos (thumbnails when there
are several) and "About this item"; right brand, name, chips, price, Add to cart, the customer
offers and the Specifications (left, under the photos, when there is no "About this item"). Under them, across the page: "Similar products" (its item group,
the same brand first, then the nearest GST-inclusive price for price roles), "More from
<brand>" and "Customer offers in <group>", each with "See all", built with Ruling 386's shared
helpers (`underRails`, `similarOrder`, `underItems`): never the product itself, a rail with
fewer than 2 cards left out, each rail opening on cards not shown above. The phone stacks the
same sections. No stock, no MRP or discount, no "Buy for" figure (347).
(c) **About this item** shows the item name's own bracketed list as Sales Connect wrote it, one
point per "/" part ("Intel Core 3 100U", "8Gb", "512Gb Ssd", …), verbatim: no label, unit or
meaning added. A name without such a list shows no section. Decision 105 still holds for the
Specifications table (listed fields only); this is the only use of the name's words.
(d) **Placeholders.** "#", "-", "--", "NA", "N/A", "nil", "0" and "" (trimmed, any case) in the
item master are no value: the API maps model, part number and warranty to null (product, cards,
cart and document lines), and the screens check again (`specValue`), so the row or chip is
left out. Undo: git history of these files.

## Ruling 388 (owner 23-11-2026): screens slide and swipe back, tabs fade, no pull-to-refresh

Owner 23-11-2026: "Swipes back and front animations for iOS and android!!", then "Do not
refresh, as Amazon does not have it." Phone app only; no new dependency (React Native's
`Animated` with the native driver and `PanResponder`), no native rebuild. Decisions taken for
the owner (owner autonomy, 19-11).
(a) **One stack container.** `apps/mobile/src/nav/StackView.tsx` (the rules as pure functions in
`nav/stack.ts`). The screens keep their own state; StackView is given the layers (bottom first)
and reads a push or a pop from their keys. Every layer stays mounted under the top one (its
scroll kept, as before) except `lazy` ones, mounted only while shown or revealed: the You page,
Home under its notices, the cart and the ordering screens (still read fresh when they open).
Used by: the Shop tab (Ruling 131), the document opened from Ledger, Outstanding, Home's open
bills and Documents, the account pages and Report a problem over You, the notices over Home,
and the ordering screens (cart review, orders, an order, "Order sent") over the open tab.
(b) **Push / pop.** A deeper screen slides in from the right, ease-out, while the screen under
it shifts 30% left under a light dim (12%) and a soft edge shadow; Back reverses it. iOS 280 ms;
**Android the same slide at 250 ms** (not the fade-and-rise), so the motion matches the swipe on
both. A change of only the top screen (Ledger to Outstanding, the review to "Order sent") slides
in as a push; a reset to another stack (a tab change) is instant.
(c) **Swipe back** on iOS and Android: a drag that starts in the 24 pt left edge and is clearly
sideways moves the screen with the finger and reveals the one under it; let go past 35% of the
width, or flicked right (0.5 pt/ms), it goes back, otherwise it snaps back. Rails, chips and the
photo gallery further in keep their own drags. Off on a root screen and while the firm picker is
open (the Filters sheet is a native modal, which takes every touch). Nested stacks: the deepest
open one goes back first (a document closes before its page). From a Shop screen opened from
Home, the swipe reveals a plain page (Back goes to Home, not to the Shop menu). With Android
gesture navigation the system takes the edge and sends Back, which runs the same pop.
(d) **Android Back** closes the firm picker, then pops the deepest open stack with the same
motion (a document opened from Ledger, Outstanding or Home now closes to that list, not to You),
then the older chain (tab to Home, then leave the app).
(e) **Tabs** fade in (150 ms), never slide (Amazon does not slide tabs).
(f) **Swipe forward:** none (iOS has none). The product photos already page sideways with dots
(Ruling 387's gallery); screens have chip rows, not segment tabs, so nothing more is added.
(g) **Reduce Motion** (iOS) / Remove animations (Android): push and pop swap at once and tabs
do not fade; a swipe still follows the finger.
(h) **No pull-to-refresh, like Amazon.** No screen has it (none had it before); data still
reloads when a screen is opened. Undo: git history of these files.

## Ruling 391 (owner 23-11-2026): softer login limits; a lock lasts minutes, not a day

Owner 23-11-2026: "A partner not able to log in for 1 day is concerning!" Decisions taken for
the owner (owner autonomy, 19-11). Supersedes the 24-hour lock of Rulings 57 and 62 and the
daily figures of the security design §5 (send limits and global cap); everything else in those
rulings stands (lanes, triggers, `number:unlock`).
(a) **Escalating lock.** Same triggers as before: 3 codes used up by wrong tries, or 9
new-device wrong guesses. Each lock now counts only what happened after the lane's previous
lock (within 24 h), and lasts 15 min; a second lock of that lane within 24 h lasts 1 h; a third
or later 4 h; never longer. A day without a lock starts again at 15 min. Migration 041
(`otp.lock_log`, `auth.verify_otp`); `OTP_LOCK_STEPS_SECONDS` in `@mygronext/shared`.
(b) **Per-number daily limit:** 10 codes in 24 h for trusted and new devices alike (was 5).
New devices keep 1 per 60 s and 3 per 15 min; the IP and subnet limits are unchanged.
(c) **Global cap:** 2000 real codes in 24 h (was 200), set by the sync worker's
`OTP_GLOBAL_DAILY_CAP` (written to `auth.login_control.otp_daily_cap` at start, audited when it
changes). At 70 % and 90 % an alert (`otp_global_cap_70`, severity 2; `otp_global_cap_90`,
severity 1; sent by the alert dispatcher) and a Postgres warning, each at most once a day. Only
at the cap is new-device sign-in paused for everyone; trusted devices go on, as before.
(d) **Clear screens, web and app.** A lock, a code limit longer than the 1-minute resend gap
(on Get code) and a pause each open a wait screen: the exact time left as a live countdown
("Try again in 12 min", from `retryAfterSeconds`), "Call GroNext" (the shared help number,
`CONTACT.phone`) and "Use another number", which becomes "Try again" when the time is up. On
the code step a limit stays a hint, since the code already sent still works. The copy no
longer says "24 hours": "Too many wrong tries, so this number is locked for a short while.
Wait, or call GroNext to unlock it now."
(e) **Unlock from Sales Connect.** A new provisioning event, `user.unlock_login` (personRef,
seq, unlockedBy), on the channel Sales Connect already uses: portal-core lifts the number's lock
in both lanes through `auth.unlock_number` (portal_sync only) and writes a
`provisioning.unlock_login` audit event (who, when, personRef, last 4 digits). Sessions and
trusted devices stay. In Sales Connect, "Unlock myGroNext login" on the Partner User, for the
same approvers as Block and Log out everywhere (Partner User Checker or System Manager, never a
sales role), with a reason.
(f) **Security note.** A code is 8 digits (90 million values) with 3 tries, and a number gets
at most 10 codes a day, so at most 30 guesses a day reach one number: about 1 in 3 million a
day, about 1 in 8,000 a year for an attacker who keeps at it every day, and the IP (5 numbers,
30 codes a day) and subnet limits, the spray breaker and the lock alerts stay in front of that.
Shorter locks do not raise this ceiling; the daily code limit sets it.
(g) **Sessions (checked, unchanged):** a phone session lasts 7 days idle and 30 days at most;
a computer 2 h idle and 12 h at most; a trusted device is remembered for 90 days after last
use, so signing in again from it needs only a code in its own lane. Recommendation (not done):
a 90-day sliding phone session on a trusted device would spare partners the monthly code.
Undo: git history of these files, and a migration restoring 027's bodies.

## Ruling 393 (owner 23-11-2026): the search and the bell share one band

Owner: "search + bell icon is not looking good". The search sat in its own grey band with its
own hairline while the bell sat outside it on white, so the two did not line up. Now one white
band: the field is a filled light-grey pill (#F5F5F5, no border, radius 10, 44pt) and the bell
sits inside the same band at its end, centred on the field; on Home the top bar draws the only
hairline. The Shop screen's own search band is the same white band with its hairline.

## Ruling 394 (owner 23-11-2026): tiles three to a row; the Shop tab as Amazon's menu

Owner 23-11-2026, with a screenshot of Amazon India's iPhone "Menu" tab: "Also what about 3 in a
row for items? Ours is 2 and looks big." Decisions taken for the owner (owner autonomy, 19-11).
Amends 106 and 373 (the phone menu) and 386 (the no-results shortcuts). Real data only; no stock,
quantity, warehouse or cost; prices only for price roles, GST-inclusive; white page (387).
(a) **Tiles, three to a row.** On a phone every tile grid is three to a row and lighter: a real
product photo (contain) in a light #F5F5F5 rounded square of 72–84 px, no card, border or shadow,
and a centred 13 px label of up to 2 lines under it; the count is read out, not shown. This
covers Shop by type, Shop by brand (a brand's tile is a real product photo of the brand from the
products the page has read, its name in the square when none; never a logo, decision 105), the
Home "Shop by category" tiles and the no-results "Popular types" and brands (nine each). Shared
maths: `tileGrid` (3 columns, 10 px gaps, whole-px tiles, photo kept to 84 px; 83 px tiles beside
the rail at 390 px). The You page's four tiles stay 2x2: each carries a sub-line ("Invoices,
credit notes, returns", the live outstanding figure in red when overdue) that would be cut at a
third of 390 px, and four tiles three to a row leave one alone.
(b) **Products stay two a row** on a phone (the name and the price need the width), but compact:
the photo 5:4 instead of square, 13 px 2-line name, 15–16 px price, tighter gaps. Rails show
about 2.5 cards (`railCardWidth`) so the half card says it scrolls.
(c) **Shop tab (phone) as Amazon's menu.** A 96 px left rail of sections, each a real product
photo and its name, the open one white with an amber bar on its left edge, the others #F5F5F5:
Top picks, every category, Brands (while the list of all products has brands) and Customer offers
(while a product has one, or a brand offer is live). Top picks is built from what the data holds
(there is no order count in the catalogue): "Popular types" (the nine biggest item groups),
"New arrivals", the firm's own "Bought before" and "Bundles", each with "See all". A category
shows "See all in <category>" (with the counts once its read is in) at the top of the pane,
then "Shop by type"; its rich landing (Ruling 373: brands, price ranges, rails) follows below
the menu. Brands: "Shop by brand", most products first. Customer offers: "All brand offers",
then "By type" and "By brand" from the facets of `has=offer`, each tile opening that list. Pane
headings carry a dashed rule like Amazon's. The Brand offers and Bundles links that sat above
the menu now live in Customer offers and Top picks. Opening Shop from a category link opens that
category; otherwise Top picks. Two more list reads on opening Shop (all products, has=offer).
(d) **Web.** The layout is unchanged; the tile grids are denser: three to a row at 390 px, about
7 to 8 a row beside the rail at 1500 px (`minmax(112px, 1fr)`), the same light tile and centred
label; brands are photo tiles there too. Product cards on a phone-width page are compact as in (b).
Why: owner's word. Undo: git history of the Shop tiles, `shop-menu.ts` and the catalogue CSS.

## Ruling 392 (owner 23-11-2026): a white sign-in with real photos and real screens

Owner 23-11-2026: "The login page is also not good!! Images not that great!!!" The five slides
were drawn clip-art products on gold podiums on black with big capital headlines baked in; they
clashed with the white app (Ruling 387) and showed nothing real. Decisions taken for the owner
(owner autonomy, 19-11). Amends the direction F hero, the slide art of 58 and 301, and 105's
"never committed" for these five pictures only. The web and the app alike.
(a) **White, Amazon-like.** Phone: the myGroNext lockup (option A) and Help at the top, a
visual band of at most 40% of the screen (a 1080 x 900 picture box, its headline, dots), then
"Sign in", the mobile field and the 56 pt yellow button. `loginLayout()` (app) keeps the form
above the fold on a 390 x 844 phone and smaller (375 x 667, 360 x 640) and, with the keyboard up,
drops the band so "Get code" stays above the keys (tested); the web does the same on touch
phones while the number field has focus. Computer (>= 900 px): the visual on a #F5F5F5 left
column, the card on the right; later steps keep the simple card. The white bar of the later
steps loses its yellow line (a hairline, as the app's top bar). Copy: "Sign in" (was "Welcome,
partner"), "Enter your registered mobile number to get a code.", "New to myGroNext? Ask your
GroNext sales contact." No role words. LockedStep is unchanged (Ruling 391's owner).
(b) **Pictures from real material only.** Catalogue photos (HP, Midea, Toshiba, ASUS, Voltas,
BPL) from the demo catalogue on white tiles, and real myGroNext web screens rendered at phone
size for demo firm Bhavna Sales (product page with its customer offer, search results,
Outstanding, an invoice, the "Need help? Call your GroNext team" card) in a plain phone outline,
on #F5F5F5 with gold/amber accents. Screens: no prices (a role without prices), demo amounts,
a desk line, no person's name or number, no stock, cost or serial. 1080 x 900 WebP (same files
in the app and the web, under 150 KB, a test checks) plus AVIF for the web. The generator
(Playwright + mocked API) is kept outside git with the design screenshots. Brand photos are the
brands' own catalogue photos (114(b)); a brand that objects to its photo on the public sign-in
gets it swapped. Server slides (46, 68) still override the set; whoever sets them follows the
same rule.
(c) **Headline as text.** No word is baked into a picture: the slide's alt is shown under it in
Inter semibold, sentence case (screen readers hear the alt once; the text is hidden from them).
New set: "All your brands in one place", "Customer offers, clear and simple", "Find any product
in a few taps", "Your ledger and invoices, anytime", "Your GroNext team, one call away" (58's
read-only rule still holds: no ordering words, so not "Order in a few taps").
(d) **Carousel.** Moves on every 4 s (`SLIDE_AUTO_MS`), pauses under the pointer, a finger or
keyboard focus and while the page or app is in the background, never moves by itself with Reduce
Motion (`slideAutoAdvance`); swipe, dots (44 pt targets, the current one an amber pill) and the
arrow keys still work. The picture box has a fixed ratio, so nothing jumps while one loads.
(e) **Code step.** Unchanged in behaviour: one field drawn as 4 + 4 boxes with iOS
`oneTimeCode` / Android `sms-otp` / web `one-time-code` autofill and paste of a whole message
(the first 8 digits), now tested on the app too. Undo: git history of these files.

## Ruling 395 (owner 23-11-2026): forgiving search, Amazon style

Owner: "Let's say laptops: you cannot search 'laptop' in such cases. How to do?" On the demo
catalogue "laptop" found 46 products but "laptops", "notebook", "fridge", "geyser" and
"refigerator" found none, and "ac" found 48 unrelated ones ("black", "pack"). Decisions taken
for the owner (owner autonomy, 19-11). Amends 108 (search). No stock, cost or price change; the
per-role card keys are unchanged.
(a) **One normaliser, plurals on the query side.** Shared `search.ts`: `normaliseSearchText`
(lower case, every run of non-letters/digits one space) is used by the sync worker to build
`item.search` and by the API for the query, so "A.C." = "a c" and "Led-TV" = "led tv". A light
stemmer for plurals (laptops -> laptop, batteries -> battery, boxes -> box, machines -> machine)
runs on the query only: a word matches when the word OR its stem occurs in the search text. A
word with a digit (a model or part number) or under 4 letters is never stemmed. The stored text
is unchanged, so no migration and no re-sync.
(b) **Dealer words** (`SEARCH_SYNONYMS`, maintained in code; editing them from Sales Connect is
later work): notebook -> laptop; fridge/frig -> refrigerator; tv/television/smart tv -> LED TV;
ac/aircon/air conditioner/split/window ac -> A.C.; geyser/water heater -> instant heater (and a
storage heater group if one appears); all in one/desktop/pc/computer -> Aio and Desktop;
washer/washing -> washing machine; mixer/grinder/mixie -> mixer grinder; dish washer ->
dishwasher; airfryer -> air fryer; tab/ipad -> tablet; air cooler -> cooler. A dealer word is an
OR: its own text, the meant words as text (when each is 3+ letters) or any item of the item
groups whose name holds the meant words as whole words (or equals them without spaces). A 1-2
letter dealer word ("ac", "tv", "pc") is not also a substring search. Plain "led" is left out
(it already finds LED TVs and monitors by text). Brands need no list: "dell" names DELL
COMMERCIAL by its first word.
(c) **Typos.** Only when a search finds nothing: each word of 4+ letters without a digit that
matches no product is replaced by the most similar word (pg_trgm similarity at least 0.4) among
the item group and brand names, the dealer words and the words of the products' search text
(found through the trigram index), and the corrected search is run. Deterministic, so "Show
more" pages the same way. A search still empty is logged as typed (search_miss).
(d) **Group and brand intent.** When every word names an item group or a brand ("fridge", "hp
laptop") or the whole query does ("instant heaters", "dell commercial"), those products rank
first, after an exact model or part number hit (kept first, never stemmed). The 6-word cap, the
LIKE escaping and the per-role card are unchanged.
(e) **"Showing results for".** The list answer carries `searchFix` (`expanded` for a dealer
word, `corrected` for a typo; absent otherwise). The web and the app show "Showing results for
**refrigerator**" under the count, with "Search instead for <typed words>": the same list with
`exact=1`, which searches the words as typed (no plurals, dealer words or correction). The
results layout of Ruling 386 is unchanged. Undo: git history of `search.ts` and `catalogue.repo.ts`.

## Ruling 396 (owner 23-11-2026): saved copies for speed, and the phone works offline

Owner: "Can we add caching etc to increase speed? And offline storing etc." Decisions taken for
the owner (owner autonomy, 19-11). Amends 43 (the phone kept nothing but tokens) and 83 (the
web's 5-minute copy). Partners still never get stock, serials or cost; prices only for the price
roles, GST-inclusive; no pull-to-refresh anywhere.
(a) **One stale-while-revalidate cache** (`@mygronext/shared` query-cache), used by every data
hook on the phone and the web (`useAccountQuery`, the catalogue reads, the cart). Key = API path
with its query. A held copy shows at once and the server is always asked again; the new answer
swaps in without a flicker (the loading lines show on a first load only). Two asks for one key
share one request. A cart change, an order placed (cart, orders, notifications, the home's
bought-before) and notifications read mark their keys stale; open screens re-read them. A
sync error (not synced, data older than 24 hours, not found) drops the copy and says so, as
before. The web keeps a copy for 30 minutes (was 5) and shows nothing synced over 24 hours ago.
(b) **ETag / conditional GET.** The read-only JSON reads (catalogue home, lists, product, offers,
offer, notifications; outstanding, account summary, home credit, ledger, documents list,
summary and detail) answer with `ETag: W/"…"` and 304 on a matching If-None-Match. The tag
hashes the person, the firm and the role with the body, so one firm's (or role's) tag never
matches another's reply even when the bytes are the same. Catalogue-side reads carry
`Cache-Control: private, no-cache` (always re-checked, never kept by a shared proxy). The money
reads keep `no-store` with the ETag: the apps send If-None-Match from their own cache, and no
browser or phone HTTP cache writes a statement to disk in plain text. The web reads with
`cache: 'no-store'` and its in-memory tag; the phone with its own tag.
(c) **Fetch ahead.** The first 4 cards of a list or rail have their product page fetched ahead
(at most 4 in any 5 seconds over the whole app; a page held fresh is not fetched again);
hovering or focusing a card on the web fetches it. The web skips this on mobile data or Data
Saver (navigator.connection); the phone cannot tell Wi-Fi without a new dependency, so it counts
as an unknown network and the cap keeps it small.
(d) **Photos.** A photo's id changes when its bytes do, so the phone asks for photos with
`cache: 'force-cache'` (iOS uses its disk copy at any age, offline too); Android's image pipeline
keeps its own disk cache by URL. No extra file cache was needed.
(e) **Offline on the phone.** The copies of the catalogue, product, offers, cart, who is signed
in, and the account's money reads (outstanding, summary, ledger, documents, invoice detail,
notifications) are saved in one file in the app's private documents, `offline/cache.bin`,
ENCRYPTED with AES-256-GCM (@noble/ciphers, already in the lockfile store; no new native module).
The key is 32 random bytes (the platform's getRandomValues, else expo's native UUIDs hashed;
never a non-secure generator) held only in the Keychain / Keystore through token-store.ts,
this device only; the file's additional data binds it to the session (a hash of the bearer), so
another session's file never opens and is removed. Never saved: OTPs or tokens (only the
Keychain holds those), devices, team, issues, orders, login data. Copies older than 7 days are
not loaded. The app opens on the saved copies without a connection (only on a network error,
only this session's file) and shows a slim bar "You’re offline · showing saved info from
dd-mm hh:mm"; each money screen keeps its own "as of" time. The cart may be changed offline:
the changes are kept (encrypted, at most 50) and sent in order once online; a product not yet in
the cart shows as "added on this phone" until then. **Placing an order needs a connection**:
Proceed to review and Send order request are disabled offline with "Connect to the internet to
place the order"; an order is never queued or sent later.
(f) **Wipes.** Log out, any 401 (session revoked, device removed, signed out elsewhere), a firm
switch and no session at start drop every copy: memory, the file and its key (photos may stay in
the system image cache; their ids say nothing about a firm). The web keeps everything in memory
only (never browser storage, never the HTTP disk cache) and clears it on log out and firm switch.
Undo: git history of `query-cache.ts`, `etag.hook.ts`, `apps/mobile/src/offline/` and the two
`useAccountQuery.ts`.

## Ruling 397 (owner 23-11-2026): order steps; which approval is pending is never shown

Owner: "I want these types: approved, punched, rejected, partially approved … I want to see in the app how it will
look", then "No, I do not want to show which approval is pending!!!!". Supersedes Ruling 254's "past steps only" for
the tracker; Ruling 254's "never a reason, never an approver" stands and is widened.
(a) **States.** Contract v2 (`docs/order-request-contract.md` §5) adds two states and nothing else:
`part_approved` (the SOA is Pending, its terms are entered, and of the approvals it needs, credit and each category
not N/A, at least one is Approved and one still Pending) and `confirmed` (the SOA is submitted as Punched, a SAP
Sales Order exists, no invoice yet). **Which approval is done or pending is never sent, stored or shown (owner)**:
no credit / price / category list, no "Credit done, price pending", no approver, reason, comment, credit figure,
stock, warehouse or SAP Sales Order number. Migration 042 allows the two states in `order_request.state`,
`order_event.state` and `notification.order_state`; no column is added.
(b) **Versions.** The status request carries the highest answer version the portal reads (`v: 2`); Sales Connect
answers in that version, mapping `part_approved` to `received` and `confirmed` to `approved` for a v1 request. The
portal reads v1 and v2 answers; a v1 answer with a v2 state, any unknown field (an `approvals` list, an approver)
or a stock-like key refuses the whole answer, as before. Deploy Sales Connect first. Push, change and acks stay v1.
(c) **Words and chips.** Received (grey), Partially approved (amber, "Some approvals are done. We'll update you
soon."), Approved (green), Order confirmed (green, dated), On hold (amber), Billed in part / Billed (green with a
check), Declined by GroNext (red, "… Your GroNext team will call you.", no reason), Cancelled (grey). A notice per
new state, as for the others. No role words, no names. `ORDER_STATE_TONE` in @mygronext/shared is the one table for
the web and the app.
(d) **Tracker.** Amazon-like, on the order page of the web and the app: Received → Approved → Order confirmed →
Billed → Delivered (Delivered only while deliveries are on). Every step is shown; the done ones green with a check
and their time, the one the order is on in amber with its part-way word ("Partially approved", "On hold", "Billed
in part", "Dispatched") and nothing under it, the ones to come hollow grey. A declined or cancelled order shows the
steps it reached and ends with a red (declined) or grey (cancelled) step; an order GroNext never received has no
tracker. Vertical on a phone, across from 768 px on the web. An order billed under v1 shows Order confirmed as passed
without a time. Undo: revert this branch's merge (the 042 constraints accept the v1 states, so no data changes).

## Ruling 398 (owner 23-11-2026): usage events, recorded for analysis; no opt-out

Owner: "OK, do it" (first-party usage events so GroNext can analyse dealer behaviour later; schemes come
later), then "There must be NO option to opt out". Decisions taken for the owner (owner autonomy, 19-11).
Extends decision 108 (the zero-result counter stays; the search event adds who searched).
(a) **What is recorded.** Business-level events only, never a micro-interaction (no swipe, scroll or
photo-gallery counts). Server-side, where the API already holds the request: `login` (success),
`search` (the words normalised, at most 120 characters, the result count, whether they were widened or
corrected, exact or not; first page only; the same words by the same person within 5 minutes are one
search), `cart_add` / `cart_qty` / `cart_remove` (the product and units; Buy again: the order and the lines
added), `order_placed` (the order id and its line count only; the value is in the order), `document_download`
(the document and its type IN / CN / GR), `ledger_download`. Client-side, when the screen is actually
shown: `session_resume` (the app or the tab opened on a saved session, or back after 30 minutes away),
`product_view`, `category_view`, `group_view`, `brand_view` (a product list's category, groups and brands;
never for a search), `offer_view`, `offer_list_view`, `order_view`, `document_view`, `ledger_view`,
`outstanding_view`, `notification_open` (the API keeps the notice's kind). Reserved, never recorded until
the scheme ruling: `scheme_view`, `scheme_join`, `scheme_progress_view` (the table already accepts them;
POST /v1/events drops them). One list: `USAGE_EVENT_KINDS` in `@mygronext/shared` (`usage.ts`).
(b) **Never in an event:** a price, stock, cost or amount, a location, contacts, a device fingerprint or an
IP address (the IP stays only in the normal access logs), and no free text but the search words. Each
kind's props are a strict schema (`USAGE_PROPS`), at most 1 KB, with a key blocklist (price, stock, cost,
amount, total, value, location, ip ...) on top.
(c) **Views are client-side** (instead of a "prefetch" header): the same reads feed the Home, the top bar and
the badges (outstanding, ledger), the product pages are fetched ahead (Ruling 396) and joined by a screen
that opens meanwhile, so a GET is never a view. A fetch ahead records nothing; the screen records once
when shown (a re-render within 2 seconds is the same view).
(d) **Storage** (migration 043): `analytics.event` (id, occurred_at = server time, firm, person, the
login's device record id, client web | app, kind, subject type and id, props jsonb, request id),
indexed on (firm, time), (kind, time) and time; not partitioned (a few hundred dealers). FORCE RLS with a
single INSERT policy for `portal_api` and an INSERT-only grant: a partner session can never read an
event, its own included. `portal_sync` is the reporting role (reads, deletes); auth and owner see
nothing. Views for later dashboards, `portal_sync` only, `security_invoker`: `daily_active_dealers`,
`zero_result_searches` (30 days), `product_views_vs_orders` (30 days) and `cart_abandonment` (no order
within 7 days of the day's first add).
(e) **Never slows or fails a request.** The API queues events in memory and writes them in batches of
200 with one INSERT, every second, on its own one-connection pool with a 2-second statement timeout; at
2,000 waiting, new events are dropped; a failed write drops its batch; both are counted and logged with
counts only. POST /v1/events takes at most 50 events, is rate limited per session in its own bucket (12 a
minute), answers 204, and drops silently any event of a kind not allowed, a shape that is wrong, a screen
the role cannot open, or a subject the person may not see (another firm's order or document, an unknown
product, a notice the centre would not show).
(f) **The phone offline** (Ruling 396): events wait with the encrypted saved copies (`/usage/pending`,
at most 200, the oldest dropped, older than 7 days not sent) and go once online, with the time they
waited; log out, any 401 and a firm switch wipe them with every other copy. The web keeps them in memory
only and wipes them on log out and firm switch.
(g) **Retention:** 24 months, then the worker deletes them daily at 03:25 IST
(`USAGE_RETENTION_MONTHS`, 1-120). **Export:** `pnpm admin usage:export --days N --out <file.csv>` writes
the last N days as CSV for Excel (IST time, firm code and name, product or offer name; a cell starting
with = + - @ is quoted against formulas), mode 600, audited with the row count.
(h) **Privacy, no opt-out (owner).** The consent text (`PRIVACY_NOTICE.en`, now version `pilot-2`, so
everyone agrees again once) adds in plain words: "myGroNext records which products, offers and documents
you view, what you search for and what you order, to improve our service. This is part of how myGroNext
works. We never sell it or share it with other companies." No setting, toggle or "turn off analytics"
anywhere. The consent step on the web and the phone links "Read the full privacy notice" to a page
showing the owner's full notice (`FULL_PRIVACY_NOTICE_MD` in `@mygronext/shared`, from
`partner-portal/legal/myGroNext Privacy Notice.md`; its [placeholders] stay until the owner fills them).
The consent mechanism is unchanged: only "I agree" continues. "partner portal" left the consent step.
Undo: revert this branch's merge; `DROP SCHEMA analytics CASCADE` drops the data.

## Ruling 399 (owner 23-11-2026): no ledger in myGroNext

Owner: "We need to delete ledger in myGroNext, we do not want to show that! At times there can be TDS
etc. entries pending, in rare cases." Decisions taken for the owner (owner autonomy, 19-11).
(a) **What dealers no longer see, on the web and the phone, for every role.** The Ledger page (running
balance, opening and closing, the period picker, "What the codes mean") and its PDF download; the Ledger
tab on the web and the Ledger button on the phone's You page; on Home the Receipts, Journals and
Statement tiles and "Recent activity" with "See full ledger" (every role now sees "Recent documents",
as Purchaser and Viewer already did); on Outstanding the "Last payment" card and the R15 line "Less
cheques in hand, already credited in ledger: ... = Ledger balance ..." (Ruling 99); on Account the
"Statements" shortcut, "This financial year" (purchases, credits and payments added up from the ledger)
and "Recent receipts". An old `#ledger` link opens Home. Amends Rulings 79, 99, 130, 212 (the ledger
part), 349 (ledger rows) and 348 (the You buttons).
(b) **The API cannot give it out.** `GET /v1/ledger` and `GET /v1/ledger/pdf` are removed (the
controller, the PDF renderer, `buildLedger`, `ledgerHeader`; pdfkit, @fontsource/inter and the logo
asset left the API), so both answer 404 to every role and with no session (pinned in the access matrix,
Ruling 266; the route registry lost both). `GET /v1/account/outstanding` no longer carries
`ledgerBalance` or `tiesToLedger`; the shared schema drops them, so an older API's answer still parses.
(c) **Outstanding is unchanged otherwise, and does not depend on the ledger.** Its total, buckets
(overdue, due in 7 days, later, cheques in hand), the Home "Your account" card, the summary and
/v1/home/credit are all worked out from the open items (open documents and cheques in hand), never from
ledger lines: kept. The rolled "Opening balance (before 1-Apr-2026)" line is an open-items line (the
documents still open from before DATA_START), not the ledger's opening balance: kept. Conservative
reading: anything summed from ledger lines (balance, tie, last payment, the year's tally, receipt
amounts) is gone, because a pending TDS or JE entry could make it look wrong.
(d) **Permissions.** `ledger.view` and `ledger.pdf` are gone. The one thing `ledger.view` still covered,
the "Payment received" notice, moves to a new `receipts.view` with the same audience (Owner, Accounts),
so nobody gains or loses a notice. The notice now opens Outstanding (link `{ page: 'outstanding' }`
replaces `{ page: 'ledger' }`) and reads "Dated dd-mm-yyyy. Thank you." instead of "It is in your
ledger." Its title and its WhatsApp/e-mail parameters (RCT number and date) are unchanged.
(e) **Usage events (Ruling 398).** `ledger_view` and `ledger_download` are retired: never recorded
again, dropped by POST /v1/events, listed as `RETIRED_EVENT_KINDS`. They stay in `USAGE_EVENT_KINDS` and
in migration 043's check so rows already written still read back; no migration.
(f) **Offline copies (Ruling 396).** `/ledger` is off the phone's persist list. A ledger copy an older
build saved is not loaded and is wiped from the encrypted file at start (`hydrate` rewrites the file
when it finds a key it may no longer keep). A ledger PDF an older build left in `cache/pdf/` goes with
the folder, which is emptied at every start.
(g) **Sync worker: unchanged.** `dealer.ledger_line` is still synced: it is not only for the ledger
screen. It feeds the "Payment received" notices (derive), the check that hides a notice whose receipt
was cancelled, the related documents of a document's detail (Ruling 351: "Against IN ..."), and the
Outstanding-to-ledger tie (`os_ledger_gap`, an internal staff alert). Tables and migrations kept; no
destructive migration.
(h) **Words.** The login slide reads "Your invoices and outstanding, anytime"; the help line reads
"Questions about a bill or a payment?". Privacy notice (code and the owner's file, kept chmod 600):
"documents and statements you download" became "documents you download", and "see your firm's orders,
documents and ledger" became "... documents and outstanding". "Ledger" stays where it names GroNext's
records (what GroNext holds, keeps and runs the account from). The short consent text did not change,
so its version stays `pilot-2`. The "Ledger mismatch" problem type stays: a dealer may still report
that our figures differ from their books. The screenshot audit still accepts `ledger` from an older build.
Undo: revert this branch's merge.

## Ruling 400 (owner 23-11-2026): Wish List and Save for later, Amazon style

Owner: an Amazon-style Wish List and "Save for later" in the cart. Decisions taken for the owner (owner
autonomy, 19-11).
(a) **Wish List.** A heart, "Add to Wish List" / "On your Wish List", on the product page, and a small heart
on product cards and search rows (web) beside the card's link, never inside it. "Your Wish List" opens
from the account menu and the Account page (web, `#wishlist`) and from a You tile (phone). Each row: photo,
name, brand and model, the price as on a card (only `catalogue.price` roles get a price key, decision 102;
`priceWithheld: 'stale'` over 24 hours; prices shown are logged, Ruling 114), "Add to cart" (the cart's
own POST /v1/cart/lines, one unit) and "Remove". A product no longer in the feed (hidden, unlisted or, with
Ruling 340, at zero stock) stays on the list with its saved name as "Currently unavailable" (the owner's
words, used on the Wish List only), no product link and Add to cart disabled. Every role keeps a Wish
List (`catalogue.view`), also while ordering is off; a role that cannot order (accounts, viewer) never
sees Add to cart. At most 200 products (`WISHLIST_MAX`; 422 `wishlist_full`); adding one already there
changes nothing.
(b) **Save for later.** Each cart line has "Save for later": the line leaves the cart for a "Saved for
later (n products)" section under the cart, with its units (merged with a saved line of the same product,
at most 50). Each saved line: "Move to cart" (back with its units through the cart's own add: price on
request and the cart's 20 lines refuse as in the cart) and "Delete". A bundle follows the cart: it is read
from the main item at read time, so a saved line shows its bundle as the cart would. A line no longer
offered cannot be saved; a saved line whose product left the feed says "No longer offered by GroNext."
(the cart's words, never a stock word) and cannot move. At most 200 saved lines (422 `saved_full`).
Owner and Purchaser only (`orders.place`), and only while ordering is on (404 otherwise), as the cart.
Sending the order keeps the saved lines.
(c) **Storage** (migration 044): `dealer.wish_item` and `dealer.saved_line`, per person per firm exactly as
the cart (firm by FORCE RLS `dealer_scope` on `app.dealer_id`, person by `person_id`), keyed by the item
code so a product that leaves and comes back keeps its row; the name and brand are kept for the
"Currently unavailable" row. `portal_api` reads and writes; `portal_sync` reads and deletes; both purged
with the firm's account data (Ruling 267).
(d) **Offline** (Ruling 396): `/wishlist` is a saved copy (encrypted on the phone, wiped on log out, a 401
and a firm switch); the saved lines ride in the cart's copy. A Wish List or Save for later change needs a
connection: offline it shows the usual "No connection" text and nothing waits to be sent (only cart
changes wait on the phone). Add to cart from the Wish List is a cart change and waits as one.
(e) **Usage events** (Ruling 398): `wishlist_add`, `wishlist_remove` (the product; none when it left the
feed), `save_for_later` and `move_to_cart` (the product and units). Deleting a saved line records none.
The privacy notice (shared text and the owner's file) now says "items you add to or remove from your cart
or wish list". Every change is audited.
(f) **Access matrix** (Ruling 266): GET, POST /v1/wishlist and DELETE /v1/wishlist/:id for every role;
POST /v1/cart/lines/:id/save, POST /v1/cart/saved/:id/move and DELETE /v1/cart/saved/:id for Owner and
Purchaser. The phone's Wish List page is screenshot-protected under its own name (`wishlist`).
Undo: revert this branch's merge; `DROP TABLE dealer.wish_item, dealer.saved_line` drops the data.

## Ruling 401 (owner 23-11-2026): Letters, and one file viewer for letters and documents

Owner: GroNext's scheme letters and the brands' letters and circulars go to dealers in myGroNext; a letter
and an invoice, credit note or goods return open ON the web page, with Download kept. Decisions taken for
the owner (owner autonomy, 19-11). Contract: `docs/letters-contract.md` (v1).
(a) **Sales Connect publishes** a Partner Letter (title, kind GroNext scheme / Brand scheme / Price change /
Launch / Policy / Other, optional brand and category, letter date, optional valid from / till, 1-5 PDF or
image files of at most 20 MB each, a short note) for an audience: all myGroNext firms, a brand's dealers
(bought it in the last N months), territories, a category, or chosen firms. Draft, Awaiting Approval,
Published, Withdrawn; the maker never approves their own; the approver must tick "OK to show to dealers";
roles as Brand Offers. Read counts ("Firms opened", "Firms downloaded") come back from myGroNext.
(b) **Feed** (SC-8, catalogue keys, `X-Catalogue-*`): only published, ticked, not withdrawn letters, with
their firm list; a withdrawn or ended-over-a-year letter leaves the feed and the portal deletes it with its
files and audience at the next sync. Files are fetched one by one (signed), checked for size, sha-256 and
type by their first bytes, and kept in the portal database; a letter shows only when all its files are
held. Read counts go back with their own keys (`LETTER_READS_KEYS`, Ruling 155), counts only.
(c) **Who sees it.** Owner and Purchaser (`letters.view`; a letter may carry prices). The audience is
enforced by Postgres RLS (`catalogue.letter`: all firms, or a `dealer.letter_firm` row of the session firm);
another firm's letter or file is 404 like a missing one. Files are served only by the API
(`GET /v1/letters/:id/files/:fileId`), never a Sales Connect or public link, within the download budget.
(d) **Screens.** Web `#letters` (Home tab; Account link) and the phone's Letters page over You (a tile for
Owner and Purchaser): chips by kind and by brand, Current then Older (valid till passed; kept 12 months),
a brand tile with the brand's initials (no logos are synced) or the GroNext mark, an amber dot on an
unread current letter (per person; opening marks it read). Home shows "New letters" (at most 3) only
when there are unread current letters. A new letter is an in-app notice ("New letter from <brand or
GroNext>", never WhatsApp or SMS) that opens the letter; the notice hides when the letter is gone. The
phone's Letters page is not screenshot-protected (a dealer may keep and pass on a letter).
(e) **One file viewer** (web): a letter's files and an IN / CN / GR PDF ("View PDF" on the document) open
on the page: a PDF in a frame (the browser's own PDF view), a picture as an image; Download (and Share
where the browser can share a file) beside it. `?as=view` answers inline with `frame-ancestors 'self'`
and `X-Frame-Options: SAMEORIGIN` for that answer only; nginx serves just those two file routes without
the portal CSP header (its own HSTS, nosniff, referrer), and the portal CSP allows `frame-src 'self'`.
The phone keeps the system viewer and Share (through `pdf.ts`, now also for pictures); a letter's picture
also shows in the app.
(f) **Offline** (Ruling 396): the letters list and a letter are saved copies; a letter's file never is.
(g) **Usage events** (Ruling 398): `letter_view` (the screen) and `letter_download` (the file as a
download, with its type). The privacy notice (shared text and the owner's file) says "customer offers,
orders, documents and letters you open".
(h) **Storage** (migration 045): the content in the catalogue schema (`catalogue.letter`,
`catalogue.letter_file` with the bytes, `catalogue.letter_sync_state`; RLS by audience on the first two),
the per-firm rows in the dealer schema with the canonical firm key (`dealer.letter_firm`, the audience;
`dealer.letter_read`, the read marks, written by the API only after it read the letter through RLS). Both
dealer tables go with a retired firm's account data (Ruling 267). `portal_sync` writes the rest. The
notice kind `letter` (ref = the letter code).
(i) **Access matrix** (Ruling 266): GET /v1/letters, /v1/letters/:id and /v1/letters/:id/files/:fileId for
Owner and Purchaser; every other cell unchanged.

## Ruling 407 (owner 23-11-2026): product photos on a light grey box, Amazon style

Owner: "Background of item is grey like Amazon, that would be better, right?" Yes. Every product photo
shown as a tile or thumbnail (Shop grid, search results, Home rails, offer product lists, Wish List, cart
and Save for later, order and document lines, the product page gallery) sits on one light neutral grey
box, `photoBg` `#F7F7F7` (`t.photoBg` in @mygronext/ui, `--photo-bg` in the web's tokens.css; the drift
test keeps them equal). The photo is `contain` (never cropped), centred, with a small inset (8% on the
web, 88% box on the phone) and the existing aspect ratios; on the web a white product shot blends into
the grey (multiply). A missing photo shows its glyph or brand name on the same grey box. The page and the
text under a tile stay white (Ruling 387). Decorative only: text on the box (a brand name) is still AA.
Skeletons stay distinct: Ruling 406's `skeleton.fill` is `#DDE1E1`, darker than the photo grey.
Undo: revert this branch's merge.

## Ruling 410 (owner 23-11-2026): Amazon's grey-white page and yellow buttons

Owner: "Amazon is grey-white with yellow buttons etc; ours is pure white." This amends Ruling 387's
white page (and the white top bar of Rulings 350 and 393). The page behind the content, on Home, Shop,
lists and the cart, is Amazon's grey-white `pageBg` `#EAEDED`; content sits in white cards and sheets
(`cardBg`) with an 8px gap (`cardGap`) between them, as on Amazon's Home and lists. The product page keeps
its white body with grey separators. The top bar and the search band are the light `searchBand`
(`#EAEDED`, a hairline under it) and the search field is white with a light grey edge. Buttons follow
Amazon, not the brand: "Add to cart" and the other main buttons are `btnPrimary` `#FFD814` (pressed
`#F7CA00`); the stronger step ("Proceed to review", "Send order request", "Buy again", "Buy it again")
is `btnBuy` `#FFA41C` (pressed `#FA8900`); both with dark text `btnText` `#0F1111` (13.5:1 and 9.6:1,
AA); secondary buttons are white `btnSecondary` with a `btnSecondaryEdge` `#D5D9D9` border. GroNext amber
`#F8A90D` stays for brand marks (the logo's "my"), links and accents, badges and the active tab, never a
button. Photo boxes stay `photoBg` `#F7F7F7` inside the white cards (Ruling 407). The sign-in screens
(direction F) are unchanged. Light mode only; no dark mode, no pull-to-refresh.
Tokens are the single place these colours live: `t.*` in @mygronext/ui (the app's theme.ts re-exports
it) and the matching CSS custom properties in apps/web/src/styles/tokens.css (`--page-bg`, `--card-bg`,
`--card-gap`, `--search-band`, `--btn-primary`, `--btn-primary-pressed`, `--btn-buy`, `--btn-buy-pressed`,
`--btn-text`, `--btn-secondary`, `--btn-secondary-edge`, `--btn-secondary-pressed`); the drift test keeps
them equal. The older names now carry the new values (`--color-bg`, `--floor-100`, `t.floor`, `light.bg`
= page; `--color-primary` / `light.primary` = btnPrimary; `--color-cta` / `light.cta` = btnBuy); new
screens use the new names. The list is in docs/design-tokens.md. Undo: revert this branch's merge.

## Ruling 412 (owner 23-11-2026): swipe back inside a document; Pickup address on a goods return

Owner 23-11-2026, on the iPhone build of demo/deliveries: inside a document opened from
Documents, a swipe from the left edge did nothing; and "in goods return it is pickup address".
Decisions taken for the owner (owner autonomy, 19-11). Amends Ruling 388 (c) and Ruling 351.
(a) **Cause.** The back registry was right (the Documents stack takes the swipe before the page
under it; checked with the real screens under react-native-web). On iOS the document's
ScrollView starts to scroll as soon as the thumb moves a little up or down, and React Native's
ScrollView then takes the touch and never gives it back (`_handleResponderTerminationRequest`),
so a stack that waited for 10 pt sideways lost the swipe. Also PanResponder's `x0` is 0 until a
grant, so the 24 pt edge rule never applied (any sideways drag counted).
(b) **Fix.** StackView tracks the touch from its start (`startTouch`, `moveTouch` in
`nav/stack.ts`), applies the 24 pt edge rule on it, and also answers the scroll negotiation
first (`onScrollShouldSetResponderCapture`): a drag that started in the left edge and goes right
at least as much as up or down is the back swipe (`claimOnScroll`). A scroll down from the edge
stays a scroll; rails and the photo gallery further in keep their drags (as Ruling 388 meant).
(c) **Related documents.** A related document opened inside a document is a screen of its own on
a stack: a swipe or Android Back returns to the previous document, as the back arrow does.
(d) **Address box title** (web and phone, the same shared `shipToTitle`): GR "Pickup address"
(goods are collected from the dealer); CN "Your address" (a credit note is not delivered); IN
unchanged ("Delivered to" its own ship-to, else "Your delivery address"). The accessibility
label follows the title. Undo: git history of these files.

## Ruling 414 (owner 23-11-2026): app shortcuts (long-press the app icon)

Owner: "Add app shortcuts" like Amazon. Long-press the app icon for four quick actions, in this order:
**Search** (Home with the search box focused), **Orders** (the orders list), **Wish List**, **Cart**. One
list in @mygronext/shared (`APP_SHORTCUTS`) feeds the phone and the web.
(a) **Phone, no library**: no quick-actions library is in the lockfile, so the in-repo config plugin
`apps/mobile/plugins/app-shortcuts.ts` (applied in app.config.ts) writes them at `expo prebuild`: iOS
`UIApplicationShortcutItems` (SF Symbols magnifyingglass, shippingbox, heart, cart) and Android static
shortcuts (`res/xml/app_shortcuts.xml`, the main activity's `android.app.shortcuts` meta-data, simple
vector icons, labels in strings.xml). The app gets the URL scheme `mygronext`; each shortcut opens
`mygronext://search|orders|wishlist|cart`. On iOS (SDK 58 runs the scene life cycle) the plugin adds the
handling to `SceneDelegate.swift`: while the app runs it opens the link (React Native's Linking `url`
event); on a cold start it hands the link to JS as the `shortcutUrl` initial prop, because a `url` event
sent before JS is up is lost. Android's intents carry the link to MainActivity (`getInitialURL` / `url`).
(b) **Signed in first**: App.tsx puts every link into a memory-only inbox; only the signed-in Home takes
it, so a shortcut used while signed out opens after sign-in. Only those four exact links are read (no
path, query or fragment); any other `mygronext://` link does nothing.
(c) **By role** (static shortcuts cannot depend on the role): Orders needs `orders.view` with ordering
on, Cart needs `orders.place` with ordering on, Search needs the catalogue; otherwise the shortcut opens
Home. Wish List is every role's (Ruling 400). Orders opens over the You tab, as from the You page.
(d) **Web**: `manifest.webmanifest` gets the same four `shortcuts` (`/#search`, `/#orders`,
`/#wishlist`, `/#cart`, the 192 icon). New route `#search` = Home with the band search focused; the
other three already existed and already fall back to Home for a role that may not open them. The
sign-in page keeps the address, so the target opens after sign-in.
(e) **Build**: the native part only exists after a prebuild; the iPhone build must run
`expo prebuild --clean` once (Info.plist, SceneDelegate.swift, the URL scheme). No server change, no
access change: every target keeps its existing role checks.
Undo: revert this branch's merge (and prebuild --clean again).

## Ruling 408 (owner 23-11-2026): product badges, Amazon style

Owner: small badges on product cards and on the product page, as Amazon has them: New, Bestseller, Back
in stock, Bundle and Offer. Decided on the owner's behalf where he left a choice (marked *).

(a) **What each badge means** (`packages/shared/src/badges.ts`, one copy for the API, web and phone).
**Offer**: a live brand offer covers the product (decision 121's `offerCount > 0`, only while the offers
feed is fresh, decision 123); the badge never carries a price, a saving or "Buy for" (Ruling 347).
**Bestseller**: see (b). **New**: decision 109's new launch, reused as is (created in Sales Connect in the
last 60 days). **Back in stock**: see (c). **Bundle**: decision 122's live bundle, now a badge like the
others (the "+ add-on" line under the name stays).

(b) **Bestseller.** Source: SAP invoices, read-only, through the worker's own `SapReader` (the same path
as "bought before", decision 109), one aggregate `SELECT` every 6 hours and once at start
(`BESTSELLER_SQL`): units invoiced (`SUM(INV1.Quantity)`) and distinct buying cards per item over the last
30 IST days. Left out exactly as Sales Connect's `EXCLUDED_SQL`: internal transfers (BP group 109, a
`[0-9][0-9]INT%` series, partner GSTIN = our own), Replacement (sales person 17), cancelled invoices and
their cancellation documents (`CANCELED <> 'N'`), service documents, and lines with no price or no
quantity. Rule (`rankBestsellers`): an item needs at least **3 different firms** (one big order never
makes a bestseller); then, within its **item group**, the top **10%** of the group's listed products
(rounded up, at least 1) by units, ties by firms then item code. Items not listed are ignored. The raw
aggregate stays with the worker (`catalogue.item_sales`, `catalogue.sales_state`; `portal_api` cannot
read them); only the result `catalogue.bestseller (item_code, group_rank, computed_at)` is readable by the
API, and partners get only `isBestseller: true/false` (never a rank, unit count or firm count). The ranks
are worked out again after every catalogue run, so a product that leaves or joins its group moves the
group's ranks at once. A run over **2 days** old shows no bestseller at all (fail closed). _Why the
worker and not the Sales Connect affinity feed (`feat/fbt-order-help-fbt`, a new SC-2 kind)_: that feed is
not merged and its contract is still moving; the worker already reads SAP read-only for bought before, so
no new key, feed or Sales Connect change is needed. Should the affinity job later carry ranks, the API
reads the same table. This amends decision 108 ("no sort by popularity") only by a **filter**: `best=1`
lists bestsellers; there is still no popularity sort, and decision 111's "N bought" stays banned.

(c) **Back in stock.** The catalogue sync records, per item code, when it left the catalogue (gone from
a good feed: out of stock under Ruling 340, or hidden/unlisted) and when it came back
(`catalogue.item_presence (code, gone_at, back_at)`, migration 051). A product shows **Back in stock**
for **7 IST days** after it came back. A brand-new code never seen before is New, not Back in stock. Gone
codes are forgotten after a year. No quantity or range is ever stored or sent: the only stock wording
partners see is this one badge (amends Ruling 340's "no stock wording" and decision 111 for this badge
only; `BANNED_CATALOGUE_WORDS` stays for every other text, and the page copy tests check the page without
the badges). The card field is `isBack` (no stock word in any contract key: the `no-stock-fields` test).

(d) **Display.** A card shows **at most two**, by priority **Offer > Bestseller > New > Back in stock >
Bundle*** (Offer first because it is the brand's live money for the partner's customer; Bundle last
because the "+ add-on" line already says it). The product page shows every badge that applies, in that
order, under the name. Cards: the Shop grid, search results (cards and wide rows), Home rails, offer
product lists, the Bundles list and the Wish List (whose lines carry `badges`, highest first; none when
the product is no longer listed). Look: small rounded labels (4px radius, 11px semibold, sentence case),
stacked at the **top-left of the photo box** clear of the Wish List heart; colours are theme tokens only
(`badge` in @mygronext/ui, `--badge-*` in tokens.css, kept equal by the drift test): Offer deep red
`#B3123B`, Bestseller dark amber-brown `#7A3E00`, New green `#0A6B4F`, Back in stock blue `#1D5EA8`, all
with white text (6.5:1 to 8.3:1), Bundle grey `#E6E9EA` with ink text (15.5:1). None is yellow, so a
badge never looks like a button (owner 23-11: buttons are Amazon yellow). Ruling 343's bottom "N brand
offers" label on the photo becomes the Offer badge. Accessibility: each badge's visible word is hidden
from screen readers and its full words are read instead ("Brand offer on this product", "Bestseller in
its category", "New launch", "Back in stock", "Sold as a bundle"); where the photo is hidden from screen
readers (a result row, a Wish List line) the words are given next to the name; on the phone they join the
card's spoken name.

(e) **Filters.** "Bestsellers" is a quick chip on the list's filter bar and a "Show only" box (web and
phone), `best=1` in the list query, a removable chip when on. "New launches" (`new=1`) already existed
and is kept as the New chip.

(f) **Contracts.** `ProductCard` gains `isBestseller` and `isBack` (both default `false`, so an older
API still parses); `WishItem` gains `badges` (default `[]`); `ProductsQuery` gains `best`. Migration 051
adds the four tables (sync writes all; API reads `bestseller` and `item_presence` only). Development and
the demo: with `ACCOUNT_FIXTURE_DIR`, the worker reads `<dir>/bestsellers.json` (rows exactly as SAP
returns them; no file = off). Undo: revert this branch's merge; `DROP TABLE catalogue.item_sales,
catalogue.sales_state, catalogue.bestseller, catalogue.item_presence`.

## Ruling 413 (decided on the owner's behalf 23-11-2026): sort by Bestsellers, Newest and Offers first

Photo zoom gallery: dropped by owner 23-11. (A full-screen product photo gallery with zoom was built
on feat/gallery-sort first; the owner said "Photo zoom gallery not needed", so it was reverted on the
branch and never reached demo/deliveries. The product photo stays as before: no tap-to-open, no zoom.)

(a) **The orders.** Search results and every Shop product list (category, item group, brand, offer and
bundle lists; web select "Sort by", phone sort chips) offer, next to the existing ones: **Bestsellers**
(`sort=bestseller`), **Newest** (the existing `newest`, created in Sales Connect, newest first) and
**Offers first** (`sort=offers`). Menu order (`listSorts`, shared): a search: Best match, Bestsellers,
Newest, Offers first, Name, the price orders; a list: Newest, Bestsellers, Offers first, Name, the
price orders. **The default order is unchanged**: Best match for a search, Newest for a list.
(b) **Bestsellers** = Ruling 408's bestsellers of a fresh run (2 days, fail closed) first, by their
`group_rank` within their item group (1 = top of its group; equal ranks of different groups by
newest), then every other product newest first. **Offers first** = products a live brand offer covers
first (Ruling 408's Offer badge, decision 121's cover), then the rest, newest first in each; while the
offers feed is stale (decision 123) nothing counts as covered and the order is plain newest. Keyset
paging as every sort (the keys read `catalogue.item i` only, so the cursor carries no rank).
(c) **Rank only.** Amends Ruling 408's "there is still no popularity sort" for this order only: the
rank decides the order server-side and is never sent: no rank, unit count, firm count or quantity in
any answer (tested). Both orders are for every role: they show no price, and a role without prices
still gets no price field. The price orders stay price roles only (decision 108).
Undo: revert this branch's merge.

## Ruling 417 (owner 24-11-2026): Log out is the last row of You, not in the top band

"Remove logout button from top; keep it in You at the end, there is an option to log out." On the web the top
band no longer has a Log out button; the You (Account) page ends with a Log out row, after Switch firm and
Call GroNext, as the phone's You list already does. Same behaviour as before: a failed or offline logout keeps
the person signed in and says "You were not logged out. Try again."; a 401 counts as logged out. Devices keeps
its own "Log out this device / all devices".

## Ruling 411 (decided on the owner's behalf 23-11-2026, for go-live 1 Dec): the announcement bar

"The only way to tell all dealers about launch-week issues, cut-offs and holidays." One thin bar under the
"Deliver to" row on Home and Shop (web and phone), Amazon style. Wire contract: docs/announcements-contract.md
(SC-9 v1). Migration 052.

- **Made in Sales Connect, never in myGroNext.** Partner Announcement (maker-checker: the maker can never approve
  their own; makers are the back office, the category heads and System Manager, checkers the heads and System
  Manager). Text at most 140 characters; no price, scheme value or approval status: a rupee amount, `Rs`/`INR`
  with a figure, `/-` after a figure, or a percent is refused with the reason, as are markup, an email, a web
  link and a phone number. Valid from and till both required, at most 30 days apart. Priority Urgent or Normal.
  Audience all dealers, or branches (SRT / AHM / BRD) and optionally categories (IT / CE / SDA); Sales Connect
  resolves the audience to firms (a firm's branch is where its last 12 months' deliveries left from; none = SRT).
  Withdraw takes it off the feed.
- **Transport.** The SC-2 signed feed (`announcements.json`, same HMAC scheme and keys as the catalogue). The
  worker syncs every 5 minutes: a bad feed is refused whole (alert `announcements_feed_rejected`); one with a
  refused text is dropped (alert `announcements_text_refused`); expired ones and unknown firms are dropped;
  anything not in the feed is deleted, so a withdrawn one leaves at the next sync.
- **Storage.** `catalogue.announcement` (RLS: audience all, or the session firm in `dealer.announcement_firm`),
  `dealer.announcement_dismissal` (per person within the firm; deleted with the person or firm by the account
  purge), `catalogue.announcement_sync_state`.
- **Access (no existing cell changes).** New permission `announcements.view` for every role.
  `GET /v1/announcements/current` (ALL) answers one: the session firm's, current today (IST), not closed by this
  person, urgent first then the newest; nothing when the feed has not been confirmed for 24 hours.
  `POST /v1/announcements/:id/dismiss` (ALL) is the ×: idempotent, 404 for one this firm may not see. A link is
  given only when the role may open its page (orders: owner and purchaser with ordering on; outstanding:
  credit.view; product, offer, brand: catalogue.view; letter: letters.view, or catalogue.price before Letters;
  help: Report a problem) and its target exists for this firm; else the bar is text only.
- **The app.** One at a time. Under "Deliver to" (web: the firm row) on Home and Shop only: search band, then
  Deliver to, then the bar. Urgent amber with a red bell, normal light grey, theme tokens only. The × hides it at
  once and the server keeps it, so web and phone agree; the next one then shows. A tap opens the link. The bar
  polls every 5 minutes and its saved copy shows offline (Ruling 396).
- **Usage (Ruling 398).** `announcement_view` (client, once per one shown) and `announcement_dismiss` (server, once
  per person). The privacy notice names "announcements you see or close".

Undo: revert this branch's merge (and Sales Connect's feature/partner-announcements); migration 052's tables can
stay empty.

## Ruling 416 (owner 23-11-2026, "Add 6"): "Explain to customer", the EMI and cashback explainer

Owner 23-11-2026: a dealer at the counter wants to explain a brand's consumer offer (bank
cashback, no-cost EMI, UPI cashback…) to their customer in simple words, on screen or shared on
WhatsApp. Details decided for the owner (owner autonomy, 19-11). Builds on Rulings 344, 347, 380
and "brand offers always shown".
(a) **Entry.** "Explain to customer" under the product page's Customer offers (web and phone) and
on the offer page. Never for a partner-only offer (a dealer incentive is not the customer's);
`customerOffers` drops them from the view as well. Web: a sheet (a centred panel on wide windows).
Phone: a screen on the Shop stack (`{ name: 'explain' }`, protected as every Shop screen).
(b) **Customer view.** The brand (as a wordmark: there are no brand logos in myGroNext), the product
photo and name (or the offer's title from the offer page), then each benefit as one sentence
built only from the brand's structured fields: card cashback by bank group with its bill slabs
("Pay with Axis Bank, HDFC Bank or SBI Card: get ₹1,500 cashback on bills from ₹39,999 (₹2,500
from ₹59,999, ₹4,000 from ₹89,999)"; bank groups with the same slabs are merged, every bank
named), percent cashback, UPI cashback (with the brand's UPI note), no-cost / low-cost EMI ("for
3, 6 or 9 months on listed bank cards", or "on the same bank cards"), then other benefit words as
the brand wrote them. "Valid till <the last day of the lines>"; a part ending earlier says its
own day. "Offer by <brand>. Terms by the brand and bank apply." "Ask at <firm>" at the bottom
(default on, "Add my shop name").
(c) **The dealer's price (dealer only).** "Your selling price ₹" is optional. It only picks the
cashback slab that bill reaches: the dealer sees "At your price, the customer gets ₹2,500
cashback." (or "the bill is under ₹39,999, so the card cashback does not apply"), and the
customer view marks "For this bill: ₹2,500 cashback". The typed price lives in the screen's
memory only: never sent to the server, never saved, never in a usage event; it is shown to the
customer only with "Show my price" (default off), as "Our price: ₹65,000".
(d) **Never.** No "Buy for", net, effective or after-cashback price is computed or shown (brand
text with such words is dropped too); no GroNext price (NLC) or internal note, for any role: the
view takes only the product's name and photo. Tests scan every output (view, text, image) for
these.
(e) **Share.** Web: "Copy text" (the WhatsApp text: _bold_ title, bullets, validity, terms, shop)
and "Download image" (the card drawn on a canvas, PNG; no library). Phone: "Share text" (the
system share sheet) and "Share image" (the card drawn with react-native-svg, turned into a PNG on
the phone and handed to the share sheet through the PDF cache folder, Ruling 219; no new
dependency). The dealer's note is never in what is shared.
(f) **Words.** Every string is in `EXPLAIN_STRINGS` (packages/shared/src/offer-explainer.ts), one
table per language: English now; Gujarati and Hindi are a new table, no logic change.
(g) **Usage events (Ruling 398).** `offer_explain_view` (the explainer shown) and
`offer_explain_share` (text copied or shared, image saved or shared), client kinds, subject = the
offer (one event per offer explained), no props, every role that sees offers. Migration 053 adds
the two kinds to `analytics.event`'s check additively (it keeps whatever kinds the check already
allows, so other branches' kinds survive whichever order they run in). Undo: git history.

## Ruling 415 (owner 23-11-2026): spec-based "Similar products", spec chips, "gaming"

Owner: "similarity to be more than proper, like in laptops, AIO etc. and in DC etc." and "why is gaming
only 5 SKUs but there are a lot in stock?" Amends decision 105 (specs = listed fields only, nothing
parsed from names) and closes Ruling 342's "spec filters wait for Sales Connect" note for this use.

**Where specs come from (choice recorded).** SAP has no spec fields; Sales Connect reads laptop,
desktop, AIO and workstation specs from the item name (`sales_connect/it_specs.py`, PR #405). Its
rules are **ported to `packages/shared/src/it-specs.ts`** rather than sent in the SC-2 catalogue
feed: every feed object is strict, so a feed field needs the portal first and then a Sales Connect
release (Ruling 281's order), while the portal already holds every item name; the port works with
today's feed and needs no Sales Connect change. The port is exact: Sales Connect's own test cases
are ported unchanged, and on 23-11-2026 the port and the Python read all 2,743 non-frozen Laptop,
Desktop, Aio and Workstation names in SAP identically (processor, RAM, storage, graphics, screen
and the typed-spec reader). A change to the rules must be made in both places. The other main
groups get the portal's own readers (`specs.ts`), written from every non-frozen item name of the
group in live SAP (read-only, 23-11-2026): refrigerators (litres, DC / FF, door, star, inverter,
convertible; Whirlpool's own range words; model-code cues such as BRD-/KRD-/MRD = direct cool,
BRF-/GR-RT = frost free, SBS = side by side), ACs (tons, or BTU "18K" = 1.5 ton, or the model code
in brackets; split / window / cassette; star; inverter / fixed speed), TVs (size, HD / FHD / 4K,
Smart and its OS, QLED / Mini LED), washing machines (kg, top / front load, semi / fully automatic,
washer dryer), monitors (size, resolution, IPS / VA, Hz), printers (laser / ink tank / inkjet,
colour / mono, all-in-one), air coolers (litres, desert / personal / tower / window) and ceiling
fans (sweep, BLDC). A reader says only what the name says; it never guesses (a "190L" fridge whose
name gives no DC / FF cue has no cooling type).

**Stored.** The catalogue sync writes `catalogue.item.specs` (jsonb, migration 054) for every item
on every run, by its item group's name; null when the group has no reader or nothing was read. The
API reads an item not synced since 052 from its name with the same readers.

**Spec chips.** `Product.specs` (optional; absent from an older API): labelled chips under the
title on the web and the phone ("Processor Core i5", "RAM 16 GB", "Graphics Dedicated · RTX 3050" /
"Graphics Integrated", "Capacity 190 L", "Cooling Direct cool", "Energy 3 star" …). Nothing when
none was read. "About this item" (Ruling 387) is unchanged.

**Similar products.** `GET /v1/catalogue/products/:id/similar` (every role) returns up to 8 cards
and `basis`. Same item group always. When the product's must-match specs are all read (`basis:
'specs'`) only items that pass every one are shown:

- laptops, desktops, AIOs, workstations: processor level the same or one step (entry / 3 / 5 / 7 /
  9 across Core i, Core, Core Ultra, Ryzen, Ryzen AI: i3 never with i7), the same RAM, storage the
  same or one step (SSD never with HDD), screen within 1" (both or neither have one), and own
  graphics on both or on neither (decided on the owner's behalf: a gaming laptop is never offered
  for an office one);
- refrigerators: the same cooling type (DC stays DC) and door, capacity within 15%, stars within 1;
- ACs: the same tonnage and type, stars within 1; TVs: within 3" and the same resolution; washing
  machines: the same machine, load and automatic type, within 1 kg; monitors: within 1" (and the
  same resolution when both say); printers: the same type and colour (and function when both say);
  air coolers: the same type, within 20% of the litres; ceiling fans: the same sweep and motor.
  An unknown star rating is allowed at a cost (many side-by-side names give none).
  Ranked by spec closeness, then a price within ±20% of the product's NLC before one outside it, then
  the nearest price, then the name; then other brands and the product's own brand mixed about 3:1
  (alternatives first). When the product's specs cannot be read (`basis: 'group'`), the group's items
  within ±20% of its NLC (all of the group when it has no price), nearest first, and the row says
  "Matched by product type, not by specs". Fewer than 2: no row. Each card carries `why`, its own key
  specs ("Core i5 · 16 GB · 512 GB · 15.6"", "190 L · DC · 3★ · Single door"). The NLC only ranks:
  cards follow decision 102 (a price for Owner and Purchaser only; price views logged as for any
  card). Stock is not a ranking key: since Ruling 340 every catalogue item is in stock. The row
  replaces the item-group read of Ruling 387; "More from <brand>" and "Customer offers in <group>"
  are unchanged. No compare table (parked by the owner).

**"gaming".** A search word (`gaming`, `gamer`, `gamers`; Ruling 395's synonym list): besides names
with the word, it matches laptops, desktops, AIOs and workstations whose stored specs say gaming:
own graphics (it-specs' graphics is not "Integrated": RTX / GTX / Radeon RX / Arc / MX, or "6Gb"
graphics memory) or a gaming series in the name (Victus, Omen, TUF, ROG, LOQ, Legion, Nitro,
Predator, Katana, Cyborg, Alienware, G15 / G16) as a backup. "gaming laptop" and "gaming pc" work
as the two words. Graphics shows as the "Dedicated / Integrated" chip.

Undo: drop the endpoint and the rows (the web and the app fall back to Ruling 387's group rail by
reverting this branch); migration 054's column may stay.

## Ruling 402 (owner 23-11-2026): delivery or self-pickup, chosen with the order

"While adding order there is option for delivery which he can choose! Self-pickup booking." The partner
chooses how the order comes, in myGroNext and in Sales Connect alike ("in sales order approval and over
in mygronext both").
(a) **The choice.** Checkout (web) and Review (phone) ask "How do you want it?": **Delivery to my shop**
(the default; the firm's SAP ship-to, as before) or **I'll collect**: a branch, a day (chips: today
while it can still be booked, up to 7 days ahead), a time slot (chips), and optionally who collects (a
name, a 10-digit mobile number or a vehicle number, typed for the branch only). The review, the sent
page, the order and its steps say "Self-pickup · Surat branch · Wed 25 Nov, 12–2 PM" or "Delivery to:
…". A pickup order's steps are Received, Approved, Confirmed, Billed, Ready for pickup, Collected;
which approval is pending is still never shown (Ruling 397).
(b) **The settings are Sales Connect's, one source.** Branches (SRT Surat, AHM Ahmedabad, BARODA
Baroda; "BRD" in speech is the BARODA code), slots (10–12, 12–2, 2–4, 4–6, 6–7 PM: hours 10:00-19:00),
the same-day cut-off (12:00), the lead time (120 min) and days ahead (7) live in Sales Connect
Settings; closed dates come from the ERPNext **Holiday List** covering the date (weekly offs
included), not a list of our own. The worker reads them through a signed pickup feed
(`sales_connect.portal.pickup_feed?v=1`, contract §8) into `catalogue.pickup_settings`; the API offers
only open days and slots still bookable (start ≥ now + lead). A feed older than 36 hours, or none,
falls back to the same defaults with Sundays closed. When no Holiday List covers a date, Sales
Connect falls back to Sunday-closed and warns "No holiday list covers <date>: create one in Holiday
List."
(c) **The channel, additive.** A delivery order still goes as push v1, byte for byte. A pickup order
goes as **v2**: `fulfilment: "pickup"` (the field Ruling 247 reserved), `shipTo: null` and a `pickup`
object (branch, date, slot, optional collector). The status pull asks **v3**, which adds `pickup:
{state: booked|ready|collected, at, branch, date, slot} | null`; v1/v2 answers are still read. A billed
pickup order is asked about until it is collected, for at most 30 days. Ready sends one notice ("ready
for pickup"); Collected is a step, not a notice. If the branch moves the booking, the order shows the
new day and slot; who collects is never changed by Sales Connect.
(d) **Storage.** Migration 047: the booking on `dealer.order_request` (fulfilment, branch and its name,
date, slot and its words as booked, who collects, where the pickup stands), a CHECK that a delivery
order has an address and no booking and a pickup order the reverse; the API inserts and reads, only the
worker sets where the pickup stands. `collector_phone` is the one phone number an order keeps (asked by
the owner; never sent anywhere but Sales Connect).
(e) **Draft and offline.** The choice is part of the order draft: in memory per firm, kept when the
partner goes back to the cart or loses the connection, cleared when the order goes, on sign-out and on
a firm switch; never written to the device. Placing the order still needs a connection (Ruling 396).
(f) **Usage and privacy.** `order_placed` carries `delivery_mode` (delivery | pickup). The privacy
notice adds under "Information you give us": "for a pickup you book: the name, mobile number or
vehicle number of the person who collects it, if you give them".
(g) **Known gap.** Orders created inside Sales Connect (basket, Desk New Order, SOA form) carry the
same choice there but do not appear in myGroNext: the status pull asks only about orders myGroNext
pushed.
Undo: revert this branch's merge; migration 047's columns stay empty for delivery orders.

## Ruling 403 (owner 23-11-2026): a category page names its bundles ("Laptop bundles")

Owner: "laptop bundles etc should be there!!!" Decisions taken for the owner (owner autonomy, 19-11).
(a) **Where.** On a Shop category page (Ruling 373), web and phone, a category with bundles names them
near the top: on the web in the band, beside "See all N products"; on the phone as a "Bundles" sheet of
chips above "Shop by brand". Before this, the only entry on the category page was the "Sold as a bundle"
rail at the very end, and `freshFirst` leaves a rail out when every product in it was already shown
higher up: on the real IT page all the laptop bundles appear in "New arrivals" / "Laptop" first, so the
category page showed no bundle entry at all. The rail, the Home "Bundles" rail and the Shop "Bundles"
tile (Rulings 117-124) are unchanged.
(b) **What.** From the category's own bundle read (`GET /catalogue/products?category=..&has=bundle`, its
item-group facet), worked out once in shared `landingBundleLinks`: one type with bundles gives "<Type>
bundles" (e.g. "Laptop bundles", opening `category=IT&group=laptop&has=bundle`); several give
"<Category> bundles" first (the whole category's bundles), then each type, biggest first. A category
without bundles shows nothing. The read is made only when the catalogue has any bundle (Home's list).
(c) **Never a price.** Each entry carries a product count only ("30 products"), never an add-on price, a
saving or a stock figure (Rulings 104, 122); prices stay on the cards for price roles as before.

## Ruling 406 (owner 23-11-2026): Home polish: recently viewed, keep shopping for, Buy again, skeletons, haptics, search history

Owner picked five changes (23-11-2026): "Your recently viewed" and "Keep shopping for" on Home,
one-tap Buy again, skeleton loading, haptic feedback on the phone, and an app-wide search
history. Decisions taken for the owner (owner autonomy, 19-11). Numbered 406 and migration 055
because 400-405 and 044-054 are taken on other branches (055 runs after 052, which rebuilds
the event kind list by hand).
(a) **Where the views and searches are kept, and why.** The API role may only INSERT usage
events (Ruling 398 (d): a partner session can never read an event, its own included), and a
person must be able to remove a search or clear them all, which an append-only analytics table
cannot do. So migration 055 adds two small per-person tables, `dealer.recent_view` (product or
item group, by catalogue CODE, newest time kept, the newest 50 of each kind per person) and
`dealer.search_history` (the normalised words, the newest 10 per person), forced RLS on the firm
key exactly as the cart, and every query also names the session person, so a colleague in the
same firm never sees them. They are written alongside the event the API already records: a
`product_view` / `group_view` of POST /v1/events (only a subject the person may see, at the time
the screen was shown, a phone's queued view included) and the search of GET
/v1/catalogue/products (first page). A failed write never fails the call. They go with the
firm's account when it is purged (Ruling 267). Rejected: a SECURITY DEFINER reader over
analytics.event per person (no delete, an unbounded scan, and it would widen Ruling 398's
"never read back").
(b) **Home rows** (`GET /v1/catalogue/home/recent`, every role, its own component on the web and
the phone, after the catalogue rails; the rails registry is unchanged). "Your recently viewed
items": the person's last 20 product views of the last 90 days, newest first, each product
once, as ordinary cards (a price only for the price roles, decision 102). "Keep shopping for":
up to 6 item groups browsed in the last 30 days (a group list opened or a product of it viewed)
for which the firm placed no order with a product of that group since the last such view, each
with 4 thumbnails (the person's viewed products of the group first, then the group's newest;
photo and name only, never a price). A product that left the catalogue (hidden, Ruling 280; no
stock, Ruling 340) simply drops out. Each row renders nothing when empty or on a failed read.
Offline on the phone it is saved encrypted with the Home read (the `/catalogue/home` prefix of
Ruling 396); an order placed marks it stale. Home sends waiting views first, so a product just
seen is there.
(c) **Search history** (`GET /v1/catalogue/searches`, `POST .../remove {q}`, `DELETE` = Clear
all; every role, its own). With the search box focused and empty: "Your recent searches" (last
10, tap to search again, × to remove one, Clear all) and "Trending". Stored on the server per
person so the web and the phone match; the phone keeps an encrypted copy for offline (added to
the persist list), the web keeps it in memory only (Ruling 396). **Wiped on logout** means the
copies on the device (memory, the encrypted file and its key), as every other copy; the
server's list stays, so it is there again at the next sign-in and on the other device. "Clear
all" is the way to erase it, recorded as the usage event `search_history_clear` (no props; the
check of migration 043 is rebuilt from the one in place so other branches' kinds are kept).
The privacy notice is unchanged: "what you search for" already covers it (Ruling 398 (h)).
(d) **Trending: words only, never a firm.** `analytics.trending_searches(days, min_firms,
limit)`, SECURITY DEFINER, EXECUTE for portal_api only, returns one column of words: searches of
the last 7 days that found something, as typed (a corrected search is left out: its words may be
a typo), made by **at least two firms** (one firm's searches never show on their own; the
minimum cannot be set below 2), ranked by the number of people, top 8. No firm, person, count or
time leaves it. It reads under the forced RLS through one new policy, SELECT on search events for
portal_owner (the migration role that owns the table; no runtime session gains a read; amends
Ruling 398 (d) "owner sees nothing" for search events). The API caches the list 10 minutes.
(e) **Buy again.** `POST /v1/cart/buy-again` now also takes one line of an order (`{orderId,
lineNo}`) and an invoice (`{documentId}`: the firm's own, IN, not cancelled, from DATA_START;
units rounded as the invoice's own "Buy it again", 1-50; service lines without an item are not
products). Buttons: on each order in the orders list, on the order page (whole order, as
before) and on each of its lines, and "Buy again" for a whole invoice (the web's client-side loop
became the one call). The summary reads "4 items added · 1 no longer listed"
(`buyAgainSummary`): the owner's example said "no longer available", but "available" is a
banned order word (Rulings 254, 280) and a product that disappears is how no stock shows (Ruling
340), so Ruling 340's "no longer listed" is used. Only roles with the cart (`orders.place`, while
ordering is on) see the buttons; the API refuses the others (403), as before.
(f) **Skeletons.** Grey blocks shaped like the content replace the "Loading…" lines and spinners
on a first load: Home rails, the Shop grid, search results and product lists, the product page,
the orders list and Outstanding. One component per platform (the web's `account/Skeleton.tsx`,
the phone's `ui/Skeleton.tsx`); `packages/ui` holds the shared values (`skeleton`: fill #DDE1E1,
a 1.4 s pulse to 55 %; owner 23-11: darker than the light grey page and the #F7F7F7 photo boxes,
pinned by a test), mirrored in tokens.css and pinned by the drift test (packages/ui has no
React, so no shared component lives there). With reduced motion on (the system setting) the
blocks are still: no pulse, no shimmer. Colours come from the tokens only: every Buy again
button is the stronger step of Ruling 410 (`--btn-buy` / `t.btnBuy`, #FFA41C, dark text), and the
skeleton grey is darker than the #EAEDED page and the #F7F7F7 photo boxes.
(g) **Haptics (phone).** expo-haptics is not a dependency and none was added (the install is
offline and frozen). React Native's own Vibration is used on **Android only**: a 10 ms tap on
Add to cart, the wishlist heart and quantity +/-, a short double pulse on a placed order, a
firmer one on an error. **iOS gets none**: its Vibration ignores durations and buzzes for about
400 ms, which is not a light tap; real iOS haptics need expo-haptics (a later dependency, if
wanted). Every call is guarded so a device without vibration never fails an action; the VIBRATE
permission comes with the Expo template and is not blocked (pinned by a test).
(h) **Access (Ruling 266).** The four new routes are open to all four roles, each person only
their own (pinned in the access matrix, leak and role tests in the route registry).
Undo: revert this branch's merge; `DROP TABLE dealer.recent_view, dealer.search_history; DROP
FUNCTION analytics.trending_searches(int, int, int); DROP POLICY owner_trending ON
analytics.event` removes the data.

## Ruling 418 (owner 23-11-2026): brand stores, "Visit the HP store"

One store page per brand, like Amazon's brand stores, on the web (`#brand/<slug>`) and the phone (the
`brand` Shop route, on the Shop stack, so Back and the edge swipe work, Ruling 388).
(a) **One read.** `GET /v1/catalogue/brands/:slug` (`catalogue.view`, the person's own firm only) returns
the brand (slug, name, SAP code), its categories, its total, its item groups with counts (most first),
a banner photo, its live offers (ending soonest first, at most the offers rail), Bestsellers (only from a
fresh run, Ruling 408), New launches and Bundles (only while the offers feed is fresh), each at most
20 cards. `?group=<slug>` narrows the store to one of the brand's groups; any other key is 400, a bad or
foreign group 404, a brand with no listed product 404. Cards follow the card price rules (decision 102:
prices only for `catalogue.price` roles; a stale catalogue withholds them). A brand offer never shows a
"Buy for" price (Ruling 347). Never stock (decision 104).
(b) **Top to bottom:** the band (the "Brand store" kicker, the brand's name set large as a wordmark, since
logos stay text until a brand confirms them, decision 105; "Authorised GroNext partner brand · IT / CE /
SDA" from its categories; its top product photo); type chips with counts (a chip narrows the whole store);
Brand offers; Bestsellers; New launches; Bundles; All products (the ordinary list in place, with its sort
and "Show more"; "Filters" opens the full list); Letters (the brand's latest 3 current letters for
`letters.view` roles, "See all" opening Letters filtered to the brand, `#letters?brand=<code>`). Each
section hides when empty; chips show only for 2+ groups. Each rail's "See all" opens the brand's list
with that section's filter (`best=1`, `new=1`, `has=bundle`).
(c) **Ways in:** Shop's "Shop by brand" tiles (inside a filter, such as a category landing or Customer
offers, a brand tile still opens that list narrowed to the brand); "Visit the <brand> store" on the
product page (from the product's new `brandSlug`; an older API without it keeps the plain name); a list
of exactly one brand (a brand chip in search results); the brand on an offer page; an announcement's
brand link. The Home "Shop by brand" shortcut is added when this branch rebases onto the rich Home.
(d) **Usage:** `brand_view` once per store opened (Ruling 398) plus, once per section, `brand_view` with
`props.section` (`groups`, `offers`, `bestsellers`, `new`, `bundles`, `all`, `letters`) when that section
is followed. A section is accepted on `brand_view` only.
(e) **Offline:** the phone keeps the store in its encrypted saved copies like the other catalogue pages
(`/catalogue/brands/...`, Ruling 396).
(f) **Look:** Ruling 410's tokens only (white sections on the grey-white page, the soft amber wash and
amber edge on the band); no dark mode, no pull-to-refresh.

## Ruling 419 (owner 23-11-2026): the rich Home (shortcuts, banners, cards over the banner)

Owner 23-11-2026, with an Amazon India Home screenshot: "Also at home add image like Amazon, our
app is very bland." Details decided for the owner (owner autonomy, 19-11). Builds on Rulings 344,
347, 350, 396, 398, 399, 401, 407 and 410; amends Ruling 350 (the summary cards).
(a) **Order on Home** (phone and web): search band, Deliver to (and the announcement bar), then a
row of round shortcuts, the banner carousel with white cards over its foot, then the rails as
before (Shop by category, Bundles, New launches, Bought before, Keep shopping for…) and the rest.
On the phone the cards replace Ruling 350's three summary cards.
(b) **Shortcuts:** Brand offers, Bundles, New launches, Wish List, Buy again, Your orders (only
while ordering is on, for order roles), Outstanding (`credit.view`), Letters (`letters.view`,
Ruling 401), Shop by brand. A catalogue photo where one fits (the offer pick, the first bundle,
new launch, bought product, wished product, the biggest item group), else the app's own icon on
amber-100. No brand logos (decision 105). Ruling 344 still holds: no Brand offers _rail_ on Home;
the shortcut is a way in, not offer content.
(c) **Banners:** `GET /v1/catalogue/home/hero` (`catalogue.view`, every role; ETag, kept offline
with the other Home reads, Ruling 396) returns up to 8 banners and the "Offers for you" pick. Each
banner: headline (≤ 60), optional sub-line (≤ 90), a brand name (text, never a logo), a picture
(a catalogue product photo, or an https image on the slides CDN) and a target (an offer, the
offers list for a brand, a brand, a category, a product, bundles or new launches). Managed
banners live in `content.home_banner` (migration 058; slots 1-8, active from/to, audience all /
IT / CE / SDA from the firm's bought categories) and are set like the login slides (Ruling 46),
with the admin CLI: `banners:set <slot> --headline … (--photo <item code> | --image <url>)
--target … [--sub …] [--audience …] [--from …] [--to …]`, `banners:disable`, `banners:list`
(audited; the API re-checks every row on read and leaves out a broken one). With no managed
banner live for the firm, banners are made from live data: one per brand with live offers
("<Brand> customer offers", "N offers live · till 15 Dec" / "· ends today", a covered product's
photo), then New launches and Bundles. Never a "Buy for" price, an amount or any figure from an
offer on a banner (Ruling 347); demo banners use catalogue photos only, no invented claims or
bank offers. The carousel moves every 5 s (never with Reduce Motion, while touched or hovered,
or in the background), swipes, and has dots (and Previous / Next on a computer).
(d) **Cards over the banner**, each only with data: Offers for you (a covered product of a brand
the firm buys first; price for price roles only, Ruling 115), Deliveries (invoices of the last
30 days not yet delivered and the **last dispatched** day: Ruling 92 bans an expected or next
delivery day, so a past fact is shown instead), Buy it again, Outstanding due (due this week +
overdue, from the open documents; never a ledger figure, Ruling 399), Your orders (a count
awaiting approval; never which approval, Ruling 397), Wish List (the first wished product).
(e) **Look:** grey page, white cards (Ruling 410); the banner tones, the fade into the page and
the dots are tokens (`hero` in packages/ui, `--hero-*` in tokens.css, pinned by the drift test;
docs/design-tokens.md). The product photo sits on a white plate.
(f) **Usage:** `banner_view` (once per banner shown) and `banner_click`, subject `banner` with the
banner id (`m1`-`m8`, `offer-<brand>`, `new`, `bundles`), `catalogue.view` (Ruling 398).
Undo: revert this branch's merge; `DROP TABLE content.home_banner` removes the data.

## Ruling 420 (owner 24-11-2026): myGroNext reads specs and decides "Similar" as Sales Connect does

Owner: "the two apps agree". Sales Connect built the same readers (`ce_specs.py`, `spec_similar.py`)
and checked them on 3,821 real SAP names (its report 2026-11-23-sc-gaming-similar.md). Where they
differed, myGroNext now reads as Sales Connect does (`packages/shared/src/specs.ts`; the laptop
reader `it-specs.ts` already agreed on all 2,740 names). A change to a reader or to a must-match rule
is made in both apps.

(a) **19 names read wrong, fixed** (checked against the makers' listings): Whirlpool FP 263D / 283D /
313D / 343D Protton (9 names) are **triple door** (stored as `multi`, frost free); BPL BTW- (3) are
**fully automatic** top load; BPL BFW- (3) and Kelvinator KWF- (4) are **front load**.
(b) **AC unit.** New `unit` on AC specs: `complete` (default, so stored specs from before read back as
a complete set), `indoor` or `outdoor` (IDU / ODU on the name, or a Vestar code sold alone: VAS indoor,
VAO outdoor). The must-match rule adds the same unit: an indoor or outdoor unit alone never matches a
complete set, nor each other. This applies to the specs stored from now; the demo catalogue was
re-stored.
(c) **TV Smart** is also read from the TV item group's name ("Led-TV-Smart" says Smart when the item
name does not). `tvSpecs(name, groupName)`.
(d) **Model codes read:** Vestar VWTFL / VWTTL / VWDTT / VWVTT (kg, load, automatic), Vestar VAS / VAO
(split, unit), Whirlpool WM (30xxx / 31xxx) kg and automatic, Whirlpool "5S" stars and SP278 litres,
Intex SF / SFF / SH TV resolution, Intex WMFT / WMA washing machines, and the other families Sales
Connect lists. The fridge, AC, TV and washing machine readers are ports of Sales Connect's.
(e) **Parity test.** `packages/shared/test/fixtures/sc-spec-values.json` holds Sales Connect's parsed
values for its 3,821 names, exported by script from its fixture (not typed), and the must-match
decision for 101,118 ordered pairs of same-group names (a sample per group: 13,619 matched).
`sc-parity.test.ts` requires every name to parse to the same values (all fields, `gaming` too) and
every pair to get the same decision. Result: **3,821 / 3,821 values and 101,118 / 101,118 decisions
the same.** The distance (rank order) is not part of the test: myGroNext keeps its extra TV OS penalty.
(f) **Spec lines in the test fixture changed** where the readers now read more: Vestar codes, the
Smart group, Split on Vestar ACs.
Undo: revert this branch's merge; re-store specs for the catalogue.

## Ruling 405 (owner 23-11-2026): Frequently bought together, and Help with this order

The owner picked both features on 23-11-2026. The details below were decided on the owner's behalf
(owner autonomy, 19-11).

**A. Frequently bought together (FBT).**
(a) **Source.** Real SAP A/R invoices from the last 12 months, read SELECT-only by a nightly Sales
Connect job (`sales_connect.portal.affinity.nightly`, after the nightly sales job) through `SapReader`.
The job leaves out:

- internal transfers (`EXCLUDED_SQL` of documents.py: BP group 109, the `NNINT%` series, the same GSTIN);
- Replacement documents (`SALES_EXCLUDED_SLP_CODE`);
- cancelled documents, zero-price lines and non-stock items.

Card codes are used only in memory to form baskets. They are never stored or sent.
(b) **Baskets and scores.** A basket is one customer's invoices within 3 days of the basket's first
invoice, so "the same invoice" and "the same customer within a few days" both count. A basket of more
than 30 items is a stock-up and is dropped. Confidence(A→B) = n(A,B)/n(A); lift = confidence /
(n(B)/N).

- **Item pairs** need at least 3 baskets, at least 3 different customers, lift ≥ 1.5 and confidence
  ≥ 0.02. B must be in another item group (a laptop is not "bought together" with another laptop). The
  top 8 are kept.
- **Group fallback** uses the same formulas on item groups: at least 3 baskets and 3 customers, lift
  ≥ 1.5, confidence ≥ 0.01, top 5. It also keeps each group's 10 best sellers. When an item has too few
  pairs of its own, its related groups supply the best-selling listed items that are in stock.
- Only catalogue codes and listed groups leave Sales Connect.
  (c) **Transport.** A new SC-2 feed kind, `affinity` (`sales_connect.portal.affinity_feed?v=1`), on the
  feed keys and signing of the catalogue, offers and team feeds. It is not a catalogue field, because the
  catalogue schema is strict on both sides and an older portal would refuse a new field. The feed carries
  codes, confidence and lift only: no basket or customer counts, no card code and no stock key. The
  myGroNext sync worker pulls it every 6 hours and replaces its copy whole. A failed or empty read keeps the last
  good copy.
  (d) **Display.** The product page shows the section on the web and the phone, Amazon style. Which
  products are suggested:
- **Order:** the product's own pairs first, then the best sellers of its group's partner groups.
- **Allowed:** only products in the catalogue now (listed, visible, in stock: Ruling 340) and with a
  price. A "price on request" item is never suggested.
- **Never:** the product itself, its bundle add-ons, or products of its own item group.
- **Count:** at most one per item group (unless that is the only way to reach 2), at most 3. The
  section is hidden when fewer than 2 are left.

What each role sees:

- **Owner and Purchaser, ordering on:** the prices, a tick per product (all ticked at first), the
  total, and "Add all N to cart" (or "Add both", "Add selected"). It adds 1 unit of each ticked
  product. When the product on the page is price on request, it has no tick and only the
  suggestions are added.
- **Accounts and Viewer:** photos and names only. No prices, ticks, total or button.

The worker stores codes only; the API checks the catalogue at read time. The feed is pulled every 6
hours. A bad feed is refused whole and the last good copy stays (alert `affinity_feed_rejected`, at
most once a day). The product detail gains an optional `boughtTogether` (at most 3), which older apps
ignore. There is no usage event for it yet (a follow-up). Contract: docs/affinity-contract.md.
A read-only check on live SAP (23-11) found:

- laptops → laptop bags, wireless keyboard and mouse combos, earbuds;
- ACs → vacuum cleaner, air cooler, refrigerator, TV.

**B. Help with this order.**
(e) **What it is.** An Owner or Purchaser (the roles that see orders) can ask GroNext for help on any
order of the firm that GroNext received:

- **type:** Missing item, Damaged item, Wrong item, Delivery delay, Invoice / price question, or Other;
- **note:** optional, plain text, 1-500 characters;
- **photos:** up to 4.

In Sales Connect it becomes a **Partner Issue** (source Partner Portal) linked to the customer, the
order's SOA and its salesperson. It is **never an RMA**: dealers do not raise RMAs, and the sales team
writes them (see myGroNext payments and RMA). The form says so ("This is not a return request").
Limits:

- 5 per order;
- 10 per person per IST day;
- none on an order GroNext never received (`not_sent`; the API answers 422 `issue_order_not_sent`).
  (f) **Who sees it.** Requests belong to the order and so to the firm. Every Owner and Purchaser of the
  firm sees an order's requests and replies, as they see the order (firm-wide, Ruling 255). Accounts and
  Viewer see nothing: the routes answer 403 (`orders.view`, pinned in the access matrix). RLS keeps
  every other firm out.
  (g) **Photos.**
- **Web:** the browser shrinks each photo to at most 1,600 px on the long side and re-encodes it as
  JPEG of at most 1 MB. Re-drawing it drops the camera's EXIF data (place and phone).
- **API:** it checks each photo's bytes (JPEG, PNG or WebP magic) and size. The route's own body limit
  is about 5.6 MB; the global limit stays 1 MB.
- **Storage:** photos sit in `dealer.order_issue_photo`, which the API can only insert, never read
  back. The worker deletes them in the transaction that records Sales Connect's ack, so the portal
  keeps no copy. Sales Connect keeps them as the issue's private files.
- **Phone:** it sends no photos for now. The app has no photo picker, and adding one
  (expo-image-picker) is a new package that needs the owner's approval: a follow-up. The phone form
  says photos can be added on the website.
  (h) **Transport.** These are sibling endpoints on the SC-7 order channel. They use its keys
  (`ORDER_KEYS`), signing, signed answers and signed refusals. The new URLs are `ORDER_ISSUE_PUSH_URL`
  and `ORDER_ISSUE_STATUS_URL`, both or neither. Without them, requests wait in their outbox. The body
  cap is 7 MB.
- **Push.** An issue goes only after its order was acknowledged, and is refused if the order was
  refused. Dedupe is on the issue id (a 409 counts as received). Retries back off as for orders;
  after about a week the issue is refused and the partner reads "Not received by GroNext. Please call
  your GroNext team."
- **Status pull.** Every 5 minutes the worker asks about 20 acknowledged issues: open ones, and closed
  ones for 7 days after they close. The answer is strict. It carries Open / Closed and only the
  comments a GroNext person ticked **Visible to partner** (text and time). It never carries an
  author, an internal comment or a closing note: an extra field or a stock-like key refuses the whole
  answer. Contract: docs/order-request-contract.md section 9.
  (i) **Notices.** Each new reply, and the move to Closed, makes one in-app notice (new kind `issue`, in
  the app only, never a message, like `order`) for the firm's Owner and Purchaser. It opens the order and
  its words name the order only: "GroNext replied about order MG-…" and "Your request for help on order
  MG-… is closed".
  (j) **Where it shows.**
- On the order (web and phone), the section "Help with this order": each request's type, reference
  (PH-…, the same as Sales Connect shows; "Report a problem" uses PI-), status, note, photo count and hand-over (sending, or not received), GroNext's replies, and
  "Your GroNext team will reply here, usually within 1 working day" while it is open.
- Under Account / You, "Help with orders": the firm's requests from the last 6 months, each opening
  its order.
- Usage event `issue_raised` (type and photo count only).
- Audit `order.issue` (ids, type, counts; never the note).
  (k) **Privacy notice** (code and the owner's file, kept chmod 600): "change requests and problems you
  report, and photos you attach"; and the app reads no photos on the phone except the ones the partner
  chooses to attach to a problem.
  (l) **Access** (Ruling 266): GET /v1/orders/:id/issues, GET /v1/order-issues and POST
  /v1/orders/:id/issues behave as follows:
- Owner and Purchaser: allowed while ordering is on;
- Accounts and Viewer: 403;
- no session: 401;
- ordering off: 404, as for every ordering route.

No existing route, screen or notice changes for any role.

## Ruling 421 (owner 24-11-2026, decided by Fable for the owner): brand stores look and work like Amazon's

The owner: "Look at Amazon and look at our brand page". The research and the live captures of
amazon.in's HP, Samsung, Midea, Lenovo and Dell stores are in the plans folder
(`2026-11-24-amazon-brand-store-research.md`). We take Amazon's structure, not its art. Amends
Ruling 418 (b) and (f).
(a) **Brand panel** (replaces the amber band, its 6px edge and the "Brand store" kicker): white.
A wordmark tile (white square, 1px #D5D9D9 edge, radius 12; 56px on a phone, 72px from 768px)
holds the brand's name in weight 800, fitted to the square; a name over 12 letters shows its
initials (logos stay text, decision 105). Beside it are the brand's name (H1) and a real count line,
"34 products · Laptop, AIO, Tablet": the top 3 groups, then "+N more". From 768px, up to 4 real
group photos (3 at 768) sit on the right, each narrowing the store to its group. The tagline
"Authorised GroNext partner brand · IT" is removed: it is a claim, not data. The browser tab reads
"HP | myGroNext".
(b) **Store bar:** white, 48px (56px from 768px), sticky under the app's band (the phone pins it
in the scroll view). The tabs are in sentence case, with no counts: All, the groups (most products
first), and then Offers while a live offer exists (it scrolls to Brand offers). The open tab is bold
with a 3px #FFA41C underline. On a phone the tabs scroll sideways. A brand with one group has no
tabs. The bar holds the brand's search, "Search HP products" (a field from 768px, a 44px icon on a
phone), which opens the product list with `brand` and `q`.
(c) **Order:** Brand offers, Shop by category, Bestsellers, New launches, Bundles, All products,
Letters.

- Shop by category: a tile per group with its real product photo, its name and "27 products";
  2 per row on a phone, 4 at 768px, 6 at 1200px; at most 12. It is hidden for one group and
  while a group is picked.
- A picked group titles All products with the group's name.
- A single offer is one wide card (max 420px). In its own store an offer card has an "Offer"
  badge in place of the brand label and ends with "See offer". "See all" shows only past 3 offers.
  Never a price.
- A product shows in one rail only (Bestsellers, then New launches, then Bundles), and a rail of
  fewer than 3 folds into All products.
- All products shows 2 columns on a phone, 3 at 768px and 5 at 1200px. Rail cards are 160px on
  a phone and 200px from 768px.
  (d) **Item group names** show as people say them, on every screen (the API tidies them where they
  leave): AIO, AC, LED TV, UPS, SSD, with no "(18%)" tax tag and spaces for hyphens. Two groups that
  would read the same keep their tax tag apart; the stored name, its slug and the spec reading never
  change.
  (e) **Skipped, with reasons:**
- 5:1 lifestyle banners, lifestyle tiles and video: we have no real art.
- Follow: no concept or data; Letters carry brand news.
- Share: the store is behind login.
- Uppercase tabs and a hamburger menu: harder to read, and they hide choices.
- A second compact sticky state.
- Star ratings, review counts, "% off" and MRP strike-through: no real data.
- Brand colours and logos: decision 105.
  (f) **Touch:** every control in the store is at least 44px. The product card's heart and Add to
  cart keep their look, with a 44px touch area. On phone widths the web keeps no scrollbar gutter,
  so the last bottom tab reads "Account" in full.
  (g) **After the screenshot review (Fable, same day):**
- The wordmark tile is a wide box, like Amazon's logo slot: 96 x 56 on a phone, 128 x 72 from 768px.
  The name sits on one line when it fits at 14px or more; otherwise on two lines; otherwise as initials.
- On a phone the count line is one line ("35 products · 4 categories"), so the panel keeps one height.
- The panel's group photos show only when the tiles do not: more than 4 groups, or a group picked.
- A one-group brand has no bar; its search sits in the panel. Under 4 products there is no sort or Filters.
- The search hint is "Search HP", or "Search this brand" for a name longer than 8 letters.
- Exactly 3 tiles show 3 a row on a phone.
- At 1024px and wider, one offer beside 4 or fewer tiles share one row.
- A single offer card is only as tall as its content. Its "Offer" badge has the product cards'
  Offer colour, and the Offers tab is plain text.
- Store photo boxes are square, with 12% room around the product.
- A rail card shows one badge, never the rail's own (no "Bestseller" in Bestsellers).
- Near-duplicate SAP groups keep their tax tag apart (d). Merging them would break the single
  group filter, so they are not merged.

## Ruling 423 (owner 24-11-2026, decided by Fable for the owner): brand stores with the brands' real logos and art

The owner: the brand store looks "pretty bland" next to Amazon's HP store; real brand logos and
creatives, "super proper", on the web and the phone. Amends decision 105 (brands are no longer
text only) and Ruling 421 (e) ("we have no real art"; "brand colours and logos").
(a) **Logos.** Every listed brand with an official logo file has it: HP, ASUS, Dell (Dell
Technologies wordmark), Lenovo, Acer, MSI, Midea, Toshiba, Bosch, BPL, Voltas, Intex, Kelvinator,
Carrier, all from Wikimedia Commons, never redrawn or recoloured. SVGs are sanitised (no script,
event handler, foreignObject, DTD or outside reference; checked by the importer and by an API test)
and cropped to the drawing; a PNG ships for phones. SAP sub-lines take the parent's kit
(`dell-commercial` is Dell, `bpl-sda` is BPL). WYZR has no official file and keeps its wordmark tile.
Logos are sized optically (`logoFit`: equal area, a dense mark smaller) and show in the store
header, the Home and Shop brand tiles and the brand offer cards (the name stays for screen readers).
(b) **Brand kits** (`brand-kit.ts`): the logo's own colour, an accent, a gaming colour and the
sub-brand lines (HP OMEN, HP Victus, ASUS ROG, ASUS TUF Gaming, Lenovo Legion). Brand colour is
used only inside the store's header accent and banners; the page stays #EAEDED with yellow buttons.
(c) **Store layout** (web and phone): "Welcome to <Brand>" header (logo left, bold title, the real
count line, a slanted shape in the brand's colour on the right); a hero carousel (up to 3 slides,
6 s, paused on hover, focus or reduced motion; a headline, the section's tagline and a "See
products" pill); then, after Brand offers and Shop by category, a "Featured" showcase: a colour
banner per category (picture, a colour block with the huge name, a tagline, a black "Shop now"),
Gaming (by specs, Ruling 420) and a dark strip per stocked sub-brand line, each with up to 4
featured cards (bold model name, CPU · RAM · SSD · screen or the specs line, price incl. GST for the
price roles, a large photo, yellow Add to cart; 2 show on a phone). A product is featured once.
Taglines are counts and ranges from stock ("27 models · 4 to 24 GB RAM"), never a claim.
(d) **Art.** Only the brand's own banner and lifestyle art, from the brand's site or its own store
pages on retailers (no retailer UI, badges or listing photos), and only for categories or lines we
list. Downloaded once, re-hosted with the API (`apps/api/brand-art`, served at
`/v1/catalogue/brand-art/:file` behind login, only registry-named files), re-encoded to WebP and
JPEG at 1600 and 800 px (no metadata), cropped and resized only. Art that carries its own words,
and thin strips, are not used, so our words never sit over the brand's. `docs/brand-art/SOURCES.md`
lists page URL, image URL, date and brand for every file. Bundled now: HP 9, Midea 5, Toshiba 5,
ASUS 4, Bosch 2, Kelvinator 2. A hero picture leads to the banner of what it shows ("HP laptops");
a picture of the whole range opens the brand ("Shop HP").
(e) **Fallback:** where no art fits (MSI, whose site refuses automated fetching; Dell, Voltas,
Carrier, BPL, Intex, WYZR; and categories without art), the banner is designed from the real
product photos on the brand colour. Nothing is invented.
(f) **Override without a release:** `pnpm admin brand-art:set <kit> [--logo <cdn url>] [--slides
<file.json>]`, `brand-art:clear <kit>`, `brand-art:list` (table `content.brand_art`, migration 061;
CDN https URLs only, a bad row is left out whole; audited). The API redirects an overridden logo.
(g) **Packaging:** `apps/api/brand-art` ships in the API image (`pnpm deploy` copies the package);
`node apps/api/scripts/brand-art.mjs [--from <folder>]` imports files and regenerates
`packages/shared/src/brand-art.ts` and SOURCES.md.
(h) **Open:** the phone gradients use react-native-svg (installed); expo-linear-gradient is not
installed and was not added. Inter 800 is not loaded on the phone, so its titles use 700. No line
logos (OMEN, Victus, TUF) ship yet: the strips show the line's name as text.
Why: owner's word. Undo: drop the `showcase` section and the logo props; migration 061 may stay.

## Ruling 424 (owner 24-11-2026, decided by Fable for the owner): the shopping screens read like Amazon's

The owner: "Look at Amazon and look at ours"; Home, Shop, search, the product card, the product
page, the cart and the Wish List should look and feel as good as the Amazon India app and site, on
the web and the phone. Research: `partner-portal/plans/2026-11-24-amazon-parity-research.md`.
Amends Ruling 422 (the card's title, model line and price line); the brand store (Ruling 423) is
untouched apart from sharing the card.
(a) **Key-spec line on every card.** The API sends `specLine` on every product card and Wish
List product (the stored specs, the same formatter as Similar's `why`; null when none was read or
the product is not listed). It shows under the model line, grey, at most two lines, cut only
between whole specs; no specs: no line and no gap. With a spec line the title is the name up to
"(" when that leaves at least two words (`specTitle`). The model line is 13px semibold and dark.
A Similar card shows `why` as its spec line, never both.
(b) **Price.** "₹" at 0.6 of the figure, the figure bold, never paise; "incl. GST" on the same
line, 12px, wrapping whole. 20px on a phone card, 22px on a phone row, 21px on a computer card,
18px on cart lines and the sticky bar, 28px (phone) / 32px (computer) on the product page.
Nothing for a role without prices; "Price on request" as before.
(c) **Phone results.** The heading is one line (title 18px bold, then the count). One 48px row
scrolls sideways: Filters, a Sort pill, With brand offer, New launches, Bestsellers, applied
filters, brands; sticky under the band on the web. The app's Sort pill opens the filter sheet,
which holds the sort choices.
(d) **Phone results as list rows** (Shop, category, search, Bought before; the Wish List keeps
its rows): a 140px photo with badges on the left; title (3 lines), model, spec line, price 22px,
add-on (1 line), a 36px Add to cart. Rails, Home and the brand store keep the vertical cards; a
computer keeps the five-column grid.
(e) **Sticky Add to cart (phone, web and app).** Once the buy block has scrolled away, a 56px
white bar above the tab bar shows the price "incl. GST" and a yellow Add to cart (one unit).
Only with a figure, for a role that may order; never for price on request or a withheld price.
The app's bar is a plain absolutely placed View (no new dependency). On the phone the buy block's
stepper is 112px and the button fills the rest, both 48px; the Wish List button is full width.
(f) **Specifications** list the parsed specs (the chips' labels and values) after Brand,
Category, Product type, Model and Part number, before Warranty; the table moves above "About this
item" (which stays the name's own list, Ruling 387).
(g) **Phone cart.** "Subtotal (N units): ₹X incl. GST" and a full-width Proceed to review come
first; each line's name in two lines at a word, its total (18px) under the name, "₹X each incl.
GST" 12px; Remove and Save for later are 32px pills.
(h) **Computer product page.** Price, Price from, units, Add to cart and the Wish List sit in one
bordered buy box (1px #D5D9D9, radius 8); Add to cart full width.
(i) **Home hero.** Amazon's flat yellow to orange (#FFD814 to #FFA41C) on every slide, a bigger
headline (30px phone, 44px computer) and a black "Shop now" pill in place of the brand tag.
(j) **Home shortcut row, one look** (owner on the iPhone, 24-11: the mix "looks odd"; Fable for
the owner): every circle the same neutral grey (`--photo-bg` / `photoBg`), icons drawn dark and
32px, no amber circles, no border. A section (Brand offers, Bundles, New launches, Orders,
Outstanding, Letters) shows its icon, never a product standing in for it (New launches gets a
sparkle icon); Wish List and Buy again keep the person's own product photo; Shop by brand shows
the real HP, ASUS and Lenovo logos (Ruling 423 art), not a product photo.
(k) **Brand searches open the store** (owner 24-11). A search names a brand when the brand's
name, slug or kit name appears as whole words, any case, spaces trimmed; SAP sub-lines and
aliases fold into the brand ("dell commercial" is Dell, "BPL SDA" is BPL; Ruling 423's kits).
The brand alone opens its store at once (band search, web and app); with more words ("hp
laptop") the results show "Visit the HP Store" with the real logo on top. While typing, the
search panel suggests "HP Store" with its logo (at most two). The API sends `store` on a search's
first page (no brand filter; a brand without items has no store) and the search panel's read
lists the catalogue's brands with items (`brands`).
(l) **Fable's review of the after shots (24-11).** Brand tiles centre their logo; a card keeps no
empty lines: the title takes one or two lines and a card without a model has no model line,
while the price and Add to cart stay pinned at the foot (amends Ruling 422's reserved lines). A
long model keeps its size (13px) and wraps onto a second line instead of shrinking (amends 422
(a)). The energy rating reads "3 Star", never "★", which would look like a review rating. The
cart total says "incl. GST" on the figure's line. Frequently bought together prices are
text-sized (14px) with an 18px total. Home's scrollers start on the 16px gutter, and an empty
Wish List is one centred block.
Unchanged: badges, offer wording, no stock words (Decision 104), price-role gating, the photo
strip, the tab bar and header, Bought together and Similar logic.
Skipped: a sentence-style "About this item" (Ruling 387), a three-column product page, an offers
strip, list rows on a computer, lighter Home rails, paise, MRP, "% off", ratings, delivery dates,
"In stock", Buy Now, a zoom gallery (dropped by the owner), a spec chip on cards and a
yellow-outlined cart stepper.
Open: the app's control row is one row but not sticky (the list screen's ScrollView would need
restructuring). Ruling 422 itself was never written up in this file.
Why: owner's word. Undo: drop `specLine` from the card and Wish List schemas and the Ruling 424
CSS and styles.

## Ruling 425 (owner 24-11-2026, decided by Fable for the owner): the Toshiba store and six quick fixes

The owner, from the iPhone: no logo on the Toshiba store, a face cut off in its banner, "Shop by
brand" showing brand logos, "only 1" offer showing, a plain "How do you want it?" at checkout,
"Keep shopping for" not proper, and a geyser photo on the Shop page's Brands entry.
(a) **Logos.** The logo files and their reads were fine; the cause was `logoFit`'s equal-area
sizing, which drew very wide wordmarks (Toshiba 5.4:1, Kelvinator 7.3:1) about 6 to 13 px high in
small boxes. A logo is now never lower than 40% of its box, and the store header (92 x 44 phone),
the "Visit the X Store" card and the search suggestion have wider boxes. A test draws every kit
with a logo file in its store and checks each wide wordmark's height in every box.
(b) **Crops keep heads.** Every brand picture has a focus point (`fx`, `fy` in %, in
`docs/brand-art/manifest.json`, listed in SOURCES.md). The web uses it as `object-position`; the
phone draws the picture at the same crop (`coverRect`), since React Native's cover always
centres. Toshiba's laundry-basket picture is dropped (the model's face is cut in the source
itself) and the Toshiba fridge, washer and dishwasher pictures are re-cut from the originals
without the red corner square (the washer picture without the cut-off model).
(c) **"Brands" shortcut is brand-neutral.** Its own icon (four rounded squares) in the same
neutral circle as the others, no logos; the label is "Brands" ("Shop by brand" wrapped to two
lines). The phone Shop menu's Top picks, Brands and Customer offers entries show their icons,
never a product photo (the Brands entry showed a geyser); categories keep their own group's
photo. Featuring one brand in its own banner, store or tile is unchanged.
(d) **"Only 1" offer.** Not a fault in the data or the screens: both live offers (ASUS, HP)
come back to the Digital World owner on the Offers list, the notifications and the counts. Each
brand's Home banner says "1 offer live" (one each) and opens that brand's offer. Brand offers
are always shown.
(e) **Checkout "How do you want it?"** Two equal option cards (radio, icon, title, help line; 44
pt and more), the selected one with a #FFA41C border on a light tint; the address or pickup
details sit under them; the heading matches the review page's other blocks. Ruling 402's
behaviour is unchanged; no OTP.
(f) **Keep shopping for.** One card per group; the whole card opens the group's list. The photos
are the products the person viewed in that group, only with a real photo (else the group's
newest with a photo); never a blank tile. One group: a compact card with the photos in a row
beside the name and "See all <group>"; two share the row; three or more scroll (phone) or sit
in a grid (computer). Each card's photos fill a square: 1 fills it, 2 side by side, 3 one tall
and two, 4 a 2 x 2. Phone cards are about 190 px high.
Why: owner's word. Undo: revert the merge; the focus points are optional (50%, 50% by default).

## Ruling 426 (owner 24-11-2026, decided by Fable for the owner): share a product

The owner: "add option to share product!". A dealer usually shares a product with their own
customer, so what is shared is the product only.
(a) **Where.** A Share icon at the top right of the product's details, on the brand line
("Visit the HP store"), as Amazon's; 44 px / pt. Not on product cards.
(b) **How.** The phone opens its share sheet (React Native `Share`: WhatsApp and the rest). The
web uses the browser's share sheet where there is one, else copies the text and shows "Link
copied"; closing the sheet says nothing.
(c) **What.** One fact per line, a line left out when it is empty or a placeholder: the product's
name; the brand, with "Model X" when the name does not carry the model ("@" code cut); the key
specs line; "Warranty: X"; the link `https://my.gronext.in/#product/<id>` (the web app's own
product route: a dealer signs in and lands on it; the customer reads the text). Built by one
shared function (`productShareText`) that reads only those fields: never a price (NLC), an
offer, a stock word, a badge, credit or anything about the dealer's account.
(d) **No photo.** Text and a picture in one share would need a new native module
(`react-native-share`) and the photos sit behind sign-in; skipped. No new dependency.
Why: owner's word. Undo: remove the Share button (web `ShareButton`, phone `ShareProductButton`).

## Ruling 427 (owner 24-11-2026, decided by Fable for the owner): the Home hero's banners are campaign stages

The owner: the Home banners look bland; "like brand images in msi etc". Fable's direction,
"Showroom: light aisles, lit stages": dark only inside the banner rectangle; the rest of the app
stays Amazon light (#EAEDED page, white cards, yellow buttons; no dark mode).
(a) **Two stages.** A brand banner shows the brand's own key visual of what the offer covers
(the line's own picture when the covered product is in a line, "asus-tuf"; else a picture of its
category; gaming laptops by their SAP name), full bleed and cropped on its focus point, under a
#0B0F14 scrim on the words' side (85% phone, 92% computer, clear by 62 to 68%). With no such
picture (never one of another category, never one that carries the brand's own words): a "lit
stage", #0B0F14 (Bundles #232F3E) with one static glow in the brand's bright colour (TUF
#F6A800, HP #0096D6, MSI #E60012 ..., New launches #19C39A, Bundles #FFD814) behind the
product's photo on a white plate. Several pictures: one a day, in turn.
(b) **Over either**: the brand's logo on a white chip (brands with a logo file), an uppercase
eyebrow in the glow colour with a 2 px rule ("TUF Gaming", "Brand offers", "Just added", "With
add-ons"), the headline in white ("Customer offers on ASUS TUF Gaming" when the offer's product
is a line's; else as before), the offer pill (the real count and last day only), and a yellow
Shop now (#FFD814). Dots in a dark capsule; a hard edge at the foot, the cards float over it
with a shadow. Phone 390 x 320 (the cards over its last 84 px); computer 420 high, at most 1500
wide (cards over the last 96 px), arrows as white circles on hover.
(c) **Data.** The API sends, per auto banner, the brand's kit key, the line, the key visual and
the eyebrow (all optional: an older app ignores them, an older API sends none and the app draws a
lit stage); it picks them from the newest covered product's SAP name and item group. Managed
banners are lit stages as they are. Never a price, a discount, a rating or a stock word.
(d) **New key visuals** (14, in SOURCES.md with their pages): MSI (Raider 16, Titan 18, Raider
18, Katana), HP OMEN (3), ASUS TUF A16, Dell (monitor desk, PowerEdge), Voltas water heater,
Intex TV, Midea air fryers, Bosch refrigerators; each with a focus point.
Kept: the carousel's swipe and timing (5 s, paused on touch, hover or focus; none with reduced
motion), the slide and click events, the targets.
Why: owner's word. Undo: drop `kit`, `line`, `art` and `eyebrow` from the banner (the app falls
back to lit stages) or revert the merge.

## Ruling 428 (owner 24-11-2026, decided by Fable for the owner): Home below the hero, "Showroom" Phase 2

The owner: the Home page looks flat; brand moments should look like the brands' own campaigns,
the rest stays Amazon light. Fable's direction (Phase 2 of "Showroom: light aisles, lit
stages"): dark only inside a tile that carries an IT/TV category, a brand or a rail's lead.
(a) **Section headers on Home**: a 4 x 20 amber (#FFA41C) bar before the title.
(b) **Cards over the hero**: a 3 px top band by what the card is (Offers #CC0C39, Deliveries
#0A6E9C, Buy again #1D4E89, Outstanding #B12704 when something is overdue else #067D62, Orders
#FFA41C, Wish List #565959); they float (shadow, no border).
(c) **Shop by category**: the nine biggest groups, a group listed under two categories once
(Cooler in CE and SDA was shown twice). IT (laptop, desktop, AIO, tablet, server, monitor) and
TV groups on a #0B0F14 stage with a glow (IT #3B82D6, TV #C0489A) behind the photo on a white
plate; appliances on their family's tint with a white highlight (refrigerators #E3F4F6, washing
and dish #ECEAF8, AC and coolers #E3F2FA, the rest #FBEEE3). Dark tiles first (together, not a
checkerboard). The label drops SAP's GST-rate suffix ("LED TV Smart (18%)" read as a discount),
and two groups that differ only by it are one tile (the bigger). Phone 3 across; computer 5,
then 9.
(d) **Shop by brand** (new, after Shop by category): the brands of the whole list, most products
first, at most 12, as dark tiles (phone 140 x 88, computer 200 x 112): the brand's logo on a
white chip (its name on the same chip when it has no logo file), the brand's glow on the right;
a tile opens the
brand's store. The shortcut row's "Brands" stays brand-neutral (Ruling 425).
(e) **Lead tiles** at the start of the Bundles and New launches rails: the hero's own stage for
them on #0B0F14 (Bundles' yellow glow at 30%: navy under yellow read olive; New launches
#19C39A), 112 px wide on the phone, icon, eyebrow ("With
add-ons", "Just added"), the title and See all. No count (the rail is capped; a count would
mislead).
(f) **Account part, calm but less flat**: Your account has a 4 px status edge (overdue red, else
green) and the total at 30 px; Open bills are white cards with a 4 px status edge (overdue red,
due soon amber) and a tinted overdue chip, not red slabs; the team rows carry a 32 px tinted
circle with the category's glyph (IT laptop, CE tv, SDA appliance) next to the yellow Call;
Recent documents' overdue chips are tinted as Open bills'. Fable reviewed the shots.
Unchanged: what each module shows, its order (shop first, Ruling 127), the data reads (one more:
the product list's brand counts, the same read Shop makes). Never a price on a tile, a count
that is not real, a credit limit, or which approval is pending.
Why: owner's word. Undo: revert the merge.

**Ruling 428, amended (owner 24-11-2026):** a generic "all brands" place never favours a brand
("other brands won't feel good"). Home's "Shop by brand" lists every brand the dealer can buy
(at least one product in the list), A to Z, no cap; every tile the same: one chip size (the logo,
or the name when there is no logo file) and the brand's name under it (BPL and BPL SDA read
apart). Phone: one row that scrolls; computer: rows that wrap, none hidden.

## Ruling 429 (owner 24-11-2026, decided by Fable for the owner): Shop, brand store, product, cart and empty states, Showroom Phase 3

The owner: the shop pages should carry the same "Showroom: light aisles, lit stages" look as Home
(Rulings 427, 428). Fable's direction (Phase 3): dark only inside a brand store's header and a
dark category's band; product cards, the cart and orders stay white on the #EAEDED page.
(a) **Brand store header** (a brand with a kit): a stage, 160 px on a phone and 240 px on a
computer: one of the brand's own key visuals (in SOURCES.md; no words of the brand's own, the
subject on the right, wide) under the #0B0F14 scrim on the words' side, never the picture the
store's carousel shows, one a day in turn; with none left, a lit stage (#0B0F14 and the brand's
glow from Ruling 427, HP #0096D6, Toshiba #E61E1E ...). Over it the logo on a white chip (the
wordmark tile when there is no logo file), "Welcome to HP" in white (phone 26/30 700, computer
44/48 800) and the real count line. The slanted colour shape is gone. A 3 px rule in the
brand's colour (HP #024AD8) runs under the store's tabs. A brand without a kit keeps its panel.
(b) **Category band** on the Shop landing: at least 96 px on a phone and 140 px on a computer, in
the category's look: IT on #0B0F14 with the IT glow #3B82D6, consumer electronics (TV) with
#C0489A, home appliances #E3F4F6, the rest #FBEEE3 with a white highlight (no more yellow fill).
The title, the real counts (products, brands, with customer offers) and a yellow "See all N
products" (#FFD814, edge #FFA41C); the group photos sit on white plates.
(c) **Product page**: "Visit the HP store" carries a 4 px block in the brand's colour and the
brand's logo on a white chip (brands with a kit and a logo file only); the price box (price,
units, Add to cart, Wish List) is a floating white card (shadow --shadow-float); the customer
offers are cards on #FFF8E1 with a #F3DC9B edge.
(d) **Cart**: the subtotal and Proceed are a floating white card, pinned under the band while the
lines scroll on a phone (the web's computer layout keeps it beside the lines); product photos on
64 px plates; Remove and Save for later as quiet 13 px links in the link colour.
(e) **Empty states** (cart, Wish List, no search results): one 40 px line icon (cart, heart,
search) in a 96 px #FFF4CC circle, an 18/700 headline, one 14 px line and one yellow "Go to
Shop". The copy is kept ("Your cart is empty.", "Add products from the Shop."; "Your Wish List
is empty."; "No products match ..." and the spelling tip). On the phone the button shows where
there is a Shop to go to.
Unchanged: every rule on prices and offers (never "Buy for" or a net price on a brand offer, no
figure worked from an offer), what each page shows and its reads (no new API field), the
store's tabs, search, carousel and banners, the Proceed step's colour. Never a rating, an
invented count or discount, a stock word, a delivery promise, a credit limit or which approval
is pending. Fable reviewed the shots.
Why: owner's word. Undo: revert the merge.

## Ruling 430 (owner 24-11-2026, decided by Fable for the owner): You, Orders and Outstanding, calm but less flat (Showroom Phase 4); Letters show brand logos

The owner: these pages look flat; keep them calm and businesslike, in the same language as Home
(Ruling 428). No stage, no art, no brand colour on them.
(a) **You**: the firm header as a white card; the shortcuts as one grouped white card of rows,
each with a 32 px tinted icon circle (#FFF0C7 / #7A4E00), the label and a chevron (computer: 2,
then 4 across). The phone's rows the same. Log out stays the last thing on You, alone (Ruling
417); it is never one of the shortcuts.
(b) **Outstanding**: the total as a white summary card with a 4 px status edge (red when
something is overdue, else green); each open item has a 4 px status edge (overdue red, due soon
amber, a credit green) and the overdue chip is tinted (#FDECEA / #B12704), not a red slab;
Documents' overdue chips the same.
(c) **Orders**: each order a white card with a 4 px status edge by its state's tone (Ruling 397:
declined red, part-way or on hold amber, approved or billed green, waiting the plain line). The
order page's step timeline is unchanged; never which approval is pending.
(d) **Letters**: a brand letter's tile shows the brand's logo when the brand has a logo file (by
the name the letter carries: "HP", "DELL COMMERCIAL"), else its initials; GroNext's own letters
keep the G mark.
Unchanged: every figure and its source (no ledger, Ruling 399), never a credit limit, never which
approval is pending. Why: owner's word. Undo: revert the merge.

## Ruling 431 (owner 24-11-2026, decided by Fable for the owner): the review's P0 points; brand offers are customer offers; the busy API

Fable's design review of 24-11-2026 (partner-portal/design/2026-11-24-fable-review/REVIEW.md),
the 21 P0 points (1-6, 10, 19, 21, 22, 24, 26, 27, 31, 37, 46, 51, 52, 56, 62, 63), web and
phone alike unless said. The owner: brand offers are END-CUSTOMER offers (what the brand gives
the dealer's customer); GroNext's own schemes will take their places later. No scheme UI and no
placeholder scheme is built: the freed slots stay neutral. Generic places never favour a brand.
(a) **Words**: "Brand offers" reads "Customer offers" everywhere (Home shortcut, Shop, filters,
brand store, notifications and their e-mail copy, message settings); the filter chip "With
customer offer". The WhatsApp templates are unchanged (their approved text is Meta's).
(b) **Home hero** (1, 2, 19): the automatic banners are New launches, Bundles, then at most one
brand-neutral "Offers for your customers" banner (id `offer-all`, eyebrow "Customer offers",
"N offers live from M brands", target #offers; no brand, kit, line or key visual); its photo
turns daily through the brands that have one, A to Z. A banner may now target a letter
(`letter:<id>`) for a GroNext scheme letter; none is set. Managed banners are unchanged.
(c) **Shortcuts** (3): Buy again, Orders, Outstanding, Letters, Bundles, New launches, Wish List,
Brands, Customer offers (last). **Cards over the hero** (4, 6): no "Offers for you" card (the API
still sends `offerPick` for older apps; it is not shown); the order is Buy it again, Outstanding
due, Your orders, Deliveries, Wish List; cards are 140 px so two and a half show at 390.
(d) **Badge** (5): the customer offer is the last badge (Bestseller, New, Back in stock, Bundle,
Customer offer) and a quiet chip: white, #565959 text, a 1 px #D5D9D9 edge; it says "Customer
offer" (spoken: "Customer offer from the brand on this product"). A card still shows two, so
most cards no longer carry it. On a card it keeps one line (10 px), never wrapped over the
photo.
(e) **Search and Shop** (19, 21, 22, 24, 26, 27): quick chips and the filters' "Show only" read
Bestsellers, New launches, Bundles, Customer offer(s); no-results "Shop by brand" and every "Shop by brand" A to Z (no count ranking,
no cap of 9), and a category's brand rails are A to Z too; no-results "Popular types" use Home's tile name (no "(18%)"); Shop's Bundles and
Customer offers links sit under the category content, Bundles first; the category band counts
products and brands only.
(f) **Brand stores** (31): "Shop now" and the slide pills are the yellow pill buttons
(#FFD814, edge #F7CA00); no black or white-outline buttons.
(g) **Product page** (37): the customer offers are one closed row under the specifications
("Offers for your customer (N)", 48 px), opened by a tap; the space under the price stays free.
Never "Buy for" or a net price (Ruling 347).
(h) **Checkout** (46): the web's first step is headed "Delivery" with a "1 Delivery · 2 Review and
send" marker; the review step "Review and send". The phone's one screen is "Delivery and review".
The cart's button reads "Proceed to order".
(i) **Tap targets** (10): 44 px or more on the phone (web under 768 px and the app): add, PDF,
filter and chip buttons, the sort select, Remove and Save for later (24 px apart); the heart keeps
its 32 px look with a 44 px hit area.
(j) **Letters** (56): a heading focused by the page change shows no box (no focus outline on a
tabindex -1 heading; real controls keep theirs).
(k) **Outstanding** (51): no figure's source changes. The total and the summary are the API's
(`account.repo.ts` from `account.outstanding_summary`, built by the sync worker's
`bucketOpenItems`, `shared/src/outstanding.ts`: SAP's open items, nets credits into overdue, so
the total equals SAP's OCRD balance and Sales Connect). The screens now split the same open items
with `openSplit` (`shared/src/view.ts`): overdue, due in 7 days and due later each the sum of its
bills (gross, as the list headers already were), "Credits to adjust −₹X" (receipts and credit
notes not yet set off, e.g. RCT 300013 −₹12,000) and cheques in hand on their own lines, and under
the big total "Bills ₹X, less credits to adjust ₹Y". So Home's card, the Outstanding tiles, the
by-due-date box and the list headers agree, and the lines add up to the total. Rule: a total is
always SAP's; a bucket is always the gross of its own items; credits are never hidden inside a
bucket.
(l) **Due dates** (52), investigated only (report 2026-11-24-due-date-finding.md): the due date
is SAP's own (OINV DocDueDate / JDT1 DueDate, copied unchanged); in the real-data demo 291 of 355
invoices are due on their invoice date (immediate terms in SAP), 64 carry 15-45 days. The overdue
rule (due on or before today, IST) matches Sales Connect. Not changed, wording included: for
GroNext to confirm each partner's credit days in SAP.
(m) **Busy API** (62, 63): a look-ahead (a product page fetched for a hovered or first-visible
card) sends `x-prefetch: 1`; on a route marked `@Prefetchable` (only GET /catalogue/products/:id)
it spends its own per-session bucket of 60 a minute, never the pages' 120; the header buys
nothing elsewhere. The web caps hover look-ahead at 8 per 5 s. A read refused as busy (429) waits
the stated seconds (1-30, default 5) and asks once more before showing anything; still refused,
it says "myGroNext is busy. Try again in a moment." /me refused as busy shows the band, the logo,
"myGroNext is busy. Trying again in N seconds." and a yellow Try again, never "check your
connection". The limits are not raised.
Unchanged: every amount and its source, no ledger, never a credit limit, never which approval is
pending, logout only at the foot of You, no OTP to order. Why: owner's direction on the review.
Undo: revert the merge.

## Ruling 432 (owner 24-11-2026, decided by Fable for the owner): the review's P1 points that do not wait for the Scheme Master

Fable's design review of 24-11-2026 (partner-portal/design/2026-11-24-fable-review/REVIEW.md),
P1 points other than the scheme ones (44, 57, 65 wait for the Scheme Master, designed 26-11; 67 not
done). Web and phone alike unless said. Built in three merges by area; each part below is one merge.

### Part A: Home, Shop and brand stores (points 7, 8, 14-17, 28, 29, 32-35)

(a) **Home** (7, 8): under the hero and the cards: Buy again, Shop by category, Bundles, New
launches, Keep shopping for, Recently viewed, Shop by brand, the account card, the team. "Your
documents this month", "Recent documents" and the separate "Open bills" module are gone (Documents
is a tab). "Bought before" is "Buy again" everywhere (the shortcut, the card, the rail); its See all
still opens the bought list.
(b) **Account card** (7): the API's own figures in Ruling 431(k)'s split: "Bills ₹A", "Less credits
to adjust −₹C", "Total outstanding ₹T", "Overdue, of the bills ₹O" (no credits: the total and
Overdue only); then the three oldest open bills as compact rows (number, amount; due date and
status), and one link ("Show all N open items", or "View outstanding" for 3 or fewer). No new
arithmetic: Bills is the Outstanding page's own sum.
(c) **Tiles** (14-16): one category tile (white card, photo on #F7F7F7, label under it); Home's Shop
by brand uses Shop's white brand tiles (four a row on a phone), A to Z, one size, no cap; the dark
lead tiles of the Bundles and New launches rails are gone.
(d) **Team** (17): the demo's Sales Connect data sets the salesperson and owners to the dealer's
own firm name (custom_sales_person); the app never shows the firm's own name as a person: a contact
equal to the firm (normalised) falls back to the salesperson, then the category's desk ("GroNext IT
desk"). /team reads the firm's card name; its shape is unchanged.
(e) **Shop** (28, 29): one light band for every category (white card, 22 px title, products and
brands counted, yellow "See all N products"); no "With customer offers" rail (the chip stays). Rail
titles use Home's tile-name cleaner, and groups that clean to one name are one rail
("LED TV Smart", not also "LED TV Smart (18%)").
(f) **Brand stores** (32-35): the dark header ("N products · N categories" at every width), the tab
bar (All, its groups, Customer offers; a fade and a chevron when tabs run off the edge; the search
sits in it), then the grid with sort and filters, in every store, small or big. The carousel and
the bands sit under the grid behind "About <brand>'s range", closed. A band is white with the
brand colour only as a 4 px left edge; a product photo is never tinted (photos without brand art
sit on #F7F7F7); a band needs 4 or more models; a store under 8 products shows the header and the
grid only. The Bestsellers, New launches and Bundles rails leave the store (the sort covers them;
the API still sends them for older apps). A brand's customer offers show only on its "Customer
offers" tab, never a price or "Buy for".
Unchanged (Part A): the dark Home hero and brand-store header; every amount and its source; the
usage section names; no ledger; never a credit limit.
Why: the review asked for a shorter Home (phone 5,071 px to 4,679 px), one quiet look (white cards
on #EAEDED) and stores that lead with the products (HP 12,200 px to 5,838 px on a phone).
Undo: revert the Part A merge.

### Part B: the buying path (points 9, 11, 18, 20, 25, 38-43, 45-49, 53, 54; the yellow rule)

(a) **Cards** (9, 11): once a product is in the cart, its card's Add to cart becomes the line's
− n + stepper. Spec line 13 px #3D4141; chips and dates 12 px at least.
(b) **Search** (18): from two typed letters the box suggests up to five products and one category
line (250 ms after the last key). `GET /v1/catalogue/products?suggest=1` reads them without
recording a search.
(c) **Lists** (20): "Filters (n)" counts only what the dealer set; the list's own category and its
one group are the page, not filters.
(d) **Buy again** (25): each card says when it was last billed and how many ("Last bought 18-11-2026
· 2 units"), newest first; the card has the stepper.
(e) **Product page** (38-41): the title is brand, family and model; the whole SAP name stays in the
Specifications table and for screen readers. Under the price: the taxable value and the GST rate
the firm was last billed for that product (`GET /v1/catalogue/gst-rates`, from its own invoices;
no rate, no line). No "Customer offers in <group>" rail at the foot. Product not found is the
standard empty state with Go to Shop.
(f) **Customer offers** (42, 43): an offer's bill slabs are one table per bank group (its banks,
its cap and its own end date over the table; a line with one figure as card and slab cashback is
one slab), with a Share button; card headlines run to three lines and titles to two, cut only at
a word (a plain-text headline keeps up to 140 characters and is cut at a word). Still never a
price or "Buy for" on a customer offer.
(g) **Cart and checkout** (45-48): one Total card ("Total (n units)", taxable value and GST);
"Proceed to order"; Delivery, then Review and send, with the two-step marker on the phone too; no
"Plain text." under the remarks (the 0 / 300 count stays); after sending, one line says what
happens next.
(h) **Orders** (49): "Buy all again" shows only once an order is billed.
(i) **Money** (53, 54): one money format (exact amounts with paise on documents and totals,
a catalogue price without ".00", tiles in full rupees, lakhs only in the ageing legend); Outstanding's tiles in full rupees (on a phone-width web page Overdue takes the whole row; the
phone app shrinks a long figure to fit). Phone Outstanding:
an open bill is a 64 px row (chip, number, amount; dated · due and the status chip).
(j) **The yellow rule**: Proceed and Continue are #FFD814; #FFA41C is kept for Send order request
only.
API: two additions (suggest=1, gst-rates) and two new fields on Buy again cards (last invoice
date, units); older apps ignore them. No database change.
Unchanged (Part B): every amount and its source; prices for price roles only; no OTP to order; no
ledger; never a credit limit; never which approval is pending.
Why: the review asked for a calmer, more honest buying path: the dealer sees the tax in the
price, knows what was set, what happens next, and one yellow for every next step.
Undo: revert the Part B merge.

### Part C: the frame, You, login and errors (points 12, 58, 59, 64, 66; the busy page)

(a) **Firm strip** (12): the firm's name and Switch firm show only where the firm decides what is
shown or sent: Home, the cart, checkout, the orders (one order, the order sent), Outstanding and
Documents (shared `FIRM_STRIP_PAGES`). Elsewhere the web shows the firm as a 12 px line under the
logo, hidden once the page scrolls (past 48 px, back above 8 px). The phone shows a static 12 pt
line in place of the "Deliver to" row; it is not hidden on scroll (that would need every screen
wired to the frame). The firm list closes when a screen without the strip opens.
(b) **You** (58): the page, its tab and the band menu say "You" on the web as on the phone; `#you`
opens it and `#account` still works. On a computer the You tab is hidden and the band's menu is
the way in.
(c) **You's rows** (59): Orders, Wish List, Letters, Deliveries, Message settings (new
`#message-settings`), Devices, Report a problem, each as the role and features allow. No
Documents (a tab), Call GroNext (in the band; on the phone the help card calls) or Switch firm (in
the strip). On the phone the Outstanding and Documents tiles stay, because the phone's four tabs
have neither; the phone has no Deliveries screen. Log out is only the last row of You.
(d) **Errors** (64): one block in the empty state's shape: icon circle, "We could not load this",
one reason line (busy: "myGroNext is busy. Try again in a moment."; no network: "You are
offline. …"; else "<what> could not be loaded.") and the yellow Try again. Used on Home,
Outstanding, Orders, Documents, the product lists and every page using the account or catalogue
notice. On Home the account card and a "Shop" box each keep their place with their own block. The
web has an offline bar like the phone's, in the note colours (dark stays only in the hero and a
brand store's header).
(e) **Main buttons** (66 and the busy page): the login's main buttons are the standard yellow
(--btn-primary #FFD814, pressed #F7CA00), not the logo's gold. The busy page's Try again is that
same main button, full width up to 320 px, never a link-like control.
Unchanged (Part C): every amount and its source; the busy logic of Ruling 431(m); no ledger; never
a credit limit; logout only at the foot of You; the tab count (point 65 waits for the Scheme
Master: proposal, five tabs with Documents folded into Outstanding as "Bills" (Open / All
documents), the freed place for Schemes once designed on 26-11).
Why: the review asked for less chrome on product screens (the strip cost 41 px everywhere), one
name for You, no repeats on You, errors that look like the rest of the app and say what failed,
and one yellow.
Undo: revert the Part C merge.

Not done in Ruling 432: 44, 57 and 65 (the Scheme Master, 26-11), 67 (the login collage on a
phone). Left as they are after Fable's check: the Orders list's per-order Buy again (Ruling 406;
point 49 is the order detail), the product page's quantity picker beside the pinned bar's stepper.

## Ruling 433 (owner 24-11-2026, decided by Fable for the owner): the review's P2 points, Switch firm, and the Home slider

Fable's design review of 24-11-2026 (partner-portal/design/2026-11-24-fable-review/REVIEW.md, now with a
status line on every point), its P2 points, the owner's Switch firm idea (point 81) and the owner's "Home
photos are very generic, look at Amazon" (points 69-80). Web and phone alike unless said. Built in two
merges; each part below is one merge.

### Part A: the P2 points and Switch firm (points 13, 23, 30, 36, 50, 55, 60, 61, 68, 81)

(a) **Home skeleton** (13): Home loads with a grey box the hero's size (one shared size: 390 x 320 on a
phone, 420 px high on a computer) and the account card as grey blocks; no "Loading" line on screen.
(b) **Grid | List** (23, web only): from 1024 px a product list offers Grid | List. A List row: 40 px
photo, model, spec line, price (or "Price on request"), a units box and Add (the stepper once in the
cart). The choice is kept on that computer only (localStorage `mygronext.listView`, try/catch; the
only exception to the web's no-storage guard). Phone unchanged.
(c) **Ask the price** (30): a "Price on request" card, row or product page has a white "Ask the price"
that calls the team line of the product's category (`ProductCard.category`, optional). No line for the
category: GroNext's one line only when the team has exactly one number; else no button. A number is
never made up.
(d) **Brand store header** (36): one header picture with the logo and the count (160 px phone, 240 px
computer); no second picture, no lifestyle photo first.
(e) **One invoice row** (50): Outstanding, Documents and Deliveries show a bill the same way: type chip
and number, date, status, amount; each page adds only its own part (due on Outstanding, PDF on
Documents, the delivery step on Deliveries, which has no amount in its read). Computer tables keep
their columns. Every amount's source unchanged.
(f) **How to pay** (55): Outstanding has a "How to pay" card shown only when the firm's virtual account
(bank, account name, number, IFSC) or UPI ID exists. No source holds one today (no DB, SAP or Sales
Connect field), so the API sends `payTo: null` and the card is hidden until GroNext fills a per-firm
source. Web: Copy per value; phone: values selectable (no clipboard dependency). Never a gateway, "Pay
now" or 2%.
(g) **You** (60, 61): "Your payments" shows only while a cheque waits to clear. A device without a name
reads "Phone app" or "Browser" (optional `Device.kind` from the device row's user agent family), and
every device says "since <first sign-in date>".
(h) **Login** (68): Get code stays grey until ten digits are typed (+91 or 0 may be pasted).
(i) **Switch firm** (81; amends Ruling 432(a) and (c)): the firm's name is the control, a slim line
under the search: "Ordering for: <firm> ▾" on Home, the cart and checkout, "Showing: <firm> ▾" on the
orders, Outstanding and Documents ("Showing" everywhere while ordering is off). On a computer the
control sits in the band on every page and the white strip under the tabs is gone; elsewhere on a phone
432(a)'s 12 px firm line stays. It opens "Choose firm" (phone: a bottom sheet; computer: a 360 px
dialog): the current firm first with ✓ "Current", the others A to Z, the customer code under each name
(`/me` firms[].code, optional; no city is sent, no source has one), a search from 6 firms. A one-firm
dealer sees the name with no ▾ and nothing to tap. With items in the cart it asks first: "Your cart has N
items for X. They stay saved for that firm. Switch to Y?" (Switch / Stay); true because a cart is per
firm and person. After switching a toast says "Now ordering for <firm>". "Switch firm" is back on You
directly above Log out for dealers with two or more firms. Not yet: the sign-in "pick a firm" step keeps
its old rows.
API: optional `ProductCard.category`, `Device.kind`, `Outstanding.payTo` (null), `/me` firms[].code;
older apps ignore them. No database change.
Unchanged (Part A): every amount and its source; the cart per firm and person; the phone switch rebuilds
the app (Ruling 136); no ledger; never a credit limit; never which approval is pending; Log out only at
the foot of You; no OTP to order.
Why: the review's P2 points, and the owner's Switch firm idea (the name is the control).
Undo: revert the Part A merge.

### Part B: the Home slider and photos (points 69-80)

(a) **The slider is option A** (69-73; Fable's CHOICE.md): each slide is a light colour stage per kind
(new launches mint, IT blue, TV violet, home appliances aqua, small appliances peach, Buy again grey,
customer offers near-white, the GroNext scheme white to pale amber with its eyebrow amber on a black
chip), never a dark stage. On the left an eyebrow,
the headline (24/28 on a phone, 44/50 on a computer, one step smaller when it is over 22 characters),
one fact line and a button that says where it goes (yellow; white for customer offers). On the right
two to four real products stand on one floor in a row measured from their own widths (three at most
on a phone), with a soft floor shadow. The foot fades into the page (#EAEDED) under the white cards.
Sizes: 390 x 320 on a phone (the phone app scales by width / 390), 340 px high from 768 px, 420 px in
a 1,240 px column on a computer, the band running the window's width up to 1,500 px; the skeleton uses
the same sizes.
(b) **Motion** (73): it moves on every 5 s, one slide in 350 ms ease-out, the last on to the first as
a forward move; it waits while touched or hovered, while the app is away, and for 10 s after a swipe,
a dot or an arrow. With Reduce Motion it never moves by itself and changes at once. Web: swipe,
dots ("Slide n of m") and arrows on hover or focus; phone: swipe (RN Animated, no new native
dependency), a screen reader steps with increment and decrement.
(c) **Which slides, in order** (74; amends Ruling 407): slot 1 is kept for a GroNext scheme (nothing is
put there until Scheme Master has one); then any managed banners in their slots; then the automatic
ones: New launches, Buy again (the firm's last bill), a category of the day (the firm's own types
first, moving on one a day; never one brand's slide), Bundles, Customer offers last (never a price or
"Buy for"). Six at most. Every count is read live. A slide with fewer than two good pictures is not
shown. One shared rule (packages/shared `heroSlides`) picks the products for web and phone.
(d) **The pictures** (75): only the makers' official renders of the exact model or its family
(`hero-art/manifest.json`, each with its source page) and our own catalogue photos that were looked
at and passed (I0005740, I0005666, I0005708, I0005634, I0005702, I0005704, I0005737, I0005706;
I0005736 left out: soft and upscaled). Never stock, lifestyle, people or generated pictures. They live
in `content.hero_art` (migration 062), cut to the product and stored as WebP in three widths, loaded by
`apps/sync-worker/scripts/hero-art-load.ts` (idempotent, never deletes; the files are not in git) and
served by `GET /v1/catalogue/hero-art/:code` (catalogue.view, ETag, cached a day).
(e) **Cards over the slider** (76): Buy again shows the firm's last four billed models with a good
photo as a 2 x 2 grid with brand and model under each (fewer than four: one photo as before); Your
orders shows up to three item photos of the newest waiting order; the Wish List photo fills its box
(the trimmed picture, (h)). Not yet: Deliveries' photos (the invoice list has no item photos).
(f) **Shortcuts** (80): every shortcut is an icon; Buy again is the repeat arrows.
(g) **Shop by category** (77): on a computer (1,024 px and up) one white card for each category the
firm can see, four to a row on the page's grey: its title (20 px bold), a 2 x 2 grid of its four
types with the most models that have a good photo (ties A to Z; 130 px photos, 12 px labels) and
"See all" (the category's Shop page); fewer than four such types: one large photo; none: the
category's icon. On a phone (web and app) two tiles a row, 171 x 128 photo areas on white with a
14 px label, the first six types of all (most models first), then "See all categories". A type's
photo is the newest item's good photo of one brand, the brand moving on one place a day through the
type's brands A to Z, so no brand owns a tile.
(h) **Products fill their boxes** (78): each catalogue photo on white is trimmed to the product once,
when it is taken in (migration 063 `catalogue.photo.trim_thumb_webp`; older photos by
`apps/sync-worker/scripts/photo-measure.ts`); every card asks for it (`photos/:id?fit=trim`, the
thumbnail as it is when there is none) and draws it so the longer side fills 86% of the box,
centred. "Keep shopping for" shows four photos of four products, each filling its cell; with fewer,
one photo filling the card.
(i) **Weak photos** (79): a photo is good with 800 px or more on its shorter side and a white edge of
0.98 or more (point 75's test, measured by the worker; `catalogue.photo.good`, not good until
measured). A weak photo shows only on its own product's card and page: never in the slider (the art
set only), Buy again's grid (`photo.weak` on a card), a category tile or "Keep shopping for".
Not yet: Deliveries' photos on its card (76); Your orders' row still takes the order's photos as
they are; the replacement photos for the weak ones (GroNext and the brands, 79).
API: `GET /v1/catalogue/home/hero?look=a` adds optional `products`, `stage`, `cta`, `open` and the
ids `again` and `type-<slug>`; without `look=a` the answer is exactly as before, so older apps are
unchanged. The old `photo` stays filled. A card's `photo` may carry `weak: true` (optional; an
older app drops it); `photos/:id` takes `fit=trim`. Database: migration 062 `content.hero_art`
(SELECT for portal_api; SELECT, INSERT, UPDATE for portal_sync) and migration 063 (catalogue.photo:
`white_edge`, `trim_thumb_webp`, the computed `good`; the table's grants unchanged).
Unchanged (Part B): every count and amount and its source; never a price on a slide; customer offers
never favour a brand; the grey-white page, white cards, yellow buttons; no dark mode, no
pull-to-refresh; never which approval is pending and never a day goods will come.
Why: the owner's "Home photos are very generic, look at Amazon" (24-11-2026) and Fable's option A.
Undo: revert the Part B merge; migrations 062 and 063 can stay (062 is read only with `look=a`;
063's columns are only added).

## Ruling 434 (owner 25-11-2026, decided by Fable for the owner): the sign-in's number step, option A

The owner (25-11): "home screen login not that great!!!" (the collage of seven small product photos
in white tiles and the five-dot slider). Three options were mocked at 390 x 844 and 1280 x 800
(partner-portal/design/2026-11-25-login/options/): A, one product scene of official renders with a
headline and three facts; B, an Amazon-style form-first column with a brand strip; C, a wall of
brand-name tiles with a rotating line. Fable, for the owner, scored them (premium/trust, speed to
Get code, Amazon-look fit, honesty, build risk): A 35, B 44, C 31, and picked **A, rebuilt with B's
form priority and B's brand strip**: the complaint is about the look and only A answers it; B reads
as a bare form (a small column in an empty window on a computer); C's text tiles look like buttons
and placeholder logos. Web and phone alike.

(a) **Phone order**: the logo row with Help; one still scene, full width, at most 164 pt high (the
web: 164 px, 24% of the screen at most), cropped at its empty sides; the headline "Your GroNext
business, in one place" (one line); the form; then the three facts with line icons and "Brands on
myGroNext" A to Z as grey regular text. "Get code" ends near 560 pt on a 390 x 844 iPhone (loginLayout:
at most 580 with the safety margin). With the keyboard up the scene and the headline go, so the
field and Get code sit above the keys (the phone app, and a touch browser with the field in use).
(b) **The scene**: one bundled WebP (1400 x 620, 17 KB; the same file in the web and the app), made
from official renders only (hero-art SOURCES.md: Toshiba GR-RS696 side-by-side I0005545, Dell
Latitude 3420 I0003706, Bosch WOE802B7IN I0004844) on a light studio floor with soft contact
shadows; the laptop in front and smaller than before; no compositing at run time. Alt: "A Toshiba
refrigerator, a Dell laptop and a Bosch washing machine".
(c) **Copy**: the lede is one line, "Enter your registered mobile number." The facts: "Order 24×7
from the live GroNext catalogue", "Track deliveries, outstanding and documents", "All your firms on
one number". Fable asked for "Order 24×7 at live stock and prices"; stock wording stays out of
myGroNext (decisions 104 and 239, and the login test "no stock wording"), so the line names the live
catalogue instead. Brands as plain text, never logo artwork: ASUS, Bosch, BPL, Dell, HP, Midea,
MSI, Toshiba (neutral A to Z). No numbers of dealers, ratings or other claims
(`packages/shared/src/login-showcase.ts`, tested).
(d) **Button**: Get code on the number step is 48 pt / 48 px (still above the 44 target), grey until
ten digits, then the standard yellow with dark text. Everything else on the step is unchanged:
OTP flow, Turnstile, limits and wait screens, errors, Help (a call link), terms and Privacy notice,
"New to myGroNext? Ask your GroNext sales contact.", labels and 44 pt targets.
(e) **Computers**: the logo row runs across the top (logo left, Help right); the scene (capped at
560 px wide), the headline (28 px), the facts and the brands sit centred in the white left column;
the card and the footer on the grey (#EAEDED) right.
(f) **No slider on the sign-in**: the number step no longer calls `GET /v1/public/login-slides` and
the five bundled slide pictures are gone from the web and the app. The endpoint, its table
(migration 012) and its tests stay: Home's "From GroNext" slides use it, and older installed apps
still call it on their sign-in (they get the same answer as before).
Why: the owner's word; Fable's pick. Undo: revert the merge (the old Hero/slides files come back).

## Ruling 435 (owner 25-11-2026): the search box suggests words, never products

The owner: "do not show products in search as Amazon never does it; rather show searches, trending,
stores etc!!!". Amends review P1 point 18 (Ruling 432) and Ruling 424's panel. Web and phone alike.
(a) **While typing**: the matching recent searches (clock, ×), then search completions (magnifier;
the typed part plain, the rest bold, as Amazon), at most 8 rows in all; under the first completion up
to two "in <group>" lines when its words do not already name the group ("hp in Laptop"); then the
brand's store ("HP Store"). No product row, photo or price, and nothing is read while typing.
(b) **Completions** come from the person's recent searches, Trending and the catalogue's own words
(brand + group, a spec or a family: "hp laptop", "hp laptop i5", "asus gaming laptop", "midea 7 kg
top load", "hp victus"). Order: the words themselves, then starting with them, then a later word
starting with them; then the most searched (Trending) or the most items; never by brand.
(c) **Unit figures read the same both ways**: "7kg", "7 kg", "7.0kg" and "7.0 kg" are "7 kg" (also L,
ton, inch, star, GB, TB, W). Only a figure standing as its own word changes: model codes and versions
("usb 3.0") never do. The same rule as the product search (Ruling 436), shown spaced ("7 kg").
(d) **Empty box**: recent searches, Trending, Popular stores (every store, A to Z, logo tiles) and Shop
by category (the 6 groups with most items). No products.
(e) The words ride on `GET /v1/catalogue/searches` (`phrases`: words, item count, top two group
slugs; `groups`: slug, name, count), the same for every firm and role, made at most once in 10
minutes per API process. An older API sends none (the panel then completes from searches only).
(f) Enter, a completion and a recent search open the results page as before (products there);
an "in <group>" line opens the search in that group with the words kept in the box.
The API keeps `suggest=1` on the product list for older app builds; no app sends it now.
Why: the owner's words above; Amazon's search box suggests searches, not products.
Undo: revert the merge; nothing is stored.

## Ruling 436 (owner 25-11-2026): a figure with a unit is one search word (7kg = 7.0kg)

The owner: "7kg is 7.0kg etc!!!! so look into it specially for wm!!!", then "I want 7.0kg also
and 7kg also". SAP writes "7.0KG", "14.0KG", "10.5/6.0KG", 16.0" and 12.0" (demo catalogue: 16 of
19 washing machines, 1 of 46 laptops, both tablets; 23 of 293 names with the dealer documents).
Before, "7kg" found no 7.0KG machine and "7.0kg" found 8 and 9 kg ones too.
Now (`packages/shared/src/unit-search.ts`): in a search, a figure with a unit of the whitelist
(kg, L, ton, inch, GB, TB, W and their spellings: KG, Kgs, kilo, Ltr, litres, TR, ", in, watt...)
is ONE canonical word: "7kg", "7 kg", "7.0kg", "7.0 KG", "7 kilo" and "7kgs" are all `7kg`; "1.50
Ton" is `1.5ton`; "190.0 L" is `190l`. It matches, as a whole word, the canonical words the sync
now puts in front of `item.search` (from the name and from its parsed specs, so a TV's "32HD" is
`32inch` and Whirlpool's "7.0" is `7kg`) and SAP's own spellings ("7 0kg", "7 kg"), never "17kg"
and never the tail of "7.5kg". Real decimals stay (7.5 kg is not 7 kg). A figure inside a model
code or a version number is never a unit word: MWMSA140GDX(KG), SIN1.5T3S, B13M-224IN, i5-1235U,
15-fd1652TU, USB 3.0, Wi-Fi 6.0, Bluetooth 5.0, HDMI 2.0, Android 14.0. The same for exact search
("Search instead for"); the search box's completions already read units one way (Ruling 435,
`tidyUnits`: "7 kg") and open this same search.
Unchanged: product names are shown exactly as SAP has them everywhere (owner: no display change),
the Full name row, documents and invoices; the stored name and SAP data. The filters' values were
already single: Capacity and Screen chips come from parsed numbers ("7 kg", '16"'); the list has
no capacity facet. A row synced before this is still found by SAP's spelling until the next
catalogue sync rewrites its search text (every run does).
Undo: revert the merge; the next sync writes the old search text.

## Ruling 437 (owner 25-11-2026): a cart line's photo and name open the product

The owner: "in cart I am unable to click the product, is it needed?" Yes (Amazon: a cart line's
photo or name opens the product page). Phone and web alike.
Now: on the cart and on Saved for later, a line's photo and its name (on the phone, brand and
name) are links "Open <name>" to the product page the Shop uses (web `#product/<id>`; phone the
Shop stack's product screen, with "‹ Cart" back to the Cart tab). Each is a 44 pt target; the
web keeps the global focus ring (the photo link is one tab stop with the name, `tabindex=-1`).
The stepper, Remove, Save for later, Move to cart, Delete and the price keep their own taps.
A product no longer offered (`not_listed`) is plain text, never a link and never an error; a
role without Shop gets no links on the phone.
Unchanged: the Review & send screen (a short text summary, read-only and focused on sending: no
links there), the cart's data and API.
Undo: revert the merge; nothing is stored.

## Ruling 438 (owner 25-11-2026): the search box suggests what people search; brand search; search done properly

The owner, on the phone: "why is there no brand search on search? and why is products showing like
14-HT0050TU — it should just show previous search history etc and trending searches etc like amazon
(related to it). And search do proper." Amends Ruling 435 (a), (b) and (d). Web and phone alike (one
shared `suggestWords` / `emptyPanel`, `packages/shared/src/search-suggest.ts`).
(a) **Never a model code.** A word with a dash or slash beside a digit ("14-ht0050tu"), 2+ letters
mixed with 2+ digits ("mwmsa140gdx", "b13m") or 4+ digits ("3420") is a code (`looksLikeCode`); spec
words people type are not ("i5", "16gb", "rtx4050", "x360", "1.5 ton", "7 kg"). Codes are left out of
the completions, the matching recent and Trending rows and the empty panel's lists. When what is typed
is a code, the panel's only row is "Search for '<typed>'" (Enter does the same).
(b) **Brand search.** Typing a brand (any case, its start: "hp", "asu", "bos"; one slip forgiven in a
brand of 4+ letters: "asis", "bosh", "tosiba") shows its store row ("HP Store") right after the
matching recent and Trending rows, and the completions start with the brand, then its categories, only
those it has ("hp laptop", "hp aio", "hp tablet"); no "in <group>" lines then. Popular stores on the
empty box are unchanged (every store, A to Z, logo tiles).
(c) **Related, as Amazon.** While typing: matching recent searches (clock, x), then matching Trending
searches (a rising-line icon, at most 2), then the brand's store, then the completions; at most 8 word
rows. A dealer word completes to what it means ("fridge"/"frid" -> refrigerator, "washer"/"wm" ->
washing machine, "tv" -> led tv, "air conditioner" -> ac), after the direct matches. The catalogue
words now also say a category with what people ask of it ("laptop i5", "laptop 16 gb", "laptop i5 16
gb"). Empty box: recent (5), Trending, Popular stores, Shop by category, as before.
(d) **Results.** More dealer words: "wm" / "w/m" = washing machine (never "%wm%" of Midea's MWM codes),
"monitor" / "display" = LED monitor. Ranking: an exact model or part number (weight 10), then each
query word naming a group or brand counts 1 ("hp laptop": an HP laptop 2, another laptop 1), then
trigram similarity, then newest. When a search of several words finds nothing even corrected, the words
that do find something are shown with "Showing results for" (category words first: "bosch dishwasher"
-> dishwasher when Bosch has none; else the words that match anything: "hp printer" -> hp), sent as
`searchFix.kind = corrected` so older apps read it. A single word that finds nothing still shows the
no-results page (popular types and brands). Exact search ("Search instead for") never relaxes.
Demo audit (51 queries, 25-11): unchanged counts and top 3 for 48 (brands, categories, synonyms,
typos, models, partial models and units); "wm" 13 -> 19 (all washing machines); "bosch dishwasher"
0 -> 2 (Showing results for dishwasher); "tuf gaming" 0 -> 14 (Showing results for gaming); "hp
printer" -> HP's items (Showing results for hp); "printer", "vivobook", "iphone" stay 0 (not in the
catalogue: the no-results page). The audit's own searches were taken out of the demo's history,
Trending and misses afterwards.
Unchanged: the API's history read and its shape (no new field: older apps parse it), the stored
search text and the sync; product names as SAP has them.
Undo: revert the merge.

## Ruling 439 (owner 25-11-2026): the search opens full screen on a phone, as Amazon's app

The owner: "full screen like amazon can we do search????" Until now a tap on the search box opened
the panel as a dropdown over Home, with Home and the tab bar around it. Phone app and the web's phone
width (up to 767 px, the bottom tab bar's width); a computer keeps the dropdown.
Now: a tap on the box (or the app shortcut's Search) opens the search as its own screen: on top, in
the search band's colours, the back arrow (‹), the box (focused, keyboard up) and clear (×, only
with text, keeps the screen open); under it, on white, the same panel (recent, Trending, Popular
stores, Shop by category; while typing the Ruling 438 suggestions) filling the screen. Nothing of
the page behind it and no tab bar while it is open. The back arrow, Android's (or the browser's)
Back and Escape close it; a search sent, a suggestion, a store or a category close it and open the
page as before. A tap on blank space no longer closes it. Phone: `SearchScreen` (React Native's own
Modal, full screen; Android Back = `onRequestClose`); the band's box only opens it. Web: the band's
form becomes the screen (`.search.is-full`, `html.search-full`), with one history entry while open,
which the page then opened replaces (Back from the results goes to the page before the search).
Unchanged: the suggestion logic and the panel's rows (`packages/shared` `suggestWords` / `emptyPanel`),
the API, the results; the computer's dropdown and its arrow keys.
Undo: revert the merge.

## Ruling 440 (owner 25-11-2026): brand stores look like Amazon's, with no made-up pictures

The owner: "also make HP page like amazon / pictures etc are looking AI slop!!!". Amends Rulings
421, 423 (c)-(e), 429 (a), 432 (f) and 433 (d) for the store; web and phone alike.
What looked made up (HP, Toshiba, Midea, ASUS before; shots in partner-portal/design/2026-11-25-store-amazon):
the dark "stage" header (#0B0F14 with a radial glow in the brand's colour) and the 44 px "Welcome to
HP"; the brand-colour stripe under the tabs; "About HP's range" opening brand art (a lifestyle
photo of a man with a phone at a window, a laptop cut on a blue slanted shape, a huge cropped
Victus lid, Toshiba and Midea kitchen and laundry scenes) under 64 px words ("Laptops",
"All-in-ones", "Gaming"); a "designed" band with a product photo in a white box on grey; mixed
photo backgrounds; colour left edges.
Now, as amazon.in/stores/HP:
(a) **Header:** white. The brand's official logo (the existing re-hosted files only) in a white
logo slot with a 1 px edge (96 x 56 on a phone, 128 x 72 from 768 px); a brand without a logo
file keeps its wordmark tile (text). Beside it the name (20 px, 24 px from 768 px) and the real
count line. No stage, glow, picture or "Welcome to".
(b) **Bar:** the tabs and search as before, on white with a grey edge; no brand-colour stripe.
(c) **Order** (`brandStoreSections`): Shop by category (a tile per group, at most 12, with its
real catalogue photo, name and "27 products"; a tile opens its group as its tab does; 2+ groups,
no group picked), Bestsellers and New launches (rows of the usual product cards, a product in one
row only, a row of fewer than 3 folds into the grid; "See all" opens the brand's list with
`best=1` / `new=1`), All products (grid, sort, filters), Letters. A store under 8 products is the
grid only. The Bundles row, the carousel, the bands and "About <brand>'s range" are gone; the API
still sends `showcase` for older apps.
(d) **Photos:** only our catalogue photos and the official logos. In the store product photos sit
on white (the rest of the app keeps Ruling 407's light grey). No photo: the light grey box with the
category's outline icon (laptop, TV, appliance), never a picture; product cards everywhere now
use the category's icon rather than a box.
Unchanged: Customer offers only on their tab (never a price or "Buy for"); prices only for price
roles; never stock words (Ruling 239), a credit limit or which approval is pending; the grey-white
page, white cards, yellow buttons; no dark mode; the usage section names.
Open: WYZR's catalogue photos have a lilac background; they show as they are until WYZR or
GroNext send photos on white.
Undo: revert the merge.

## Ruling 441 (owner 25-11-2026): brand stores as rich as Amazon's, built from real products only

The owner: "look at amazon and look at ours ours is very bland!!!". Amends Ruling 440 (a), (c)
and (d) and Ruling 408's card cap; web and phone alike. Ruling 440's bans stay: no lifestyle
photo, brand art, dark stage, glow or "Welcome to".
What Amazon's stores do (amazon.in HP, Samsung, Lenovo, Midea captures in
partner-portal/design/2026-11-24-amazon-stores): a full-width hero banner with the logo; big
category banners (the name large, products on a soft colour panel); colour blocks for a series
with a "Buy now" and its products; deal tiles. We copy the layout and build every picture from our
own catalogue photos. No new image is bundled or downloaded (so no new SOURCES.md entry): only the
catalogue's product photos and the official logos already re-hosted (Ruling 423).
(a) **Hero banner:** the brand's colour block (the kit's own colour, Ruling 423; a brand without a
kit: neutral slate #37475A) with the official logo in its white slot, the name (30 px; 44 px from
768 px), the real count line, a yellow "Shop all 34 products" (the web scrolls to the grid; the
phone opens the brand's list) and, while a customer offer is live, a quiet "1 customer offer" link
that opens its tab (the offers themselves stay on the tab). Beside it (below on a phone) a soft
panel of the brand's colour with up to three real catalogue photos, one per group first
(`heroPhotos`). Photos melt into their panel (multiply), like cut-outs. Words on a colour are white
when they read at 4.5:1 or better, else dark (`inkOn`).
(b) **Shop by category:** a big banner tile per group on a soft panel of the brand's colours (taking
turns, `storeLook`), its name large, the real count, "Shop now" and its photo large; three groups
or fewer: one wide banner each on a phone; more: two a row (4, then 6 on a computer).
(c) **Shop by range** (`showcase`, after Bestsellers; `storeRanges`): a colour block per sub-brand
line and Gaming first, then the big categories (4 models or more, at most 3): the line's own colour
or the brand's, the name, the real tagline ("5 models · 12 to 24 GB RAM"), a yellow "Shop HP
Victus" to its list, then its products as the usual cards (none repeated from a rail), or its real
photos on a soft panel. The `image` (brand art) of a range is never used. A picked group keeps its
lines; a small store has none.
(d) **One tag a card**, everywhere (`CARD_BADGES_MAX` 1): the first of Bestseller, New, Back in
stock, Bundle, Customer offer (Ruling 408's order; GroNext's own scheme will take the first place).
The product page still shows every badge.
Unchanged: grey-white page, white cards, yellow buttons; no dark mode; prices only for price roles;
never a credit limit, the pending approval or stock words (Ruling 239); facts only.
Shots: partner-portal/design/2026-11-25-store-rich (before/after, HP and Toshiba, 390 and 1280).
Undo: revert the merge.

## Ruling 442 (owner 26-11-2026): a public privacy policy page at my.gronext.in/privacy

Owner: "create a page for privacy policy in my.gronext.in as page not on app. also what about see data
analytics you are collecting?"
(a) **A plain web page, no sign-in.** `apps/web/privacy.html` (its own Vite entry, `src/privacy/`) is
served by nginx at `/privacy` (`location = /privacy`); `vite` and `vite preview` map the same path
(`privacyPath`). It has no session, no API call, no tab bar and no app shell; the portal's index.html
shows the same page on `/privacy/` (`isPrivacyPath` in App). Static SEO title, description and
canonical `https://my.gronext.in/privacy`, for the App Store and Play listings. Grey-white page, one
white card, logo option A, light only; a Print button and print styles.
(b) **The sign-in footer's "Privacy" became "Privacy policy", a link to `/privacy`.** The inline short
notice under "By continuing ..." and the consent step (Ruling 398) are unchanged. The app gets no new
screen: no place in the app links to a privacy URL today, so nothing opens the browser yet.
(c) **The text is grounded in the code** (`src/privacy/content.ts`; inventory
`reports/2026-11-26-mygronext-data-inventory.md`): what is collected and from where, purposes, consent
and legitimate uses, processors (Meta WhatsApp, Cloudflare incl. Turnstile, AWS S3 Mumbai for the PDF
store, the e-mail provider, Expo EAS Update), storage in India, retention as the jobs enforce it,
rights and how to ask (You > Report a problem > Privacy request, or the Grievance Officer), account
deletion, 18+, cookies and storage, and analytics as Ruling 398 records it: first-party usage events,
no third-party analytics, advertising or crash SDK, no opt-out, 24 months. Effective 26 November 2026.
The owner fills `[[...]]`: registered office, CIN, Grievance Officer name, e-mail and phone, the e-mail
provider and its region, the period after access ends, the audit log period and the off-site backup
period. Change the code's data handling, change this text.
Undo: revert the merge.

## Ruling 443 (owner 26-11-2026): withdrawn

The owner withdrew "drop the city from the IP address" the same day ("keep it, do not drop city of
ip"). The city stays as it was (Ruling 442's policy and the code); branch `fix/drop-ip-city` is not
merged.

## Ruling 444 (owner 26-11-2026): a short, plain privacy policy that says "Business Partner"

Owner: "can we make this privacy policy more simple" (like Amazon's), and do not use the word "firm".
`apps/web/src/privacy/content.ts` is rewritten short (about 950 words, was about 2,760): an "In short"
box of five lines at the top, then nine sections (who we are; what we collect in four groups; why, one
list; who we share it with, by category; how we protect it, one paragraph; how long, one table with
the owner's `[[...]]`; rights and deleting your account; Grievance Officer; changes). No security
internals (hashes, IP blocks, tunnels, Turnstile, user-agent text, consent versions). Still only what
the code does (inventory of 26-11-2026); simpler words, no new promises. "Business Partner" is defined
once in the intro ("the dealer business (company, firm or proprietorship) that GroNext supplies and
that holds a myGroNext account"); that is the only "firm" on the page (tested). Code identifiers, the
database and other screens keep their words for now. The device and login group says the approximate
city of the connection (from Cloudflare) is noted, shown in login alerts and kept with a trusted device
up to 90 days; the policy describes no India-only sign-in rule (owner 26-11-2026), while the code's
`COUNTRY_HEADER` check is unchanged pending the owner. Undo: revert the merge.

## Ruling 446 (owner 26-11-2026): a proper, numbered privacy policy with GroNext's legal details

Owner: make the privacy policy "proper", structured and worded like the published policies of
Flipkart, Instamart (Swiggy) and JioMart / Reliance Digital, with the company facts filled in.
`apps/web/src/privacy/content.ts` is rewritten (about 3,000 words, was about 950; replaces the short
form of Ruling 444): a five-line "Summary" box, effective date and "Last updated", a contents list with
anchor links, then 17 numbered sections: introduction and scope (GroNext Future Private Limited, CIN
U72200GJ2004PTC043759, registered and corporate office in Surat; Business Partner defined, still the
only "firm"); consent; information we collect (3.1 given by you, 3.2 from GroNext's business records,
3.3 automatic incl. the approximate city from the IP address kept 90 days with trusted devices and
shown in login alerts, and first-party usage records; 3.4 what we do not collect); use; cookies and
local storage (table); messages and choices (WhatsApp STOP); sharing (GroNext, the Business Partner,
service providers by name, legal, business transfer; no group companies, no sale); storage in India;
security; retention (table from the code's jobs); rights under the DPDP Act incl. nomination; account
deletion by request; children; third-party links; changes; Grievance Officer (IT Act 2000, SPDI Rules
2011, DPDP Act 2023; acknowledge in 1 working day as the app's Privacy request already says, resolve
in 30 days); governing law (courts at Surat). Own wording, not the references' text. Still only what
the code does (inventory of 26-11-2026); no India-only sign-in rule is described. Owner fills
`[[...]]`: Grievance Officer name, e-mail, phone and hours; e-mail provider; undecided retention
periods (after access ends, login set-up records, audit log, server logs, searches that found
nothing, photos not passed on, off-site backups). Undo: revert the merge.

## Ruling 447 (owner 26-11-2026): login help line wording

The login help line reads "New to myGroNext? Contact your GroNext sales representative to get your login." on web and app (was "Ask your GroNext sales contact."). Why: the owner found the old wording not proper. Undo: nil.

## Ruling 448: skeleton loading everywhere (owner 26-11-2026)

Every first load shows grey placeholders shaped like the content (the Ruling 406 skeleton), never a
spinner, a "Loading…" line or a blank screen. Web: Documents (a row table) and Devices (device rows).
Mobile: Documents, Notifications, Report a problem, WhatsApp message settings, Wish List (list rows)
and the brand store's product list (a grid). The existing components are reused, one style: web
`Skeleton` gets one small `table` shape; mobile uses `SkeletonListRows` / `SkeletonProductGrid`. The
blocks pulse, and stay still under reduced motion (web `prefers-reduced-motion`, mobile Reduce Motion);
a screen reader hears one "Loading". "Load more", "Show more" and refresh stay small in-place
indicators; error and empty states are unchanged. Left for later (other work in progress): the mobile
Cart and Account screens, web orders and the navigators. The boot and login waits (App.tsx, login) are
splash-type waits before any screen exists, so they keep their spinner. Undo: revert the merge.

## Ruling 449 (owner 26-11-2026): the swipe back works on every document, letter and report

Owner 26-11-2026 on the iPhone: "back not working via gestures when I am in invoice, GR or something".
Decisions taken for the owner (owner autonomy, 19-11). Amends Ruling 412 (b) and Ruling 388 (c).
(a) **Cause.** No modal, WebView or BackHandler was involved (documents and letters are screens on
our own StackView; no Android listener swallows Back). Ruling 412 let the stack take a document's
scroll only if, at UIKit's first scroll, the thumb had gone right at least as much as up or down. A
thumb from the edge usually curves up or down first; the ScrollView then took the touch and, having
scrolled, never gives it back (`_handleResponderTerminationRequest`), so the swipe did nothing. Pages
with a photo gallery or rail at the edge looked fine because a sideways scroll there is sideways.
(b) **Fix.** A touch that starts in the 24 pt left edge is held by the stack from its first scroll,
whatever its direction (`claimOnScroll`); holding it does not stop the native scroll. The screen
follows the finger only once `swipeIntent` says back (more than 10 pt right and clearly sideways, the
same rule as before); a drag clearly up or down (over 30 pt) or to the left is a scroll for good, and
the screen never moves. The page under it shows only for a real back swipe. A glide still running
when the swipe starts is taken too. Edge only, as before (full-screen swipe would fight the rails and
the photo gallery).
(c) **In-place screens.** Report a problem (from a document) and a letter opened from Letters were
swapped in place, so a swipe or Android Back closed the whole document or Letters. Both are now
screens on a stack: swipe and Back return to the document / the list (kept with its scroll). A
letter opened from a notice has no list under it, as before.
(d) **Audit** (tested in `nav-stack.test.ts`): every pushed screen is a StackView layer (Shop,
documents from Documents / Outstanding / Home / You / Shop / orders, related documents, account
pages, notifications, orders, letters, reports); only Home (the stacks) and the sign-in check (while
it shows) listen to Android Back; every StackView keeps the swipe on except while the Business
Partner picker is open. Search (full screen), Filters and the Business Partner picker stay React
Native Modals with a visible Back / Close and Android Back (`onRequestClose`); no edge swipe there.
No native change, no new dependency. Undo: revert the merge.

## Ruling 450 (owner 26-11-2026): "Switch Business Partner", redone like Amazon's "Switch accounts"

Owner: "Switch firm in You is not looking proper!! review that". Review (screenshots in
partner-portal/design/2026-11-26-switch-partner/, before-*): You's "Switch firm" row sat alone at the
foot of the page above Log out, in a lighter style than the list, and stretched across the whole width
on a computer; the sheet "Choose firm" was a bare list (no role, no tap hint, the current row untinted,
rows edge to edge, a touch-hover grey stuck on a phone row), no sign of progress while switching, a
plain red line on failure, and "firm" everywhere. Amends 433(i); web and phone alike:
(a) **Words**: "Switch Business Partner" (title, You card, band menu, screen-reader labels), "You can
work for N Business Partners.", "Search your Business Partners", "No Business Partner matches.", "Your
cart has N items for X. They stay saved for that Business Partner. Switch to Y?", "Could not switch the
Business Partner. Try again." Code names and API fields keep `firm`. The sign-in "pick a firm" step is
unchanged (not in scope).
(b) **You**: a Business Partner card right under the hello: building tile, "Business Partner", the name
(two lines at most), the code and the role badge, "Switch ›"; it opens the sheet. It is no longer
above Log out. The web hello drops the name when the card shows it. One Business Partner: no card and
nothing to tap (433 unchanged).
(c) **Sheet**: a grab handle on a phone and room for the home bar; each row a card (64 pt / px or
more): tile, name on two lines at most (full name in its title), city and code as /me sends them, the
role badge (/me `firms[].role`, already sent); the current one first, tinted with a green edge, ✓
"Current", not tappable; the others A to Z with a chevron. A tap switches at once unless the cart has
items (then the question, as 433). While switching the tapped row says "Switching…" with a spinner and
every row waits; a failure shows a red alert box in the sheet and the rows can be tapped again. Search
from six (as 433). Computer: a 420 px dialog.
Unchanged: `POST /me/firm` and the reload/rebuild after it, the toast, the cart per Business Partner,
no credit limit, no approval status. No API or database change.
Undo: revert the merge of fix/switch-business-partner.

## Ruling 451 (owner 26-11-2026): Share sends the product's details and photo, never a link or a price; Share on the photo, Back reads "Back to …"

Owner: "product page home and share button not proper! Also share shares the link — what I want is to
share product details except price!" Amends Ruling 426.

- **What is shared** (`productShare` / `productShareText` in `packages/shared/src/product-share.ts`):
  WhatsApp-ready plain text and the catalogue photo, no URL:
  `*HP Laptop 14-HT0050TU*` / `Brand: HP` / `Model: 14-HT0050TU` / `Part number: …` / up to 6
  `• Label: value` specs (the catalogue's spec chips, else the name's bracketed list, else the spec
  line) / `Warranty: …` / blank line / `Shared from myGroNext`. The builder reads only name, brand,
  model, part number, specs, warranty and photo ids; any line that still carries ₹, Rs + figure, INR,
  MRP, NLC, price, offer, cashback, discount, scheme, stock, availability, credit or a URL is dropped
  (a title with money falls back to brand + model). Tested with priced, offered and stock fields.
- **Photo**: the gallery's first photo, else the card photo (catalogue photos only).
- **Web**: `navigator.canShare({ files })` → one share sheet with the photo file and the text; no
  file sharing (most desktop browsers) → the text is copied and the photo downloaded, toast "Details
  copied, photo saved". The photo is fetched as the page opens so the tap shares at once (Safari).
  The offer page's Share is unchanged (Ruling 432).
- **Phone app**: iOS → React Native `Share.share({ url: <cached photo file>, message, title })`, one
  sheet with photo + text (WhatsApp: photo with the text as caption); the photo goes through
  `pdf.ts`'s cache folder (`cachePhoto`), loaded on the tap. Android → the text alone: React Native's
  Share takes no file there and `expo-sharing` takes no text; photo + text on Android needs
  `react-native-share` (a native module), not added.
- **Placement**: Share is a white 44 px disc on the photo's top-right corner (Amazon's and
  Flipkart's apps), the platform glyph (iOS box-and-arrow on Apple, Android's three dots elsewhere),
  labelled "Share <title>". It left the brand row (web) and the Back row (app).
- **"Home"**: the product page's top link was the way back, labelled only with where it goes
  ("‹ Home"), so it read as a second Home button beside the tab bar's. It stays (it returns to the
  results or store the product came from) and now reads "‹ Back to Home" / "Back to Laptops" (web
  `backText`, app `BackRow spelled`). Undo: revert the merge.

## Ruling 453 (owner 26-11-2026, decided by Fable for the owner): the delivery and review page, redesigned

Owner: "The delivery and review page — do a deep research and edit it, review it and deploy it."
Research (Baymard's checkout and order-review studies, Amazon and Indian B2B ordering apps; notes in
the private reports folder, 2026-11-26-checkout-research) asked for: a review that only summarises
known facts, never looks like the confirmation, an edit link beside each block, items with photos and
quantities, the total most prominent, and the final button kept in reach (sticky on a phone).
(a) **Web, step 1 "Delivery"** (amends 276): white cards on the grey page: "How do you want it?"
(Ruling 402 unchanged) and "Your note (optional)" (remarks with its 0 / 300 count, your reference
with the PO hint). The summary column ("In your cart") lists each line with a 40 px photo.
(b) **Web, step 2 "Review and send"**: the form gives way to three cards, each with its own Change:
"How you get it" (the address: its name bold, then its lines; or the pickup line and who collects),
"Items (n units)" (64 px photo, name in two lines, brand · model, units × price, the line total;
Change opens the cart) and "Your note" ("No remarks or reference." when empty). Change keeps every
choice and brings back step 1 with the focus on what the card names (the chosen way of getting it, or
the remarks); otherwise the page heading takes the focus at each step. A cart_changed answer keeps
the old review on screen until the new one arrives. The summary column is
the total, the GST split when every rate is known, "Incl. GST." and what happens next.
(c) **The step's one button sits with the total**: Continue (yellow, still the form's submit) and
Send order request (the one orange button) are under the summary on a computer, and in a white bar
pinned above the tab bar on a phone ("Order total ₹X, incl. GST · n units" beside the button; the
step's error shows in the bar). The page leaves room for the bar as tall as it is. (The web bar is not hidden while a field has
the focus: with a hardware keyboard that would hide the step's only button.)
(d) **App, "Delivery and review"** (one screen, as before): items with 64 pt photos, brand · model,
units × price and the line total, with Change back to the cart; "Your note (optional)"; the total
block (total, "Incl. GST.", GST rows, what happens next); "Send order request" with the order total
in a bar at the foot of the screen (a plain absolutely placed View, as Ruling 424's bar; measured, so
the last block scrolls clear of it; hidden while the keyboard is up; an error is spoken on iOS). Offline,
the bar's button is disabled with the words (Ruling 396).
Unchanged: every request and its body, the review hash and the cart_changed review again, validation
and its words, the steps, no code, no payment terms, CD or Pay now, no credit limit, no stock word,
no delivery date promise, prices and the GST split as before. No API or database change.
Not taken from the review: keeping remarks and reference when the partner goes back to the cart (as
before; text in memory needs the same wiping as Ruling 402 (e), a later change); a "Review again" label
(Continue is the ruling's word); a second "what happens next" line by the phone's bar (it is in the
summary above the bar).
Undo: revert the merge.

## Ruling 454 (owner 26-11-2026): bundles are not shown to Business Partners in production

Owner: "no need to show bundle in app / web for prod". A server switch, **`BUNDLES_ENABLED`**
(API, default `false`; `false` in `infra/env/dmz.env.example`, `infra/compose/dmz.yml`,
`infra/dev/.env.example`, the rehearsal env and the go-live checklist).
(a) **Off, nothing bundle-related leaves the API.** Product cards (Home, lists, search, product
page, similar, Bought together, brand store, recently viewed, wish list badges) carry no `bundle`
key; `GET /v1/catalogue/home` and the brand store have no `bundles` key; `has=bundle` lists
nothing (no error, so an old link opens an empty list); the Home hero makes no Bundles banner and
leaves out a managed banner whose target is `bundles` (logged as left out); the bundle add-ons are
no longer held back from "Frequently bought together"; `/v1/me` sends no `features.bundles`.
(b) **Cart and orders.** A cart line was always the item code, with its bundle worked out at read
time (Ruling 246), so there is nothing to convert: off, every line (also Saved for later) has no
`bundle` key and goes, in the review hash and the order sent to Sales Connect, as its plain item
at the same price (a bundle's price is the main item's NLC, decision 122): the same path as when
the offers run is stale (decision 123). A review made while bundles were on no longer matches
once they are off, so its submit answers 409 `cart_changed` and the partner reviews again. Orders
already placed keep their stored bundle lines and still show "Bundle + add-on" in the order
detail; the order history never breaks (no such order exists in production, where bundles were
never on). Buy again re-adds plain items.
(c) **Web and app.** Everything is drawn from the data, so nothing shows and no gap is left when
the API sends none (the Bundles rail, the category "Laptop bundles" links, the Shop link, badges,
"+ add-on" lines, the product page block and "Bundle price" label, cart and review lines). The two
entry points the clients draw on their own, the Home "Bundles" shortcut and the list's "Bundles"
filter (chip and Show only), show only when `/v1/me` says `features.bundles: true`.
(d) **On** (`BUNDLES_ENABLED=true`): everything exactly as before (Rulings 122-127, 246, 279-280,
403, 408). The offers sync keeps storing bundles either way, so switching on needs no backfill.
Clients built before this change expect the `bundle` / `bundles` keys: release the web and the app
together with the API. Number taken in branch `feat/bundles-off` from `demo/deliveries`; renumber
on merge if another branch took 445. Undo: `BUNDLES_ENABLED=true` and recreate the API.

## Ruling 452 (owner 26-11-2026): You, Switch Business Partner and Orders without the "AI slop" look

Owner, on the Switch Business Partner sheet and the You page card: "the yellow color and these designs
for switching partners, orders etc look like AI slop — make the design great." Amends Rulings 430 (You
icon circles, Orders card edges) and 450 (the sheet's tiles, badges and tinted current card). Audit
(impeccable + ui-ux-pro-max, before): the same pale-amber rounded tile with a generic icon on every row
(sheet, You card, shortcuts, help card, devices, team), outlined pill role badges, every row a bordered
card, a mint-tinted current card with a thick green edge, amber "Switch ›" and amber links, filled state
chips, a 4 px coloured left edge on each order card (side-stripe), a red side-stripe on the sheet's
error, 20 px bold section titles everywhere.

- **Direction**: Amazon's "Your Account" / "Your Orders" and a settings list: white groups on the
  grey-white page, rows parted by hairlines inset to the words, no decorative icon tiles, type does the
  hierarchy (names 15/600, the rest 13 grey; section titles 17/600, page titles 20/600). Yellow stays
  only on buttons (Switch in the cart question, Buy again).
- **Link colour**: new token `--link` #007185 / `t.link` (hover/pressed #005A6A), 5.2:1 on white, 4.6:1
  on the page; used for "Switch ›", "See all"/"Orders ›" on You, the order page's crumb and invoice
  links, "Open in Documents" and "Go to cart" in the app. Amber stays for the logo, the active tab and
  badges. Other screens keep their links for now.
- **Switch Business Partner** (web and app): one list, no tile, no badge, no tint; the current one first
  with ✓ "Current"; "code · role" as grey words (the dot drawn, not read out); a hairline under the head;
  the failure is red words on a faint red ground (no stripe). Behaviour unchanged (cart question,
  Switching…, search from six, Escape/✕/outside).
- **You** (web): the hello on the page with a quiet grey initials disc; the Business Partner row a plain
  white row (no tile, no badge, "Switch ›" in teal); shortcuts are words and a chevron; devices one
  hairline list ("This device" in green words); cheques in hand as rows; Log out a plain white row last.
  (app): the 2x2 buttons are words only with a light grey edge (no amber disc, no shadow); list rows
  without icon circles; devices and cheques as hairline rows; quieter section headers (`SectionHeader
quiet`). The help card and the GroNext team rows carry a plain line icon, no tinted tile (all screens).
- **Orders** (web and app): one white list; a row shows the first product's photo only when there is one
  (never a blank box), the reference with the total right-aligned in tabular figures, the state as a
  coloured dot and words (✓ when billed) with the day sent, then products, units and who. The order
  page: the state as dot and words, section titles 17, the total as a row, the outcome as plain words,
  the brand in plain grey (no spaced capitals). The You page's orders rail uses the same state words.
- **Tests**: style-pinning tests changed on purpose — web account (shortcut rows now must NOT carry the
  icon circle), app parity (list rows: no tinted circle), app review-p2 (current row: no border, no tint,
  no amber tile), app ordering (Ruling 430's card-edge test replaced: no left edge; the dot carries the
  status colour). New `apps/web/test/you-polish.test.ts`, `apps/mobile/test/you-polish.test.ts`, a link
  contrast test in `packages/ui`. The test shim reads a Pressable's function style at rest.
- Not changed: Outstanding's status edges and the cart/checkout files (another branch).
  Screenshots: `partner-portal/design/2026-11-26-you-polish/`. Undo: revert the commit.

## Ruling 455 (owner 28-11-2026: "do the place where you feel it is required and an option for clearing cache"): caching where it is safe, and Clear cache

- **The web's own files (nginx).** Everything under `/assets/` (Vite names each built file by its content hash) is sent `public, max-age=31536000, immutable`; icons and the manifest `public, max-age=86400`; `index.html`, the app's routes, `sw.js` and `privacy.html` `no-cache`, so a release shows at once. An error reply carries no cache header (a 404 for an old file name is never kept), and a missing `/assets/` file is a 404, never `index.html`. The web's text files (CSS, JS, SVG, manifest, text) go gzip-compressed; JSON is not in the list, so API replies are never compressed by nginx (BREACH), and `/v1/` gets no header from nginx (the API sets its own). Measured on the check build: a first visit loads 414 KB of JS and CSS instead of 1,274 KB; a repeat visit asks only for `index.html`.
- **Photos.** `GET /v1/catalogue/photos/:id` is `private, max-age=31536000, immutable` (was a day): a photo's id changes when its bytes do (Ruling 110). The one exception: a trimmed card picture (`fit=trim`) of a photo the worker has not measured yet (`white_edge` NULL, Ruling 433) may still change under the same URL, so it keeps `private, max-age=86400`.
- **Clearing the cache is the admin's, never the partner's** (owner 28-11-2026: "do not show over here, show from admin"; replaces a Clear cache row on You, which was removed). `admin cache:clear-everyone` (migration 066: `auth.login_control.cache_epoch`, raised by one, audited `admin.cache_clear`). Each session's next `GET /v1/me` that has not seen the new value answers `clearCache: true` once, with `Clear-Site-Data: "cache"` (the browser drops what it keeps for the site; never `"cookies"` or `"storage"`, so the session stays). The seen value is kept in Redis under sha256(sid) for 40 days; the epoch is read through the auth pool and cached 30 s; a failed read clears nothing. The web also drops its in-memory copies; the app empties its PDF folder and every saved copy (memory, the encrypted file and its key, Ruling 396) and remounts an open tree. No logout, no token change. The phone's own image cache is not emptied (React Native's `Image` cannot); photos change their id with their bytes, so a kept photo is never a wrong one.
- **Not cached, on purpose:** money reads stay `no-store` (Ruling 396), no shared cache or CDN in front of the API (prices differ by role), no offline copy on the web (Ruling 310).
- Why: owner's word; faster first and repeat visits on weak mobile signal at no risk to fresh figures. Undo: the template's map and gzip lines, the two photo constants, the `/me` check and the admin command (migration 066 may stay).

## Ruling 456 (owner 28-11-2026: "Logout button not needed over here, do like Amazon"): Log out moves off the You page (amends 417)

- **Web, a computer:** Log out is the last item of the "You & Account" menu in the band, as Amazon's "Sign Out".
- **Web, a phone width, and the app:** the band has no account menu there, so Log out sits in Devices ("Where you are signed in"), above "Log out all devices" (web: CSS hides it from 768 px, where the menu has it).
- No Log out row or card at the bottom of You anywhere. Log out itself is unchanged (`POST /v1/auth/logout`, the trusted device stays; then every held copy goes). Web: one hook, `src/account/useLogOut.ts`, for both places.
- Why: owner's word. Undo: restore the bottom row (git history).

## Ruling 457 (owner 27-11-2026): amounts in a push, by the person's setting (amends 318, push only)

- An `invoice`, `credit_note` (CN and GR) or `receipt` push may carry the amount, only when the person turned on "Show amounts in notifications" (`dealer.notify_pref.push_amounts`, default off, migration 067) **and** the role may see that figure (`documents.pdf` for documents, `credit.view` for a receipt). The worker reads the amount at send time (`dealer.document.total`; or the sum of `credit` of the firm's uncancelled `RCT` lines of that number); none found or not positive sends the plain words.
- Words: the amount first, Indian grouping with ₹ and 2 decimals, then the usual body ("₹1,23,456.00 · Dated 20-11-2026. See it in Documents."). The title is unchanged. `pushTextProblem` accepts `^\d{1,12}\.\d{2}$` for it, on those three kinds only; the 80/120 limits hold.
- WhatsApp and e-mail stay amount-free (Ruling 318 holds there). The setting is in the web and app Alerts settings, shown only while push is offered; the hint tells iPhone users how to keep notifications off the locked screen.
- Why: owner's word; the amount helps an accountant at a glance, and the person chooses. Undo: stop passing `amount` (the column may stay).

## Ruling 458 (owner 27-11-2026): the app icon badge

- Every app push carries the person's unread count for that firm (APNs `aps.badge`, FCM `notification_count`), computed by the worker at send time with the bell's own rule and cap. The app also sets the badge whenever it learns the count, and clears it (0) on log out. Web push ignores it; a push while the app is in front still changes no badge (Ruling 320 holds).
- Why: owner's word; the icon shows what is waiting. Undo: drop `badge` from the note.

## Ruling 459 (owner 27-11-2026): one Android channel per group (amends 323)

- The one `alerts` channel is replaced by six, one per notify group: documents, payments, deliveries, orders (high importance) and offers, launches (default). The app creates only these and deletes `alerts`; FCM sends `channel_id` = the notice's group. The list is `PUSH_CHANNELS` in `@mygronext/shared`, so the worker and the app agree. The manifest's default channel is `documents`.
- Why: owner's word; a person can silence offers without losing invoices. Undo: one channel again.

## Ruling 460 (owner 01-12-2026): wide screens follow the window; a phone stays exactly as it is

- **One rule:** a window under 600 pt wide (every phone, a closed Fold or Duo, a split-screen sliver) looks and behaves exactly as before. Only 600 pt and wider get the new arrangement. Text sizes, colours, fonts, icons and the Amazon look do not change anywhere.
- **Classes, from the window only** (never the device model or the orientation; live on fold, unfold, rotate, split screen): compact under 600, medium 600-839, expanded 840 and up. `apps/mobile/src/ui/layout.ts` (pure, tested) and `useLayoutClass()` / `useContentWidth()` / `useGridColumns()` in `src/ui/useLayout.ts`.
- **Content is centred and held to 960 pt** on a wider window (`WideFrame` at the app's root, and again inside the two full-screen Modals, Filters and Search). The side bands show the page grey. The frame is the same two Views on a phone, so a fold or unfold never remounts a screen and no state is lost. Screens that size things from the window width (rails, tile grids, the product gallery, Keep shopping, the brand store, the swipe-back slide) use the content width. Bottom sheets are centred at 640 pt at most (their width is the window's on a phone).
- **Home banner** scales from width / 390, so on a wide window its width is held to 720 pt and centred (a banner 960 wide would scale its words 2.5 times).
- **Skeletons** use the same column count as the lists they stand for, so nothing jumps.
- Why: owner's word ("absolutely do not change the design"). Undo: remove `WideFrame` from `App.tsx` (everything else is inert below 600 pt).

## Ruling 461 (owner 01-12-2026): product grids and tiles on a wide window (amends 424 for wide only)

- Product cards: 2 columns on a phone (today), 3 on medium, 4 on expanded. A card's cell is an equal share of the row (a percentage, so it fits any sheet padding), 12 pt between cards. Tile grids (Shop panes, Results, brand tiles) with no count of their own: 3 on a phone and medium, 4 on expanded; Landing's brand tiles and Home's 6 on a wide window.
- **Ruling 424's rows stay on a phone.** On a wide window the Shop, category and search lists show the same cards in 3 or 4 columns (as the website and Amazon do on a big screen). The one exception is "Bought before", whose "Last bought" line a card has no place for: it stays a list of rows, inside the capped width.
- Why: the website's wide screens are the reference; a single row list 960 pt wide wastes the screen and a 2-column row layout adds a third layout to keep. Undo: `ProductGrid` in `src/shop/ui.tsx` (the `wide` branches).

## Ruling 462 (owner 01-12-2026): iPad and resizable Android

- `ios.supportsTablet: true`; Info.plist `UISupportedInterfaceOrientations` is portrait only (iPhones stay upright) and `UISupportedInterfaceOrientations~ipad` lists all four. `orientation: 'portrait'` stays. No library (not expo-screen-orientation).
- Android stays resizable: the plugin `plugins/large-screens.ts` writes `android:resizeableActivity="true"` on the application and the activity. Android 16 and later ignore the portrait lock on large screens, so the wide layouts also work in landscape. A phone is unchanged.
- The screenshot block (`src/security/protect.ts`) is untouched. New store builds are needed (native change; an OTA cannot carry it); bump the version and `MIN_APP_VERSION` as usual; the App Store then wants iPad screenshots.
- Left for later (not built): list + detail side by side, a side navigation rail, a two-pane cart and checkout, a product page with photos beside details, a fixed filter panel.

## Ruling 463: the "Ordering for" strip's side inset is white

On a device with side safe-area insets (the iPhone Duo puts its clock and Wi-Fi at the right edge;
any phone in landscape), the strip's inset area used to show the page grey next to the white row.
It is now white like the row. Phones with no side insets are unchanged.

## Ruling 464: a wide banner's stage fills the width

On a wide window the Home banner's colour stage fills the full content width; only the words and
products stay at the 720 pt design width, centred. No grey bands beside the banner, and the Home
cards sit on the stage edge to edge. A phone is unchanged (the stage and the design width are the
same, no extra View).

## Ruling 465: rails show more cards on wide windows

Horizontal rails (Buy again, New launches and the rest) show 2.5 cards on a phone as before, 4.5 on
a medium window (open Fold / Duo) and 5.5 on an expanded one (iPad), so each card stays about a
phone card's size instead of growing to 370 pt.

## Ruling 466: even columns, a shorter banner, no restart on fold (Duo and foldables)

- Product-card and tile grids are an **even 4 columns** on every wide window (medium and expanded), 2 on a phone. Nothing interactive sits on the Duo's centre crease. This amends Ruling 461 (which said 3 on medium); a 4-column cell is about 237 pt on the open Duo. Skeletons share the same function, so they match.
- Home banner: on a wide window it is held to 42% of the window's height (words and products scale to match), never narrower than a 360 pt art. Its overlap and skeleton use the same height. A phone is unchanged.
- Home "For you" cards: on a wide window up to 6 cards share the content width equally; more than 6 scroll at content width / 5.5. A phone keeps its 150 pt cards.
- Android: the activity's `configChanges` always includes keyboard, keyboardHidden, orientation, screenSize, smallestScreenSize, screenLayout, uiMode and density (existing values kept), so folding or unfolding does not restart it and lose state.

## Ruling 467: product page, brand store and Shop on a wide window

- Product page: two columns. The gallery is on the left (45% of the content, never taller than 70% of the window, at most 480 pt); brand, title, price and buy box, family and highlights are on the right. Sections below (About, Offers, Specifications) stay full width.
- Brand store: the hero and the mosaic pictures are no taller than 40% of the window. Category tiles are 4 a row. Row photos and shelf photos have a maximum width.
- Landing quad cards: 2 a row on medium, 4 on expanded (even counts). Each card keeps its 2 x 2 grid; a photo cell is worked out from the card's own width and held to 140 pt. Saved-for-later cards in the cart follow the grid columns.
- "Keep shopping for" cards are sized like a phone's (from 390 pt), not stretched to 430 pt with one photo.
- Shop menu minimum height is the smaller of 420 pt and half the window. The explain screen's photo is at most 480 pt, centred. Filters and the full-screen search are centred at 640 and 720 pt, with side insets.
- Why: a 928 pt square photo and half-empty cards were seen on the Duo. Undo: the wide branches only; a phone never takes them.

## Ruling 468: side insets, bars and long lists

- The body under the top bars (Home's stack of screens) has padding equal to the left and right safe-area insets, on the page grey, so nothing sits under the Duo's right-edge inset (about 84 pt in landscape). A phone upright has 0, so nothing changes. Screens that add insets themselves (login, Filters, Search, the top bars and the tab bar) are outside it, so none is doubled.
- Sticky bars (product Add to cart, checkout total and button): the bar stays full width; on a wide window its contents are grouped and centred, at most 640 pt.
- Long row lists (Orders, one order, Documents and its detail, Outstanding, Notifications, Letters and one letter, Wish list, Report a problem, and You with everything inside it: devices, log out, privacy, alerts, team) hold their rows to 720 pt, centred, on a wide window (`ui/Readable.tsx`; a phone gets its own style unchanged).

## Ruling 469: login, search field, tab bar, privacy notice and keyboard

- Login: on a wide window the form and the card are at most 440 pt, centred. The privacy text boxes are no taller than half the window on a wide window.
- Home and Shop search field: at most 640 pt on a wide window, centred with the bell beside it; its hint is chosen for at most 520 pt.
- Tab bar: on a window 600 pt or wider and under 700 pt high (landscape) the tabs are 46 pt high instead of 54. On any wide window the tab row is at most 520 pt, centred; the bar's background stays full width. The Deliver-to row and announcement bar are unchanged.
- Order, Orders and Documents scroll views adjust for the keyboard on iOS (the checkout screen already did). With no keyboard nothing moves.
- The wide side bands use the page-grey theme token (`floor`), not a typed colour.

## Ruling 470: content width leaves out the side safe area

On the open iPhone Duo in landscape about 84 pt on one side is the status and camera column. Widths
worked out from the window (the For you cards, rails, grids) now use the window less the side insets,
so the last card is no longer cut under that column. The app shell (Home) passes the insets; a phone
held upright has none, so nothing changes there.

## Ruling 471: a left navigation rail from 600 pt

From a window width of 600 pt the bottom tab bar becomes a vertical rail on the left: 80 pt wide
(plus the left safe area), full height, the same four tabs, icons, labels, colours and cart count,
the open tab marked with a 3 pt teal bar on its left edge. The page's content gives the rail its
width: the screens, the grids and the swipe-back slide size themselves from the window less the
rail and the side safe areas. A phone (under 600 pt) keeps the bottom bar exactly as it was. The
tab component is one tree on every width (only its styles change), so folding or unfolding never
rebuilds the screens beside it. The old "46 pt short tab bar" and the 520 pt grouped tabs are no
longer needed and are not used.

## Ruling 472: the open fold is never under a button

An open foldable's fold is at the window's centre. On a wide window the sticky Add to cart bar and
the checkout (order total and button) bar put the price and the button together at the right edge,
sized so the group stays right of the centre line. The buttons of centred sheets (Added to cart,
Share with your customer, the Business Partner switch question) sit in the sheet's right half.
Phones are unchanged.

## Ruling 473: state survives fold, unfold and rotate

Anything that differs between a phone and a wide window is now only a style, never a different set
of elements: the product page's two columns are three Views on a phone too (plain columns), the
sticky bars have the same children on both, the banner's picture layer is always one View, and the
tab bar is the same tree as a rail. Scroll position, typed text, open sheets, the banner's slide
and the gallery's photo therefore stay when the window crosses 600 pt. One deliberate exception: the
product lists (Shop, category, search results) are rows on a phone and cards on a wide window, so
their cards are rebuilt on a fold (the list's scroll view, the filters, the query and the sort are
above them and are kept). "Wide" for a screen's own layout now means the width it really has, so a
600 pt window with the rail (520 pt of content) keeps the phone arrangement.

## Ruling 474: side safe areas on floating pieces

The "Now ordering for" toast, the Added to cart sheet, the Business Partner switch sheet, the
brand-store sections sheet and the Share sheet keep clear of the left and right safe areas (on the
Duo about 84 pt on one side; never mirrored). The toast also sits clear of the rail and, with no
bottom bar, at the bottom. Phones held upright have no side inset, so nothing changes there.

## Ruling 480: Orders, list and order side by side on an expanded window

- From 840 pt wide (iPad, the open Fold or Duo in landscape) the Orders page shows the list on the left (40% of the content, at least 320 pt) and the selected order on the right. A tap on a row selects it (the row is shaded); nothing is pushed. The right pane shows "Select an order" until one is picked: no order is opened for you, so no phantom "order viewed" is recorded and no extra read is made.
- Under 840 pt (medium and phones) a tap pushes the order page exactly as before. The selection is kept in the Orders page, so folding leaves the list as it was and unfolding brings the same order back. The list is the same element in the same place at every width, so its scroll, search text, tab and period survive a fold.
- The order in the pane has no back row. Sizes inside a pane (rails under the list) follow the pane's width, not the window's (`ui/PaneWidth.tsx`, `ui/panes.ts`).

## Ruling 481: Documents, the same

- Same rule and widths as Ruling 480. The open document is the one `opened` state of the Documents page: a pushed page under 840 pt, the right pane from 840 pt. A document opened from the You page also shows beside the list on a wide window. The first document in the pane has no back row; a related document opened inside it still has one back to the previous document. "Select a document" until one is picked.
- Folding with a document selected pushes it as a page (as a phone would); unfolding puts it back in the pane. The open document's own related-documents stack restarts at the first document when the pane remounts.

## Ruling 482: Cart, lines left and the summary right on medium and expanded

- From 600 pt the lines, Saved for later and the rails stay in a left column (62% of the content) and the total card with "Proceed to order" is in a right column (38%). The right column does not scroll with the lines, so the total and the button stay in view; the button is never in the centre of a Duo. An empty cart has no right column.
- A phone keeps the pinned total at the top of the one list, unchanged. Saved-for-later cards and rails size from the left column's width.

## Ruling 483: Filters as a pane on an expanded window

- From 840 pt a 260 pt filter pane stands left of the results (Sort, Category, Item group, Brand, Price, Show only, with Clear all and "Show results"). It uses the same working copy and the same "Show results" button as the sheet, so a person picks several things and applies them once, as today (live apply would reload the list on every price digit). When the applied filters change elsewhere (a chip taken off, Clear all above the list) the pane follows.
- With the pane on screen the Filters button and the Sort pill are not shown (quick filters and applied chips stay). Medium and phones keep the button and the sheet unchanged.
- Product columns inside any pane come from the pane's width: as many cards of at least 160 pt as fit, an even count, 2 to 4 (`paneColumns`). Outside a pane they are as Ruling 466. Cards stay cards in a 2-column pane (they do not turn to rows).

## Ruling 484: phones and state

- A window under 600 pt gets no second pane anywhere above (tested at 320 to 599). No colour, font or text changed; a selected row is shaded with the existing pressed colour, the panes use the page grey and a hairline.
- Screens keep one element tree across widths: the list, the lines column and the results are always the same element in the same place, and a pane is added or removed after them, so a fold does not remount them.

## Ruling 475: Home's Shop by category tiles, four a row on a wide window

On a wide window (the rail's content area 600 pt or more) Home's "Shop by category" tiles show four
a row instead of two giant ones; a phone keeps two a row.

## Ruling 476: the Added to cart sheet sits in the right half on a wide window

On a wide window (an open foldable) the Added to cart sheet sits wholly in the window's right half,
clear of the fold at the centre, as the system's own sheets do; inside it the buttons are laid out as
on a phone. A phone keeps the full-width sheet.

## Ruling 477: the Duo's status column is white

The right safe area of the open iPhone Duo (its clock, Wi-Fi and camera column, about 84 pt) is
painted white like the top bar instead of the page grey, so it no longer reads as an empty grey
column. It is 0 wide on a phone.

## Ruling 478: backgrounds run under the right safe area, content stays inside it (amends 468, replaces 477)

On a device with a right safe area (the open iPhone Duo's status column, about 84 pt), page and band
backgrounds reach the screen edge, as in well-made iOS apps; text, buttons, cards, rows and the last
card of a rail stay inside the safe area. The white strip of Ruling 477 is removed.

- Mechanism: Home's body keeps its right padding, and every `StackView` (and `TabFade`) runs out under
  it with a negative right margin, then pads each screen layer by the same inset. A screen is
  therefore inside the safe area by default, and what must reach the edge says so. Slide distance is
  the width plus the inset. The inset comes from the existing module (`useRightInset`, beside
  `useSideInsets`); a pane that is not at the right edge sets `EdgeInsetContext` to 0 for what it
  holds (the Orders and Documents lists, the Cart lines, the filter pane).
- `ui/Bleed.tsx`: `EdgeScroll` is the ScrollView whose frame reaches the edge (the grey page floor
  bleeds; a vertical page's content, and a horizontal rail's last card, are padded by the inset so
  they scroll clear); `Band` / `useBleed` give a white band (sheet, header, bar) a right margin of
  minus the inset and the same added to its right padding; `useEdgePad` does it for an absolutely
  placed bar (Add to cart, Place order). `Sheet`, `Block`, page heads, filter bars, list rows and
  skeletons use them, so most screens needed no edit.
- Banner and hero: Home's banner stage and the brand store's hero picture fill to the edge; the
  slide's art and words keep the content width (`BannerFace` takes the inset and centres its art in
  the rest).
- Pure helpers `bleedRight` and `scrollPadRight` (layout.ts) are tested; with no inset (every phone
  held upright) they return nothing and every style and element is exactly as before.
- Still not bleeding: the one-line loading and not-found `Text` notices (their white box ends at the
  content edge for a moment), the brand store's category banners and picture mosaic tiles, and
  photo-heavy cards over the grey (they are cards, not bands).

## Ruling 479: the Home banner spreads across a wide window

On a wide window the Home banner's words sit on the page gutter (in line with the shortcuts and the
cards) and its products on the content's right edge, instead of one phone-sized block centred in an
empty band. A phone is unchanged. Development builds also hide the known "Require cycle" notice.

## Ruling 480: Added to cart suggestions, plain subheadings

In the Added to cart sheet each suggestion group's name ("Often bought together", "Mouse") is a
plain grey subheading under "Recommended products with this ...", without the grey filled bar and
without the item count in brackets. This applies on every size (owner, 01-12-2026).

## Ruling 481: Home's banner art and cards use the Duo's right column

The open Duo's right safe area holds only the clock and camera at its top. Below the top bar, Home's
"For you" cards share the width up to 12 pt from the screen edge (so the row ends as it starts) and
the banner's products line up with the cards' right edge. The top bar, shortcuts and other screens
keep Ruling 478. A phone has no such column and is unchanged.

## Ruling 482: content spans to the screen edge below the top bars; the Duo's right inset is not kept clear (amends 468, 470, 478)

- Cause of the "short by about 84 pt" content seen on the open Duo (You, Orders, product page, sticky bar): Ruling 478 padded every screen layer by the right safe area while white bands bled out under it, so cards, rows, search boxes and buttons ended about 100 pt before their white section; in a centred 720 pt readable column the bleeding bands also ran out of the column. The status column holds the clock and camera at the top only, so below the top bars nothing needs to stay clear of it.
- Fix: Home's shell now gives the screens a right inset of 0 (`setSideInsets(rail + left, 0)`, no right body padding). Every Ruling 478 mechanism (StackView margin and padding, Band, EdgeScroll, useEdgePad, the Home hero workarounds) is inert at 0 and stays for a device that needs it. The top bar, "Ordering for" strip and search keep the real inset. Widths now come from the window less the rail (871 pt on the open Duo), so a section's padding is the same on both sides and the 720 pt Orders / You columns are centred with equal bands. Phones have no right inset: unchanged.
- Side effect, intended by Rulings 480-483: the open Duo is now 871 pt of content, so Orders and Documents show list + detail and Filters show as a pane (they were hidden by the double subtraction).
- Panes (Cart lines and summary, Orders and Documents list) set `flexBasis: 'auto'`: they inherited `flex: 1` (basis 0), which ignored their width and collapsed the cart's lines to 0 wide, leaving only the summary card.

## Ruling 483: sheets in the right half, capped action buttons

- Every centred bottom sheet (Business Partner switch, Share with your customer; Added to cart already) sits wholly in the window's right half on a wide window (`sheetAsideMax`), hugging its content; inside, buttons are full width as on a phone.
- `Btn` (Add all to cart, Proceed to order, Place order, Buy all again, Add to cart box ...) is held to 360 pt on a wide window (`actionMax`, via `actionMaxNow` set by the shell), left aligned in its column. A phone is unchanged.

## Ruling 484: checkout is one readable column on a wide window

- Delivery / Review your order, the "getting ready" and error states of the review, and Order request sent hold their blocks to the readable column (`useReadable`, 720 pt, centred) like Orders and Documents; before, each block and the remarks box ran 870 pt across on the open Duo. Phones get their `contentContainerStyle` unchanged. The sticky "Order total" bar keeps Ruling 471's grouping right of the fold and its capped button (Ruling 483).
- Checked and left as they were (already done by Rulings 467, 468, 471, 483): Wish List and Notifications (readable column, bands bleed), Search (panel held to 720 pt, bar full width), Filters (pane from 840 pt, 640 pt sheet below), results grid (pane-aware columns), Login (form held to 440 pt).

## Ruling 485: brand store offers two to a row

- On a wide window the store's "Customer offers" tiles sit two to a row (`OfferGrid`, 48.5% cells, an odd last tile is half width) instead of one 870 pt tile each. A phone keeps the single column.

## Ruling 486: the store's sections sheet sits in the right half

- The brand store's sections menu (the ☰ sheet) is a bottom sheet in the window's right half on a wide window (`sheetAsideMax`), clear of the open fold, like the other sheets (Ruling 483). A phone's sheet is as before.

## Ruling 487: Android fold and unfold (checked, no change)

- `plugins/large-screens.ts` already sets `resizeableActivity` and `configChanges` (screenSize, smallestScreenSize, screenLayout, orientation, density, uiMode, keyboard) so a fold or unfold does not restart the activity; no screen reads the window width at module load (the shell writes it each render; all layouts use `useWindowDimensions`). The app's `orientation: 'portrait'` is overridden on a large screen from Android 16; on Android 12 to 15 a Fold's inner screen may stay letterboxed in portrait. Not changed, because lifting the lock would also rotate phones (owner's choice).
- Open item for a real device: the sign-in form (440 pt, centred) sits across the fold of an open Duo or Fold; moving it into the right half would be a design change and is not made.

## Ruling 488: two-pane widths are a real flex basis; the cart summary keeps the clock column clear (02-12-2026)

Seen on the iPhone Duo simulator: the Cart lines pane and the Orders list pane measured 0 pt wide. Their style carried `flex: 1` (`o.scroll`) and `flexBasis: 'auto'`, and Yoga treats `auto` as unset, so `flex: 1` made the basis 0 with grow and shrink 0. The pane's width now goes in `flexBasis` too. The cart's summary column sits at the right edge under the open Duo's clock column, so its content is padded by the device's right inset (`useSafeAreaInsets().right`); its background still reaches the edge.

## Ruling 489: the first order and the first document open in the detail pane (owner 02-12-2026)

On a two-pane window, Orders and Documents never show an empty "Select an order / document": the first row opens on the right and is shown selected until another is tapped.

## Ruling 490: on the rail the screens reach the window's foot (owner 02-12-2026)

With the left rail there is no bottom tab bar, and the shell's bottom padding left an empty grey strip under every screen. The shell no longer pads the bottom; it writes the home-indicator inset (`setBottomInset`), and `EdgeScroll` and `useEdgePad` foot bars add it to their own bottom padding. A phone has no rail, so the inset written is 0 and nothing changes.

## Ruling 491: the readable cap starts at 960 pt of content (owner 02-12-2026: "pages look broken in half")

READABLE_MAX (720) now applies only from READABLE_FROM = 960 pt of content (bands of 120 pt or more). The open Duo (871 pt) and a Fold span the content width; an iPad in landscape keeps the centred column.

## Ruling 492: Outstanding's at-a-glance cards share the row on a wide window (owner 02-12-2026)

## Home banner pace (owner 02-12-2026)

BANNER_AUTO_MS 5000 -> 8000 in packages/shared: every platform (phone, web, Duo, Fold) moves the Home banner every 8 seconds.

## Ruling 493: the Amazon way, one page on every window (owner 02-12-2026)

After the Duo check the owner chose Amazon's iPad approach over two panes split at the fold: no list-detail (Orders, Documents), no cart summary column and no persistent filter pane on any window. Each is one full-width page as on a phone (an order or document opens as its own page; the cart's subtotal card is on top; filters are a sheet). The left rail stays. `TWO_PANES = false` in `ui/panes.ts` switches them off; the width rules are kept for a later change of mind. Rulings 480-483, 488 (cart summary column) and 489 no longer show while it is off.

## Ruling 494: the checkout bar spans the width (owner 02-12-2026, the Amazon way)

Delivery and Review's foot bar no longer groups the total and the button in the right half (Ruling 471, a split-at-the-fold rule). On every width the total sits at the left under the page's text and the yellow button at the right, as on a phone.

## Ruling 495: the folded Duo keeps clear of its status column (owner 02-12-2026)

Folded, the Duo's outer screen is portrait with the camera, clock and Wi-Fi in a column at the top right (iOS reports it as a right safe-area inset). A side inset on a portrait window is that column (`statusColumn`): the screens sit clear of it (the shell pads the body; Sheet, Block, PageHead, the cart's subtotal band, Shop's menu and Outstanding's summary are Bands, so their backgrounds still reach the screen edge), the firm line's inset area is white with its divider carried to the edge, Home's shortcut row scrolls inside the content, and the bottom tab bar, below the column, spans the full width. The open Duo (landscape) keeps Ruling 482; a phone has no side inset and is unchanged.

## Ruling 496 — folded Duo: full-width pages, corner kept clear (02-12-2026)

Amends Ruling 495 after owner review ("the full stretch is not there"). On the folded iPhone Duo (portrait, status column top right) pages run **full width** again; the module right inset is 0. Only what sits beside the status column at the top (first `STATUS_COLUMN_CLEAR` = 160 pt) keeps clear of it: the Home shortcut row, the Letters chips, the Search bar's field (its grey band reaches the edge). When a page scrolls, a white cap beside the column hides content passing under the clock; the cart's pinned subtotal card stops before it while pinned (full width at rest). Category tiles are three a row on the folded screen; cart line pills sit two by two at one width from 440 pt. Phones are unchanged.

## Rulings 497-499 — open Duo pass (02-12-2026)

- **497** Added to cart on a wide window (open Duo, Fold, iPad) is a full-height panel sliding in from the right (≤400 pt, in the right half, swipe right to close), like Amazon's site; phones keep the bottom sheet.
- **498** The scroll cap and the pinned cart card's clearance follow the Duo's top-right status corner both folded and open (`statusCorner`: right inset and portrait or ≥600 pt tall); a landscape phone (notch mid-side) has none. Cart line pills: two by two only 440-599 pt; wide windows keep one row.
- **499** Search spans the width below READABLE_FROM (open Duo, Fold) like other pages (Ruling 491); its grey bar reaches the edge on the Duo; Popular stores five a row on wide windows.
- **500** (owner 02-12-2026, "where is the right side"): on the Duo nothing keeps a full-height strip beside the status corner. Search's panel, the Added-to-cart panel and Filters run to the screen edge with only their head row (Clear all, ✕) clear of the clock (folded: the recent-search rows too); bottom sheets (firm switch, Share card, brand store sections) run to the right edge; Filters has no centred column below READABLE_FROM.

## Ruling 501: "Delete my account" is a request the partner makes, GroNext decides (02-12-2026)

Apple (5.1.1(v)) and Google Play need account deletion to start in the app or on a web page, with the person told what happens and how long it takes. Any signed-in person, whatever the role, may ask for their own login to be deleted: from You → Delete my account (app and web, above Log out), or from the public page `/delete-account` (Ruling 507). The screen says what is deleted (login, mobile number and name, devices and settings, cart, wish list and saved searches, notifications), what is kept (the firm's orders, invoices, payments and documents, which other people of the firm still see), and "Usually done within 30 days". There is an optional plain-text note (500 characters). The request is confirmed with a fresh code (Ruling 503). GroNext decides in Sales Connect (the Sales Manager reviews, the Credit Head approves or rejects with a reason); the portal never decides. The person keeps full use of the app while the request waits. One open request per person, held by a partial unique index on `auth.deletion_request`, so two taps or two devices cannot make two. Spec: `docs/account-deletion-contract.md`. Migration 076.

## Ruling 502: its own channel, its own keys, off until Sales Connect has it (02-12-2026)

The wire is the order channel's (signing, 20 s wait, signed refusals final, everything else tried again after 1, 5, 30, then every 60 minutes, refused after about a week) with `ACCOUNT_DELETION_KEYS`, `ACCOUNT_DELETION_PUSH_URL` and `ACCOUNT_DELETION_STATUS_URL`. One key, one job (Ruling 155): the worker refuses a key equal to any other channel's, or repeated in its own list. `ACCOUNT_DELETION` is `off | fake | http`: the fake is refused outside development and test. In production `off` is allowed as well as `http` (as `ORDER_PUSH`): requests then wait in their outbox and the partner reads "Requested", so a deploy never needs Sales Connect to be ready first. The push carries the Partner User name (`personRef`), the display name, the last 4 digits of the mobile (never the whole number), the active firms with roles, the firms where the person is the only active Owner, the source (`app` or `web`) and the note. A person without a Partner User name (`ext_ref`) cannot ask here (`deletion_unavailable`: Sales Connect could not find them). The status pull is strict (an extra field, or a reason on anything but a rejection, refuses the whole answer), ignores and alerts an entry whose `personRef` differs, and a decided request is never changed by a later answer. The transport is now `SignedChannel` in `orders/channel.ts`, shared by the order and account deletion channels.

## Ruling 503: the fresh code is the login's own OTP, bound to the person (02-12-2026)

There was no step-up code in the API (Ruling 372 undid the order code and dropped its tables). Rather than build a second code system, "Delete my account" reuses `auth.request_otp` and `auth.verify_otp_login` with the signed-in person's own mobile, so the number's resend wait, tries, locks, spray breaker, pauses and the worker's WhatsApp send are the existing ones. The flow secret (the binding) is made and kept server-side in Redis for that person only (10 minutes), the code is single use, and a code verified for any other person, or a login code, is refused (`deletion_code_expired`). A person gets 5 codes an hour here and 5 tries a code window, over the database's limits. A session or a trusted device alone is not enough. Nothing here opens a session, enrols a device or changes how a normal login works; the new-device lane (no device hash) is used. Turnstile and the India check are not asked: the person is already signed in.

**Note 02-12-2026 (security review L1).** The deletion code no longer uses the new-device lane. It runs in the trusted-device lane of the session's own device: the API reads that device's `token_hash` and passes it to both `auth.request_otp` and `auth.verify_otp_login`. A stranger who types the number on the login page asks in the new-device lane, so they can neither cancel a waiting deletion code nor throttle the person's own ask. If the session's device is gone or older than 90 days, the database falls back to the new-device lane, as before. The trusted lane has no 60-second resend wait of its own, so the API keeps one per person in Redis (`rate:acctdel:gap:<person>`), beside the 5 codes an hour and 5 tries a code window. Normal login is unchanged.

## Ruling 504: what the erase deletes and keeps (02-12-2026)

On approval the worker erases the person in one transaction with marking the request approved and writing the audit event. Deleted: every trusted device and push token, notification settings and quiet hours, read marks and queued messages, cart, wish list and saved lines, recent views and searches, letter and announcement marks, usage events, held provisioning changes, admin and membership blocks, every membership, and the sign-in history and message queue of the number (`auth.erase_login_data`, the one function that reaches the `otp` schema and the outbox). Kept: the person row as a tombstone (`ext_ref`, `erased_at`, a placeholder mobile `erased:<id>` that is never an E.164 number so no login can match it, status blocked, the name "Former user"), the firm's business records (orders, order help, reports), `provisioning.person_seq` and `provisioning.event`. The person's version is raised and the status is blocked, so every session ends at its next request. The request row's own copies (name, last 4 digits, firms, note) are cleared. The audit event `provisioning.user_erased` holds the personRef, the time and the Sales Connect document name only. The WhatsApp STOP list (`core.wa_stop`, by number) is kept: it is an opt-out, not profile data. Once erased, always erased: database triggers refuse any later change that would give the row a contact, an active status or no `erased_at`, and any membership for it. `user.upsert`, `user.logout_all` and `user.unlock_login` for an erased personRef are rejected `erased` (never retried); a new login for the same human needs a new Partner User.

**Note 02-12-2026 (security review M1, M2, L4; migration 077).** The erase now also clears the snapshots (name, last 4 digits, firms, note) of _every_ deletion request the person ever made, not only the approved one; a rejected row's GroNext reason becomes the fixed text "Removed" (the table requires a reason on a rejected row). The full mobile no longer stays anywhere: `auth.erase_login_data(person, mobile, personRef)` deletes the number's `core.wa_keyword_seen` row and every `provisioning.quarantine` event of the person (by personRef or by number). The WhatsApp STOP is still kept as an opt-out, but no longer by number: it moves from `core.wa_stop` to `core.wa_stop_erased`, keyed by HMAC-SHA256 of the number with the database's own secret (`otp.secret`, readable by no service role). The worker's sender asks `core.wa_stopped(mobile)`, which checks both lists, so the same number given to a new Partner User stays opted out until it sends START (which lifts both). A request is never marked approved when the erase erased nobody and the person is not already a tombstone: the status job rolls back and alerts `account_deletion_status_not_applied`.

## Ruling 505: cancel, and a request GroNext never received (02-12-2026)

Cancel sets `cancel_requested_at` (the answer reads "Cancelling"). The worker withdraws a request that was never sent without telling anyone; one already sent gets a signed `account_deletion_cancel`. An ack cancels it. A signed 409 `already_decided` (body `{v, kind: "account_deletion_error", id, error: "already_decided"}`) drops the cancel and asks the status pull at once, so the decision (even an approval) is followed. A cancel Sales Connect refuses for good is dropped with an alert. A push Sales Connect refuses for good reads "Not received by GroNext. Please call your salesperson." and is not an open request: the person may ask again (the unique index excludes it).

## Ruling 506: orders show "Former user" (02-12-2026)

Orders, order help and reports keep the person id of whoever placed them; their name is read from the person row, which the erase sets to "Former user". No query changed. The firm's other people see their orders as before, with that name.

## Ruling 507: the public page /delete-account (02-12-2026)

Google Play asks for a deletion page outside the app. `https://my.gronext.in/delete-account` is its own static page (`delete-account.html`, like `/privacy`: nginx maps the path, `vite` and `vite preview` rewrite it, and the portal shows it for `/delete-account/` too), readable signed out and without the app, with no session and no API call. It says the same words as the app (what happens, what is deleted and kept, how long) and "Sign in to request" goes to `/#delete-account`: the normal sign-in, after which the signed-in area opens the request form (`#delete-account`, under the Account tab). The privacy policy's Account deletion section names the same two ways first.

## Ruling 508: the in-app notice (02-12-2026)

A decision is shown on the "Delete my account" row on You (a second line: Requested, Being reviewed, GroNext has replied to your request, Rejected, Not received by GroNext) and on the request's own screen: Requested and Being reviewed with Cancel, Rejected with GroNext's reason (plain text only) and Ask again. A rejection is "unseen" (`notice_seen_at`) until the screen is opened once; the row says so until then. It does not use the firm-level notification list: a firm's notices are seen by its other people and this one is private. An approval is erased within minutes and every session ends, so the Approved state is in the wording for completeness only.

**Note 02-12-2026 (security review L5).** Should a device ever read "approved", it forgets the login at once instead of waiting for its next "signed out": the phone wipes the encrypted offline copies and their key, the PDFs, unsent usage events and the delivery choice, and deletes the session token and the trusted-device token from the Keychain (`tokenStore.forgetDevice`, used for this only; a normal sign-out keeps the device token); the web drops its account cache, usage events and delivery choice, and the API clears the HttpOnly session and trusted-device cookies on the answer that reads "approved". Every read of the deletion state passes through `followDeletionState` (`account/erased.ts`, app and web).

## Ruling 509: demoing it without Sales Connect (02-12-2026)

`ACCOUNT_DELETION=fake` (development and test only; the dev compose sets it) runs an in-memory Sales Connect in the worker. `GET /dev/account-deletions` on the worker's loopback port lists what it got; `POST /dev/account-deletions/<id>/decide` with `{"status":"in_review"|"approved"|"rejected","reason":"..."}` plays the Sales Manager and the Credit Head: the next status pull (every 5 minutes) brings the decision. Only on `NODE_ENV=development`, like `/dev/orders`.

## Ruling 510: not changed, for the owner to check (02-12-2026)

The privacy notice's retention line ("your details for 180 days after your access ends") is not changed here, and no privacy version was raised (that would make every partner accept again). An approved deletion erases the login data at once; the owner should confirm the notice's wording still fits before the Play and App Store forms are filled. Sales Connect builds section 5 of the contract (the Partner Account Deletion Request DocType, the Sales Manager and Credit Head workflow, the reminders at day 7 and 14, and the push and status endpoints), with the golden vector in the contract for the signature.

## Ruling 511 — Android QA pass: Fold column, Home band, small fixes (02-12-2026)

Found on an Android S24 and Z Fold. **Android:** the Home banner's foot-fade gradient was defined in a different Svg from the Rect that used it (iOS resolves `url(#id)` across Svgs, Android does not), so it filled black behind the cards; it now has its own Defs. Sideways rails and chip rows no longer get the home-indicator padding of page scrollers (Ruling 490 left an empty band under them on the rail). **Fold (content 520-639 pt, below MEDIUM_FROM):** product rails and Keep shopping run to their card's edge (a scroll peek); Shop by category is three a row; the banner is held to 300 pt high; the product photo is 360 pt and the page's column is centred at COMFORT_MAX = 520 (white sheets still reach the edges, `SheetPadContext`); lists of rows (Orders, Documents, Outstanding, checkout, document detail) stay full width: a capped column left grey bands either side, which Ruling 491 rules out, and ~560 pt rows read fine (the column centring is the product page's only, `columnPad`, tall windows 560-639 pt); a primary button fills its card below a 700 pt window (the cart's "Proceed to order"); the cart's subtotal card and the brand store's rail panel sit on the 16 pt gutter. The sign-in headline starts at the form column. Still one full-width page, never two panes (`TWO_PANES` stays false). **Phones:** search words clear once the search is left (they stay on its results page); a part-paid Outstanding row wraps "of ₹…" instead of cutting it; You's tile lines wrap and its team sheet drops the second "Report a problem"; product list rows use the 16 pt gutter; the invoice tracker's dates are 12 pt with 4 pt more room; "Unknown device" in the new-login banner reads "another device" (the API names a device from its user agent, which the app's HTTP client does not set; naming the app needs an API change) and the banner is shorter. "Ordering for" shrinking to the firm's name off Home/Cart/Orders is deliberate (review P1 point 12) and is not clipped; Devices is a section of You that its list link scrolls to, not a page.

## Ruling 512: No Expo account: in-house builds and self-hosted signed updates (02-12-2026)

Owner decision: myGroNext never uses an Expo account or EAS (no EAS Build, Submit or Update, no `u.expo.dev`, no `eas init`, no `eas-cli`). This supersedes the EAS parts of Rulings 223, 224, 228, 229 and 236 and of `docs/specs/2026-11-16-partner-portal-architecture-design.md` (10a, "EAS Update"); their text is left as written. What stays: signed updates (224), runtimeVersion = app version (227), the staged rollout and staging-first order (228), the production build rules (236, now keyed on `APP_ENV` only), and native push without Expo (323, 328).

- **Builds are local.** `apps/mobile/scripts/build-android.ts` (`expo prebuild` + Gradle, a signed `.aab` for production and a signed `.apk` for preview, a debug `.apk` for development) and `build-ios.ts` (`expo prebuild` + `xcodebuild archive` and export, on the owner's Mac only; untested on Linux). The profile names stay `development`, `preview`, `production`, picked by `APP_ENV` = `development`, `staging`, `production`. `eas.json` is deleted. The Android upload keystore and its passwords come from the environment, the keystore file must be outside the repository and readable by its owner only (as the OTA key since Ruling 224). Play App Signing holds the real app signing key; Apple signing stays in the Mac's keychain, managed by Xcode.
- **Updates come from our own server.** `app.config.ts` reads `OTA_UPDATES_URL` (the manifest address, https only); updates are off while it is unset, and preview and production builds are refused without it. The channel (`staging` or `production`, from `APP_ENV`) goes to the server as the `expo-channel-name` request header. The production build still refuses the committed dev certificate.
- **Signing happens at publish time, offline.** `scripts/ota-publish.ts` runs `expo export`, builds one expo-updates protocol v1 manifest per platform, signs the exact manifest bytes with the offline private key (RSA PKCS#1 v1.5 over SHA-256, `keyid="main"`) after checking that the key matches the certificate the app embeds, and writes an upload folder (assets stored by content hash). A rollback is a new, freshly signed update of an earlier bundle (or a signed `rollBackToEmbedded` directive); the staged rollout percentage is stored with each update.
- **The server only reads.** `GET /v1/public/app-updates/manifest` and `GET /v1/public/app-updates/assets/:hash` (public, read-only, 404 unless `APP_UPDATES_DIR` is set) serve the stored files from a read-only mount. The API never holds the private key and never signs; a taken-over server cannot make a phone accept an update, because the app verifies every manifest and directive against its embedded certificate.
- **Response format.** Multipart/mixed with one part (`manifest` or `directive`) carrying `expo-signature` as a part header, because only the multipart form can carry directives; "no update" is the protocol's empty 204 with the protocol headers, which needs no signature. Unknown platform, runtime version, channel or protocol version is 400.
- **Why.** No third-party account to lose or be locked out of, no build or update traffic through a US cloud, no per-build cost, and the signing key never leaves the owner's offline machine. Cost: the owner builds iOS on a Mac and copies the upload folder to the server by hand. Undo: none planned; a hosted updater would be a new ruling.
- **Owner's one-time actions** are in `docs/deploy/app-release.md` (OTA key pair offline, Android upload keystore and Play App Signing, Apple certificates via Xcode, the first copy of the upload folder to the server).
- **Note 02-12-2026 (security review L2).** The channel is now bound in the signed bytes: the publisher writes `metadata.channel` into each manifest and `extra.channel` into each directive, and the server serves an update only when that signed channel equals the `expo-channel-name` asked for (otherwise "no update", 204, and a warning). A signed staging update copied under production is never served there; an update signed before the binding must be published again. A separate staging key pair is documented as an option in `docs/deploy/app-release.md`.

## Ruling 513: the login code is 6 digits (owner 02-12-2026)

Owner, 02-12-2026: "standardize to 6". The login code (WhatsApp OTP) goes from 8 digits to 6, everywhere: `OTP_LENGTH` in `@mygronext/shared` is 6 and the API, the worker's code generator, the web and app code boxes (3 + 3) and the copy all follow it; migration 075 moves the shape check in `auth.verify_otp` and `auth.set_otp_code` to `^\d{6}$`. Amends Rulings 10, 51 and the "8 digits" notes in the security design (the order-confirm code was already 6, Ruling 250). The limits stay as they are: 3 tries a code (`OTP_TRIES_PER_CODE`), 5 verifies a flow, the 24-hour number lock and the per-IP and per-network breakers, so guessing odds stay acceptable (a code has 1 million values, 3 tries a code). Codes issued as 8 digits before the deploy stop verifying (5-minute life). The Meta authentication template carries the code as a parameter, so its text needs no change. Undo: set `OTP_LENGTH` back and add a migration that restores the old regex.

## Ruling 514 (owner 26-11-2026): a trusted device keeps working outside India; new sign-in stays India-only

Owner ("middle path"): "keep it block for login but trusted device can access from outside". New
sign-in stays India-only as today: OTP request, OTP verify and the privacy/firm step are refused with
`region_blocked` when `cf-ipcountry` (`COUNTRY_HEADER`) is not IN, and a missing or unknown country
counts as not India. Trusting a new device happens only at sign-in, so it is India-only too. A session
started in India on a device that is still trusted (its `auth.trusted_device` row exists, was used
within 90 days, and the person and the firm membership are still active) keeps working abroad, for
web and app alike, and goes on in India when the partner is back. Any other session seen abroad (no
India record, device removed or unused for 90 days), and any session with no country, is killed with
a `session_binding_killed` alert as before. Each use abroad writes `audit.event` `session.abroad`
(device id and country code only; once per device and country per hour, so a busy hour is one row)
and queues "Your account was used from outside India (<code>) on <device>" to the person and the
firm's Owners once per device per 24 hours, through the login-alert outbox (new
`auth.queue_abroad_alert`, migration 078: stored device label, the same 10-per-person and
500-overall daily caps; the WhatsApp `login_alert` template is reused with `Outside India (<code>)`
in its place slot). Abroad, a trusted device may read, order, log out, log out everywhere and remove
a device, but routes marked `@IndiaOnly` answer 403 `region_blocked` and keep the session: today
only "It was me" on the new-login banner (`POST /me/devices/:id/ack`, which silences a security
warning); the apps then say "You can confirm this from India. Not you? Log it out now." The account
has no in-app mobile, e-mail or contact-person change (those come from Sales Connect provisioning),
so there is nothing more to close; any such route added later, and passkey registration, must carry
`@IndiaOnly`. Cloudflare must not block other countries for the whole site, only for the sign-in
routes if at all. The privacy policy needs no change (it names no India-only rule, Ruling 444).
Undo: revert the merge (migration 078 only adds a function).

## Ruling 525 (owner 03-12-2026): the store reviewer's sign-in, switched on from Sales Connect, and the demo store

Owner approved a fixed-code sign-in for the Apple (guideline 2.1) and Google reviewers, on one
condition: it works ONLY while the owner has switched it on in Sales Connect. Supersedes the open
question of Ruling 231; builds on the demo seed of Rulings 230 and 234.

- **The switch.** Sales Connect Settings, myGroNext section: "Allow app store reviewer login" and an
  until date. Sales Connect serves it in the signed contact feed
  (`sales_connect.portal.contact_feed?v=1`, catalogue keys; body exactly
  `{"v":1,"phone":…,"reviewLogin":{"enabled":…,"until":…}}`, strict `ContactFeed` in
  packages/shared). The worker pulls it every 5 minutes into `catalogue.contact_settings` (one row,
  migration 079; it also keeps `contact_phone` for the public contact endpoint). A refused document
  switches the reviewer off at once and raises `contact_feed_rejected` once a day.
- **When it is active.** Only when all hold: the API has `REVIEW_LOGIN_PHONE` (one +91 mobile) and
  `REVIEW_LOGIN_CODE_HASH` (scrypt, from `pnpm --filter @mygronext/api review-code:hash`, code read
  on stdin; the code itself is never in env, repo or logs); the stored switch is on; its until date
  is today or later (IST); the row was fetched in the last 30 minutes (stale = off); and the
  number's person is active and belongs to demo firms only. The last three are checked in
  Postgres (`auth.review_login_open`), so a wrong env cannot open it for a real partner. Exactly one
  of the two env keys refuses start-up; neither = off.
- **What changes for that number while active.** Requesting a code sends nothing
  (`auth.request_review_otp`: request_otp itself, so every limit, lock and pause applies, then the
  challenge is left unsent). Turnstile and the India-only rule are skipped for it. The fixed code is
  checked against the hash in the API and only then set on that flow's challenge
  (`auth.arm_review_challenge`); `verify_otp_login` then accepts it as any code, and a wrong code is
  an ordinary wrong guess (tries, burnt codes, locks). The account-deletion confirmation uses the
  same path. Every reviewer sign-in writes the normal audit events plus `login.review`; no
  new-device alert is queued for it. The session is marked `review`: it may be used from any
  country, and it ends at its next request once the switch is off or the feed is stale. Every other
  number never reaches these checks and is unaffected; with the switch off the reviewer number is
  an ordinary number (a real WhatsApp code, India and Turnstile).
- **The demo store.** `core.firm.demo` (migration 079) marks the synthetic firm Demo Partner
  (`C-REVIEW-0001`, matches nothing in SAP). Its orders are never pushed to Sales Connect (held for
  good: `pending`, `next_push_at = infinity`, and the push query skips demo firms); the nightly SAP
  account sync leaves it out (its data is seeded); it sees every product as "price on request", so
  no price, price sort or price range, and nothing can go in its cart. Catalogue names, photos and
  specs show as usual. `pnpm --filter @mygronext/sync-worker review:seed` (idempotent) creates the
  firm, its Owner on `REVIEW_LOGIN_PHONE` (no privacy pre-accepted) and synthetic account data.
- **Not covered:** letters for every firm (`audience_all`) and announcements still reach the demo
  firm, as any firm; a deletion request from the reviewer goes to Sales Connect like any other.
- **Why.** Reviewers cannot receive a WhatsApp code in India; the owner wants the door shut except
  while a review is running, and switchable without a deploy. Undo: unset the two env keys (off at
  once), or switch off in Sales Connect.

## Ruling 526 (owner 03-12-2026): one GroNext contact number everywhere, set in Sales Connect

Every call button in myGroNext dials ONE number, "Call GroNext": the login help (both web and app),
the band, How to pay, the upgrade screen, the site footer, the Account and Team cards, the product
buy box and "Ask the price". The number is set in Sales Connect and reaches the portal through the
signed contact feed of Ruling 525 (`catalogue.contact_settings.contact_phone`); the API hands it out
at `GET /v1/public/contact` (public, pre-login, `{ "phone": "+91..." | null }`, cacheable for 5
minutes). The web reads it once per page load; the app also keeps the last number in the keychain
for offline use. No number known: the call button is not shown (never a dead one).

- **Removed:** `CONTACT.phone` and its release check, the two desk lines (`DeskKey`, `DESK_NAMES`,
  `DESK_LINE_LABELS`, `DEV_DESK_LINES`, `TEAM_DESK_IT_PHONE`, `TEAM_DESK_CE_SDA_PHONE`), the team
  card's per-category phone (`TeamCard.line`), `askPriceLine`, `helpCards` and `callDeskText`. A team
  card is a person's name or "GroNext team" with a "Call GroNext" button.
- **Wording:** partner-visible sentences say "Contact GroNext team" / "GroNext team", not "your
  GroNext sales representative", "sales team", "salesperson" or "your GroNext team". The buttons
  stay "Call GroNext".
- **Why.** One number the owner can change in one place, no placeholder to ship by mistake.
  Undo: set the number back in code (the old release check refused a placeholder).

## Ruling 527 (owner 03-12-2026): Demo store orders never leave myGroNext

Ordering is switched on in production for the app-store review. The store-review firm
(`core.firm.demo = true`, Rulings 230, 234, 525) must never reach Sales Connect: it is not in SAP
and Sales Connect refuses an unknown card (`firm_refused`).

- **Order push:** unchanged from Ruling 525: a demo firm's order is held for good (`pending`,
  `next_push_at = infinity`), never marked failed, never retried, no alert, no notice.
- **Also guarded now (the flag is read from the database, never a card code):** order change
  requests, "Help with this order" issues, both status pulls (orders and issues) and the delivery
  feed pull each skip a demo firm (`NOT f.demo` in the query; the delivery pull returns at once).
- **What the reviewer sees:** the normal first state of an order ("Awaiting approval"), no error and
  no "Not received by GroNext" (that appears only for `refused`, which a demo order never gets).
  No screen changes. The demo firm still sees every product as "price on request" (Ruling 525), so
  nothing can be put in its cart.
- **Real firms:** `demo = false` behaves exactly as before; tests cover both paths.
- **Why.** The reviewer must see a normal flow and never an error, and Sales Connect must never be
  asked about a card it does not have. Undo: remove the `NOT f.demo` guards (and the demo check in
  `syncFirmDeliveries`); the order push hold of Ruling 525 is a separate switch.

## Ruling 528 (owner 03-12-2026): the demo store shows live partner prices so the reviewer can order

The reviewer must be able to place a real-looking order. New API flag `DEMO_SHOW_PRICES` (default
`false`, exact `true` only; dmz.env, passed through `infra/compose/dmz.yml`). When `true`, the demo
firm (`core.firm.demo`) gets the same live prices, price sort and range, wishlist prices, cart and
ordering as any firm (the "price on request" rule of Ruling 525 is lifted for it). When `false`,
behaviour is unchanged. Orders of the demo firm still never leave myGroNext (Ruling 527).

- **Why.** "Demo price etc should be of live": a reviewer with no prices cannot add to a cart or
  order. Undo: `DEMO_SHOW_PRICES=false` and restart the API; nothing else changes.

## Ruling 529 (owner 03-12-2026): invoices before 1 Oct 2026 count as delivered

For every firm, an invoice (IN, not cancelled) dated before `DELIVERED_BEFORE` (`2026-10-01`,
packages/shared/src/deliveries.ts, the one place) that has no delivery state of its own is
Delivered, shown "Delivered" with no date (never a made-up one). It applies wherever the API reads
a delivery state: the Documents delivery chip and timeline, `/v1/deliveries` (so the Home
Deliveries card does not count them as awaiting) and an order's delivery step. A stored state
(out for delivery, delivered with a date) still wins; an invoice dated 1 Oct or later is unchanged.

- **Why.** Old invoices are long delivered but the feed never reports them. Undo: set
  `DELIVERED_BEFORE` back to a date before the oldest invoice (or remove the three SQL clauses).

## Ruling 530 (owner 04-12-2026): stores auto-activate on the first approved login

"Automatically, I do not want to do it for each store." A Sales Connect `user.upsert` for a store
(SAP CardCode) with no `core.firm` row now activates it in the same transaction, after a read-only
SAP lookup (customer, not group 109/110): name from SAP, group key = the group of the person's
other already-activated stores, else the lowest CardCode among the person's stores. Audit row
`provisioning.firm_auto_activate`. Not in SAP: quarantine `firm_unknown_in_sap`; internal SAP group:
`firm_not_activated`; SAP unreachable: the event rolls back and the receiver answers 500, so Sales
Connect retries the same event id. A firm row with `active = false` (`firm:deactivate`) is never
reactivated automatically, and an existing firm's group is never changed. `firm:activate` stays as an
optional manual command.

- **Why.** The Credit Head's approval in Sales Connect is the per-store check. Undo: leave the
  `sap` dependency out of `buildProvisioningServer` (main.ts): unknown stores quarantine as before.

## Ruling 531 (owner 04-12-2026): no inbound WhatsApp endpoint; opt-out by issue, run by staff

"myGroNext must not expose any WhatsApp webhook." The public Meta webhook (`GET`/`POST
/v1/public/whatsapp`, the STOP/START keywords, its signature check, CSRF exemption and raw-body
capture, `WA_WEBHOOK_*`) is removed, and `waKeyword` with it. The API answers 404 for that path and
refuses to start while `WA_WEBHOOK_APP_SECRET` or `WA_WEBHOOK_VERIFY_TOKEN` is set (a stale env is
noticed, not silently ignored; empty values are fine). A person who wants alerts stopped asks in an
issue; GroNext staff run `admin whatsapp-alerts:stop <mobile>` (or `:start`), audited, which sets
the same `core.wa_stop` state through `core.staff_set_wa_stop` (migration 081). The sender, the
erase-keeps-the-STOP rule (Ruling in migration 077) and the old tables and functions are unchanged.

- **Why.** One less public, internet-facing route. Undo: restore the controller, config and
  CSRF exemption from the commit before this ruling.
- **Deploy.** Remove `WA_WEBHOOK_APP_SECRET`, `WA_WEBHOOK_VERIFY_TOKEN` (and `NOTIFY_WA_PHONE_NUMBER_ID`,
  which only the API webhook used) from the DMZ compose and env; a non-empty webhook value makes
  the API refuse to start. Migration 081 is additive.

## Ruling 532 (owner 05-12-2026): offer lines can be limited to selected stores

A brand offer line may carry `onlyStores` (store card codes) in the offers feed (docs/offers-contract.md). The sync
worker stores it (`catalogue.offer_line_store`, `offer_line.selected_only`, migration 084) and replaces it on every run.
The API shows a store only the lines that are for every store or that name it; an offer with no visible line for a
store is not returned, not counted (lists, brands, categories, Home rail, hero, product badges and filters), not
announced by notification, and is 404 on its own page. Clients get `selectedOnly: true` on such a line and never any
store code.

- **Why.** Some brand offers are agreed with named stores only.
- **Deploy.** myGroNext first (the feed schema is strict), then Sales Connect starts sending `onlyStores`. Undo: stop
  sending the field; the migration is additive.

- **05-12-2026 (owner):** the 24-hour provisioning hold (new Owner on a store with users, unblock, contact change) is removed on live: `PROVISIONING_HOLD_HOURS=0`. The Credit Head's approval in Sales Connect is the check; notices to the person and Owners still go out. The hold can be switched back on with the setting.

297. **`pdf_source_failing` waits for 30 minutes of failed reads (amends 288).** A failed manifest read stops that firm's run as before, but the alert is raised only when reads have kept failing for 30 minutes (`SOURCE_ALERT_AFTER_MS`) with no good read in between; still at most once a day. Why: on 06-12-2026 a network drop of about 15 seconds failed one read at 01:11 and paged the owner, while the next run was fine. The window is kept in the worker's memory, so a restart starts it again. Undo: set `SOURCE_ALERT_AFTER_MS` to 0.

## Scheme photos (06-12-2026): posters staff attach to a scheme are shown to the stores

Sales Connect's schemes feed carries `photos` per scheme (feed change 14, contract `v` still 1). The worker fetches each
new SHA-256 once through the signed download, re-encodes it as WebP (wide and thumbnail) and keeps only those; the API
serves them at `/v1/schemes/photos/:id` to the stores that have the scheme (row-level security on
`catalogue.scheme_photo`, migration 083). The scheme page shows the photo above the title (swipe and dots for several,
full-screen pinch viewer), the list a thumbnail, the Home card and the pop-up the first photo; a scheme with no photo
looks exactly as before. Details: `docs/schemes-contract.md` (the document, step 9 of the sync, "Photos on the screens").

- **Why a copy, not a link.** Same rule as the catalogue photos and the letters: stores never reach Sales Connect, and
  the bytes we serve are bytes we produced (no metadata, bounded size).
- **Undo.** Drop `photos` from the strict schema is not needed (it defaults to `[]`); delete the rows of
  `catalogue.scheme_photo` and the screens fall back to the no-photo layout by themselves.

## Schemes release (07-12-2026): schemes on top of the notification settings and broadcasts of 04-12-2026

The Schemes module (feat/schemes) is released on top of main. Where the two sides built the same thing, main's
behaviour stays: GroNext's settings gate a push on top of the person's own settings, a broadcast has no alert group
and pushes on the `orders` Android channel, and an installed 1.0.1 app is served a broadcast as a `letter` notice.
Schemes add only: the notice kind `scheme` (never served to 1.0.1), the alert group `schemes` (on for everyone, listed
only to clients that read it), and real links for the web and an app from 1.0.2. Migrations 085-087 (renumbered after
main's 084). Details: `docs/notify-settings-contract.md` ("Old apps"), `docs/schemes-contract.md`.

- **Not carried over from feat/schemes:** its "push has every group on and no quiet hours for a person who saved
  nothing" default, and its alert group `announcements`: both changed behaviour that is live; the owner can decide them
  separately.

## One IP may ask codes for 10 different numbers a day (07-12-2026)

Owner, 07-12-2026: staff signed several stores in from the GroNext office Wi-Fi and the network was refused after
5 numbers ("Increase limits of users to 10"). Migration 088 raises the per-IP limit on different numbers a day from
5 to 10. Every other limit stays: per IP 10 codes an hour and 30 a day, per subnet 30 an hour and 100 a day, per
number 1 a minute, 3 in 15 minutes and 10 a day, and the spray breaker. The limit records cleared on live the same day
(`otp.request_log`, copy in `backup/otp-limits-20261207-1426` on the R440) do not change the rule.

- **Cost.** An attacker on one IP can probe 10 numbers a day instead of 5; the hourly and daily code limits and the
  spray breaker still bound it.
- **Undo.** A new migration with 068's `request_otp` body (5 numbers).

## Share sheet: the Share button clears the Android navigation bar (07-12-2026)

Owner, 07-12-2026: on older Android and Samsung phones the Home / Back buttons covered the Share button of the
customer card sheet. The gap under it was fixed (14 on Android, 28 on iOS) and ignored the phone's navigation bar; it is
now that gap or the bar's height plus 10, whichever is larger (`footPadBottom`). The same day the owner saw a long
customer offer line run off a card shared from a phone: that phone runs the 1.0.1 build, cut an hour before the wrap fix
of 03-12 (`a907e6c`); both reach phones with the 1.0.2 update.

## Phone skeletons: calmer, clearer, same layout as the real screens (07-12-2026)

Owner, 07-12-2026: "The skeleton in android is very bad". The phone's loading placeholders faded the white cards and
rows along with the grey blocks, were too faint, pulsed out of step, and did not match the loaded layout (Home banner,
account card, order and document rows). Now only the blocks pulse (one shared clock, floor 70%), the blocks are a
touch darker (`phoneFill`, `phoneSoft`), and each shape follows its real screen. The web keeps its own values.

## Ruling 533 (owner 07-12-2026): native build 1.1.0: native start-up screen, and app attestation for app sign-in

Owner, 07-12-2026: "Do ... native startup, app attest / integrity" for the next store build. Design:
[App attestation for app sign-in](specs/2026-12-07-app-attestation-design.md). What was built:

- **Version 1.1.0, native runtime 1.1.0.** A new native build (two native modules: `expo-splash-screen`,
  `@expo/app-integrity`, pinned). Over-the-air updates published from this code reach 1.1.0 phones only. Updates for
  phones still on the 1.0.1 binary must be published from the last 1.0.x commit (see
  [Mobile app release](operations/mobile-release.md#after-110-two-runtimes)).
- **Native start-up screen.** The "my" mark on white (light and dark alike; the app has no dark mode) from the first
  frame, kept up until the fonts are loaded and the saved session is read, at most 4 seconds. The JS start-up screen
  shows the same mark at the same size and place, so a slow start reads as one screen. This replaces the lockup the
  JS screen showed since 07-12: Android 12 and later mask the system start-up picture to a circle, which a wide lockup
  does not fit.
- **App attestation.** The app proves "genuine myGroNext app on a genuine phone" with Apple App Attest (iPhone) or
  Google Play Integrity, standard request (Android), on the **code request**. The proof is bound to a single-use
  challenge of our API and to the mobile number. The API verifies App Attest itself (no call to Apple) and asks
  Google to decode a Play Integrity token.
- **Safe rollout: `ATTEST_MODE` = `off` | `observe` | `enforce`, default `off`.** `off`: today's behaviour, proofs
  ignored (also the kill switch). `observe`: proofs are verified and logged (`attest.result`), Turnstile still decides,
  nobody can be refused because of attestation. `enforce`: a passing proof is enough (no Cloudflare check on a normal
  phone); anything else is answered `attest_failed`, `attest_unavailable` or `attest_challenge_invalid`, and the app
  asks again with the Turnstile check. **Nobody is locked out by attestation in any mode**: rooted phones, emulators,
  Huawei phones, old app builds and the website keep signing in with Turnstile. The app learns the mode with each
  challenge, so changing it needs no app update.
- **A platform is on only when its settings are present** (`APPLE_TEAM_ID`; `PLAY_SIGNING_CERT_SHA256` with
  `PLAY_INTEGRITY_SA_KEY_FILE`). One can go first.
- **The store reviewer's sign-in is exempt** (Ruling 525: its number skips the India check, Turnstile and attestation
  alike, while its gate is open).
- **Limits.** 30 challenges an hour per IP; a challenge works once and for 5 minutes; Google is asked only for a
  request with a valid challenge; a refused proof never reaches `auth.request_otp`, so it sends nothing and counts
  nothing against the number. The OTP limits stay the real ceiling on WhatsApp cost.
- **Stored.** `auth.app_attest_key` (migration 090): per iPhone install, the hash of the key id, the public key and
  the counter. No person, no number, no store. Deleted after 180 days unused. Android stores nothing.

Decided while building (differences from the design page):

- The app is told the mode by the challenge route (`mode` in its answer), not by a separate public app-config route.
- The CBOR reader is our own small strict one (no new dependency), tested with real attestation objects from Apple.
- The per-key "many uses a day" signal is a Redis counter with a log line (`attest.key_busy`, over 50 a day), not a
  table column and not an alert yet.
- In `observe` the API tells the app what its proof's check said (`attest` in the 202 answer), so the phone knows
  whether its key reached the server. The answer does not depend on the number.
- A sign-in whose code request passed in `enforce` carries `attest: ios|android` in its `login.ok` /
  `login.new_device` audit event.
- The app still warms the Turnstile check on the sign-in steps, so the fallback is instant. Dropping that warm-up in
  `enforce` (no Cloudflare request at all on normal phones) is left for after the observe period.
- **Not built here:** device-bound login (signing every request with a device key), certificate pinning, the daily
  count of app versions in the usage report, an alert on `attest.key_busy`.

Undo: `ATTEST_MODE=off` and recreate the API. No app update, no data change.

## Spaced retries for login notices and security alerts (07-12-2026, notifications test)

- A login or provisioning notice (`auth.message_outbox`) and a security alert (`audit.alert`) were retried on every worker run (5 s and 10 s), so all 5 tries were used up in under a minute and a short Meta or mail outage lost the notice for good. Retries are now spaced: notices wait 1, 5, 30 and 60 minutes (the same as notification messages; new column `message_outbox.next_at`, migration 092), alerts wait 1, 2, 5 and 10 minutes (kept inside `audit.alert.delivery`, no schema change). Still 5 tries, one `message_send_failed` alert after the last.
- Undo: none needed; with `next_at` empty a row is due at once, as before.

## Brand logins (owner 08-12-2026)

- A brand's person (Third Party Employee in Sales Connect) may sign in to the myGroNext app with a WhatsApp code and see
  only Products and Brands of their allowed brands (one or more), as a store sees them, but never a store's own things:
  no store-targeted offer lines, no store rates, no schemes or scheme progress, no GST rate or "bought before".
- The Credit Head alone creates and approves them (with the call-back tick). A disabled person or a past To Date
  blocks the login.
- Built as: a person `kind` (store/brand) that never changes, `auth.brand_scope`, provisioning event `brand.upsert`,
  an API allow-list (`@BrandView`), app-only sign-in, and a brand Home screen (BrandHome). Owner 09-12-2026: the Home is
  the only brand-specific screen; search, results, product page and brand page are the store app's own screens, and
  the photo bearer is given on the brand app as on the store Home (brand photos did not load before).
- Owner 09-12-2026, final: **"Same as store Home."** A brand login's Home is the store app's Home itself (the same
  component, so a change to the store Home reaches brand logins), with only the login's brands' data and without a
  store's own parts (store name, Buy again, Outstanding, orders, deliveries, Wish List, letters, schemes, recent
  views, the team card, the bell). The brand app also has the store's tab bar, **Home · Shop · You**: Shop is the
  store's Shop, You a short page of the store You page's parts with Log out at its foot. The brand-only Home layout of
  the same morning (summary card, brand switch, picture cards, price chips, "Your login" sheet) is removed. A login's
  last day ("valid until") is not shown on You: `/me` does not carry it, and adding it is a server change. Undo: none
  planned. JavaScript only.
- Owner 09-12-2026, after seeing the redesign: **no range summary card** (products / offers live / new launches
  counts) and **no brand switch** (All brands / each brand) on the brand Home. Home always shows all the login's
  brands; the brands are the round logos in the shortcut row (each opens that brand's page). This replaces those two
  parts of the redesign note below.
- Owner 09-12-2026 (review and redesign of the brand Home; the first one was "very bland and not enough components").
  Home answers one question first, "what of my brand is live on myGroNext": the slider (offer, new launches, store),
  then one summary card with the range's real counts (products, offers live, new launches; server totals, a 0 is
  shown as 0). With 2 or more brands a switch under the search band scopes all of Home to one brand (kept while the
  app is open). Then 2 x 2 cards, Shop by category (6 on a phone, 8 wide), Customer offers (one per brand first), Shop
  by price (only while prices are on) and one rail per category. Log out moved off the search band into "Your login"
  (a slip beside the search box cost a new WhatsApp code). The search screen shows the login's brands and categories
  instead of a blank panel. Loading shows the store's skeletons, a failed read an error with Try again; Home stays
  mounted under the open screens, so Back returns to the same place. Not done, on purpose: recently viewed (the
  server keeps none for a brand login, and a copy on the phone would show old prices), a tab bar or rail (one
  destination), small labels over slide headlines. JavaScript only: no route, no server change.
- Price shown: the catalogue price the price roles see (the same for every store), switchable off with
  `BRAND_VIEW_PRICES=false`. Open for the owner: whether brand staff should see GroNext's dealer price at all.
- Undo: block the brand logins in Sales Connect (or `BRAND_VIEW_PRICES=false` for prices only); the store side is
  unchanged.

## Ruling 534 (owner 08-12-2026): record each phone's app and notification state, and remind stores to turn notifications on

Live showed 19 of 22 active people using the app but only 2 push registrations, and the server knew nothing about
any phone's build or permission. Two changes, both for reach:

- **Device info.** The app reports its version, build, over-the-air update, OS, whether the build can do push and the
  notification permission (`PUT /v1/device-info`, table `auth.device_info`, migration 097). Staff read it with
  `admin devices:report`. The data is the phone's own words and never decides access, security or what is sent.
  `MIN_APP_VERSION` is unchanged. Not added to the Sales Connect feed: the feed's dashboard contents were not
  checked and a new field needs its own contract; follow-up when asked.
- **Gentle reminder.** A Home card and a Notifications banner "Turn on notifications to hear about new offers and
  deliveries" while push is on at the server, the build can do push and the phone is not registered. "Not now"
  hides it 14 days; after 3 dismissals the Home card stops, the banner keeps coming. Never for a brand-view session
  (one function to extend).
- Undo: leave the app update unpublished (the reminder and the report ride the over-the-air update); the table and

Back-ported to app 1.0.1 (08-12-2026, owner: re-ask people now, do not wait for the 1.1.0 store build): the reminder and the device-info report ride a 1.0.1 over-the-air update from branch `fix/push-tap-switch-1.0.1` (JavaScript only). The brand-view check does not exist on 1.0.1: `reminderSessionOk` always says yes there. Lesson: every OTA bundle is built with `APP_PUSH=on` and `GOOGLE_SERVICES_FILE`, and its `extra.expoClient` compared with the live one first ([Mobile release](operations/mobile-release.md#every-ota-bundle-is-built-with-push-on-lesson-of-08-12-2026)).
route are additive and can stay. Contract: [push contract](push-contract.md#device-info-ruling-534).

## Block-access gaps closed (08-12-2026, block-access test)

Owner, 08-12-2026 ("do what you feel right"): fix the gaps the block-access test found (report `reports/2026-12-08-block-access-test.md`). A Block, Block store or Log out everywhere already locked a person out of every API route in under 0.3 s; what was left:

- **Phone offline: 48 hours (owner's choice of N).** The phone's saved copies (who is signed in, outstanding, documents list and detail, catalogue, offers, cart, wish list, letters, notifications) open without a connection only while the **last successful signed-in contact with the server is under 48 hours old** (was 7 days). Past that the app shows "Connect to the internet to continue" and no data. PDFs are still never kept offline (the folder is emptied at every start). The contact time is stored with the encrypted copies (`/__contact`, a time only) and is renewed only by a read the server answered, never by a local write (a pending cart line, a usage event).
- **Back to the foreground after 5 minutes: ask `/me` again.** If the app comes back to the foreground and the last contact is 5 minutes old or more, it reads `/me`; a blocked person gets 401 there, which wipes the phone as every 401 does. (`/me` reads the person fresh from the database, which is right for detecting a block.)
- **The web has no offline gap**: its cache is memory only and `sw.js` is push only. Nothing to change.
- **Late Block alert (Sales Connect).** A Block / Remove from store / Block store / Log out everywhere event still not delivered 2 minutes after it was raised tells the Credit Heads once (Desk notification, plus email when set up) and shows a red banner on the Partner User form until it lands. No portal change.
- **Naming and a whole-store block.** "Block firm" in Sales Connect is renamed **Remove from this store** (it only ever removed one person from one store). New: **Block store for everyone** (Credit Head or System Manager; reason and the store code typed) sends a signed `firm.block`; **Unblock store** (Credit Head only) sends `firm.unblock`, held 24 hours like every unblock. myGroNext switches the store off exactly as the admin CLI `firm:deactivate` does (everyone of the store gets 401 at once, data purged), audits it, tells the store's Owners, and never switches it on by itself. A store switched off by the CLI cannot be switched on by Sales Connect (`not_blocked_here`). Wire details: `docs/provisioning-contract.md`.
- **Doc drift fixed**: the comments in `me.controller.ts` and `admin.ts` said a firm deactivation lags up to 15 s; migration 069 makes it immediate (the 15 s TTL is only the backstop for a lost notification).
- **Not built (offered, not chosen):** a silent "wipe" push on Block (the 48 hour limit and the foreground check cover an offline phone; an online phone is signed out at its next request).
- Tests: `TEST_DB_PREFIX` lets a worktree use its own test databases (`<prefix><name>` instead of `mygronext_test_<name>`) so parallel branches stop colliding.
- Migration 098 (`provisioning.firm_state`; written as 095 on `feat/block-gaps`, renumbered when merged into release/next after 094-097).

## Ruling 326 amended (08-12-2026): a tapped push for another store must switch and open

Owner's iPhone (app 1.1.0), signed in on one store, tapped an order notification of another of his stores: the app resumed on the old store and opened nothing; only a later tap switched and opened the order, and the order was then opened twice. Fixes, all in app JavaScript (no native change, so it ships as an OTA):

- **One router, safe to call again.** The tapped notice is run by `routeNotice` (`push/pending.ts`). The old Home code answered a second call during a running switch ("already switching" = false) as a failed switch, dropped the notice and opened the list; the 5-minute foreground `/me` re-check hands Home a new `me`, which re-runs the handler, so exactly that happened. Now a running switch is never started twice, a repeat call keeps the notice, and only a real failed switch opens the list.
- **A tap cannot be lost to timing.** The phone's last tapped notification is read again whenever the app comes to the front (not only at start), each tapped response is handed over once (cleared after reading, since iOS otherwise answers the same response on every read), and the same notice arriving twice within 3 seconds (live event plus read) counts as one tap.
- Server payload checked, unchanged: `n` is the notification id and `firm` the firm id (uuid) of the person's own notification row, the same ids the list and `/me` return.

## Ruling 320 amended (08-12-2026): a push while the app is open is shown

Owner, 08-12-2026: "I did not receive notification" (Apple accepted the push, but the app was open on screen and Ruling 320 hid it, not even in Notification Centre). Now the foreground handler returns `shouldShowBanner`, `shouldShowList` and `shouldPlaySound` true; `shouldSetBadge` stays false (the app sets the badge itself, Ruling 458). The bell list and count still refresh at once (`appPush.onReceive` in Home and the Notifications screen, unchanged). Tapping the foreground banner goes through the same tap path as any push (Ruling 326 amended: switch store, open the notice once). App JavaScript only, so it ships as an OTA.

## Ruling 326 and 534 amended (08-12-2026): the notification permission is read by canAskAgain

Owner installed the 1.0.1 Android app fresh and was never asked to allow notifications. On Android 13 and newer, expo-notifications reports status `denied` (with `canAskAgain` true) before the first request, so the app took "never asked" for "said no": the first-open explainer was never due and the bell showed "blocked". `provider.permission()` now says `granted` if granted, `undetermined` if it can still ask, else `denied`; the explainer, the switch and the reminder card all use it, so Android 13+ is asked on first open and the card says Turn on (the system prompt), and Open Settings only once the system will not ask again. A phone that already has permission (Android 12 and older never ask) but is not registered is registered silently by the sync that runs every time the app loads who is signed in; no prompt. JavaScript only.

## Ruling 535 (owner 08-12-2026): an active, full-screen ask to turn on notifications

The Home card and bell banner were too passive ("like Uber" wanted). On app open, while push is off or blocked for this phone (not when on, not when hidden), a full-screen ask shows (design: `docs/push-contract.md`, "The full-screen ask"). It replaces the one-time first-open explainer and keeps its gate: one prompt per open, the ask wins over the scheme pop-up (the pop-up comes at the next open). At most once a day per phone until push is on; after 5 "Not now", every 7 days. A phone that said no gets **Open Settings**, and on return to the app the permission is read again and the phone registered at once (a throttled foreground sync, every 10 minutes at most, also covers a permission switched on elsewhere). Brand logins never see it. The Home card and the bell banner stay. Phones that saw the old explainer will see the new ask (its "shown" flag `pask` is no longer read). JavaScript only.

## Ruling 536 (owner 08-12-2026): staff see a broadcast's results in Sales Connect, read on demand with the activity key

After a GroNext notification is sent, the owner wants to see who got it and what they did. Sales Connect asks myGroNext
when staff press **See results** (summary counts, then a per-person table); myGroNext answers from data it already
holds. Contract: [broadcast-stats contract](broadcast-stats-contract.md).

- **Pull on demand, not push.** Nothing is stored in Sales Connect and no new job runs; the numbers are always current.
  The worker keeps one broadcast's rows for 10 seconds so paging is cheap.
- **Same key as the activity read (amends 155 for this one case).** `PARTNER_ACTIVITY_KEYS` signs both: both are staff
  reads of store activity asked by the same Sales Connect process, so one key is one job. No new env var. A leak of that
  key allows reading, never writing. If the owner wants them apart, add `BROADCAST_STATS_KEYS` (one line in
  `server.ts` and `config.ts`).
- **People are named** for staff (name, store, role); no number, token or device id leaves.
- **"Tapped" means opened in the app's Notifications** (`notification_open`). A tap on the push banner itself is not
  recorded by the app today; that would be a mobile change.
- **No migration**, no mobile change, no app release. Undo: unset `PARTNER_ACTIVITY_KEYS` (the route 404s) or remove
  `registerBroadcastStats`.

## Ruling 537 (owner 08-12-2026): a service bill line shows as one service at its amount, never as a discount

A new store's account never loaded. Its bills are **service-type** SAP invoices (brand payout and program claims):
each line has no item and quantity 0, the amount typed in directly, and a stale "price before discount" that SAP
uses to derive a large negative "discount" (seen: -11,021.43 %). The owner pointed out a negative discount is not
possible in GroNext's billing; it is SAP arithmetic. The line builder accepted at most four digits, so the whole
store's sync failed every 15 minutes with `TypeError` (alert `sync_failed`) and the store saw no orders or outstanding.

- **Service line** (no item code and quantity 0): shown as quantity 1, rate = the line's taxable amount, discount 0,
  name "Service". Taxable, GST and total come from SAP unchanged, so totals still tie. The line's typed description is
  still never read (Ruling 346).
- **Any other line**: a discount outside 0 to 100 reads 0.00 instead of stopping the store; a value that is not a
  number is still refused (the store fails and alerts), because that points at a query or data fault worth seeing.
- **GST % is unchanged** (strict). No migration, no app change. Undo: revert `buildDocumentLines` / `discountPct` in
  `account/build.ts`.

## Ruling 538 (owner 09-12-2026): the WhatsApp sign-in alert goes only to the person who signed in

The approved WhatsApp template reads "Your myGroNext account was just signed in on a new device" and names nobody.
It went to the person and to every Owner of the person's stores, so an Owner (often GroNext staff set as Owners) got
"your account" alerts for other people's sign-ins and thought their own account was used. Now the WhatsApp goes only
to the person who signed in; the store's other Owners keep the e-mail, which names the person. Undo: drop the
`!r.self` skip in `notify/message-dispatcher.ts`.

## Ruling 539 (owner 09-12-2026): a decided order shows the approved totals

When Sales Connect changes a line (other units or price) or declines it, the order's line total and order total (and
units) in the app are the approved ones: changed = approved units x approved price, declined = 0, other lines as sent.
The store's asked price stays on the line. Before any line is decided the totals are as sent. Server only
(`orders.repo.ts` ORDER_COLUMNS and the detail's line totals); no app update needed. Sales Connect takes the same
approved price, with the NLC at the decision, into the order's own rows.

## Ruling 540 (owner 09-12-2026): a phone that already allows notifications registers itself

After sign-in and on return to the app (at most every 10 minutes), when the phone's system already allows
notifications but the server has no registration for it, the app registers it (`PUT /v1/push/subscription`, as the
switch does). Before, only `POST .../sync` ran, which never creates a row, and the full-screen ask is skipped for
phones that already allow notifications, so after a log out, "Log out everywhere", a dead-token clean-up, on Android
12 and older, or back from Settings, push stayed off for good (push review 09-12-2026: 4 of 22 app phones
registered). There is no in-app off switch any more, so this overrides no choice. App change (`push.ts` `syncPush`):
reaches phones with the next OTA update.

## Ruling 541 (owner 09-12-2026): a logged-out phone forgets its own push token

On log out the app tells the phone to drop its push token (`Notifications.unregisterForNotificationsAsync`: Android
deletes the FCM token, iPhone stops remote notifications). Before, an offline log out (or one after the session had
already ended) never reached the server, so the phone kept getting the store's pushes for up to 90 days. Now the
next send to that token fails as unregistered and the server drops the row; the next sign-in registers a new token
(Ruling 540). App change (`push.ts` `forgetPushOnPhone`, called from the session's log out); goes out as an OTA.

## Ruling 542 (owner 09-12-2026, amended the same day: "a user will not wait"): updates apply without waiting

The app opens at once and never waits for an update. It downloads a newer update in the background and restarts
into it at the first moment that loses nothing: still on the start-up screen, right after a sign-in (so a fresh
install's first Home is the new code, with the notification ask, Ruling 540), or when the person comes back to the
app while signed in. Never in the middle of signing in (the code they were sent would be lost). A failed check
changes nothing. Limit: the code runs only once the phone has it, so a fresh install of the 1.0.1 store build
starts with its built-in code; the 1.1.0 store build has it built in. (`security/start-update.ts`, used by
`App.tsx`.)

Amended again 09-12-2026 (deep review F6): "coming back" counts only after 5 minutes or more away, so a
short trip out (share sheet, PDF viewer, dialer, Settings) never restarts the app; and never while the order review
screen is open.

## Ruling 543 (owner 09-12-2026): a tapped push for another store, and switching store, must never fail or sign out

Owner, on his iPhone with four stores: "I am in store A but notification comes for B: it just loads the current screen." The same afternoon the same phone was signed out right after switching store by hand. The fix of 08-12 (Ruling 326 amended) was correct but did not touch either cause; it had been proven by unit tests only. This time each fault was first reproduced in the running app. Findings and fixes:

- **iPhone taps carried no notice at all.** Our push has `n` and `firm` at the top of its payload. On iPhone the notification module gives the app only the payload's `body` object as `content.data` (we send none), and the whole payload under `trigger.payload`. The app read only `content.data`, so on an iPhone every tap was ignored and the app just came to the front. Android was not affected (the owner's Android phone opened the same notice correctly that day). Now `tapOf` (`push/provider.ts`) reads `content.data`, then `trigger.payload`, then `trigger.remoteMessage.data` ([push-contract.md](push-contract.md), "Where the phone finds `n` and `firm`").
- **A switch could sign the person out.** The server replaces the session id the moment it answers a switch; the phone stores the new one a little later. Any other call that left with the old id in between (the bell count and the push check the app sends as it comes to the front, a `/me` re-check, a look-ahead) came back 401, and a 401 signed the phone out; the 401 handling could even delete the new id just written. Server log of the owner's phone: switch at 14:31:28, no `/me` after it, then 401 on the bell count and the push check, then 401 on everything. Now, in the app: while a switch is in progress every other call waits and no 401 is judged; a call that waited is dropped, never sent as the new store; a 401 is acted on only if it is about the id the phone holds now, and the id is deleted only if it is still that one; a `/me` answer that was asked before the switch is dropped (it could put the old store back, or sign out).
- **A lost switch answer left the phone on a dead id.** New server contract ([security.md](security.md#switching-store-the-session-id-is-replaced-not-ended)): for 120 seconds a replaced id is answered `401 session_rotated` (not `unauthenticated`, cookie not cleared), and the same switch asked again with the old id is answered again. The app asks again by itself (after a switch that got no clear answer, or at start with a replaced id) and lands on the store it had switched to. No grace period: the old id reads nothing.
- **Found in the same hunt and fixed with it:** cart changes made offline in one store are no longer sent into another store's cart after a switch, and a late cart answer is not kept as the new store's copy; a locked iPhone keychain is no longer read as "signed out"; a 401 for a call sent with no session id (a second tap on "Continue" at sign-in) no longer deletes the session just made; double taps on Switch and Continue are stopped by a guard set at once; a push tapped while a switch is running is kept for the store the person lands on; the "Added to cart" sheet closes on a switch. Server: two switches racing on one id give `session_rotated` and one audit row (before: a 500 and two rows); a push registration that crosses a log out is undone; signed-in request log lines carry a short device tag (`dev`).
- **Not changed:** the store of every read and write still comes only from the session on the server. A failed switch still opens the notification list (Ruling 326).
- **Proof:** the web build of the app run against a local API with one person in two stores, tapped through the app's own notification provider with the exact shapes iOS and Android give, from Home, another tab, a pushed screen, the background and a cold start, plus a slow and a lost switch answer, before and after the fix (pictures with the pull request). Tests: `apps/mobile/test/switch/` (the real session provider across a switch and remount) and `apps/api/test/session-rotated.test.ts`.
- **Release:** app JavaScript only on the phone side (an OTA for runtime 1.0.1 and 1.1.0); the server part needs an API release. The app fix for iPhone taps works with the server as it is today; the lost-answer recovery needs the new server. An app without the fix is treated by the new server exactly as before.

### Ruling 543 amended (09-12-2026): a switch can be replayed once, for its own store, while its answer is unused

The deep review of the live API (09-12-2026, 781c6ce1) found that the replay above could be abused (H1, High): anyone holding a copy of the pre-switch id (an old install, a backup, a leaked bearer) could call `POST /v1/me/firm` within 120 seconds, get a new session and end the one the phone that switched was using, again and again until the window closed. The replay also matched the end of a chain of switches, not the store its own switch was for. A second finding (M2, Medium): a theft signal (wrong transport, browser or country, a closed review gate, an access verdict) on a replayed old id destroyed the old key, which was already gone, and left the live session running. Fixed, server only ([security.md](security.md#switching-store-the-session-id-is-replaced-not-ended)):

- **Once per switch.** The tombstone now holds `<new hash>|<store>|r`. A replay is answered only for that store, only while the session the switch made has never been used (`unclaimed`, cleared by its first request), and only once: it is spent in the same atomic step that replaces the session. The session a replay makes cannot be replayed. Everything else answers `session_rotated` and changes nothing; a wrong store does not spend the replay.
- **30 seconds**, was 120.
- **A theft signal on a replayed id ends the live session** it was judged against.
- **Also:** the per-session rate buckets, the search buckets and the screenshot-report cap are kept per person on a device, so a switch or a replay no longer starts them again (L1). A bare 401 is answered `unauthenticated`, not `unauthorized` (L3).
- **A client nonce was considered and not added.** The "unused" rule already makes a copy of the old id useless once the phone has its answer, and it needs nothing from the app, so the 1.0.1 and 1.1.0 phones get it without an update. A nonce would only add cover for the 30 seconds after a switch whose answer really was lost, and it would need an app release.
- **Apps.** The app's recovery (`recoverSwitch`: the unsure store first, then each other store; `session_rotated` means try the next) still works: it asks only when it never got the answer, and wrong stores do not spend the replay. If the replay's own answer is lost too, or the phone was away for more than 30 seconds, the phone is signed out. That is what every client got before Ruling 543. Apps older than the recovery code are not affected (they never replay). The web does not replay.
- **Tests:** `apps/api/test/session-rotated.test.ts` (the review's proofs R-SES-1 and R-SES-2 turned round, plus A → B → A, concurrent replays, a replay of a replay, the app's store order, L1 and L3) and `apps/api/test/me.test.ts` (screenshot cap per device).

## Ruling 544 (owner 09-12-2026): offers and launches push to every registered phone; push quiet hours fixed

The app and the web have no alert settings screen any more, and offers and launches were opt-in (Ruling 192), so
nobody could ever turn them on: 59 offer notices on 7-8 December made 0 pushes (push review 09-12-2026, finding 2).
Decided by the owner (through the delegate):

- **Offers and new launches follow GroNext's own per-type switch** (the `offer` and `launch` rows of the Sales
  Connect settings feed, default on) and go to every registered phone of every role that may see them. A person's
  saved groups no longer apply to them for push. The caps stay: at most **2 offer or launch pushes a week** and **20
  pushes a day** per person.
- **Push quiet hours are fixed at 21:00-09:00 IST** for everyone (a push due then waits until 09:00); GroNext's own
  global quiet hours hold too when set. A saved per-person value no longer changes them.
- **Amounts stay off**: nothing can switch "Show amounts" on, and the docs no longer promise a switch, groups or an
  in-app off. A person who wants fewer pushes uses the phone's settings (Android channels "Brand offers", "New
  launches"; the iPhone's per-app switch).
- WhatsApp and the e-mail copy keep Ruling 192 (opt-in for offers and launches); both are off on live.

Server only (`notify/messages.ts` `groupOn`, `allowed`); no app update. Undo: drop the push branch of `groupOn` and
the fixed quiet hours in `allowed`.

## Ruling 49 amended (09-12-2026): only a security-relevant provisioning change signs a person out

A raised `auth.person.version` ends every session of the person, which looks like a random log-out. Live (R440,
read 09-12-2026): no name change or identical resend raised it, but each "store added" did (9 events), and an e-mail
change would have. Now only a **mobile number change, a block (person or store), a removal from a store or a role
change** (and `user.logout_all`; for a brand login its brands or last day) raise it. A store added, a store
membership unblocked, a name change and an **e-mail change** do not. An e-mail change is still held 24 h with notice
(security design flow F) but ends no device or session: sign-in is by the mobile number only and no session or cache
reads the e-mail. Migration 100 exempts `email` from `auth.person_guard`. Server only (`provisioning/apply.ts`,
`provisioning/jobs.ts`); no app update.

## Ruling 545 (owner 09-12-2026): the brand app is the store app; review of every brand-login screen

Owner 09-12-2026: **the brand app is the store app.** A brand login uses the store's Home, Shop and tab bar (**Home ·
Shop · You**) with only its brands' data, plus a short You page with Log out. No range summary card and no brand
switch on Home (see "Brand logins" above for how the direction got there). A screen-by-screen review the same day
(report: `reports/2026-12-09-brand-login-review/`) kept that and fixed what a brand person could still see or reach
that is a store's, or that looked unfinished:

- **"Explain to customer" is not shown to a brand login** (offer page and the product page's offers). It is a store's
  selling tool: the store's own price and shop name on a customer card. No store data was shown (the server sends
  none); the screen itself was the leak. The route is also dropped in the brand shell, with "Bought before".
- **Store words:** the product page's "Offers for your customer" reads "Customer offers" in a brand login, and the
  offer label "For your customers" reads "For customers". A store sees the old words.
- **Home banner:** 96 pt shorter in a brand login (no cards sit over its foot, so the foot was an empty band); the
  loading skeleton no longer draws card placeholders that never arrive.
- **A login with no brand yet** (brand code not in the catalogue): Home and Shop say "No brand is open for this login
  yet" with GroNext's number when set, instead of a blank grey page and "The catalogue is being set up"; You no longer
  prints "for :" with nothing after it.
- **Search while typing** was a blank panel (a brand login has no history and no trending words). It now completes
  from the login's own brands and product types.
- **You:** the brands are rows ("Visit the store") instead of small tiles that cut a long name and told a screen
  reader "1 product".

Not changed: the server allow-list (`@BrandView`), the API, the database, the sign-in screens and every store screen.
JavaScript only. Undo: revert the commit; nothing is stored.

Amended 09-12-2026 (owner): on You, each brand is a rounded, bordered card like the store's tappable cards
(GroNext team), not a flat row with a hairline.

## Ruling 546 (owner 09-12-2026): the app opens on the full myGroNext logo

Owner on the Android start-up screen ("the o# screen?? ... use mygronext instead"): the "my" mark alone read as a
garbled shape. The native start-up screen and the BootScreen after it now show the full myGroNext logo (option A,
amber "my" + the GroNext wordmark) on white, sized to sit wholly inside the 192 dp circle Android 12 and later show
(values: [Design tokens](design-tokens.md#app-start-up-screen-owner-09-12-2026)). The native screen reaches phones
only with the next store build (1.1.0); the BootScreen part is JavaScript and goes by update. The launcher icon and
the notification icon are not changed. Undo: revert the commit.

## Ruling 547 (owner 09-12-2026): small native-feeling motion in the phone app

Owner 09-12-2026 approved a small set of motions ("do what you feel is right"), each short and none that makes anyone
wait. Values in [design-tokens.md](design-tokens.md#motion-ruling-547).

- **Press feedback** on the shared buttons and tappable cards (`PressScale`): buttons sink to 0.97, cards to 0.98, 100 ms
  in and 150 ms out. The tap acts as before; pressed colours are kept. Full-width list rows keep their highlight only.
- **Tab bar:** the teal marker slides from the old tab to the new one (200 ms); the tab opens at once.
- **Folds that already existed** (scheme Terms, document sections, product "See more", offers row, HP details, family
  rows, login privacy notice): height animates and the chevron turns (200 ms). No new folding was added.
- **Cart Undo** (amended 09-12-2026 by Ruling 551, owner: "the undo is in black which looks out of place"): removing a
  line shows, in that line's place, a plain white row "<name> was removed from your cart." with an **Undo** link (44
  pt); no dark bar, nothing floating, no timer. It stays until the list of lines changes again, Undo, or the cart is
  left. Undo puts the line back with the same units: online through the cart API (`POST /cart/lines`); offline through
  the waiting changes of Ruling 396 (a removal still waiting is taken back and the units set again; otherwise the add
  waits in the queue). Only the latest removal can be undone. Details in Ruling 551. (Was: a dark bar over the lines
  for 5 s.)
- **Cart count badge** pops (1.2 and back) when its number changes. No rolling counters for money or amounts anywhere.
- **Reduce Motion** (iOS) / **Remove animations** (Android) is followed live: when on, no scale, slide, pop or layout
  motion; the Undo bar still shows.

JS only (React Native `Animated` with the native driver, `LayoutAnimation`); no native module, so it ships as an OTA to
1.1.0. Brand-login and store screens look the same as before apart from the motion. Proof:
`reports/2026-12-09-app-motion/` (outside the repo). Undo: revert the commit; nothing is stored.

## Ruling 548 (owner 09-12-2026): fix every finding of the two app deep reviews

Owner 09-12-2026 on the two deep reviews of the phone app (logic and UX, `reports/2026-12-09-deep-review-logic/` and
`reports/2026-12-09-deep-review-ux/`, outside the repo): "solve all bugs", "do what you feel is right". Fixed in one
branch on top of Rulings 546 and 547 and of Ruling 542's amendment (logic F6, the update restart, was already fixed
there).

**Cart and orders (logic F1-F5, F7-F9):**

- Offline cart changes are never sent twice: a change made while the waiting ones are being sent goes after what is
  still waiting, not after a stale copy (F1). Each add carries an `opId` from its first try; `POST /v1/cart/lines`
  applies an `opId` once per person and store for 48 hours (Redis `cart:op:*`), and an add it refuses releases its id
  (F4). An older app sends none and works as before. The API must be deployed before the app update that sends `opId`
  (an older API refuses the field).
- An add that only waits on the phone says "Saved on this phone. It goes to your cart when you're online."; with 50
  changes waiting it says "Too many changes while offline" and nothing is added (F2). A waiting change the server
  refuses is shown on the cart with its reason (F3).
- A send with no readable answer (network, 5xx, unreadable answer) says "We could not confirm your order. Check Your
  orders: it may have gone through.", re-reads Your orders, and a second tap with nothing changed resends the same
  `payloadHash` (the API answers the stored order). Never "Your cart is empty" after such a send (F5).
- "Clear cache" waits for a save already writing (one queue), so cleared copies cannot come back (F7). A typed "2.5"
  is 2 units (F8). Documents, Outstanding and Notifications are virtualised lists (F9). Home's "today" moves at IST
  midnight and on return to the app; `firm_switched` and `rate_limited` have their own words; the announcement poll
  stops while the app is in the background.

**Screens and words (UX):**

- **H1:** a long notice in the announcement bar opens a sheet with the whole text when its words are tapped; the
  arrow still opens its link.
- **H2:** no answer from myGroNext blames neither side. The app has no reliable cheap way to tell the phone's internet
  from a myGroNext outage (no network-state module; a probe of a public site would itself fail on a bad line), so the
  words are neutral: "myGroNext can't be reached right now. Check your internet, or try again in a minute." and the
  offline bar "Can't reach myGroNext · showing saved info from …".
- **H3:** a scheme amount GroNext has not confirmed reads "Estimated ₹… (to be confirmed by GroNext team)" (scheme page:
  "Estimated credit note", "Rewards reached"); "Earned" only once GroNext confirms (a reward choice is set). The
  December rules stand (NLC-X on the invoice, no CD): no new figure was added.
- **H4:** `part_approved` reads "Being approved" (push: "Order … is being approved"); the internal state is unchanged.
- **H5:** "Buy again" on an orders-list row only when the order is billed (and on), cancelled, declined or not
  received.
- **H6:** the Home outstanding card's screen-reader label says the two figures it shows, worked out in paise.
- **M1-M3, M5, M6, M9-M11:** offer titles keep their own hyphens; the opening cheques line has no "No."; the review
  page says "Prices shown are today's. The approved order or invoice price can differ; the invoice price is final."
  (decision 102's line, restored in these words); price on request with no GroNext number says "Ask your GroNext
  salesperson for the price", and such a product shows no scheme "Add n more" line; one name, **Buy again**, for a
  person who may order and **Bought before** for one who may not (Viewer, Accounts); "For stores" / "Note for stores";
  Search's brand logos are "Popular brands"; one push-state read at a time; Shop tiles show the model code; no "SAP" on
  store screens ("Your registered address with GroNext", "GroNext cancelled this document"); the item-group filter is
  "Product type" (the words Shop already uses; "Category" is the IT / CE / SDA filter above it).
- **M8:** the iPad side rail (web build) shows all four tabs again (they were 0 px high).
- **Lows:** the Cart tab counts units, as the cart does; the bell's tap area is 48 pt; "Added to cart" closes when the
  Cart tab opens; "Nothing dispatched yet" instead of a dash; "Price since" instead of "Price from".

Not changed, for the owner: the store switcher's "Business Partner" / "Switch Business Partner" (Ruling 450) while
sign-in says "Choose a store". Not done: a corner-radius refactor (only obviously wrong values would be fixed).
JavaScript and one small API change (no migration). Undo: revert the commit; the Redis keys expire by themselves.

## Ruling 549 (owner 09-12-2026, "solve all bugs"): the worker and integration review findings fixed

The deep review of the sync worker and every integration (report: `reports/2026-12-09-deep-review-worker/`) found
failures nobody was told about and feeds that could wipe data. Fixed (server only; no app update):

- **Login codes:** `otp_send_failing` (severity 1, at most once an hour) when sends fail: at once on a 401/403 (token
  revoked or expired) or 404 (template paused), else after 3 failed sends in a row. Detail: the HTTP status word and the
  count only. The dispatcher's passes report to the job watch (`otp_dispatcher`).
- **The job watch sees every failure:** the catalogue job runs each step (catalogue, bestseller rerank, offers, letters,
  pickup) and then fails if any step failed; the status pulls fail their run when Sales Connect's answer could not be
  read; `delivery_fresh` fails when the feed failed for every store asked (plus `delivery_feed_failing` once a day); the
  daily jobs (purges, provisioning digest) report too (`worker_job_failing` after 2 failed days).
- **Stale feeds:** `catalogue_stale`, `letters_stale`, `announcements_stale` (6 hours) and `pickup_stale` (24 hours),
  job `feed_stale_watch` every 15 minutes, whatever the cause.
- **Deliveries:** an answer with no entry at all is "no news" and clears nothing (one empty answer took every
  "Delivered" off a store's screens).
- **Shrink guard on every list feed** (`feed-guard.ts`, the catalogue's rule made common): offers, letters,
  announcements, team cards, schemes, and scheme progress (with its ledger) on its own. A run that would leave nothing,
  or under half of what is stored (when 4 or more), is held back with `<feed>_feed_rejected` reason `shrunk`. An empty
  list goes through only when the document says `"emptyConfirmed": true` (new optional top-level field in those five
  feeds); `CATALOGUE_ALLOW_SHRINK=true` now switches the guard off for every feed. No new variable.
- **A refused text keeps the last good record** (scheme, offer, bundle, letter, announcement) and its progress, ledger,
  lines, files and marks; only the update is skipped. Before, it deleted them all.
- **Late-activated store:** the "new scheme" notice only for a scheme that started within the last 7 days.
- **Letters:** a refused file waits (30 minutes, doubling, at most 24 hours; migration 101) instead of blocking every
  file behind it.
- **Alerts:** `message_send_failed` is one alert per notice kind and cause in 24 hours, with a count and up to 20
  outbox ids (was one per row: 76 e-mails live). Order and channel alerts dedupe per order, issue or request id, not per
  code alone, and the e-mail names the ids (`orders`, `ids`, `issues`, `requests`, `id`: uuids only). The alert sender
  tries 8 times over about 4 hours (was 5 over 18 minutes).
- **"Report a problem":** a 400/413/422 is final only when Sales Connect signed it for that request (event id echoed),
  as orders (Ruling 274); a proxy or WAF page is retried. A refused or given-up request for help on an order raises
  `order_issue_push_refused`.
- **Status pulls** (orders, order help, account deletion): one bad entry is left out and alerted, the rest applied;
  before, the whole batch failed and was asked again for ever.
- **Health:** `/health` answers 503 `down` when neither the database nor Redis answers.
- **Job pool:** 6 connections (was 4), and a job waits up to 15 s for one (was 2 s). With the urgent pool and the LISTEN
  session the worker uses 9 of `portal_sync`'s 15.
- **Deletion requests:** `account_deletion_waiting` (once a day, with the request ids) while a "Delete my account"
  request is open more than 3 days, whether `ACCOUNT_DELETION` is on or off (live has one waiting since 04-12, so it
  fires after the deploy).
- **Small ones:** scheme amounts rounded to 2 decimals; alert `paths` cut to 10 of 200 characters in letters and pickup.

Not changed: push and quiet hours (Ruling 544); no amount in any push or WhatsApp text; logs and alerts carry codes,
counts and ids, never values or secrets. Not done (owner or later): installing the host worker watch timer on the R440
(finding 5); switching `ACCOUNT_DELETION` on (finding 6; the waiting request now raises `account_deletion_waiting`, see below); re-sending the 76 failed notices (Low 19);
the remaining Lows (17, 18, 20-23, 25-28) are listed in the review report.

Undo: revert the branch `fix/worker-review-findings`; migration 101 is additive (two columns) and may stay.

## Ruling 550 (owner 09-12-2026, "solve all bugs"): fixes from the API and web deep review

The owner asked for every finding of the 09-12 API and web/infra deep reviews to be fixed, except session rotation (fixed on its own branch). Decided on the owner's behalf:

- A changed order line totals at the approved price for the approved units (M1).
- Opening a document spends the PDF budget and is audited (`document.view`) (M4).
- An order reviewed for one store and sent from a session on another answers 409 `store_changed` (hunt M2).
- A role change answers 401 `role_changed`, a block 401 `store_blocked`; both sign out with a message (L2).
- Migration 102 (written as 101 on the branch, renumbered 102 at merge after Ruling 549's 101): two indexes, narrower `portal_api` UPDATE and audit INSERT grants (L3, L4). Usage events are not checked by the database (a refused row would lose its whole batch). Plain indexes (the runner is transactional; the tables are small).
- Migration files are checksummed; an edited applied file stops migrate (L6).
- The WhatsApp warm-up waits for the robot check (L7).
- The Owner and privacy reports are outside the store's open-report cap (L9).
- Pop-up seen kinds are checked (L10); suggest searches spend the search budget (L11); public routes allow 300 a minute per address (L12).
- Web: the logo link has a name, nginx sends Permissions-Policy, letter links are limited to `gronext.in` https or site paths, bank logos are separate files (not inside the main script), and one page open asks each read once (Home asked `/wishlist` twice), while every new page open still asks again (Ruling 83).
- Infra (code only, nothing installed): R440 firewall script letting Traefik reach Xcelerate, nightly encrypted backups to the NAS with a restore drill, journald for Traefik, nginx and Postgres, and a daily certificate check (`cert_expiring` under 21 days).
- Not changed, for the owner: a Viewer can raise order help (L8).

Undo: revert the commit; migration 102 is undone by a new migration that grants the old rights back.

## Ruling 551 (owner 09-12-2026): cart line actions, the Undo row and Saved for later

Owner 09-12-2026: "In cart remove see more like this and share. Also save for later not looking good." and "The undo is
in black which I guess looks out of place". The look was decided by Fable for the owner
(`reports/2026-12-09-cart-actions/DESIGN-SPEC.md`). Amends Rulings 400, 496 and 547.

- **One compact pill** for Delete, Save for later, Move to cart and a saved Delete: white, `btnSecondaryEdge` edge,
  round (`r.pill`), 36 pt tall with a 4 pt hit slop (44 pt target), its own width (never stretched), 14 pt medium text;
  Move to cart semibold. Busy: not pressable, not dimmed.
- **Cart line:** **See more like this** and **Share** left the cart line (Share stays on the product page). A line keeps
  `Delete` then `Save for later` under the stepper; a line no longer offered keeps Delete only. The stepper's bin at 1
  stays. Ruling 496's two-by-two pill grid on the folded Duo is gone (two pills need no grid).
- **Undo (amends 547):** a plain white row in the removed line's slot: "<name> was removed from your cart." (the name
  shortened to 36 characters, medium ink900; the rest ink700; two lines at most) and an **Undo** link (semibold, link
  colour, 44 pt). The last line removed: the row in its own block over the empty cart. **No timer:** an in-place row
  covers nothing, and 5 s was too short for a screen-reader user. It stays until Undo, the next change of the list of
  lines (another removal, Save for later, Move to cart, an add), or the cart is left; a units change on another line
  keeps it. Show and fold are `foldNext()` (200 ms; none with Reduce Motion). After the swap the row is kept in view 8 pt
  under the pinned total card. Screen readers hear "<name> removed from cart. You can undo." and after Undo "<name> is
  back in your cart." (an announcement, no live region, so Android speaks once). `MOTION.undoMs`/`undoInMs` and the
  floating bar are removed.
- **Saved for later (amends 400):** a full-width list of rows built like a cart line (96 photo, the name in ink in two
  lines, the price, brand and model, "each incl. GST · N units") with `Move to cart` and `Delete` pills, at every width
  (no grid). The heading's count is regular ink600. Notes are a state, not an error (medium ink700): a product no longer
  offered (faded photo, grey name) or on price request offers Delete only; prices being updated keeps Move to cart.

Proof: `reports/2026-12-09-cart-actions/` (outside the repo; made-up data; phone 390, folded Duo 540, iPad 820 and
1180). Ships as an OTA (JS only). Undo: revert the branch `fix/cart-line-actions`; nothing is stored.

## Ruling 552 (owner 09-12-2026): the redesign applied across the app, presentation only

Owner 09-12-2026, after seeing the before and after gallery of the redesign exploration (`redesign/full-fable`):
"Update myGroNext where ever you feel it is required as per redesigned!" Where it applies was decided on the owner's
behalf. The redesign was ported onto the day's main (review fixes, motion, brand app), not merged: main's logic and
behaviour are kept everywhere, and no API call, condition, role check, navigation target, label or testID changed.
Amends the looks of Rulings 410 (sections), 428 (open bill edge) and 452 (team rows); values in
`docs/design-tokens.md`.

- **One card.** A section is a white card on the grey page: 6 pt from the screen edge, 12 pt corners, one soft shadow;
  its content stays on the 16 pt gutter (Ruling 511). `Sheet` and `Block` are this card. The virtualised lists of
  deep review F9 (Documents, Outstanding, Notifications) draw the same card in slices (`SheetPart`), still virtualised.
- **Bars stay edge to edge**: the page head, filter chips, the search band. A back row and the title under it are one
  head with no grey gap (`BackRow join`).
- **One type scale** (`ui/ds.ts`): 12, 13, 14, 15, 16, 18, 20, 22, 24, 28. Nothing under 12 pt except a brand's
  initials in its Home circle (11, held by a test).
- **No box inside a box, no coloured side stripe.** Team members are rows with hairlines; an offer in its brand card is
  a filled tile; the document page has no inner outline; the Home account card and its open bills lost their coloured
  left edge (overdue is said in red words and the badge).
- **Documents:** PDF and Share on a row are link-coloured text controls on one line, the same 44 pt targets.
- **You:** a 22 pt hello in a head with a hairline; the buttons line up with the cards; Outstanding is a card with a
  24 pt figure. The brand login's You has the same head.
- **Cart (with Ruling 551):** the pills, the Undo row and Saved for later are Ruling 551's, unchanged; around them the
  total card and the lines share the card's corners and inset, at every width (on a Fold or iPad the total card sat
  16 pt in under Ruling 511; it now has the cards' 6 pt, so its words stay on the 16 pt gutter).
- **The scheme pop-up's main button is yellow** (`btnPrimary`), like every main button.

Kept as they are: yellow main buttons, no dark mode, no pull-to-refresh, logo A, one full-width page on wide windows
(`TWO_PANES = false`), "store" wording, no ledger, no admin controls on store screens, the sign-in screens
(`docs/design/login-values.md`), the product page's white body (Ruling 410, `FlatSheetContext`), the tab marker and
labels' colours, the store-name line, and all of Ruling 547's motion (`PressScale`, folds, the marker).

Left out, because the day's main already decided otherwise:

- **The brand login's Home** of the exploration (a brand list with its own search): main made the brand app the store
  app (Ruling 545), which has no such page. Its You page keeps the owner's bordered brand rows (09-12-2026).
- **The announcement line at 14 pt:** with the day's new open arrow beside it, 14 pt cut a two-line message. It stays
  13 pt.
- **Product names on tiles at 14 pt:** in a rail they cut names that fit at 13 pt. They stay 13 pt.
- **A month's count and total at 13 pt** (Documents, Outstanding group heads): it wrapped to two lines beside the
  month on a 390 pt phone. It is 12 pt, on one line.
- **The tab rail's 64 pt basis:** already on main (UX review M8).

Proof: `reports/2026-12-09-redesign-apply/` (outside the repo; made-up data; phone 390 and iPad 820, before and after
on the same data). Ships as an OTA (JS only). Undo: revert the branch `redesign/apply-2026-12-09`; nothing is stored.

## Ruling 553 (owner 10-12-2026, APPROVED): motion on Emil Kowalski's rules, sheets you can drag, toasts, press feedback everywhere

**APPROVED by the owner, 10-12-2026** (after the redesign gallery: "Update myGroNext"). Branch `redesign/v3-research`; proof and reasons in `reports/2026-12-09-redesign-v3/`
(outside the repo). Presentation and interaction only: no API call, data, permission, role, navigation target,
validation or error condition changes; every testID and accessibility label is kept (two back labels now say "You",
the tab's name, instead of "Account").

(a) **Curves**: every app and web motion uses three curves (ease-out `0.23,1,0.32,1`; ease-in-out `0.77,0,0.175,1`;
sheet `0.32,0.72,0,1`) instead of the weaker built-in cubic. Badge pop 1.12 (was 1.2); tab fade 120 ms from 0.5.
(b) **Sheets**: one shared sheet (`ui/Sheet.tsx`); the backdrop fades while the sheet rises (it used to slide up with
it); the sheet travels its own height, every close (its own buttons too) plays the exit while the close itself happens
at once, and the dim follows the sheet's position. A drag from the sheet's head (its top 64 pt, measured where the panel
is on screen) follows the finger and closes on a flick (0.45 pt/ms) or past 40%. Added to cart: the sheet when
suggestions arrive within 300 ms, else a toast above the sticky Add to cart bar (2 s from when it shows, at most about
3 s, one screen-reader announcement); both use the shared sheet's motion and leave with an exit.
(c) **Press feedback**: every tappable control that had none dims while pressed (187 controls).
(d) **Entrances** only on rare screens (Order sent, empty states). No stagger on daily lists.
(e) **Web**: press scale on buttons and cards (zero specificity, the login screens left out), sheet and backdrop
entrances, all off under reduced motion. The photo move into the product page was tried and dropped (not reliable).
(g) **Small motion that explains**: a button's words cross-fade when they change after a tap (Add to cart → Added ✓);
scheme progress bars fill to their value. Neither delays anything; both are off under Reduce Motion.
(f) **Fixes found by the reviews**: the iPad product gallery is one photo wide (the title had wrapped a letter a line);
the cart's "Saving your cart changes…" shares the "incl. GST" line (the lines no longer jump, no blank band); brand circles without a logo
show two initials; the announcement bell keeps its size; the plain brand hero has no shadow halo.

Kept as the owner chose: yellow "Send order request" (owner 28-11; `design-tokens.md`'s btnBuy line is older), tab
fade, the own-built screen slide, Home slider auto-advance, login motion. Undo: revert the branch; nothing is stored.

## Ruling 554 (owner 10-12-2026): GroNext store link, Show all, Total Receivable

(a) The product page's brand row reads "Visit the GroNext HP store" (brand name as stored, lower-case "store"), and so does its accessibility label. The brand store page, search suggestions, results banner, brand-login home, share text and Home labels keep their wording ("HP store"); `visitStoreLabel` is unchanged, `productStoreLabel` is the product page's.
(b) Product lists (Shop, search, category, brand store "All products", mobile and web) no longer show "Showing X of Y". "Show more" is now "Show all", with no counts: it fetches the remaining pages one after another (the API and its page size are unchanged) and the button goes away when the list is complete. With more than 200 products still to come, the next page loads only as the person scrolls near the end (`SHOW_ALL_AUTO_FROM`). A failed page stops it, shows "More products could not be loaded. Try again." and the button asks again. A new list or sort starts over.
(c) "Total outstanding" is now "Total Receivable" everywhere a person sees or hears it (Outstanding screen and page, Home account card, accessibility labels). Undo: revert the strings.
(d) On the web, Home's "Shop by brand" card no longer has a "See all" link (the card already shows every brand; it used to open Shop, the IT category). The phone's Home card has none either: both show every brand with products, A to Z, so nothing is out of reach.

## Home preview (11-12-2026, branch design/home-hero, not released): owner's Home changes

Owner's requests, relayed, for the preview only (nothing merged or deployed):

(a) The switch-store sheet is titled **Switch store** (`SWITCH_TITLE`, app and web; the web menu
item too). This overrides Ruling 446's "Switch Business Partner" title on this branch, following
the rule that myGroNext says "store". The sheet's other words are unchanged.

(b) The summary-card slider under the hero is gone. Home goes from the hero straight to shopping;
the one **Total Receivable** card (never "Outstanding due") is the last block of Home, merged with
the old account card, with the orders' one line in it.

(c) The round shortcut row is gone from Home (app and web), and on the web the five summary
cards under the hero (Buy again, Outstanding due, Your orders, Deliveries, Wish List) too. Every
place they opened stays reachable (Home sections, Shop, You; on the web the top bar and its nav
row). The web's Total Receivable card is the last block of Home, beside the GroNext team, as the
app's. Text links on Home are ink on both.

(d) Wide windows: the slides are capped (app: at most about 540 pt wide, up to 225 pt tall, so a
tablet shows two and a peek; web: two side by side from 1200 px, 260 px tall), never one banner
stretched across the window. This replaces Ruling 433's banner heights for the preview.

Undo: revert the branch's commits.

(e) Owner 11-12-2026 (later): Home's "Schemes for you" is a row of compact cards (name, slim bar
with the count, one next-step line, days-left tag); the "Reach the target" and "Estimated …
(to be confirmed by GroNext team)" lines are on the scheme's page only. Home's section links are
small text links (no round black arrow buttons). On iOS (and the app's web build) the tab bar
floats over the screens with the page scrollers padded by `pillSpace`; Android's Material bar is
unchanged. The web Home gets the same compact scheme cards.

(f) Owner 11-12-2026 (later, "the Buy again looks like AI, the colour of it"; "the row is
overflowing"; "the color!!!"): no tinted section boxes on Home (Buy again and Bundles are plain
white cards; `homeHero.tints` removed); every Home product row is one tile (photo on white, no
grey box, 2-line name, model, whole-rupee price with small incl. GST), New launches included (its
tall cards are gone); Buy again keeps the existing Add. Every sideways Home row runs inside its
card to the card's edge with whole cards and a 24 pt peek (1 / 2 / 3 scheme cards, 2 / 4 / 5
product cards); scheme names and next steps wrap to 2 lines, cards in a row share one height. The
main button, the hero link, the cart count and the open tab's pill take the logo orange
`#F49A0F` (pressed `#DC8A0C`, dark text, AA). The new-login banner is a white card: "It was me"
quiet white, "Not you? Log it out" red outline. The web Home's orange title bars and GroNext
letters' amber tile fill are gone (app and web).

(g) Owner 11-12-2026 ("No need to show this"): the tinted "These figures were last updated at
hh:mm and may not include today's latest entries." box (the over-an-hour note, C20) is gone from
the app and the web wherever it showed; figures over an hour old keep only the small grey
"Updated dd-mm-yyyy, hh:mm" line.

(h) Owner 11-12-2026 ("redesign item search and the product page to match the new Home and nav,
app first, web to match"; presentation only, no business rule, data or API change):

- Search. The search screen opens with the field focused (the keyboard's Search key, off while the
  box is empty). Before typing: recent searches with Clear all, then **Popular brands** as one
  row of plain text chips (no logos), then **Bought before** (the Home read's bought-before items,
  only when there are any; a brand login has none), then Trending and Shop by category. While
  typing, the panel is grouped: **Products** (up to 4, photo, name, model and price incl. GST;
  read from the existing products list with `suggest=1`, 250 ms after the typing rests, from 2
  letters, so the words are never recorded as a search), **Brands**, **Categories** (item groups
  whose name has a word starting with what is typed) and **Searches**. The typed part is now
  bold and the rest plain (amends Ruling 435's "the rest bold"). A typed model code still shows
  only "Search for …" (Ruling 438); search logic and the API are unchanged, so model-number
  search stays exact.
- Results. A search's results are Home's product tile (photo on white, 2-line name, model,
  whole-rupee price incl. GST, Add or the quantity stepper), always in the grid (amends Ruling
  386's wide rows for 1 to 4 results; a list that is not a search keeps them). On the phone a
  slim row stays at the top while the list scrolls: Sort, Brand, Category, Price (price roles,
  while prices are current) and Filters; each opens its own bottom sheet (the full Filters sheet
  as before). There is no stock filter (decision 104). The count stays by the title. No results:
  "No results for “X”", what to try, Popular categories and Brands as plain chips, then New
  arrivals. The announcement bar is not shown over a search's results or a product page.
- Product page. One top bar: Back (iOS chevron with the word, Android arrow), then search, share,
  the Wish List heart and the cart with its count (brand logins: no share or heart). Photos run
  full width on white with a slim dot pager and "New" on the photo; a tap opens a white
  full-screen viewer (pinch or double-tap to zoom, swipe between photos). No grey placeholder: the
  brand's logo or initial. Then a small ink link "Visit the GroNext <Brand> store", the title,
  one grey "Model X · Part Y" line (no chips), the badges, the price "₹60,210 incl. GST" in whole
  rupees with Price since, a compact "Scheme: … · N days left ›" line, "You bought N · last on
  …", up to 6 key specs with **All specifications ›**, then About, **Offers for your customer**
  open (cards, See all, Explain to customer, Share card), Frequently bought together, the full
  specifications, **Similar products** (renamed from "Products related to this item") and More
  from <Brand> as Home's tiles, and **Report an issue with this product** as a small link at the
  foot. The add bar (quantity stepper and the orange Add to cart, or **Ask the price**) is fixed
  directly above the floating tab bar, inside the safe area; the tab bar stays on every screen.
  The Desk line no longer sits in the buy box.
- Web matches: the same search panel groups and typed-part bold, the slim sticky filter row from
  768 px, the same no-results page, and the product page's top bar, title block, scheme line,
  key specs, open offers and the stepper in the buy box.

Undo: revert the branch's commit.

(i) Owner 11-12-2026 (later): no "Customer offer" badge anywhere (product page, cards, rows; the
badge list never carries `offer`, amending Ruling 408 and the 27-11 card rule); the offers stay in
the product page's open "Offers for your customer". The app's search field is one clean grey field
(no focus box inside it). The product page's scheme line is always one line: the scheme's words
shorten with an ellipsis, "· N days left" always shows. On the web a search's results are Home's
tile at every width (the phone's row cards and the few-result wide rows are for lists that are
not a search).

(j) Owner 11-12-2026 (later), the cart (presentation only; Ruling 551's behaviours, the cart API,
Undo and offline changes are unchanged): each line is Home's tile laid sideways (photo on white,
name, model, the line total incl. GST in whole rupees, "₹X each" from 2 units, the stepper) with
Save for later and Delete as quiet ink links. One summary at the top (Subtotal, incl. GST, the GST
split when known, the scheme hint as a green line with a slim bar, no box); the second subtotal
under the lines and the web's "Price" column head are gone, and the summary is no longer pinned.
"Proceed to order" is now **Place order**: on a phone a fixed bar right above the tab bar (the
total, the units and the orange button), on a wide window in the summary column; it still opens
the review (nothing is sent from the cart). The empty cart is centred with no icon circle. The web
matches, and its cart lines also lose See more like this and Share (Ruling 551 on the web) and the
red "Brand offer" tag (a quiet "Offer: …" line).

(k) Owner 11-12-2026 (later), the other screens (presentation only; every API, rule and wording
of what is sent is unchanged): text links are ink across app and web (the teal of Ruling 452 is
retired); a chosen delivery option or pickup chip is white with an ink edge (no tint); photos
sit on white on every screen; product lists and the Wish List price in whole rupees; no box
inside a card on the review (booked pickup), document (delivery track), scheme (figures, next
rung, note) and offers (each offer in its brand's card) screens; the scheme page's hero is white
(no kind-tone wash or big faded icon); notifications lose the tinted icon circle; letters' marks
are white; applied filter chips are white with an ink edge; the brand store's offer tile loses
its "Customer offer" badge (as (i)). Proof: `reports/2026-12-11-mygronext-home-hero/screens/`.

## Tab bar glide (owner 11-12-2026): the iOS pill's highlight moves with continuity

Owner 11-12-2026 on the live redesign: "the swipe native-ness in Apple is not like Apple iOS apps,
the continuity is not there ... the navbar". The iOS pill (and the web pill) now has one highlight
that lives in the bar, not inside the open tab: it moves on a spring (about 0.3 s, a hint of
overshoot) from wherever it is, so a second tap during a move carries on without a jump; each
tab's icon and label change to the open look as the highlight reaches them (cross-fade), not at
once; and the highlight can be dragged along the bar: it follows the finger, grows a little,
gives a selection tick on each tab (where the build has haptics) and on release settles on the
tab it is thrown towards. Reduce Motion: no spring, it is placed at once. Android's Material bar
and the wide rail are unchanged. Code: `apps/mobile/src/account/tabGlide.ts`, `TabBar.tsx`.

## Owner 11-12-2026 (iPhone, live redesign): no grey pages, no Share on the brand store

- A brand or category opened from Home showed the page "a bit greyed" (owner's photo): the tab
  change fades the page in from half while the page re-renders as it loads, and on iPhone a fade
  cut short stayed at half. `TabFade` now always ends at fully shown, whatever stops the fade.
- The brand store (app and web) has no Share button any more; the product page keeps its Share.

## Ruling 558 (owner 11-12-2026): "Total Receivable" instead of "Outstanding" in every store-facing place

Owner: "instead of outstanding use words like total receivables and look over all places that it is
written properly". Amends Ruling 554(c), which renamed only "Total outstanding".

(a) The screen, page, tab, menu, button and card that were "Outstanding" are **Total Receivable**
(singular, title case as a name; the figure's own label stays "Total Receivable (incl. cheques in
hand)"): the app's You button and page title, its back label, the Home card's link and
accessibility label, the account card, the summary card, an announcement's "Go to Total
Receivable", a document's "See Total Receivable"; the web's bar tab, top links, page heading,
section link and the product page's back link.

(b) In sentences the words fit the meaning: an empty Total Receivable page says "Nothing due";
Home's oldest-bills list with none says "No open bills"; the hero card "Outstanding due" (overdue
plus due within 7 days) is "Amount due"; the login slide reads "Your invoices and amounts due,
anytime" and the login showcase "Track deliveries, amounts due and documents". "₹X overdue" and
"due in 7 days" are unchanged. The ageing section is "Total Receivable by due date"; on the web the
figure's region is "Total Receivable amount" (the page itself is "Total Receivable").

(c) Nothing else changes: routes (`#outstanding`, `/account/outstanding`), API fields, the
`outstanding` keys, analytics (`outstanding_view`), test ids and CSS classes keep their names. On a
phone-width web bar the tab's two words may take two lines (never "Total Rec…").

(d) Not changed here, for the owner: the privacy notice (versioned, `pilot-2`) and the web terms
and privacy pages still say "outstanding" in their legal text; the Sales Connect activity line
"Opened Outstanding" (staff-facing, sync-worker) is unchanged.

Undo: revert the strings.

## Login limits (owner 12-12-2026)

Owner 12-12-2026 said "Yes" to loosening the per-IP and per-network sign-in limits, and later the
same day: "after a user logged in I think ip limiting should not be there rather user number of
request limiting should be there". Reason: mobile carriers in India share one public IP across
many people (CGNAT) and offices share Wi-Fi, so tight per-IP limits blocked real stores while an
attacker simply changes IP. The per-number limits, the number lock, delivery on WhatsApp only,
Turnstile (or app attestation) and the global daily cap are the real protection.

(a) Sign-in codes (migration `104_login_ip_limits.sql`, `packages/shared/src/auth.ts`): one IP
(new devices) 60 codes an hour and 300 a day (was 10 and 30); one network 200 an hour and 1000 a
day (was 30 and 100); the "at most 10 different numbers a day from one IP" rule (088) is removed.

(b) New: more than 20 new-device wrong guesses from one IP in an hour, across any numbers, refuse
that IP's new-device code requests and code checks with the IP limit's answer (`rate_limited`,
with the wait) until it is back to 20. Counted in `otp.fail_log` (new column `ip_key`, copied
from the code's `otp.challenge.ip_key`). Trusted devices are not affected.

(c) Unchanged: per-number limits, the trusted-device quota, the number lock, the spray breaker,
the global daily cap, Turnstile and attestation.

(d) Signed-in requests: nginx limits them per session (a prefix of the bearer token or the
`__Host-sid` cookie), not per IP: 20 a second, burst 100 (general) and 5 a second, burst 30
(downloads and order-help posts). Requests without a session keep the per-IP limits. One loose
per-IP flood guard (300 a second, burst 1000) stays on the signed-in routes so made-up tokens
cannot dodge the limits. The API's per-person budgets (120 a minute and the other buckets) stay
the real per-user limit. See [nginx limits](deploy/nginx-ip-limits.md).

## Android review (owner 11-12-2026): "do a complete android review via emulator, correct all those"

Owner's photos from real Android phones, all fixed in JavaScript only (ships as an OTA to both
runtimes; nothing native changed):

- **Navigation bar.** A proper Material 3 bar: surface-container tone `#F3F4F4` with a 1 dp edge
  on top (the page no longer runs into it), 80 dp with labels, 24 dp icons, 12 sp labels
  (semibold when open), a 64 x 32 amber indicator that grows from its centre (scale and fade,
  200 ms, emphasized decelerate) instead of sliding across, and the press ripple kept inside that
  pill (it was a grey rectangle over the whole tab). The iOS pill and its glide are unchanged.
- **Press feedback follows the shape.** React Native's `android_ripple` has a square mask and is
  never clipped to `borderRadius`; a rounded control (Add to cart pill, tiles, chips) showed a
  grey square. `ui/Press.tsx` now draws the ripple of a control with a corner radius in a layer
  clipped to those corners (`useShapeRipple`); square controls keep React Native's ripple. iOS
  and the web dim the whole control (opacity), which already keeps its shape. The native ripple
  description must leave unset numbers out (`rippleNative`): a `rippleRadius: null` made Android
  throw in `getDouble` and closed the app on its first screen (found in logcat on the emulator).
- **Added to cart sheet** could not be dragged down on Android: its head was inside the
  suggestions' scroller, which took the drag. The head (product, subtotal, Cart, Proceed) now
  sits above the scroller and the whole head is the drag area (`SheetPanel` `dragArea`). The
  other sheets already had their heads outside a scroller. Its prices are whole rupees, as the
  cart's (the sheet had shown paise, "₹2,35,400⁰⁰").
- **Home product rows are smaller**: about two and a half tiles across a phone (photo, two-line
  name, price incl. GST; the model and spec lines stay on lists and the product page), same on
  iOS. Tap targets stay at least 44 pt.
- **Quick links back on Home** (owner: "should we add this?" - yes), compact, under the
  "Ordering for" line: Buy again, Orders, Total Receivable, Letters, New launches, by permission,
  44 pt light-grey circles, sliding sideways on a narrow phone; the web's Home has the same row.
  Amends the Home preview's "no shortcut row" (11-12-2026) for these five only.

Why: owner's word. Undo: revert the `fix/android-review` commits.

## Android bottom bar size (owner 12-12-2026)

Owner: "The navbar in Android is very big compared to ios". The Android bar goes from Material 3's 80 dp to 64 dp, the
height of the iOS pill: a 56 x 28 indicator, 22 dp icons and 11 sp labels. Colours, the hairline on top, the indicator
that grows from its centre and the ripple inside it are unchanged.

Later the same day the owner sent a photo of a floating rounded bar on Android ("In Android can we do nav bar like
this"; "Ios is nice just android"): Android now shows the same floating pill as the iPhone (glide, drag along the
bar), drawn solid white with a shadow because Android has no blur. The 64 dp Material bar above stays in the code
only behind the web preview's `?bar=android`.

## Sheets drag from anywhere when their list fits (owner 12-12-2026)

Owner (photo of Switch store): "swipe up and down is not working on android and iOS". A sheet followed the finger only
from its top 64 pt, so a swipe on the store list did nothing. A sheet list (`SheetScroll`) that fits without scrolling
no longer scrolls, and the whole sheet can then be dragged down to close it, as in iOS's own sheets. A list that
scrolls keeps scrolling, and the sheet still drags from its head. Used first by Switch store.

Owner (photo, Cart tab held on Android): "Still the navbar on selection complete box not proper the grey one". The
floating bar's tabs had the app's default Android ripple, which is square and filled the whole tab. They now have no
ripple; the amber pill is the feedback, as on iPhone.

## A shorter cart line (owner 12-12-2026)

Owner (photo of the cart): "The cart size is very big", then "Do it in both android and iOS make this better". A cart
line keeps the photo (now 76 pt) and its text side by side, and puts the units stepper, Save for later and Delete in
one full-width row under them. The model line shows only when the name does not already contain it; spacing is
tighter (12 pt rows, 13 pt action links with 44 pt targets). Saved for later rows are unchanged.

## No grey press tint (owner 12-12-2026)

Owner: "at all places in android and ios on selection grey tint the design etc is not looking good so either correct
that as it is squared etc or remove it". Removed: the default Android ripple (square on most controls), the iOS and
web dim while held (a dimmed white card showed the grey page through it as a grey square), and the near-grey pressed
backgrounds of rows and white buttons. Buttons and cards keep their small sink, and the amber and gold buttons keep
their pressed colour.

## Product page rails (owner 12-12-2026)

Owner (photos of an ASUS and an HP product page): the rails under the specifications were missing, then "This part take
time to load in product??". Nothing had been removed: the rails came after three reads one after the other (the
product, then the item group's whole list only to find the brand's slug, then the brand's list), so on a phone network
they arrived seconds late and a photo taken before then showed none. The product read already carries the brand's slug,
so the group list is no longer read (only an older API without the slug falls back to it). The similar match is read
together with the product read; the brand's list and Recently viewed are read as soon as the product is in (at once
when the product was fetched ahead from a list). Each rail's place shows a grey placeholder of the rail's height while
its read is on its way, so the page does not jump; a failed read only leaves its rail out. On the web the reads start
the same way, and an empty rails block no longer hides the other rows under it (HP's "Goes well with").

## Ruling 555 (owner 11-12-2026): the "New login" notice is shown once, for about 8 seconds

The "New login on <device>. Not you? Log it out / It was me" banner (Ruling 216) used to stay until answered (72 hours at most). It is now a notice shown once for about 8 seconds (`NEW_LOGIN_TOAST_MS`): at the top on iPhone, at the bottom on Android and the web, with both buttons. Touching it (or pointer or keyboard focus on the web) pauses the timer. When the time is up it hides by itself and the app or web tells the server (`POST /v1/me/devices/:id/seen`, migration 103, `auth.trusted_device.banner_seen_at`); `GET /v1/me` then stops reporting that device, so it does not come back on the next open or on the other surface. The server also never reports an unanswered new device older than 24 hours (`NEW_LOGIN_ALERT_HOURS`), as a backstop and so older app builds stop showing it. "Seen" is not "answered": `acknowledged_at` is untouched, and the `seen` call is not India-only (it silences nothing that matters).
Security note: the device stays listed under You > Devices, where it can always be logged out; no data is deleted, and the login alert sent by WhatsApp and e-mail and the `login.new_device` audit event are unchanged. Undo: revert the branch (the extra column is harmless).

## Ruling 559 (owner 14-12-2026): no "Price since" line; the web buy box back to its 28-11 layout

- The product page (app and web) no longer shows "Price since dd-mm-yyyy" under the price. The API still sends `price.from`; only the line is gone. Amends decision 102 and the "Price since" wording of 1-12.
- Web, computer layout: the owner found the 11-12 redesign's buy box ("− n +" stepper, Add to cart, Ships from / Sold by, call line, price in the middle column) not looking good. The buy box is back to the 28-11 layout (Ruling 424): the price block at its top (with the scheme line), Ships from / Sold by, the "Quantity: 1-9 / 10+" drop-down with Add to cart, the call line. The Wish List stays the heart in the top bar (not repeated in the box). The phone layout of the app is unchanged.
- Web cart (owner 14-12: "this also do like amazon"): the 11-12 cart redesign is undone on the web; it is back to the 27-11 Amazon Shopping Cart (the "Price" heading, brand · model, the unit price "each incl. GST", the "Brand offer" tag, Delete | Save for later | See more like this | Share, the subtotal under the lines, "Proceed to order", the phone Proceed bar only once the total card has scrolled away). This amends Ruling 551 for the web only; the app's cart is unchanged.

## Ruling 560 (owner 15-12-2026): iPhone attestation reads only what it checks

- With app check switched on (iPhone, `enforce`), the owner's iPhone on App Store 1.1.0 was refused with `malformed` and fell back to the Cloudflare check.
- The verifier no longer requires the end of Apple's `authData` to be exactly one CBOR item (the COSE key) with nothing after it. The key comes from Apple's leaf certificate and the whole of `authData` is bound by the nonce Apple signs, so that rule added no security.
- A refused object now says which part could not be read (`malformed_cbor`, `malformed_shape`, `malformed_authdata`) in `attest.result`.

## Ruling 561 (owner 15-12-2026): the reviewer number is also the demo number, 20 phones

- Owner: "i want it to have 20 phones in 1 min as this is to present and max 20 1 day for demo number only".
- For the store reviewer's number only, and only while "Allow app store reviewer login" is on in Sales Connect with its date not passed: up to 20 new-device sign-ins in 24 hours, with no per-minute or per-15-minute limit. A new phone's code no longer cancels the codes of the other phones asking at the same time.
- Unchanged for that number: the fixed code, no message sent, the number lock after wrong guesses, the global and network pauses, the per-IP wrong-guess limit, and the demo store only (`auth.review_login_open`). Every other number keeps 1 per 60 s, 3 per 15 min, 10 per 24 h.
- Migration `105_review_login_burst.sql`.

## Ruling 562 (owner 15-12-2026): the demo number keeps 20 phones signed in

- Owner: "Demo getting logged out", "Device is getting auto logged out".
- Cause: every login keeps at most 3 trusted devices (Ruling 43); a 4th sign-in removes the least recently used device and ends its sessions. On the shared demo number each new phone signed an older one out.
- A sign-in through the store reviewer / demo login (only while its Sales Connect switch is on) now keeps up to 20 trusted devices. Every other login keeps 3.
