# Per-IP request limits at nginx

nginx in front of the API refuses a flood or a brute-force run from one address early, before it
reaches the API. The API keeps its own, precise limits (per number, per session, per route); this is
the coarse net under them. The file is `infra/nginx/portal.conf.template`; tests are
`infra/test/nginx-limits.sh` (CI, job `infra`) and the 429 body tests in `apps/web/test/client.test.ts`
and `apps/mobile/test/client.test.ts`.

## The limits

| Zone / where                                                                              | Limit per IP                         | Why this number                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sign-in: `/v1/auth/otp/request`, `/otp/verify`, `/complete` (`mgn_login`)                 | 20 per minute, burst 20              | One sign-in is about 3 calls, so 20 + 20 is about 13 people signing in at once from one shared office or carrier address, then 6 more a minute. Far above a person; far below a script. Turnstile and the per-number limits do the precise work. |
| Public pages: `/v1/public/contact`, `login-slides`, `app-updates/manifest` (`mgn_public`) | 60 per minute, burst 30              | Loaded once per sign-in screen or app start. There is no WhatsApp webhook any more (removed in PR #42).                                                                                                                                          |
| App-update downloads: `/v1/public/app-updates/assets/<43-character hash>` (`mgn_public`)  | 60 per minute, burst 120             | Each is a streamed file, so not the general zone. An update is a handful of files, so the burst is larger than for the pages; the same per-address count is shared with the public pages.                                                        |
| Everything else under `/v1/`, **without a session** (`mgn_api`)                           | 50 per second, burst 200             | A busy office of 50 phones on one NAT address stays well under this. A script flooding the API does not.                                                                                                                                         |
| Everything else under `/v1/`, **with a session** (`mgn_api_sess`)                         | 20 per second, burst 100 per session | Per session, not per IP (owner 12-12-2026): one person on one device. A catalogue page of photos is well inside the burst; the API's per-person budgets (120 a minute and its buckets) are the precise limit.                                    |
| Document/letter PDFs and order-help posts, **without a session** (`mgn_files`)            | 2 per second, burst 10               | Heavy (a PDF render, a 5 MB body). A person opens one at a time; the API also has its own download limit.                                                                                                                                        |
| Document/letter PDFs and order-help posts, **with a session** (`mgn_files_sess`)          | 5 per second, burst 30 per session   | Per session (owner 12-12-2026). Heavy routes, but sized for one person; the API's download limit (60 per person an hour) still applies.                                                                                                          |
| Flood guard on the routes above, every request (`mgn_flood`)                              | 300 per second, burst 1000           | Per IP, a flood guard only: a made-up token gets its own session bucket, so this stops one address dodging the limits with random tokens. A whole office or carrier address never comes near it.                                                 |
| Requests in flight (`mgn_conn`)                                                           | 100 per IP                           | In flight, not per minute: requests last milliseconds, so this only trips on a flood of held-open connections.                                                                                                                                   |

A request **has a session** when it carries a well-formed credential: `Authorization: Bearer <43
characters>` (the app) or the `__Host-sid` cookie with a 43-character value (the web). The session key is
the first 22 characters of it (132 bits, `map`s at the top of the template): enough to tell sessions
apart, never a usable credential, kept only in nginx's shared memory and never in a log (no
`log_format` may carry the `Authorization` or `Cookie` header). A malformed token counts as no session,
so it is limited per IP. Sign-in and the public pages stay per IP (they carry no session).

Burst is `nodelay`: the burst is served at once, then the rate applies, so a page that fires many calls
at once is never slowed, only refused when an address keeps going. Zones are 10 MB each (about 160 000
addresses or 80 000 sessions). `/nginx-health` and `/v1/ready` are never limited.

## The access log

`log_format mgn_main` writes the address, method, **path** (`$uri`), status, bytes, time and request id, never the query string, so search words and filters are not logged. Use the request id (`rid=`) to match a line with an API log. nginx's error log still prints the full request line when a limit refuses a request.

## The address that is counted

Per-IP counts (sign-in, public pages, requests without a session, the flood guard) are per real
client address (`$binary_remote_addr` after real_ip):

- Cloudflare / DMZ layout (`infra/compose/dmz.yml`): nginx sits behind cloudflared, so the template trusts
  private peers and takes the address from `CF-Connecting-IP` (http-level `set_real_ip_from` /
  `real_ip_header`). Port 80 is published on 127.0.0.1 only.
- Single host (R440): `make-nginx-template.sh` puts its own `set_real_ip_from <Traefik edge subnet>` and
  `real_ip_header X-Forwarded-For` inside `server {`. Those replace the http-level ones, so the count is
  per phone address and a forged `CF-Connecting-IP` is ignored (the test proves it).

## What a refused caller sees

HTTP 429, `Retry-After` set (60 s for sign-in, 30 s public, 5 s otherwise) and the API's error shape:

```json
{
  "error": {
    "code": "rate_limited",
    "message": "Too many requests",
    "requestId": "<id>",
    "details": { "retryAfterSeconds": 60 }
  }
}
```

The `requestId` is nginx's `$request_id`. The web and the app already treat `rate_limited` as "wait and
try again" (sign-in hint with the wait, the busy screen, one quiet retry on reads, "too many downloads"),
never as a sign-out: only a 401 signs out. A 429 the API itself returns is passed through unchanged.

## Seeing refusals

nginx logs each refusal at `warn`:

```sh
./dc.sh logs --since 1h nginx | grep 'limiting requests'      # single host
DMZ logs --since 1h nginx | grep 'limiting requests'          # DMZ VM
```

`limiting requests, excess: ... zone "mgn_login" ... client: <ip>` names the zone and the address;
`limiting connections ... zone "mgn_conn"` is the in-flight limit. A few lines from one address is a
script; lines from a known office address mean raise that zone (below).

## Changing a limit

Edit the `limit_req_zone ... rate=` line (the rate) or the `burst=` on the `limit_req` line of the
location, in `infra/nginx/portal.conf.template`, and release it like any change. Rates in the zone line
are the only place a rate lives; keep the table above in step. Do not remove the
`proxy_set_header cf-connecting-ip` lines or the `server {` line: `make-nginx-template.sh` rewrites
them and stops the deploy if the shape changes.

## Deploy (R440)

The container renders the template at start, and on the R440 the template is the rewritten one, so a
release must re-run `make-nginx-template.sh` (`setup-r440.sh` does, every release):

```sh
cd /srv/mygronext/deploy
# repo checkout (REPO_DIR) on the release commit, then:
./make-nginx-template.sh "$REPO_DIR" 172.30.2.0/24 /srv/mygronext/config/portal.conf.template
./dc.sh up -d --force-recreate nginx
./dc.sh ps nginx                                          # healthy
./dc.sh logs --since 1m nginx | tail                      # no [emerg]
```

(`172.30.2.0/24` is `EDGE_SUBNET`, the default in `setup-r440.sh`; use the value in `r440.env`.)
Roll back by restoring the previous rendered template and `up -d --force-recreate nginx`.
