# Security

Who this is for: developers, the technical operator and anyone answering a security or privacy question. It states what the code does today. Where the code and the original security design (`docs/specs/2026-11-16-partner-portal-security-design.md`) differ, the code and this page win.

## Threat model in short

What we protect: each store's account data and prices, the login of each person, and GroNext's systems behind myGroNext (SAP and Sales Connect).

| Threat                                              | Main controls                                                                                                                      |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| One store sees another store's data                 | Postgres row-level security keyed by the session; store id never taken from the request; leak test on every route                  |
| Guessing or farming login codes, locking others out | Turnstile, per-number, per-IP and per-network limits, per-IP wrong-guess limit, number lock, spray breaker, HMAC-only code storage |
| Stolen session or cookie                            | `__Host-` cookies, sessions bound to browser family, transport and country, short idle times, revocation checks                    |
| A person who should lose access still has it        | Person version check on every request (15 s cache plus instant `NOTIFY`), device removal, kill switches                            |
| Internet-facing part reaches SAP or Sales Connect   | The API has no SAP or Sales Connect settings; only the worker does; network rules on the host                                      |
| Forged push from "Sales Connect"                    | HMAC-signed requests, timestamp window, event ids, one key set per channel, allowed source IPs                                     |
| A malicious or mistaken feed                        | Strict schemas, stock-key scan, shrink guard, all-or-nothing runs, photo host allow-list                                           |
| Leaked secrets or poisoned dependencies             | Secrets only in files outside git, CI secret scan, code scan, dependency audit, pinned image digests                               |
| Old app builds with known flaws                     | Minimum app version, signed OTA updates                                                                                            |

Out of scope: consumers (no consumer data is held), payments (none are taken), and a compromised GroNext server or operator account.

## Controls

### Edge, headers and transport

- **HTTPS everywhere.** On the R440, Traefik terminates TLS 1.2 or newer with Let's Encrypt and sets HSTS (one year, include subdomains). In the repo's two-VM layout nginx sets HSTS behind Cloudflare. See [architecture](architecture.md#which-layout-is-current).
- **nginx** (`infra/nginx/portal.conf.template`): `server_tokens off`, 1 MB body limit (6 MB only for the order-help route with photos), and these headers on every page: `Content-Security-Policy` (`default-src 'self'`, scripts from `'self'` and `https://challenges.cloudflare.com`, no objects, `base-uri 'none'`, `frame-ancestors 'none'`, images from self, `blob:`, `data:` and the one slides origin, and `upgrade-insecure-requests`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`. JSON is never compressed by nginx (BREACH). Built files are cached for a year by content hash; pages are always re-checked.
- Only the document PDF and letter file routes get a different frame policy, so the web can show them inline (`frame-ancestors 'self'` for the viewer only). The web's file viewer frames them **without** an iframe `sandbox`, because Chrome refuses to draw a PDF in a sandboxed frame. What protects the page instead: the API answers these files with the exact `Content-Type` (`application/pdf`, `image/jpeg` or `image/png`, fixed by the API after it checked the file's magic bytes, never taken from the upload), and `X-Content-Type-Options: nosniff` (helmet in the API, repeated by nginx), so the browser cannot turn a file into HTML or script. Tests: `apps/api/test/documents.test.ts` and `letters.test.ts`.
- **Access log** (nginx): one line per request with the address, method, **path without the query string**, status, bytes, time and request id (`log_format mgn_main`). Search words (`?q=...`) and filters therefore never reach the log. nginx's own error log still shows the request line when it refuses a request over a limit (a `warn` line), so treat that log as sensitive and keep it short-lived.
- **API** (`apps/api/src/app.ts`): helmet with HSTS, `frameguard deny`, `no-referrer`, a CSP of `default-src 'none'`; every API answer is `Cache-Control: no-store`; JSON body limit 1 MB. Login bodies and tokens are length-bounded (256 characters) in the shared schemas.
- **Client address and edge headers** (`apps/api/src/auth/request-context.ts`): `TRUST_PROXY_HEADER`, `COUNTRY_HEADER` and `CITY_HEADER` are believed only when the TCP peer of the request is in `TRUSTED_PROXY_CIDRS` (default: loopback and private ranges, which covers nginx on its Docker network). From any other peer the client IP is the socket address and the country is unknown, so a client that reaches the API port directly cannot claim to be in India or pick its own rate-limit address.
- **Credential before body** (`apps/api/src/security.hooks.ts`): a request with a body (POST, PUT, PATCH, DELETE) to any route except the three sign-in routes must carry a portal cookie or an `Authorization` header, else it is answered `401` before the body is read. The credential is only checked for presence here; the session guard still validates it. This stops an anonymous client making the API parse a 1 MB body (5.4 MB on the order-help route).
- **Search cost** (`apps/api/src/catalogue/catalogue.controller.ts`): a product search also spends its own per-session bucket (30 a minute; words still being typed, `suggest=1`, 60 a minute) on top of the general 120 a minute. A search of fewer than 2 letters in all answers an empty list without searching.
- **CSRF** (`apps/api/src/security.hooks.ts`): every unsafe request needs the header `X-Portal-CSRF: 1`. With a portal cookie it also needs an allowed `Origin` (`PORTAL_ORIGINS`). A request carrying both a portal cookie and an `Authorization` header is refused (`ambiguous_credentials`).
- **Internal traffic**: Postgres is TLS-only with `verify-full` against GroNext's private CA. Provisioning arrives over https with a certificate from the same CA.
- **Containers**: read-only filesystems, all capabilities dropped, `no-new-privileges`, non-root users, base images pinned by digest.
- **Host firewall (R440)**: the API and edge Docker networks may not open new connections to LAN ranges. Only the worker network reaches SAP and Sales Connect.

### Robot check

Cloudflare Turnstile guards the code request. The API checks the token server-side (`apps/api/src/auth/turnstile.ts`): success, action `otp_request` and a hostname from `TURNSTILE_HOSTNAMES`, else refused. A timeout or any error counts as a failure (fail closed). Cloudflare's test secrets are refused in production, and the fake verifier works only in development or test. The web release build refuses Cloudflare's test site key.

**Warm-up (07-12-2026).** The check is started in the background when the number step (and the code step, for Resend) appears, instead of on the tap, so "Get code" usually sends at once. The rules do not change: every code request still carries its own fresh token and the API still verifies it, fail closed. How it works (`packages/shared/src/token-warmer.ts`, used by `apps/web/src/login/useWarmTurnstile.ts` and `apps/mobile/src/login/TurnstileToken.tsx`):

- One token is kept ready. Tokens are single use and Cloudflare accepts them for about 300 s, so a ready token is replaced after 240 s, at most 5 times in a row without a tap (about 20 minutes); after that the next tap waits for a fresh check.
- A token is handed out once. Right after it is used a new check starts, ready for a Resend or a second try.
- A background check that fails while nobody is waiting is tried once more after 3 s (`WARM_RETRY_DELAY_MS`, 09-12-2026), then left alone; a tap that was waiting gets the error as before. A retry is one more page load giving one token; nothing else changes.
- With no token ready the tap waits for the check, as before. The number step then shows "Checking security…", and after 10 s a **Retry** link that drops the check and starts a new one. The 30 s limit (`TURNSTILE_TIMEOUT_MS`, app backstop 35 s) still applies.
- A background check that needs the person (a visible Cloudflare challenge) is dropped at once, so a challenge never appears before the tap; the tap starts a new, visible check as before.
- In development with no site key the web and the app still use `fake-pass` (the API's fake mode).
- Both pages preconnect to `https://challenges.cloudflare.com`; the app's token page (`/turnstile.html`) also preloads Cloudflare's script. Preconnect is not limited by the CSP, and `script-src` / `frame-src` already allow that host, so the CSP is unchanged.
- The app's token page is unchanged (one page load gives one token), so installed apps that have not taken the update work as before.
- Look (07-12-2026): the widget is asked for `theme: 'light'` and `size: 'flexible'` (or `'compact'` on a line under 300 px; the app's hidden 1 px page counts as wide). Layout only; the site key handling, the action `otp_request`, the single-use token and the API's `siteverify` check are unchanged. See [Login speed](operations/login-speed.md).

**Server connections kept open (09-12-2026).** The API keeps its TLS connection to `challenges.cloudflare.com` open between code requests (`apps/api/src/net/keep-alive-fetch.ts`, used only by the Turnstile verifier: refuses any other origin; a `GET` of `siteverify` every 100 s keeps it open, and Cloudflare answers it 405 without checking anything). A request that fails on a reused connection before any answer is sent once more on a new one; siteverify is idempotent (`idempotency_key`). When a code request arrives (after the India check, before Turnstile) the API sends `pg_notify('otp_warm', '')` with no payload; the worker then opens its connection to `graph.facebook.com` with one `GET /` carrying no token and no message, at most once every 3 s. Nothing is counted, created or sent by either; expiry, tries, limits and locks are unchanged. See [Login speed](operations/login-speed.md).

### App attestation (app sign-in, from app 1.1.0)

Ruling 533; design in [App attestation for app sign-in](specs/2026-12-07-app-attestation-design.md). **Off by default** (`ATTEST_MODE=off`); the website always uses Turnstile.

What it proves: the code request comes from the genuine, unmodified myGroNext app on a real phone. iPhone: Apple App Attest. Android: Google Play Integrity (standard request). Turnstile only proves that a browser engine solved a challenge.

How one code request goes:

1. The app asks `POST /v1/auth/attest/challenge` (public; 30 an hour per IP). The answer carries the mode and, unless it is `off`, 32 random bytes that work once and for 5 minutes (Redis, deleted on first use).
2. The phone signs the string `mygronext-otp-v1|<challenge>|<10-digit number>`. A proof is therefore useless for another number or another request.
3. The proof rides on `POST /v1/auth/otp/request` as `attest`. The API checks it **before** anything is counted or sent.

What the API checks (`apps/api/src/auth/attest/`):

- **iPhone, first proof of an install (attestation).** The certificate chain ends in the pinned Apple App Attestation Root CA and is in date; the certificate's nonce is SHA-256 of the authenticator data and our binding string; the key id is the hash of the certificate's public key; the app is `<Team ID>.in.gronext.my`; the counter is 0; the key was attested in Apple's production environment (`ATTEST_ENV`); the credential id is the key id. Done offline: no call to Apple. The public key is then stored (`auth.app_attest_key`); a key is accepted once.
- **iPhone, later proofs (assertion).** The signature verifies with the stored key, the app matches, and the counter is higher than the stored one (a replay or a cloned key is refused). The counter is raised in one conditional update, so two racing requests cannot both win.
- **Android.** Google decodes the token (`decodeIntegrityToken`, a service account with no roles). Required: our package, our request hash, a token under 5 minutes old, `PLAY_RECOGNIZED`, our Play app signing certificate, a version code of at least `PLAY_MIN_VERSION_CODE`, `MEETS_DEVICE_INTEGRITY`, and a licensing verdict that is not `UNLICENSED`. A Google error or timeout (5 s) is "cannot check", never a pass.

The three modes:

| `ATTEST_MODE`                    | What the API does with a proof                                                                                                                                                                              | Who can be refused because of attestation                             |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `off` (default, the kill switch) | Ignores it. Turnstile for everyone, as before 1.1.0.                                                                                                                                                        | Nobody.                                                               |
| `observe`                        | Verifies it and logs `attest.result`. Turnstile still decides.                                                                                                                                              | Nobody.                                                               |
| `enforce`                        | A passing proof is enough: no Turnstile needed. A refused proof is `403 attest_failed`, one that could not be checked `503 attest_unavailable`, a used or expired challenge `400 attest_challenge_invalid`. | Nobody: on each of these the app asks again with the Turnstile check. |

Rules that keep the rollout safe:

- **Attestation never locks a person out.** Rooted or modified phones, emulators, phones without Google Play, an Apple or Google outage, app builds before 1.1.0 and the website all sign in with Turnstile, exactly as today. So `enforce` is never weaker than today, and it is not yet stronger against a script either: a script can still take the Turnstile path. The login code limits below remain the real ceiling on cost. Attestation makes the app's sign-in quicker and is the base for later controls (device-bound login).
- A refused proof never reaches `auth.request_otp`: no message is sent and nothing counts against the number.
- A platform is on only when its settings are present, so iPhone and Android can go separately.
- The app is given a challenge only from `ATTEST_MIN_APP_VERSION` (1.1.0) on.
- The store reviewer's number is exempt while its gate is open (as for Turnstile and the India check).
- The app learns the mode with every challenge, so `observe`, `enforce` and `off` need no app update.
- Logs carry the platform, the outcome and a fixed reason word (`nonce`, `counter`, `device`, ...). Never a challenge, token, key id or number.
- Undo at any time: `ATTEST_MODE=off`, recreate the API.

Not covered: Apple does not promise that App Attest fails on every jailbroken iPhone; a real phone can be used as a "farm" (each proof still needs the real app, a new challenge and the number; more than 50 uses of one iPhone key in a day is logged as `attest.key_busy`).

### What protects browsers, and what does not

The web app is protected against other websites by several layers that work together:

- **CORS.** The API never grants a cross-origin preflight, so another website cannot read answers or send credentialed requests through a visitor's browser (`apps/api/src/security.hooks.ts`).
- **Origin and CSRF header.** Unsafe requests need `X-Portal-CSRF: 1`, and with a cookie an `Origin` from `PORTAL_ORIGINS`.
- **SameSite=Strict `__Host-` cookies.** The browser does not send them on cross-site requests, and they cannot be set from a sub-domain.
- **CSP.** Only our own scripts, and Cloudflare's Turnstile script, may run on the page.
- **Turnstile.** A robot check before a login code is sent.

**CORS does not stop non-browser calls.** A script, `curl` or a copy of the app can send any `Origin` it likes. What stops those is the login itself (code by WhatsApp, limits, locks, spray breaker), per-store row-level security, and rate limits. [App attestation](#app-attestation-app-sign-in-from-app-110) (from app 1.1.0, off until switched on) proves the genuine app on a genuine phone for the code request only. What is still missing is that proof on every request, and proof that a copied session token cannot be used from another device. That is the work in [App attestation and device-bound login](roadmap/next-app-release.md#2-app-attestation) (planned, not live).

### No inbound webhook from Meta (by design)

myGroNext has no inbound webhook from Meta. The owner decided not to expose any public endpoint for WhatsApp replies, so nothing on the internet can post "STOP" or "START" to us. The optional STOP/START route that once existed was removed (PR #42); the API has no WhatsApp route at all, and refuses to start if `WA_WEBHOOK_APP_SECRET` or `WA_WEBHOOK_VERIFY_TOKEN` is set.

How a store stops WhatsApp alerts instead: the store raises an issue (Report a problem, or tells its GroNext contact). Staff then stop or restart alerts for that mobile number with the sync-worker admin command `whatsapp-alerts stop|start <mobile>`. See [WhatsApp](operations/whatsapp.md).

### Login codes

- Six digits (`OTP_LENGTH`), valid 5 minutes, 3 tries per code, 5 verifies per login flow.
- The worker makes the code and sends it on WhatsApp (template `gn_login_code`). The database stores only an HMAC-SHA256 of it, keyed by a secret in `otp.secret`. The plain code lives in the worker's memory and the Meta call, and is never logged. The code is not in Redis.
- A request for a number gets the same answer whether or not the number is registered, so the form cannot be used to find out who is a store.
- Limits (all in `auth.request_otp` / `auth.verify_otp`, migrations 041, 068 and 104, mirrored in `packages/shared/src/auth.ts`):

| Limit                     | Value                                                                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New device, one number    | 1 per 60 s, 3 per 15 min, 10 per 24 h; the store reviewer / demo number while its switch is on: 20 per 24 h, no per-minute limit (Ruling 561)                    |
| Trusted device            | its own quota: 10 per 24 h                                                                                                                                       |
| One IP (new devices)      | 60 per hour, 300 per 24 h; no cap on how many different numbers (owner 12-12-2026; was 10, 30 and 10 numbers a day)                                              |
| One network (new devices) | 200 per hour, 1000 per 24 h (owner 12-12-2026; was 30 and 100)                                                                                                   |
| Wrong guesses, one IP     | more than 20 new-device wrong guesses in an hour (any numbers) refuse that IP's new-device code requests and code checks (`rate_limited`) until it is back to 20 |
| Global                    | `OTP_GLOBAL_DAILY_CAP` real codes per 24 h (default 2000); alerts at 70 % and 90 %; at the cap, new-device login pauses for everyone, trusted devices carry on   |

- **Why the IP limits are loose** (owner 12-12-2026, [decision](decisions.md#login-limits-owner-12-12-2026)): mobile carriers in India share one public IP across many people (CGNAT) and offices share Wi-Fi, so tight per-IP limits blocked real stores while an attacker simply changes IP. The real protection is the per-number limits, the number lock, delivery on WhatsApp only, Turnstile (or app attestation) and the global cap. What does signal abuse from one IP is wrong guesses, so those are counted per IP: each code keeps the IP it was asked from (`otp.challenge.ip_key`), each wrong guess copies it into `otp.fail_log.ip_key`, and a code asked from a refused IP waits too (no try spent). Trusted devices are never refused by it.
- **Number lock**: 3 codes used up by wrong tries, or 9 wrong guesses on the new-device lane, locks the number. First lock 15 minutes, a second within 24 hours 1 hour, a third or later 4 hours. Staff clear it with Sales Connect "Unlock myGroNext login" or `number:unlock`. Trusted and new-device lanes are separate, so a stranger cannot lock a signed-in store out.
- **Spray breaker**: more than 10 numbers with wrong guesses from at least 3 networks in 10 minutes pauses each network seen for 15 minutes (`otp.network_pause`). 50 numbers from 10 networks pauses new-device login for everyone for 15 minutes. An admin can resume (`otp:resume`).
- All request and verify checks run under one global lock inside one read-committed transaction, so counts are exact under concurrency.
- **Login alerts**: a new device sends a notice to the person (WhatsApp and e-mail). The store's Owners get the
  e-mail only, which names the person; the WhatsApp alert says "Your account" and names nobody, so it goes to the
  person alone (owner 09-12-2026).
  The "New login" notice on the other devices is shown once for about 8 seconds, then marked seen (Ruling 555); the device stays in You > Devices.

### Sessions, cookies and devices

- The session id is 32 random bytes. Only its SHA-256 is stored (Redis `sess:<hash>`). Rotated on login and on switching store.
- Web cookies: `__Host-sid` (session), `__Host-login` (login flow, 10 minutes) and `__Host-tdid` (trusted device, 90 days), all `Secure; HttpOnly; SameSite=Strict; Path=/` with no `Domain`. The app keeps the same values in secure storage and sends them as headers; a bearer token and a cookie are never accepted together.
- Lifetimes: computer idle 2 h, absolute 12 h; phone idle 7 days, absolute 30 days. Rotation never extends the absolute limit.
- **Bindings**: a session is tied to its transport (cookie or bearer), its browser family (app for bearer) and, when the edge supplies one, its country. A break destroys the session and raises a `session_binding_killed` alert.
- **Revocation**: every request checks the person's version, status and membership (`PersonVersionCache`, 15 s cache, evicted at once by Postgres `NOTIFY person_changed`). A blocked person or membership loses access immediately; a blocked store within 15 seconds.
- **Device list**: each person keeps at most 3 trusted devices (the store reviewer / demo number 20, Ruling 562; a new device beyond the limit signs out the least recently used one), can see them with city and last use, and can log one out or all. A device unused for 90 days is deleted.
- **Signed-in requests are never limited per IP** (owner 12-12-2026): nginx keys its general and download limits on the session credential when a request carries one (a prefix of the bearer token or `__Host-sid`, never logged), and on the address only for requests without one, under one loose per-address flood guard (300 a second). See [nginx limits](deploy/nginx-ip-limits.md). The API has no per-IP limit on signed-in routes; its per-IP limits are on sign-in, account deletion and the public routes only.
- **Per-session rate limit**: 120 requests a minute (separate buckets for photos, usage events, look-ahead and search). The budgets (and the screenshot-report cap) are kept per person on a device, not per session id, so switching store (a new id) does not start them again (deep review L1, 09-12-2026). PDF downloads: 60 per person an hour, 300 per store a day, with an alert on the first refusal.
- **Roles**: deny by default. Every non-public route must declare a permission (`apps/api/src/scope/permission.decorator.ts`); the role comes from the database, not the session.

### Switching store: the session id is replaced, not ended

Ruling 543 (09-12-2026, amended the same day after the deep review: findings H1 and M2). `POST /v1/me/firm` replaces the session id in one atomic step (the old id stops working at once; nothing can be read with it, under either store). Because the old id dies before the answer reaches the client, three things used to sign people out by their own switch. The contract now:

- **A replaced id is told apart from an ended one.** For 30 seconds after a switch (120 until the amendment), a request that still carries the old id is answered `401` with code **`session_rotated`** ("Session replaced"), and the session cookie is **not** cleared with it. Every other 401 stays `unauthenticated` and clears the cookie (a bare 401 from any route is `unauthenticated` too, never `unauthorized`: deep review L3). Redis keeps `rotated:<sha256(old id)>` = `<sha256(new id)>|<store id>|r` for those 30 seconds: hashes and the store id only, never an id. The last field is `r` while the one replay below is open and `x` once it is spent (or was never offered). The answer is given only while the successor session is alive: after a log out, a block or an expiry the old id is plainly `unauthenticated` again. There is **no grace period**: the old id never reads or writes anything.
- **The switch can be asked again, once, and only while its answer is unused.** If the answer to a switch is lost (mobile network, the app was asleep), the client holds only the dead id. `POST /v1/me/firm` with that id is answered again (a new id as a bearer, or the cookie on the web) only when **all** of these hold:
  - it is within the 30 seconds;
  - it asks for the **same store that switch was for** (kept in the tombstone). The end of a later chain of switches does not count: after A → B → A, the first id cannot replay into A;
  - the session the switch made has **not been used yet**. A new session is marked `unclaimed` and the first request that presents it clears the mark. Once the phone has the answer and uses it, the old id can no longer replay;
  - the replay has **not been used before**. It is spent in the same atomic Redis step that replaces the successor (a compare-and-swap Lua script, `replaySession`), so two replays at once give one id. The session a replay makes cannot itself be replayed.

  Any other store, a bad body, a spent replay or a used successor answers `session_rotated` and changes nothing. A wrong store does **not** spend the replay, so the app can try its stores one by one. All the usual checks (transport and browser binding, country, rate limit, person status, membership of the store) run on the session the switch made, and a failure **ends that session** (deep review M2: a theft signal on the old id ends the live session it was judged against, not the old key, which is already gone). Each answered replay writes its own `firm.switch` audit row with `replay: true`.

  What is left: in the 30 seconds after a switch whose answer really was lost, someone else holding a copy of the old id could replay it before the phone does. The phone would then be signed out (as any client was before Ruling 543), and the copy would hold a live session it already had a moment earlier. A copy of the old id can no longer push out a phone that received its answer (deep review H1, which was possible for 120 seconds, again and again, before the amendment).

- **Two switches racing on one id:** one wins; the other gets `401 session_rotated` (before: a 500), and writes no audit row. The `firm.switch` audit row is written after the rotation. If it cannot be written the answer is a 500 and no id is handed out; a replay returns one once the row is written, so there is never a switched session without its audit row.
- **Clients.** The app (from the build that carries Ruling 543) never signs out on `session_rotated`; it holds back its other calls while a switch is in progress, drops calls that were made for the old store, and asks a lost switch again (`apps/mobile/src/api/client.ts`, `auth/login-api.ts`). The web ignores `session_rotated` (the browser already holds the new cookie). An older app treats `session_rotated` as any 401, exactly as before the change.
- **Push registration and log out.** A `PUT /v1/push/subscription` that was on its way when the person logged out (this device, or everywhere) is undone: the row is removed again and the answer is 401, so a device with no live session gets no pushes (Ruling 312).

### Use outside India

A sign-in from outside India is refused (`region_blocked`, when the edge gives a country). A session started in India on a trusted device keeps working abroad (Ruling 514): each use writes an audit event (ids and country code only) and sends the person at most one notice a day. Routes marked India-only, such as silencing a device warning, stay closed abroad. Any other session seen abroad is destroyed.

**On the R440 this gate does not see a country.** nginx sets `x-client-country` to the constant `IN` because the host has no geo source. So the country check never fails there. Do not rely on it until a real country header exists.

### App-only controls

- **Minimum app version**: `MIN_APP_VERSION`. An older `X-App-Version`, or a bearer token with no version header, gets HTTP 426 `app_upgrade_required` before any route. The web is unaffected. `0.0.0` turns it off.
- **Screenshot block**: on protected screens (Home, Shop, Outstanding, Documents, Account, Notifications and the sign-in) the app blocks screenshots and screen recording and blurs the app switcher (`apps/mobile/src/security/protect.ts`). Android uses `FLAG_SECURE`. On iPhone it is best effort. A screenshot the system still reports is sent as an audit event with the screen name only (at most 20 an hour a session); the person sees nothing. The sign-in is blocked only (no session yet, so no audit event); Notifications are reported under the name `home`. "Report a problem" and the upgrade screen are not protected.
- **Offline copies: 48 hours and a foreground check** (block-gaps ruling, 08-12-2026): the saved copies open without a connection only while the last successful signed-in contact with the server is under 48 hours old (the contact time is kept with the encrypted copies, a time only, renewed by a server answer and never by a local write). Past it the app shows "myGroNext can’t be reached right now. Check your internet, or try again in a minute." (Ruling 548; was "Connect to the internet to continue") and no data. Back in the foreground after 5 minutes or more, the app re-reads `/v1/me`; a blocked person gets 401 and the phone is wiped like any 401. PDFs are never kept offline. The web keeps its cache in memory only (no offline gap).
- **Whole-store block** (`firm.block`, see the provisioning contract): switches `core.firm.active` off at once (everyone of the store gets 401, data purged), audited as `provisioning.firm_block`, Owners told. Unblock is held 24 hours and only for a store provisioning itself switched off.
- **Log out offline**: Log out always signs the phone out at once. The token, the encrypted offline copies and their key are wiped even when the server cannot be reached. If the server revoke fails (no signal, 5xx), the old session token is kept in the secure store only to send that revoke later (on the next app start or sign-in screen). The server session also expires by itself.
- **App attestation** (from app 1.1.0): see [App attestation](#app-attestation-app-sign-in-from-app-110). The iPhone's key lives in the Secure Enclave; only its identifier is kept in the app's secure store.
- **Signed OTA updates**: updates are signed offline with GroNext's own key and checked against the certificate built into the app. The server never signs (`docs/deploy/app-release.md`).

### Brand logins

A brand's person (owner 08-12-2026) signs in in the app only (the website refuses with `brand_app_only` after a right
code, so the answer tells nothing about a number before then). Their session has no store: it carries the allowed
brand codes, a placeholder store id and the least role (`viewer`). The API is an **allow-list** for it: only the
handlers marked `@BrandView()` answer, every other route is 403 (pinned by a test that walks the router). Each allowed
read filters to the brands on the server, with an empty row-level-security key, so no store's data, store-only offer
line, GST rate or price-view row can reach it. A person never changes kind and a brand person can never join a store
(database triggers). A blocked person, a past last day or a changed brand list ends the sessions at the next request.

### Reviewer and demo logins

The app store reviewer has one fixed number and a fixed code stored as a scrypt hash (`REVIEW_LOGIN_PHONE`, `REVIEW_LOGIN_CODE_HASH`). It works only while a Sales Connect switch is on, its end date has not passed, the stored feed is under 30 minutes old, and the number belongs to demo stores only (`auth.review_login_open`). The session is re-checked on every request and ends when the switch goes off. The demo store sees no prices and its orders, order issues, "report a problem" messages and account-deletion requests are never sent to Sales Connect (they stay pending in the portal), unless `DEMO_SHOW_PRICES` is on for prices. The API refuses to start if any environment key looks like a back door (`BYPASS`, `FIXED_OTP`, `TEST_OTP`, `OTP_OVERRIDE`).

### Signed feeds and pushes

Every channel with Sales Connect uses HMAC-SHA256 over `keyId, timestamp, event id, body`, a ±300 second window and constant-time comparison. Each channel has its own keys; the worker refuses a key reused across channels or the shipped development key. Feed documents are strict (unknown fields refuse the whole run), are scanned for stock-like keys, and are applied all or nothing. The provisioning receiver also checks the source IP.

### Admin kill switches

The admin command line (`infra/README.md`) can pause code sending (`otp:pause`), end every session (`sessions:logout-everyone`), block a person (`person:block`), deactivate a store, unlock a number, and clear every partner's cache. Each writes an `admin.*` audit event. The drill for them is still to be run (see the README).

### Deep review 09-12-2026 (Ruling 550)

- **Sign-out reasons.** When the session guard ends a session because the person's role in the store changed, it answers 401 `role_changed`; when the person, their membership or the store was blocked or switched off, 401 `store_blocked`. Every other ended session is still plain `unauthenticated` (an erased person, an unknown session, a brand login). The web and the app sign out on all three; the web shows the reason on the number screen (`signedOutText` in `packages/shared`). The codes say nothing the person could not already find out by signing in again.
- **Store changed on submit.** `POST /v1/orders` takes the store id the cart was reviewed for (`firmId`, optional for older apps); a different session store answers 409 `store_changed`, audited, and nothing is sent.
- **Document reads are budgeted.** `GET /v1/documents/:id` spends the PDF budget (60 per person per hour, 300 per store per day) and writes `document.view`, as the PDF route writes `document.pdf`.
- **Search suggest.** `?suggest=1` spends the full search budget too, not only the suggest budget.
- **Public routes.** Login slides, the contact number and the app update manifest (not its assets: immutable files by hash) allow 300 requests a minute per client address (the trusted proxy header only from the trusted proxy).
- **Robot check first.** The WhatsApp warm-up message is sent only after the robot check passed, so a failed check sends nothing at all (a code may now arrive a moment later on a cold WhatsApp line).
- **Narrower grants (migration 102).** `portal_api` may UPDATE only the columns it writes (cart `version`, `updated_at`; cart line `units`; saved line `units`, `item_name`, `brand`, `saved_at`; recent view `viewed_at`; search history `searched_at`) and nothing on `wish_item`. `portal_api` and `portal_auth` may INSERT only the columns the code writes into `audit.event` and `audit.alert` (never `at` or `id`).
- **What is left (by design).** The database cannot know which session wrote an audit or analytics row: the API still chooses the store and person, so an API flaw could write a row for another member of a store. Usage events (`analytics.event`) are not bound either: they are written in batches across stores, and a database check that refused one row would lose the whole batch.
- **Pop-up "seen" kinds** must be `intro`, today's or yesterday's `e<date>`, or a milestone `m<n>` already reached; anything else is refused.
- **Issue cap.** The store's cap on open reports does not apply to the Owner, nor to a privacy report, so other members cannot block them.
- **Letter links** in schemes must be `https://` on `gronext.in` (or a sub-domain) or a site path; `//host` is refused.
- **Headers.** nginx sends `Permissions-Policy: microphone=(self), camera=(), geolocation=(), payment=(), usb=()`.
- **Migrations are checksummed**: an applied migration file that was edited stops the deploy's migrate step.
- **Left for the owner (L8):** a Viewer can still raise order help (issues) on an order. Not changed.

## Secrets

Secrets are never in git, images or logs. They live in files outside the repository, readable only by the deploy user.

| Class                                           | Examples (by name)                                                                                                                         | Where it lives                                                                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database passwords (one per role)               | `PORTAL_API_PASSWORD`, `PORTAL_AUTH_PASSWORD`, `PORTAL_SYNC_PASSWORD`, `PORTAL_OWNER_PASSWORD`, `POSTGRES_PASSWORD`                        | Environment file on the host (`r440.env`, mode 0600). Postgres stores SCRAM verifiers.                                                                                                                  |
| Redis passwords                                 | `REDIS_API_PASSWORD`, `REDIS_CORE_PASSWORD`                                                                                                | Environment file                                                                                                                                                                                        |
| Signing keys for Sales Connect channels         | `PROVISIONING_KEYS`, `CATALOGUE_KEYS`, `ORDER_KEYS`, `ISSUE_PUSH_KEYS`, `DELIVERY_FEED_KEYS`, `LETTER_READS_KEYS`, `ACCOUNT_DELETION_KEYS` | Worker environment; the same values in Sales Connect's site config. Generated by `gen-keys.sh`, never printed.                                                                                          |
| SAP read login                                  | `SAP_SQL_USER`, `SAP_SQL_PASSWORD`                                                                                                         | Worker environment only. SELECT-only login.                                                                                                                                                             |
| PDF bucket key                                  | `PDF_S3_ACCESS_KEY_ID`, `PDF_S3_SECRET_ACCESS_KEY`                                                                                         | Worker environment only. Read-only IAM user.                                                                                                                                                            |
| WhatsApp and e-mail                             | `WA_ACCESS_TOKEN`, `NOTIFY_WA_ACCESS_TOKEN`, `SMTP_URL`                                                                                    | Worker environment                                                                                                                                                                                      |
| Push credentials                                | FCM service account file, APNs `.p8` key, VAPID private key                                                                                | Files in a directory mounted read-only into the worker, mode 0600; VAPID in the worker environment                                                                                                      |
| Turnstile                                       | `TURNSTILE_SECRET` (API), site key (public, built into the web)                                                                            | API environment                                                                                                                                                                                         |
| Review login                                    | `REVIEW_LOGIN_CODE_HASH` (scrypt hash only)                                                                                                | API environment                                                                                                                                                                                         |
| TLS private keys                                | Postgres server key, provisioning key copy for the worker, ACME account key                                                                | Files on the host, owned by the service user, mode 0400 or 0600; the private CA key is kept apart in a root-only folder. After each certificate renewal the worker's copy of the key must be refreshed. |
| Login code HMAC key                             | `otp.secret`                                                                                                                               | Inside Postgres, not reachable by the API roles except through functions                                                                                                                                |
| OTA signing key, Android upload key, Apple keys | (private keys)                                                                                                                             | Offline machines of the owner, never on a server; certificates are public                                                                                                                               |
| Backup encryption identity                      | age identity                                                                                                                               | Not on the database host. Only the public key is on the server.                                                                                                                                         |

Production start-up checks (`check-config`) refuse shipped example passwords, short passwords, development keys, Turnstile test secrets and plain-text database URLs. Rotation: the key lists accept two keys, so add the new one, switch the sender, then remove the old.

## Data kept, and for how long

Retention is enforced by the worker's daily jobs and by database functions. All times IST. See the [worker schedule](architecture.md#worker-schedule).

| Data                                                                                                    | Kept                                                                                                                      | Where it is enforced                    |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Login codes, request log, wrong-guess log, burnt codes, lock history                                    | 24 hours (a code itself is valid 5 minutes)                                                                               | `auth.purge_login_records`, daily 03:00 |
| Trusted devices                                                                                         | Deleted after 90 days unused                                                                                              | same                                    |
| App Attest keys of iPhone installs (`auth.app_attest_key`: public key and counter, no person or number) | Deleted after 180 days unused                                                                                             | the API, when it stores a new key       |
| Sent login alerts and account notices (outbox)                                                          | 30 days after sending                                                                                                     | same                                    |
| Owner-loss log                                                                                          | 30 days                                                                                                                   | same job                                |
| Web and app sessions (Redis)                                                                            | Idle 2 h / 7 d, absolute 12 h / 30 d                                                                                      | Redis expiry plus checks in code        |
| In-app notices                                                                                          | 90 days; finished alert messages 30 days; push subscriptions unused 90 days                                               | `purge_notifications`, 03:30            |
| Resolved partner reports                                                                                | `ISSUE_RETENTION_DAYS` (default 730, minimum 30) after resolved; open ones are kept                                       | `purge_resolved_issues`, 03:15          |
| Order requests (with lines and notices)                                                                 | 3 years after sent                                                                                                        | `purge_old_orders`, 03:20               |
| Photos of refused order issues                                                                          | 30 days after the issue was made (photos of sent issues go with the acknowledgement; the issue text stays with its order) | `purge_refused_issue_photos`, 03:22     |
| Usage events                                                                                            | `USAGE_RETENTION_MONTHS` (default 24, 1 to 120)                                                                           | `purge_usage_events`, 03:25             |
| Store account data (documents, PDFs, open items, ledger lines, deliveries)                              | While the store is active; deleted when a store is deactivated (`firm:deactivate`) and refilled from SAP on reactivation  | `apps/sync-worker/src/cli/admin.ts`     |
| Audit events and alerts (`audit.*`), provisioning event log                                             | **No purge job exists in the code.** They grow until someone prunes them.                                                 | not enforced (gap)                      |
| Database backups                                                                                        | Nightly, encrypted, 30 days by default on the host and the NAS (`KEEP_DAYS`)                                              | backup scripts                          |
| Container logs                                                                                          | 5 files of 10 MB per container                                                                                            | compose logging options                 |

Contradictions to resolve with the owner and the lawyer: the privacy notice (`docs/legal/privacy-notice.en.md`) says security logs one year, the audit log three years, and backups up to 12 months. The code never purges the audit log (longer than the notice promises), and the backup script keeps 30 days (shorter than the notice says). One side must change. See the DPDP checklist (`docs/legal/dpdp-compliance-checklist.md`).

## Deletion

A person can ask to delete their login from the app (You, Delete my account) or on the public page `/delete-account`. Flow (`docs/account-deletion-contract.md`):

1. The person confirms with a fresh code sent to their own mobile (a trusted device is not enough). One open request per person.
2. The worker sends it to Sales Connect. The **Sales Manager** reviews and the **Credit Head** approves or rejects, with a reason.
3. On approval the worker erases the person in one transaction: devices, push tokens, alert settings, cart, wishlist, recent searches, notices and read marks, letter and announcement marks, usage events, held changes, blocks, every membership, and the sign-in history of the number (`auth.erase_login_data`). Every session ends.
4. Kept: a tombstone row (Partner User name, erase time, a placeholder number that can never match a login) and the store's business records. Orders the person placed show "Former user". The WhatsApp opt-out list keeps the number as an opt-out only. An erased person can never be re-created; a new login needs a new Partner User.

Business records (orders, invoices, payments) are kept because they belong to the store and the law requires them.

## What is logged (and what never is)

- Logs are JSON (pino) with a request id. Lines of a signed-in request also carry `dev`: the first 8 hex characters of the SHA-256 of the trusted device id, so the requests of one phone or browser can be followed through an incident. It is not a secret and is never a session id or a token. The logger masks mobile numbers to the last four digits, e-mail to its tail, and redacts any key that looks like a secret: `otp`, `code` (except status codes), `token`, `secret`, `password`, `cookie`, `authorization`, `signature`, `hmac`, `sid`, PINs and keys (`apps/api/src/logger.ts`, copied into the worker; a test keeps the two identical). Database error details that could quote a row value are redacted.
- **Login codes are never logged**, by the API or the worker. Locally they are read from the dev inbox only.
- Feed and push failures log the reason and ids, never keys, signatures or bodies. Alerts carry codes and ids, not values.
- The `audit.event` table holds who did what and when by id (login, document download, admin command, provisioning, abroad use, screenshot report), never names, numbers or document amounts. Admin commands log the last four digits of a number. A staff look at a person's activity (Sales Connect Partner User > Activity, [contract](partner-activity-contract.md)) writes one `partner_activity.lookup` event with the person's Partner User name and the Sales Connect user; the answer carries the mobile as the last four digits only and no token, hash, code or amount. The channel has its own key (`PARTNER_ACTIVITY_KEYS`), the provisioning receiver's source-IP and TLS rules, and a limit of 20 lookups a minute per staff user. The staff read of a notification's results (Sales Connect myGroNext Notification > See results, [contract](broadcast-stats-contract.md), Ruling 535) uses the same key and receiver rules, names people (name, store, role) for staff, never a number, token or device id, and writes one `broadcast_stats.lookup` event (the broadcast id and the Sales Connect user) per opening lookup; 120 lookups a minute in all.
- Postgres logs no statements and no parameters in production (`log_statement=none`, parameter length 0), and `log_error_verbosity=terse` keeps the DETAIL, CONTEXT and QUERY lines (which can quote values) out of error entries.

## Supply chain

CI (`.github/workflows/ci.yml`) runs on every pull request:

- **Secret scan**: gitleaks over the full history (`.gitleaks.toml`), image pinned by digest.
- **Code scan**: `semgrep scan --error` with the TypeScript, Node.js and secrets rule sets, image pinned by digest.
- **Dependency audit**: `pnpm audit --prod --audit-level=high`. One advisory (picomatch, used only by Expo build tooling, not shipped) is ignored with a review date of 31-01-2027.
- **Tests and gates**: lint, typecheck, unit and integration tests, the route-coverage gate (every non-public route needs a leak test and a role test), the compose drift tests, a backup and restore round trip, and the docs checks.
- Actions and base images are pinned by commit or digest; Dependabot proposes updates weekly. Lockfile installs are frozen, and pnpm refuses releases younger than 7 days (see `docs/developer/testing-and-ci.md`).
- The GitHub Free plan cannot enforce branch protection on a private repository, so "merge only on green" and review are a team rule, not a GitHub rule.

## Related

- [Architecture](architecture.md)
- [Overview](overview.md)
- [Account deletion contract](account-deletion-contract.md)
- [Provisioning contract](provisioning-contract.md)
- [Privacy notice](legal/privacy-notice.en.md)
- [DPDP checklist](legal/dpdp-compliance-checklist.md)
- [App release and OTA signing](deploy/app-release.md)
- [Logs and audit](operations/logs-and-audit.md)
- [Original security design (history)](specs/2026-11-16-partner-portal-security-design.md)
