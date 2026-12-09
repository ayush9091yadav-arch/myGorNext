# Login speed

Who this is for: the person who runs the server and the developers who ship the web and the app. Why the sign-in screen felt slow (owner, 7 December 2026), what was measured, what was fixed, and what only a change to the internet line can fix.

The numbers come from a production web build, served by a copy of nginx's rules (gzip 6, one-year cache on `/assets/`), opened in headless Chromium with the CPU slowed 4 times and a cold cache. The "shared line" profile is 1 Mbit/s down, 80 ms round trip: the 4 Mbit/s leased line with a few stores using it at once. Cloudflare's own script (about 28 KB) is fetched for real in every run.

## What the person waits for, in order

1. The page: `index.html`, then the script and style files it names. Nothing is drawn before the main script and the style sheet have arrived.
2. `GET /v1/me`: one round trip that answers 401 for a signed-out visitor (about 3 ms on the server). The screen stays blank until it answers.
3. The picture (17 KB) and the three Inter font files (72 KB).
4. In the background: Cloudflare's script and the invisible check, so a token is ready when **Get code** is tapped (warm-up, [security.md](../security.md#robot-check)).
5. Tap **Get code**: `POST /v1/auth/otp/request` (server time p50 0.69 s, p95 0.89 s, 29 requests from 5 to 7 December), then the WhatsApp message.
6. Type the code: `POST /v1/auth/otp/verify` (p50 41 ms, p95 81 ms) and `POST /v1/auth/complete` (p50 30 ms, p95 60 ms).

## Findings, largest first

| #   | Cause                                                                                                                                                                                                                                                                                                                                       | Measured                                                                                                  | Fixed here                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1   | The sign-in page downloaded the **whole signed-in app** (catalogue, orders, documents, the 310 KB style sheet) and the three public pages before drawing anything: 622 KB on the wire per cold visit, 20 requests.                                                                                                                          | At 1 Mbit/s the screen needed 5.3 s; the bytes alone take 5 s.                                            | Yes. The signed-in shell and the public pages load only when needed. The sign-in screen is now 279 KB and 19 requests. |
| 2   | One 4 Mbit/s leased line for every visitor and every app update. An app update is 4.3 to 4.7 MB per phone; most files took 8 to 18 s to send in the logs (5 to 7 December). While an update rolls out, the sign-in screens of other stores crawl.                                                                                           | Traefik log, `/v1/public/app-updates/assets/*`, 17 downloads of 4.3 to 4.7 MB; 14 of them took 7 to 18 s. | No. Needs a decision: a CDN or a bigger line (see below).                                                              |
| 3   | `POST /v1/auth/otp/request` takes 0.69 s on the server, against 41 ms for the next step. It includes Cloudflare's server-side check of the token and the database call. From the R440 a Cloudflare test check answers in about 50 ms, so most of the rest is Cloudflare validating a real token plus the database; the split is not logged. | p50 690 ms, p95 887 ms (429 answers: p50 657 ms).                                                         | No, by design (the check is the security). Logging the two parts would show which.                                     |
| 4   | The code reaches the phone through WhatsApp. The time from tap to message is not recorded anywhere on our side (`otp.challenge` has `created_at` but no sent time).                                                                                                                                                                         | Not measurable today. 25 codes created 6 to 7 December, 18 sent, 9 never requested a send (`none`).       | No. Proposal: store `sent_at` on `otp.challenge`.                                                                      |
| 5   | The screen waits for `/v1/me` before drawing.                                                                                                                                                                                                                                                                                               | One round trip (about 0.1 to 0.3 s on a phone).                                                           | No (see "Not done").                                                                                                   |
| 6   | Only gzip is used, not brotli. nginx in the web image has no brotli module.                                                                                                                                                                                                                                                                 | Brotli would be about 15 % smaller on the 279 KB.                                                         | No. Infra.                                                                                                             |
| 7   | One 15 s stall of a 700-byte file was seen once from this PC on the live site (the same file answered in 45 ms in the next 40 requests).                                                                                                                                                                                                    | Not repeatable; likely a lost packet on the line.                                                         | No.                                                                                                                    |

## Before and after (this PC, production build, cold cache, 5 runs, median)

Time until the mobile-number box is visible:

| Network profile               | Before | After |
| ----------------------------- | ------ | ----- |
| Fast 4G (9 Mbit/s, 60 ms)     | 1.6 s  | 1.3 s |
| Slow 4G (1.6 Mbit/s, 150 ms)  | 3.9 s  | 2.1 s |
| Shared line (1 Mbit/s, 80 ms) | 5.3 s  | 2.3 s |

Bytes on the wire for the sign-in screen, Cloudflare's script included: 622 KB to 279 KB. On the 4 Mbit/s line fifty stores opening the page at the same moment need about 62 s of line before, about 28 s after.

## What changed in the code

- `apps/web/src/App.tsx`: the signed-in shell and the privacy, terms and delete-account pages are loaded with `React.lazy`. The path tests moved to `paths.ts` next to each page (and are still exported from the page files) so the sign-in bundle does not load the pages to ask "is this your path?". The sign-in screen's script went from 688 KB (298 KB gzip) to 47 KB (16 KB) plus the shared React and library chunks.
- The page no longer preloads three public pages' scripts and the 190 KB shared chunk it did not use.
- The human check (Cloudflare Turnstile) was redrawn: see [login-values.md](../design/login-values.md#security-check-turnstile). The status line used to sit on top of the widget and the legal text; it is now in the flow and keeps its height.
- The app: the "Checking security…" row under **Get code** keeps its height so nothing jumps; the check sheet has no side padding so the 300-point widget fits a 320-point phone. JavaScript only: it ships as an over-the-air update. The app's token page is part of the web build, so the web deploy also gives installed apps the light theme and the sizing of the widget; no app update is needed for that.

## The app at start

From the code (`apps/mobile/app.config.ts`): updates are checked `ON_LOAD` with `fallbackToCacheTimeout: 0`, so the app starts at once from the stored bundle and downloads an update in the background; the check never holds the login screen. Attestation is off. The manifest answers in 6 ms (p50) on the server. The cost to the line is the 4.5 MB download per phone after a release. Fonts load with the bundle (`useFonts`, the splash screen stays until they are ready).

The check inside the app is a hidden web view of `/turnstile.html` (two files of about 2 KB, then Cloudflare's script). It starts when the number step appears (warm-up), so **Get code** usually finds a token ready. If Cloudflare needs the person, the web view becomes a sheet with a title, **Cancel** and the widget.

## Not done, and why

- Skipping `GET /v1/me` for a visitor with no session: the session cookie is HttpOnly, so the page cannot tell. A hint in the browser would show a flash of the sign-in screen once to people already signed in. The gain is one round trip, so it was left.
- Brotli, a CDN for `/assets/` and for app updates, a bigger line: infrastructure, below.

## Second pass (9 December 2026)

The owner: signing in to the app "takes lot of time". Measured read-only on the R440 (Traefik access log 5 to 9 December, 41 code requests; `otp.challenge`; timed connections from the R440 to Cloudflare and Meta) and in headless Chromium on this PC (CPU 4x slower, Android user agent, the live `/turnstile.html`).

Why the API log showed no `/v1/auth/*` lines: nothing is redacted. Both API containers had restarted about 2 hours earlier (docker logs start again on a restart), and the last code request before the measurement was before that. Traefik's access log keeps them (`RequestPath`, `Duration`).

| Step                                                            | Before (measured)                                                                                                     | After                                                                                                 | How                                                                                    |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| App open to the number screen                                   | No change needed: fonts and one secure-store read; the splash comes down when ready (cap `SPLASH_MAX_MS` 4 s)         | Same                                                                                                  | Code reading; Traefik shows the first call 0.1 s after the manifest                    |
| Security check ready (hidden, from the number screen appearing) | 2.4 to 13 s, median 3.8 s; 1 of 12 runs gave up at 35 s                                                               | Same per check; a failed background check is tried once more after 3 s                                | Headless Chromium, 3 network profiles, 4 runs each                                     |
| `POST /v1/auth/otp/request` (server)                            | p50 0.70 s, max 1.16 s (41 requests); a new TLS connection to Cloudflare per request: 0.26 to 0.74 s                  | Connection kept open: 0.02 to 0.10 s for the same part                                                | Traefik `Duration`; Python timing from the R440 (cold vs reused after 5 to 120 s idle) |
| Code created to handed to WhatsApp                              | 1.25 / 1.72 / 2.02 s (all 3 codes since `sent_at` exists)                                                             | Connection to Meta opened while Cloudflare checks: a cold connect measured 0.26 to 1.66 s (one 6.9 s) | `otp.challenge.sent_at - created_at`; timed connections from the R440                  |
| WhatsApp to the phone                                           | Not measurable on our side                                                                                            | Outside our control                                                                                   |                                                                                        |
| Code typed to verified                                          | p50 41 ms, max 85 ms                                                                                                  | Same                                                                                                  | Traefik                                                                                |
| Store choice / privacy (`/v1/auth/complete`)                    | p50 28 ms                                                                                                             | Same                                                                                                  | Traefik                                                                                |
| "You are signed in" to `/v1/me`                                 | 1.55 to 1.8 s in every sign-in (a fixed 1.5 s tick, then `/me`)                                                       | 0.7 s; `/me` is asked at once, during the tick                                                        | Traefik: `complete` or `verify` answer to `/me` start, 10 sign-ins                     |
| Home's first screen                                             | 17 reads in parallel 0.1 s after `/me`, answers in 0.12 to 0.19 s, photos 0.4 to 0.6 s after                          | Same (already parallel, no waterfall)                                                                 | Traefik                                                                                |
| Website: signed-in script after sign-in                         | Downloaded only after `/me` (the shell: 306 KB gzip script and 54 KB gzip style sheet, about 3 s on a 1 Mbit/s share) | Downloaded while the person waits for the WhatsApp code                                               | Build output                                                                           |

What changed:

- **The tick.** `SIGNED_IN_HOLD_MS` (0.7 s, was 1.5 s) in the app and on the web; `/me` for the new session is asked when the tick appears (`createEarlyRead`, `packages/shared/src/early-read.ts`) and the reload after it uses that answer. Same call and credential; a sign-out or a store switch drops it, and an answer older than 15 s is not used.
- **The app's token writes.** The session and device tokens go to the secure store together, not one after the other.
- **The website's signed-in script** starts downloading when the code step appears (`apps/web/src/account/load-shell.ts`).
- **The security check warm-up** tries a failed background check once more ([security](../security.md#robot-check)).
- **The API's connection to Cloudflare** stays open (`apps/api/src/net/keep-alive-fetch.ts`), and **the worker opens its connection to WhatsApp** when a code request arrives (`otp_warm`). The worker's `otp sent` line now has `providerMs`.

Not changed: code expiry, tries, rate limits, locks and the Turnstile check itself. The WhatsApp send was already immediate (`LISTEN otp_send` on a direct, not pgbouncer, connection; the 2 s poll is only a fallback).

Outside our control: Cloudflare's own check on the phone (seconds on a slow phone or line), WhatsApp's delivery to the phone, and the person switching to WhatsApp and back. Recommendations (owner decides): WhatsApp's one-tap autofill for Android (a template button of type `ONE_TAP` plus the app's package and signing hash; needs a store build), and letting a passed App Attest / Play Integrity proof stand in for Turnstile (`ATTEST_MODE=enforce`, Ruling 533) once the observe numbers are good, which removes the 2 to 13 s browser check on phones.

## Decisions for the owner

1. **A CDN in front of `/assets/` and the app update files** (Cloudflare's free plan is enough, or S3 with CloudFront). The web assets are immutable and public, so nothing private leaves the server. This takes the 4.5 MB updates and the script files off the 4 Mbit/s line. It is the largest remaining win for stores on slow phones while an update rolls out.
2. **The leased line.** 4 Mbit/s up is shared by every store and every app update. Ask GTPL for the price of 20 or 50 Mbit/s up; the traffic is download-heavy for the stores.
3. **Done in this change (owner delegated): trace a slow code.** The API logs `otp.request timing` with `turnstileMs` and `dbMs` per request, and `otp.challenge.sent_at` (migration 093) records when the code was handed to WhatsApp. See [logs and audit](logs-and-audit.md).

Nothing on the live server was changed for this report.
