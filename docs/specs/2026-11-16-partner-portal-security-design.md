# Partner Portal — Security Design

Date: 16-11-2026 · Status: decided by security architect (delegated); owner changes 17-11-2026 applied; for owner review on the 3 questions in §13
Companion to `2026-11-16-partner-portal-architecture-design.md` (stack and topology unchanged). This document replaces §9 of that draft.

Phases used below: **P1** = before the 01-12-2026 pilot · **P2** = before full dealer rollout (web) · **P3** = with the mobile app, ordering and payments.

## 1. Summary of decisions

| # | Decision | Reason | Rejected |
|---|---|---|---|
| 1 | No passwords, ever. Identity = mobile number approved in Xcelerate. | Dealers reuse and share passwords; reset flows are the usual hole. | Password + OTP |
| 2 | New device: **WhatsApp OTP (6 digits since 02-12-2026, Ruling 513; 8 when first written) only, for every role** (owner decision 17-11-2026). Email is optional; if on record it gets copies of alerts. Before ordering/payments (P3) a new device needs mobile OTP **plus one** of: approval from an already-trusted device (passkey), email OTP, or back-office call-back. | Read-only pilot; every new device triggers an alert, so a stolen code gives visible access the dealer can block. Keeps login simple for shop owners. | Email OTP mandatory for Owner/Accounts (Fable proposal, rejected by owner for now) |
| 3 | Every new-device login alerts the user and the firm Owner at once (WhatsApp; email copy if on record). | Lets the real dealer spot a takeover and get it blocked. | Silent new-device logins |
| 4 | **Passkey is the normal login on own devices.** Ships mid-December as an update to the pilot; mandatory for Owner and Accounts from P2, for Purchaser from P3; optional for Viewer. | Passkeys are the only control that stops OTP relay phishing, the commonest fraud in India. Not on day one because rushed WebAuthn code is worse than none. | Passkey on 01-12; passkey optional for all |
| 5 | Shop PC (shared or not) is treated like any PC (owner decision 17-11-2026): WhatsApp OTP login, PC session limits (2 h idle / 12 h max), shows in the device list, can be logged out remotely. No separate "shared computer" mode for now. | Owner: shop PCs are low risk for a read-only pilot; keep it simple. Revisit before ordering/payments (P3). | Shared-PC mode with restriction until phone approval (Fable proposal) |
| 6 | **No new-device restriction / 24 h cool-down** (owner decision 17-11-2026): a new device has full access right after OTP. Protection = alert + device list + instant Block. | Owner: friction not worth it for a read-only pilot. Revisit before ordering/payments (P3), where the second check for new devices applies. | 24 h view-only restriction on new devices (Fable proposal) |
| 7 | No SMS fallback in the pilot. From P2, SMS only when WhatsApp delivery fails, and treated as the weaker channel. | SMS is the easiest channel to intercept (SIM swap, forwarding malware) and needs DLT templates. All pilot dealers are on WhatsApp. | SMS as a free choice on the login screen |
| 8 | Sessions are opaque server-side IDs (not JWT). Block in Xcelerate takes effect in **≤ 60 s**. | Instant revocation; nothing to forge. | Self-contained JWT sessions |
| 9 | Dealer scope from the session only + Postgres RLS with a DB role that cannot bypass it. | Two independent layers; a forgotten filter cannot leak. | App-level filters only |
| 10 | PDFs are streamed by the API after a session + RLS check. **No signed URLs.** | A signed URL is a bearer link that gets forwarded on WhatsApp and skips audit and kill switches. | Short-lived signed links |
| 11 | WhatsApp / email credentials and OTP generation live on **portal-core**, not the DMZ. | A hacked DMZ cannot message dealers as the company or exceed the OTP caps. | OTP sender in the DMZ |
| 12 | Provisioning channel: HMAC-signed, IP-locked, replay-proof, **and capped** — the portal distrusts Xcelerate. | Xcelerate is the root of trust and the softest target (staff logins). | mTLS (certificate upkeep too heavy for one internal hop) |
| 13 | App (P3): device-bound keys, rotating refresh tokens, Play Integrity / App Attest. **No certificate pinning.** | Pinning behind Cloudflare risks locking every dealer out on a certificate change; bound tokens make interception low value. | Pinning; hard block on rooted phones |
| 14 | "Block" is one person, instant. "Unblock", number or email change, new Owner need maker-checker + 24 h delay + notice to the old contact. | Fail safe: easy to stop, hard to hijack. | Same approval for both directions |

## 2. Login flows

Words: a **trusted device** is a browser or app the user enrolled through the full new-device flow and marked "this is my own device". From mid-December it holds a passkey; until then it holds a trusted-device cookie (random 256-bit, `__Host-`, HttpOnly, stored hashed).

**A. First login / any new own device (web)**
1. User opens the portal address (typed or from the saved home-screen icon; we never send login links).
2. Enters mobile number. Turnstile runs. Screen always says "If this number is registered, a code has been sent on WhatsApp" — same text and timing for unknown numbers, which get nothing.
3. WhatsApp authentication template with a 6-digit code (8 until 02-12-2026, Ruling 513) and copy button. Code can be entered only in the browser that asked for it.
4. (No email step — owner decision 17-11-2026. From P3, a second check is added here for new devices: trusted-device approval, email OTP, or back-office call-back.)
5. Privacy notice accepted on the user's first login (§10). (No own/shared choice — owner decision 17-11-2026.)
6. Own device: marked trusted; passkey offered (mandatory per decision 4). Alert goes on WhatsApp (and email, if on record) to the user and the firm Owner: "New login, Chrome on Windows, Ahmedabad, 14:05. Not you? Call <back-office number>." (P2: a BLOCK button.)
7. If the user already had a trusted device, that device shows a banner "New login on <device> — Block?". No restriction on the new device.

**B. Later logins on a trusted device:** passkey with fingerprint / screen lock, one tap, no OTP. Until passkeys ship: WhatsApp OTP only (the trusted-device cookie is the second proof), counted under a separate quota.

**C. Shop PC:** same as any PC — flow A, then PC session limits (§4). It appears in the device list with a "Log out this device" action; the user or Owner can end it remotely, and Block in Xcelerate ends it too. A visible "Log out" button on every page. Revisit a stricter shared-PC mode before P3.

**D. Mobile app (P3):** flow A inside the app once. App then creates a key in Android Keystore / iOS Secure Enclave, registered with the server after a Play Integrity / App Attest check. Later opens: biometric unlock; tokens per §4.

**E. Lost or stolen phone:** anyone at the firm calls back office → one person clicks Block in Xcelerate → all sessions and devices die in ≤ 60 s. With the SIM re-issued, the user does flow A on the new phone; unblock needs maker-checker. The Owner can also remove a device from the device list on any other trusted device.

**F. Number changed:** only through Xcelerate maker-checker. Checker calls the dealer back on a number already on record (never the new one). Portal then: notice to old number and email, all sessions and trusted devices removed, 24 h delay before the new number can log in. An SAP contact change alone never changes a login.

**G. SIM swap / WhatsApp takeover (attacker has the number):** attacker passes step 3. Because a user's first device is trusted at once, the protection is: the user + Owner are alerted on every new-device login; and SIM swap usually cuts off the real user's WhatsApp, which they notice and call us → Block. Accepted residual risk for the read-only pilot (§12). Other trusted devices show the "Block?" banner. Onboarding leaflet tells dealers to turn on WhatsApp two-step verification.

**H. Staff leaving the dealer:** Owner tells back office or salesperson → Block (one person, instant). P2: Owner can block own staff in the portal with a passkey step-up; adding staff still goes through Xcelerate approval. Safety nets: monthly WhatsApp to each Owner listing the firm's active users; no login for 90 days suspends the user.

**Standing rules:** staff and salespeople never read, receive or type a dealer's OTP; guided first login is in person with the dealer typing. No test or fixed OTP exists in production (the API refuses to start if a bypass flag is set). The uptime monitor uses a dummy firm and an IP-locked token, not an OTP bypass.

## 3. OTP parameters and limits

| Item | Value |
|---|---|
| Length | WhatsApp / SMS login: 8 digits. Email and in-session step-up: 6 digits. |
| Life | 5 minutes, single use; a new code cancels the old one. |
| Wrong tries | 3 per code, then void; resend does not reset the count. |
| Storage | Keyed hash only, in a table the API role cannot read; API can only call `request_otp` / `verify_otp` functions. Counters in Postgres (survive a Redis restart). |
| Binding | Verifiable only from the browser session that requested it; purpose-bound (login ≠ step-up). |
| Send limit per mobile (login) | 1 per 60 s · 3 per 15 min · 10 per day (Ruling 391; was 5). |
| Send limit, trusted device or step-up | Separate quota: 10 per day (Ruling 391; was 5). A stranger requesting codes cannot lock a signed-in dealer out. |
| Wrong-guess cap per mobile | Ruling 57 (migration 011): 3 codes used up by wrong tries (3 × 3 guesses) within 24 h → that lane of the number locked (`login_locked`, Retry-After); alert. Ruling 391 (migration 041): the lock escalates with the lane's locks of the last 24 h, 15 min, then 1 h, then 4 h for a third or later (never longer), and each lock needs fresh triggers after the previous one. New-device burns lock new-device login only, so trusted devices keep working; a trusted device that burns 3 of its own codes locks its own lane. Ruling 62 (migration 013): the new-device lane also locks at 9 new-device wrong guesses within 24 h (`otp.fail_log`), so guessing and letting codes expire cannot dodge the count. Admin CLI `number:unlock`, or "Unlock myGroNext login" on the Partner User in Sales Connect (`user.unlock_login`, audited), lifts it and clears the burns, the new-device wrong guesses and the lock history. (Was: 6 wrong guesses per day; then a 24 h lock until Ruling 391.) |
| Per IP (IPv6: per /64) | 10 sends per hour, 30 per day, max 5 different numbers per day. |
| Per IPv4 /24 (IPv6 /48) | 30 sends per hour, 100 per day. |
| Global send cap | 2000 real codes per 24 h (Ruling 391; was 200), `OTP_GLOBAL_DAILY_CAP` on the sync worker; alerts at 70 % and 90 %, once a day each. Rollout: 3× the 7-day average (floor 500) and a daily rupee cap. On trip: new-device OTP pauses, passkey and existing sessions continue, alert. |
| Global spray breaker | More than 10 failed verifies in 10 min (pilot; 30 at rollout) → new-device login paused 15 min, alert. |
| Before any send | Cloudflare Turnstile, verified server-side. |

Why 8 digits: with the caps above an attacker gets at most 6 guesses per number per day. Across 3,000 dealer numbers that is one lucky hit about every 55 days with 6 digits, and about every 15 years with 8. The copy button makes the length painless.

**Channel risks and answers**

| Risk | Answer |
|---|---|
| OTP relay phishing (fake site or caller asks for the code) | Passkeys (cannot be relayed); new-device alert; one fixed portal address, no links in messages; lookalike domains registered; "we never ask for codes" on every OTP. |
| WhatsApp takeover / linked device on the counter PC | Alerts to user + Owner (email copy if on record); P3: second check for new devices. |
| SIM swap / SMS interception | No SMS in pilot; P3: second check for new devices. |
| OTP bombing hurts our WhatsApp number | Dedicated number for OTP (separate from marketing/bot); caps above; unknown numbers get nothing. |
| WhatsApp outage | Existing sessions and passkeys keep working; new-device login waits (pilot); SMS fallback from P2. |

## 4. Sessions

| Context | Idle | Absolute | Re-login by |
|---|---|---|---|
| Own phone browser (trusted) | 7 days | 30 days | Passkey (pilot: WhatsApp OTP) |
| PC, incl. shop PC (trusted) | 2 hours | 12 hours | Passkey (pilot: WhatsApp OTP) |
| App (P3) | Access token 10 min; refresh 30 days idle | 180 days | Biometric on open; flow A after expiry |
| Step-up freshness | — | 10 minutes | Passkey, else OTP |

- Cookie: `__Host-sid`, Secure, HttpOnly, SameSite=Strict, Path=/. Value is 256 random bits; Redis stores only its hash. Session ID is rotated at login, step-up and firm switch.
- CSRF: every state-changing call needs a custom header and passes an Origin check, on top of SameSite=Strict.
- No dealer data in localStorage, IndexedDB or the service-worker cache (shell only). API responses are `no-store`. Logout and any 401 clear everything.
- Stolen-cookie control: session is tied to the browser family and is started in India; a browser change kills it and raises an alert. Country (Ruling 514, owner 26-11-2026, "middle path"): new sign-in (OTP request, verify, privacy/firm step, so also trusting a new device) is India only, and a missing or unknown country counts as not India. A session started in India on a device that is still trusted (not removed, used within 90 days, person and firm still active) keeps working abroad; each such use is audited (`session.abroad`: device id and country code only, once per device and country per hour) and the partner and the firm's Owners get a "used from outside India on <device>" notice once per device per 24 h through the login-alert outbox and its caps. Abroad, routes marked `@IndiaOnly` are refused with `region_blocked` (today: acknowledging the new-login banner); reading, ordering, logging out, log out everywhere and removing a device stay allowed. Any other session used abroad, or any session with no country, is killed with an alert as before. Short PC lifetimes are the main defence against info-stealer malware on shop PCs. Chrome device-bound sessions adopted when stable (P3).
- Trusted devices: max 3 per user; forgotten after 90 days unused; visible in a device list with "log out this device".
- App tokens: every refresh is signed by the device key (DPoP-style); refresh tokens rotate; reuse of an old one kills the whole token family and alerts.
- **Revocation:** each request checks the session and a per-user version number (cached ≤ 15 s; Postgres NOTIFY clears it at once). Target: blocked in Xcelerate → dead in the portal in ≤ 60 s, proven by an automated test. Xcelerate also sends a signed status list every 15 minutes; if none arrives for 2 hours an alert fires (the portal does not lock everyone out).

## 5. Authorisation and data isolation

**Roles** (deny by default; one permission map in `packages/shared`, enforced on the server, tested per role):

| | Owner | Accounts | Purchaser | Viewer |
|---|---|---|---|---|
| Credit summary, deliveries | Yes | Yes | Yes | Yes |
| Invoice / CN list and PDFs | Yes | Yes | Yes | List only |
| Ledger and ledger PDF | Yes | Yes | No | No |
| Catalogue, price, orders (P3) | Yes | No | Yes | No |
| Payments (P3) | Yes | Yes | No | No |
| See / block firm users, devices (P2) | Yes | No | No | No |

- **Multi-firm users (P1, owner decision 17-11-2026):** one mobile may be linked to several customers (CardCodes) **only within the same business group** — same owner or same PAN, confirmed by back office before approval (owner decision 17-11-2026). Each link is a separate maker-checker approval with notice to that firm's Owner; role is per firm; block per firm or for the whole person. Unrelated firms (e.g. an outside accountant) are not allowed. The session carries exactly one active firm (the RLS key); switching is a server action that issues a new session; firms are never mixed in one view or download. Leak test includes a two-firm user. A person with more than 3 firms needs a second approval in Xcelerate.
- **Dealer scope:** the API never accepts a dealer or firm ID from the client. The guard runs every request inside a transaction that sets `app.dealer_id` with `SET LOCAL`; RLS policies on every dealer table compare against it; if it is missing, zero rows come back.
- **IDOR:** all public IDs are random UUIDs, never SAP DocEntry or running numbers. Every lookup by ID still passes RLS. CI discovers every route and fails if one lacks a two-dealer test and a per-role test.
- **Documents:** `GET /v1/documents/{id}/pdf` — session, role, RLS and rate checks, then streamed as an attachment. PDF bytes are stored in an RLS-protected Postgres table (the DMZ can only reach Postgres). Before a PDF is published the worker reads the invoice number and GSTIN inside the file and matches them to the row. Limit: 60 downloads per user per hour, 300 per firm per day, alert above.
- **Free-text fields** from SAP (journal memos, remarks) are never shown; narration is generated from document type and number. Columns are allow-listed in the sync.
- **Minimise:** only activated firms are synced, current + previous financial year; a firm's data is purged 30 days after deactivation.

## 6. Infrastructure

**Cloudflare**
- Paid plan with managed WAF + OWASP rules on; Bot Fight Mode on; Turnstile on OTP send; TLS 1.2+, HSTS, Always HTTPS.
- Edge rate limits: `/v1/auth/*` 10 requests per minute per IP; whole site 300 per minute per IP. The API adds 120 per minute per session.
- **India only for sign-in** at the edge (`/v1/auth/otp/*` and `/v1/auth/complete`), never a whole-site country block: Ruling 514 lets a trusted device keep working abroad, so the rest of the API must stay reachable from outside India. It is noise reduction, not a control (Indian proxies exist); the API enforces the same rule itself.
- Tunnel is **locally configured** (config file on the DMZ VM, not dashboard-managed), with one ingress to Nginx on localhost and a catch-all 404. The API trusts the client-IP header only from the tunnel.
- Staging and any admin page: behind Cloudflare Access with company login + MFA; staging holds made-up data only. No admin function has a public hostname in the pilot.
- Account: two named admins, hardware key or authenticator MFA, scoped API tokens, registrar lock. Same for GitHub and Meta Business Manager.

**Network**
- DMZ → core: TCP 5432 only, TLS, `verify-full`. DMZ → internet: Cloudflare tunnel and Turnstile verification only. DMZ has no route to SAP, Xcelerate, office LAN, Proxmox management or SSH out.
- Core → SAP SQL port (read login), WhatsApp / email provider, backup target. Core accepts provisioning only from Xcelerate's IP. Nothing on core is reachable from the internet.
- SSH by key only from the admin network; Proxmox UI on the management VLAN with 2FA; automatic security updates; containers run non-root with read-only file systems.

**Database roles** (`pg_hba` allows the DMZ address to connect only as the first two)

| Role | Used by | Rights |
|---|---|---|
| `portal_api` | API | Dealer tables through RLS only. `NOBYPASSRLS`, not owner; `FORCE ROW LEVEL SECURITY`; insert-only on audit log; statement timeout 5 s. |
| `portal_auth` | API login path | Auth schema only (users, devices, OTP functions). No dealer data. |
| `portal_sync` | sync-worker on core | Writes synced data for all firms; never present on the DMZ. |
| `portal_owner` | Migrations at deploy | Owns tables; not used at runtime. |

**Secrets:** SOPS + age encrypted files in the infra repo, decrypted at deploy to root-only files; one age key per VM, a spare in the owner's safe. Rejected: plain env files (no history, leak by copy-paste) and Vault (too heavy). Staging never holds production secrets. Rotation: SAP read login, DB passwords, provisioning key, WhatsApp and email tokens every 180 days and the day any team member leaves; keys carry an ID so two are valid during a change.

**Backups:** nightly Postgres dump, encrypted with a public key on the server (the server cannot decrypt its own backups; private key offline), copied to a second on-site machine nightly and off-site weekly. Keep 30 daily, 12 monthly. Restore test before the pilot and monthly. The R440's single disk is unencrypted and in a locked room — accepted for now; revisit when RAID is added.

**Logging:** pino with a redaction list (cookies, tokens, OTP codes, request bodies on auth routes); mobile and email masked to the last 4 characters; IDs, not names. Logs shipped off the DMZ within seconds to the monitoring VM. Alerts to chat carry IDs only. Clocks synced to one internal time server.

**Code (largely AI-written):** auth, RLS policies and migrations have a named human owner and need a line-by-line human review (CODEOWNERS); frozen lockfile; dependency and secret scanning plus Semgrep in CI; 2FA enforced on GitHub; strict CSP with no third-party scripts except Turnstile.

## 7. Provisioning channel (Xcelerate → portal)

- HTTPS on the internal network to portal-core, source IP locked to Xcelerate. Body signed with HMAC-SHA256 (32-byte key, key ID in header, separate key for each direction).
- Replay protection: timestamp within ±5 minutes; unique event ID stored and refused if seen again; per-user version number that must increase, so an old "unblock" cannot be replayed after a "block".
- **Limits, assuming Xcelerate is hacked or an approver login is stolen:**

| A push can | A push cannot |
|---|---|
| Block a user at once (always applied; alert if more than 10 per hour) | Read any portal or dealer data |
| Add a user — the firm Owner and the firm's email are told immediately | Create a session or skip an OTP |
| Change mobile / email, add or replace an Owner, unblock — held 24 h with notice to the old contacts | Touch firms outside the activated-firm list kept on portal-core (pilot: fixed list of pilot CardCodes) or groups 109/110 |
| | Exceed daily caps: 10 new users and 3 contact changes (pilot); 50 and 20 (rollout). Excess is quarantined and alerted |
| | Reuse a mobile already on another person (quarantined) |

- Portal-core emails a daily digest of all provisioning events to the security owner and business owner, so a hacked Xcelerate cannot hide its own actions.
- Xcelerate maker and checker logins: named person, authenticator-app 2FA, checker outside sales — required before the pilot.

## 8. Monitoring and incident response

**Alerts** go to the security owner and backup (two of the four team members, named) by WhatsApp group and email; severity-1 also to the business owner by phone.

| Severity 1 (act now) | Severity 2 (same day) |
|---|---|
| Leak-test or RLS failure in production; any cross-dealer row | Wrong-guess lock on a number; device or IP used by more than 2 firms |
| Spray breaker or global OTP cap tripped | Download limits hit; login from a new city for an Owner |
| Refresh-token reuse; session killed for browser / country change | Provisioning quarantine; no Xcelerate status list for 2 hours |
| More than 10 blocks per hour; backup or restore test failed | WAF spike; dependency with a critical advisory |

**Kill switches** — each one command, documented, tested before the pilot; any team member may pull one first and report after:
1. Pause OTP sending (no new-device logins; signed-in users unaffected).
2. Force logout of everyone (global version bump).
3. Documents off / read-only mode (stops PDF downloads now; stops orders and payments in P3).
4. Block one user or firm from the portal side, without Xcelerate.
5. Take the portal offline (stop the tunnel; Cloudflare maintenance page).

**If something happens:** contain with a switch → preserve logs → owner decides dealer message → CERT-In report within 6 hours of noticing → Data Protection Board and affected dealers without delay, detail within 72 hours (once in force) → root cause and a new regression test. One-page runbook and a 1-hour table-top drill before the pilot.

## 9. Threat table

| Threat | Control | Phase |
|---|---|---|
| Dealer A sees dealer B's data | Session-only scope, RLS, non-bypass DB role, route-discovery leak test | P1 |
| IDOR on documents, PDF mix-up | Random IDs, RLS on PDF table, in-file check before publish | P1 |
| OTP guessing / spray | 8 digits, 3 tries, per-number / IP / subnet caps, spray breaker | P1 |
| OTP bombing, cost, lockout of a dealer | Turnstile, send caps, global cap, separate trusted-device quota | P1 |
| OTP relay phishing | New-device alert + Block banner (P1); passkeys (mid-Dec, mandatory P2) | P1 / P2 |
| SIM swap, WhatsApp takeover | Owner alert, no SMS (P1); second check for new devices (P3) | P1 / P3 |
| Stolen session cookie on shop PC | Short PC sessions, browser / country binding, `__Host-` cookie, strict CSP | P1 |
| Ex-staff of dealer keeps access | One-click block, ≤ 60 s revocation, monthly user list to Owner, 90-day dormancy | P1 / P2 |
| Insider or hacked Xcelerate redirects a login | Maker-checker, 2FA, 24 h hold, notices to old contact, caps, daily digest | P1 |
| Salesperson holds a dealer's login | Reps never touch OTPs; shared-device report; Owner sees device list | P1 / P2 |
| Hacked DMZ VM | Only Postgres reachable; no provider or SAP secrets on DMZ; minimal synced data. RLS does not stop a fully hacked API — accepted, mitigated by minimisation | P1 |
| Cloudflare / GitHub / Meta account takeover | Two named admins, strong MFA, local tunnel config, branch protection | P1 |
| Scraping by a valid login | Download and request limits, alerts; price budgets when catalogue ships | P1 / P3 |
| Ransomware or disk failure on the R440 | Encrypted off-box and off-site backups, restore tests | P1 |
| Vulnerable or malicious dependency | Lockfile, scanning, pinned images, weekly rebuild | P1 |
| Fraudulent order or payment after takeover | Passkey step-up, second check on new devices, value limits, Play Integrity | P3 |
| Tampered or cloned app | App Attest / Play Integrity at enrolment and payment; device-bound tokens | P3 |

## 10. DPDP Act and records

- **What we hold:** name, mobile, email, role, device and login records of dealer owners and staff; the firm's account data. No Aadhaar, PAN copies or consumer data.
- **Notice and consent:** short notice in English, Gujarati and Hindi at each user's first login; acceptance stored with version and time. Service messages (OTP, alerts) are part of the service; promotional messages need a separate opt-in and STOP.
- **Rights:** named data contact on the login page; correction, erasure and grievance requests answered within 15 days.
- **Retention:** OTP records 24 hours · device records 90 days after last use · user details erased 180 days after block or exit (ID kept in audit log) · firm data 30 days after deactivation · application and security logs 1 year · audit log (logins, downloads, provisioning, admin actions) 3 years · order and payment records later per tax law (CA to confirm).
- **Breach:** §8. **Processors:** Meta / WhatsApp provider, email provider, Cloudflare — written terms with breach notice and deletion on exit.
- A lawyer confirms the notice text, the dates on which DPDP duties start, and the log periods before full rollout.

## 11. Must-have checklist

**P1 — before the first pilot dealer logs in (01-12-2026)**
- [ ] RLS on every dealer table; DB roles and `pg_hba` as §6; leak test with route discovery green in CI.
- [ ] OTP service on core with all §3 limits; Turnstile; anti-enumeration; no bypass codes.
- [ ] Sessions per §4; CSRF; security headers and CSP; nothing sensitive cached in the browser.
- [ ] Trusted-device cookie, new-device alert (WhatsApp; email copy if on record), Block banner on trusted devices, device list.
- [ ] Multi-firm: same-group check in Xcelerate approval, firm picker + switch (new session), two-firm leak test.
- [ ] Revocation ≤ 60 s test green; 15-minute status list; portal-side block.
- [ ] Provisioning: HMAC, replay checks, firm allow-list, caps, 24 h hold on contact changes, daily digest.
- [ ] 2FA on Xcelerate maker / checker logins; MFA on Cloudflare, GitHub, Meta, Proxmox.
- [ ] Firewall rules verified by test from inside the DMZ VM (cannot reach SAP, Xcelerate, LAN).
- [ ] Encrypted off-box backup running and one restore proven.
- [ ] Audit log, log redaction, alerts wired; kill switches 1–5 tested; runbook and drill done.
- [ ] Human review of the auth module; internal abuse-case test day (the threats in §9).
- [ ] Privacy notice at first login; data contact published.

If time runs short, cut in this order: Block banner on trusted devices → device list → India-only rule. Never cut: isolation, OTP limits, revocation, backups.

**P2 — before full rollout**
- [ ] Passkeys live (target mid-December) and mandatory for Owner / Accounts.
- [ ] BLOCK button on alerts; Owner approval of staff devices; Owner can block own staff; monthly user list to Owners; 90-day dormancy.
- [ ] SMS fallback with DLT template; dedicated WhatsApp number for OTP.
- [ ] Download anomaly reports; shared-device report.
- [ ] External penetration test with fixes closed; OWASP ASVS Level 2 self-assessment for authentication, session and access control.
- [ ] Lawyer review of notice, terms and processor contracts; CERT-In contact registered; off-site backup with object lock; lookalike domains registered.

**P3 — with app, ordering, payments**
- [ ] Device-bound app keys, rotating refresh tokens with reuse detection, Play Integrity / App Attest; rooted devices limited to view-only.
- [ ] New device needs mobile OTP + second check (trusted-device approval / email OTP / back-office call-back).
- [ ] Passkey step-up for orders above a value, payments, ledger export in bulk, user changes; passkey mandatory for Purchaser.
- [ ] Read-only switch covers orders and payments; price and catalogue scraping budgets (partners never see stock); second penetration test covering the app and payment flow.

## 12. Risks we knowingly accept

- **Mobile OTP only (owner decision 17-11-2026):** an attacker who gets the user's WhatsApp code (SIM swap, WhatsApp takeover, phishing) on a user with no trusted device yet gets that user's view-only access until noticed and blocked. Accepted for the read-only pilot; closed in P3 by the second check.
- Until passkeys are mandatory, a dealer who is talked into giving the code gets that user's full read-only access at once, until the dealer or Owner reacts to the alert and we Block (≤ 60 s). No 24 h restriction (owner decision 17-11-2026). Acceptable for a read-only pilot of 10–15 known dealers.
- A fully compromised API can read all synced data of activated firms. RLS guards against bugs, not against that.
- Cloudflare terminates TLS and can see traffic; this is inherent to the chosen topology.
- No disk encryption on the R440 (single disk, locked room).

## 13. Questions only the owner can answer

1. ~~Email mandatory for Owner and Accounts~~ — **decided 17-11-2026: no, mobile OTP only for now**; second check for new devices before ordering/payments.
2. **Who are the security owner and backup** (two named people) who receive alerts out of hours and may pull kill switches without asking first — and is budget approved for an external penetration test and a paid Cloudflare plan before full rollout?
3. **2FA on Xcelerate maker / checker logins before 01-12** is a change on the live internal system — do we have your go-ahead to schedule it under the normal Sales Connect release process?
