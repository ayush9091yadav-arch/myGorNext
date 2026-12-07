# WhatsApp

Who this is for: the operator who sets up or fixes WhatsApp sending. It covers the login code (which every store needs), the other messages, the second number for notifications, the STOP/START opt-out, and what to do when Meta rejects a template.

myGroNext talks to **Meta's WhatsApp Cloud API directly** (no third-party provider). Only the sync worker sends. The API never holds a WhatsApp secret. Code: `apps/sync-worker/src/notify/whatsapp.ts` (sending), `otp-dispatcher.ts` (login codes), `message-dispatcher.ts` (login and provisioning notices), `alert-dispatcher.ts` (security alerts). Every send is `POST https://graph.facebook.com/<WA_API_VERSION>/<phone number id>/messages` with a template message. A redirect is treated as a failure, so the token goes to `graph.facebook.com` only.

## Current state (4 December 2026)

| Item                                                               | State                                                                                                                                               |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Login code over WhatsApp                                           | **Live since 4 December 2026 16:15.** Template `gn_login_code` (Authentication, approved). A test code was accepted by Meta for the owner's number. |
| Login (OTP) number                                                 | Set (`WA_PHONE_NUMBER_ID`).                                                                                                                         |
| Templates for login alert, provisioning notice and security alert  | **Not set up.** `WA_TEMPLATE_LOGIN_ALERT`, `WA_TEMPLATE_PROVISIONING` and `WA_TEMPLATE_SECURITY_ALERT` hold the placeholder `not_set_up_yet`.       |
| Notification number, message alerts (invoice, receipt, offer, ...) | **Off.** `NOTIFY_WHATSAPP=off`, all `NOTIFY_WA_*` empty.                                                                                            |
| STOP/START webhook                                                 | **None, by design.** Opt-out is by issue plus an admin command (see STOP and START below).                                                          |
| Alert recipients                                                   | `ALERT_EMAILS` set, `ALERT_MOBILES` empty: security alerts go by e-mail only.                                                                       |

What the placeholders mean today: a new-device login alert and a provisioning notice cannot be sent on WhatsApp (Meta says the template does not exist). Each message is tried 5 times, waiting 1, 5, 30 and 60 minutes between the tries, then raises the alert `message_send_failed` (severity 2, one per message). The e-mail copy still goes to people who have an e-mail on record. Until the templates exist expect these alerts. See [Monitoring and alerts](monitoring-and-alerts.md).

## The two numbers

|                      | Login number                                                                              | Notification number                                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Settings             | `WA_PHONE_NUMBER_ID`, `WA_ACCESS_TOKEN`, `WA_API_VERSION`, `WA_LANGUAGE`, `WA_TEMPLATE_*` | `NOTIFY_WA_PHONE_NUMBER_ID`, `NOTIFY_WA_ACCESS_TOKEN`, `NOTIFY_WA_API_VERSION`, `NOTIFY_WA_LANGUAGE`, `NOTIFY_WA_TEMPLATES` |
| Sends                | Login codes, login alerts, provisioning notices, security alerts                          | Invoice, credit note, receipt, offer, launch, dispatched and delivered messages                                             |
| Switch               | Always on (`OTP_SENDER=whatsapp`)                                                         | `NOTIFY_WHATSAPP=meta` (off by default)                                                                                     |
| Webhook (STOP/START) | None                                                                                      | None (no inbound webhook by design)                                                                                         |

The two ids must differ. `check-config` refuses a notification id equal to the login id ("must be the notification number, not the OTP number"). Why: promotional messages can be blocked by people; keeping them on a separate number protects the number that carries login codes.

## How a login code travels

```mermaid
sequenceDiagram
  participant App as App or browser
  participant API as api
  participant DB as Postgres (otp schema)
  participant W as sync-worker
  participant M as Meta Cloud API
  App->>API: ask for a code (mobile number)
  API->>DB: auth.request_otp (limits, marks a send pending)
  DB-->>W: LISTEN otp_send (poll every 2 s as backup)
  W->>DB: claim, make a 6-digit code, store only its HMAC
  W->>M: template gn_login_code (code in body and copy-code button)
  M-->>App: WhatsApp message
```

The code exists in plain text only in the worker's memory and in the call to Meta. It is never logged and never stored; Postgres keeps an HMAC only. If the send fails, the challenge stays live and the person simply asks again. **No alert is raised for a failed login code.** The only trace is a worker log line (`otp send failed`, with the reason such as `SendFailed: HTTP 401`; the number is masked to its last 4 digits). So when stores say "no code", look at the logs first ([Logs and the audit log](logs-and-audit.md)).

Limits that protect the number and the bill: per number and per network limits, the number lock after wrong codes, the spray breaker, and a global cap of real codes in 24 hours (`OTP_GLOBAL_DAILY_CAP`, 2000 on live). The alerts at 70% and 90% of the cap are in [Monitoring and alerts](monitoring-and-alerts.md). Trusted devices keep working when the cap pauses new-device sign-in.

## Templates

Names are set in the settings file and must match Meta exactly (lower case, digits, underscores). Language is `WA_LANGUAGE` (`en` on live); a template must exist in that language.

### Login number

| Setting                      | Name on live                             | Kind           | Parameters, in order                                                                                                                                                                                                              |
| ---------------------------- | ---------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WA_TEMPLATE_OTP`            | `gn_login_code`                          | Authentication | The code, once as the body parameter and once as the parameter of the copy-code button (a URL button at index 0).                                                                                                                 |
| `WA_TEMPLATE_LOGIN_ALERT`    | `gn_signin_alert` (submitted 07-12-2026) | Utility        | 1 the back-office phone (`BACKOFFICE_PHONE`) only. Owner 07-12-2026: the WhatsApp message shows no device, place or time; the e-mail copy keeps them. Sent to the person and the Owners of their stores.                          |
| `WA_TEMPLATE_PROVISIONING`   | not set up                               | Utility        | 1 what changed (`New user added`, `Store added to a user`, `Mobile or email change`, `Unblock`, `Owner added or changed`, `Owner role removed`), 2 the person's name, 3 when it takes effect (or `now`), 4 the back-office phone. |
| `WA_TEMPLATE_SECURITY_ALERT` | not set up                               | Utility        | 1 alert id, 2 alert code, 3 `severity <n>`, 4 time (IST). Sent to `ALERT_MOBILES`. Carries ids and codes only.                                                                                                                    |

Meta refuses an empty parameter, so an empty value is sent as `-`. The template **wording** is the owner's to write and submit; only the parameter order above is fixed by the code. Submitted 07-12-2026 for approval: `gn_signin_alert`, `gn_account_notice` (provisioning) and `gn_security_alert`.

### Notification number

`NOTIFY_WA_TEMPLATES` names one template per kind, as `kind:name` pairs, every kind exactly once:

```
invoice:<name>,credit_note:<name>,receipt:<name>,offer:<name>,launch:<name>,dispatched:<name>,delivered:<name>
```

Each takes two parameters: `{{1}}` the document reference (for example `IN 12345`) or the brand for an offer or launch; `{{2}}` a date (`dd-mm-yyyy`; for an offer its last day, for a launch the day it was first seen). A message never carries an amount, a price, a link, a serial number or stock. Orders, reports, letters and broadcasts never make a WhatsApp message. The suggested wording for Meta is in the [notifications contract](../notifications-contract.md#template-texts-for-meta-approval). Offers and launches are Marketing templates; the rest are Utility.

Rules for who gets a message (opt-in groups, quiet hours 21:00 to 09:00 IST, at most 2 marketing messages a week, 24-hour expiry, 5 tries) are in the [notifications contract](../notifications-contract.md#who-gets-a-message-ruling-192).

## Switch notifications on

This is the owner's decision. It needs the read-only pilot mode to end first: `NOTIFY_WHATSAPP=meta`, `NOTIFY_EMAIL=on`, `NOTIFY_MESSAGES_ENABLED=true` and the webhook are all **refused while `PILOT_READ_ONLY=true`** (the check fails with a message naming the setting). Live has `PILOT_READ_ONLY=true`.

1. In Meta: a second number on the WhatsApp Business account, seven templates approved.
2. `r440.env`: `NOTIFY_WA_PHONE_NUMBER_ID`, `NOTIFY_WA_ACCESS_TOKEN`, `NOTIFY_WA_API_VERSION` (a Graph version such as `v21.0`), `NOTIFY_WA_LANGUAGE`, `NOTIFY_WA_TEMPLATES`, `NOTIFY_WHATSAPP=meta`, `PILOT_READ_ONLY=false`.
3. `./dc.sh --profile tools run --rm check-config` and `check-config-api`, then `./dc.sh up -d --wait` (worker first, then API).
4. Take a backup and write the audit-log entry first ([Release](release.md)).

## STOP and START

myGroNext has **no inbound webhook from Meta**, by design (owner decision). A store that wants no more WhatsApp alerts raises an issue (Report a problem, or tells its GroNext contact). Staff then stop alerts with the sync-worker admin command `whatsapp-alerts stop <mobile>`, and resume them with `whatsapp-alerts start <mobile>`. (The admin command and the removal of the old optional STOP/START route are on separate branches, `chore/remove-whatsapp-webhook` among them; until they merge, main still contains the route, off by default. Do not set `WA_WEBHOOK_*`.)

## When Meta rejects a template

| Situation                                                | What to do                                                                                                                                                                                                                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A new template is rejected at review                     | Read Meta's reason in WhatsApp Manager. Change the wording or the category (Authentication, Utility, Marketing) and submit again under a **new name** (a rejected name cannot always be reused). Nothing on the server changes until the new one is approved. |
| An approved template is paused or disabled (low quality) | Messages with it fail. Create and get approved a replacement, then change its name in `r440.env`, run `check-config`, and recreate the worker: `./dc.sh up -d sync-worker`.                                                                                   |
| The **login** template is unavailable                    | Stores cannot sign in on new devices (trusted devices keep working). Keep a second approved Authentication template ready (for example `gn_login_code_2`). Switching is a one-line change of `WA_TEMPLATE_OTP` and a worker restart.                          |
| A parameter is refused                                   | Meta returns HTTP 400. The worker logs only the status, never the response body (it could hold the number or the code). To see Meta's own error, do the test send below with `-i`.                                                                            |
| Language mismatch                                        | The template exists in another language than `WA_LANGUAGE`. Use the language it was approved in.                                                                                                                                                              |

Because the worker never logs Meta's answer, a failed send shows as `SendFailed: HTTP <status>`: 401 or 403 means the token; 400 usually means the template name, language or parameters; 429 means a rate limit; 5xx is Meta's side (these are Meta's usual meanings, not verified for this account).

## The token

- `WA_ACCESS_TOKEN` (and `NOTIFY_WA_ACCESS_TOKEN`) is a system-user token of the company's Meta business app. It lives only in `/srv/mygronext/config/r440.env` (mode 600). It is never logged, never in a URL, never written in the audit log. The token's name and value stay in the password manager, not in documents.
- **Change it:** back up `r440.env` ([Release step 2](release.md)), edit the value, run `check-config`, then `./dc.sh up -d sync-worker`. Delete any temporary file the new token came in.
- If the token is revoked or expires, every send fails with HTTP 401 and **nobody is alerted**. Test after any Meta change.

## Test a send by hand

Sends a real message. Use only the owner's own number. It reads the token from the settings file without printing it.

```sh
set -a; . /srv/mygronext/config/r440.env; set +a
curl -sS -i "https://graph.facebook.com/$WA_API_VERSION/$WA_PHONE_NUMBER_ID/messages" \
  -H "Authorization: Bearer $WA_ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"messaging_product":"whatsapp","to":"919999900000","type":"template","template":{"name":"'"$WA_TEMPLATE_OTP"'","language":{"code":"'"$WA_LANGUAGE"'"},"components":[{"type":"body","parameters":[{"type":"text","text":"123456"}]},{"type":"button","sub_type":"url","index":"0","parameters":[{"type":"text","text":"123456"}]}]}}' | head -20
```

HTTP 200 with a message id means Meta accepted it. The reply shows Meta's error text when it did not. Close the shell afterwards.

## Related

- [Operations overview](README.md)
- [Monitoring and alerts](monitoring-and-alerts.md)
- [Sales Connect settings](sales-connect-config.md)
- [Notifications contract](../notifications-contract.md)
- [Logs and the audit log](logs-and-audit.md)
- [Security](../security.md)
