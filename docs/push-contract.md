# Push contract (plan 15)

Rulings 304-327 in `docs/decisions.md`. Push notifications for the Expo app (Android, iOS) and the
web (browser Web Push) are built and **off**. While off, nothing about push is shown on any
screen: no switch, no hint, no service worker, no permission prompt.

Push is a third channel (`push`) of the notification outbox (`core.notify_message`, plan 10): the
same notices, the same role map, the same groups, quiet hours, 24-hour expiry, retries and alerts
as the WhatsApp message and the e-mail copy (`docs/notifications-contract.md`).

## 1. What pushes

Every notice kind of the in-app list pushes, by the person's groups (`dealer.notify_pref`, one set
per person per firm, shared by every alert channel; Ruling 316).

| Group (label)                    | Kinds                       | Default               |
| -------------------------------- | --------------------------- | --------------------- |
| Invoices and credit notes        | `invoice`, `credit_note`    | on                    |
| Payments received                | `receipt`                   | on                    |
| Deliveries (while deliveries on) | `dispatched`, `delivered`   | on                    |
| Brand offers                     | `offer`                     | off; at most 2 a week |
| New launches                     | `launch`                    | off; at most 2 a week |
| Order updates (push only)        | `order` (while ordering on) | on                    |

- Order updates push only: there is no WhatsApp template and no e-mail copy for an order notice
  (Ruling 259, amended by 316). The group is listed only while push is offered.
- Quiet hours (default 21:00-09:00 IST) hold a push until they end. A push not sent within 24 hours
  of its notice is dropped. Per person at most 20 pushes in 24 hours; the rest stay in the in-app
  list.

Who may get what (Ruling 317, `NOTIFICATION_PERMISSION`), checked at fan-out and again at send:

| Role      | Documents | Payments | Offers | Launches | Deliveries | Orders |
| --------- | --------- | -------- | ------ | -------- | ---------- | ------ |
| Owner     | yes       | yes      | yes    | yes      | yes        | yes    |
| Purchaser | yes       | no       | yes    | yes      | yes        | yes    |
| Accounts  | yes       | yes      | yes    | yes      | yes        | no     |
| Viewer    | yes       | no       | yes    | yes      | yes        | no     |

Every role may switch push on for its own device (`notifications.view`).

## 2. Words

`pushText` in `@mygronext/shared` (Ruling 318). System values only: a document or order
reference, a date, a brand. Never an amount, a price, an outstanding or ledger figure, stock, a
firm name, a person's name, a serial or a link. Never an offer's title or an item's name.

| Kind          | Title                                                 | Body                                    |
| ------------- | ----------------------------------------------------- | --------------------------------------- |
| `invoice`     | Invoice IN 12345 raised                               | Dated 20-11-2026. See it in Documents.  |
| `credit_note` | Credit note CN 1 issued / Goods return GR 1 recorded  | Dated 20-11-2026. See it in Documents.  |
| `receipt`     | Payment received: RCT 456                             | Dated 20-11-2026. It is in your ledger. |
| `dispatched`  | Invoice IN 9 dispatched                               | Dispatched on 20-11-2026.               |
| `delivered`   | Invoice IN 9 delivered                                | Delivered on 20-11-2026.                |
| `offer`       | New brand offer from HP                               | Valid to 30-11-2026                     |
| `launch`      | New launch from Lenovo                                | Open myGroNext to see it.               |
| `order`       | Order MG-1A2B3C4D approved (and the other six states) | the in-app body of that state           |

`pushTextProblem` must pass before any send, else the message fails `bad_params` and raises
`notify_params_refused`: the document reference, date and brand by `messageParamsProblem`; an
order by its `MG-` reference and one of the seven notice states; the title at most 80 characters
and the body at most 120.

The data payload is `{ "n": "<notice id>", "firm": "<firm id>" }` and nothing else (`PushData`).
A tap opens that notice exactly as a tap in the list does (Ruling 319).

## 3. API

`/v1/me` carries `features.push`: true only when push is offered on the caller's own channel
(bearer session = app, cookie session = web; Ruling 314). Offered = the API setting is on, the
worker's heartbeat row in `core.push_channel` is under 5 minutes old and its mode is `live` (or
`fake` outside production); for the web in mode `live` the row also holds the VAPID public key.

All routes need `notifications.view` and answer 404 while the caller's channel is not offered.

| Route                             | Body                   | Answer                                                                                                                                                                        |
| --------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/push/subscription`       |                        | `PushStateResponse` (`on` = this device has a row)                                                                                                                            |
| `PUT /v1/push/subscription`       | `PushSubscriptionBody` | `PushStateResponse` with `on: true`; 400 bad body or platform not matching the transport (web = cookie, ios/android = bearer); 422 `push_unsupported` for an unknown web host |
| `POST /v1/push/subscription/sync` | `PushSyncBody`         | `PushStateResponse`; never creates a row                                                                                                                                      |
| `DELETE /v1/push/subscription`    |                        | 204                                                                                                                                                                           |

`GET /v1/notifications/prefs` and `PUT` answer when message alerts or push are offered; the
Order updates group is listed only while push is offered.

## 4. Settings

Worker (`core.env`, `infra/compose/core.yml`):

| Setting                      | Values                           | Notes                                                            |
| ---------------------------- | -------------------------------- | ---------------------------------------------------------------- |
| `NOTIFY_PUSH`                | `off` (default), `fake`, `expo`  | `fake` only in development and test                              |
| `EXPO_ACCESS_TOKEN`          | the Expo access token            | needed with `expo`, refused otherwise                            |
| `WEB_PUSH`                   | `off` (default), `fake`, `vapid` | `fake` only in development and test                              |
| `WEB_PUSH_VAPID_PUBLIC_KEY`  | base64url, 65 bytes              | needed with `vapid`, refused otherwise                           |
| `WEB_PUSH_VAPID_PRIVATE_KEY` | base64url, 32 bytes              | needed with `vapid`, refused otherwise; must make the public key |
| `WEB_PUSH_SUBJECT`           | an https address of the portal   | needed with `vapid`, refused otherwise                           |

API (`dmz.env`, `infra/compose/dmz.yml`): `PUSH_APP` and `PUSH_WEB`, `off` (default) or `on`.

App build: `APP_PUSH=on` (adds `expo-notifications`' config plugin, the Android
`POST_NOTIFICATIONS` permission, the notification icon and `extra.push`), `EAS_PROJECT_ID`
(needed with `APP_PUSH=on`), `GOOGLE_SERVICES_FILE` (absolute path outside the repository; needed
for a preview or production build with `APP_PUSH=on`).

None of these limits the pilot: push may be on while `PILOT_READ_ONLY` is true (Ruling 305).

## 5. Removal and limits

- One subscription per trusted device (`auth.push_subscription`, Ruling 311); the API may write a
  token and never read it back.
- A subscription goes (Ruling 312) when: the switch is turned off on that device; the device logs
  out; "Log out everywhere"; "Log out this device" or the eviction of a fourth device (cascade);
  the push service says the token is dead (Expo `DeviceNotRegistered`, web 404 or 410); the device
  was not used for 90 days; the person is deleted. A blocked person or an inactive firm or
  membership keeps the row and gets nothing.
- A token belongs to one person at a time (Ruling 313): registering a token another row holds
  replaces that row; after every sign-in and app start the client syncs what the device holds.
- Outbox (Ruling 321): one `push` row per notice per person, with `delivered` (which devices got
  it) so a retry sends only to the devices that failed. Backoff 1, 5, 30, 60 minutes; 5 tries;
  `notify_send_failed` once a day. A web push carries a `Topic` (the notice id).
- Receipts (Ruling 322): Expo tickets in `core.push_ticket`, read after 15 minutes;
  `DeviceNotRegistered` deletes the subscription; credential errors raise `push_sender_refused`
  (once a day, the error class and channel only).

## 6. Owner switch-on

Nothing below is needed to build or to pass the gate. Until it is done, push stays off and
invisible.

**Common (both VMs)**

1. FortiGate, core VM outbound 443 to: `exp.host` (app); `fcm.googleapis.com`,
   `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.push.apple.com`,
   `*.notify.windows.com` (web).
2. Privacy notice and store forms: name the push token (a device identifier kept until the person
   switches push off, logs out, or the device is unused for 90 days) and that Expo, Google, Apple,
   Mozilla and Microsoft carry the notice text.
3. Confirm Ruling 305 (push on during the pilot) and Ruling 316 (Order updates on by default).

**Android (Expo app)**

1. A Firebase project on the company Google account; add the Android app `in.gronext.my`; download
   `google-services.json`. Keep it outside the repository; give its path to the build as
   `GOOGLE_SERVICES_FILE`.
2. In Firebase: a service-account key for FCM v1; upload it to the company Expo account
   (`eas credentials` → Android → FCM v1 service account key). It never touches our servers.
3. Build with `APP_PUSH=on` (add it to the `preview` and `production` profiles' `env` in
   `eas.json` then), `EAS_PROJECT_ID` set.

**iPhone (Expo app)**

1. The company Apple Developer account (D-U-N-S, already carried from plan 11).
2. `eas credentials` → iOS → create or upload the Apple Push Notifications key (APNs `.p8`); EAS
   keeps it. The build with `APP_PUSH=on` then carries the push entitlement.

**Expo (both phones)**

1. `eas init` on the company Expo account → `EAS_PROJECT_ID` (carried from plan 11).
2. In the Expo project settings: turn on enhanced security for push; create an access token.
3. `core.env`: `NOTIFY_PUSH=expo`, `EXPO_ACCESS_TOKEN=<the token>`. `dmz.env`: `PUSH_APP=on`.
   Restart the worker first, then the API.

**Web**

1. On the core VM: `node apps/sync-worker/dist/scripts/vapid-keys.js` (or the `tsx` script) once;
   put both lines into `core.env`. Keep a sealed copy with the other secrets: losing the private
   key means every browser must switch on again.
2. `core.env`: `WEB_PUSH=vapid`, `WEB_PUSH_SUBJECT=https://my.gronext.in`. `dmz.env`:
   `PUSH_WEB=on`. Restart the worker first, then the API.
3. iPhone and iPad: web push works only after the partner adds the portal to the Home Screen (iOS
   16.4+). Nothing to configure; nothing is shown otherwise.

**Checks on real devices (owner)**

- Android 13+: the prompt appears only after the switch; the notice on the lock screen holds no
  amount; a tap opens the right screen; "Log out this device" from another device stops pushes.
- iPhone: the same, plus a second person signing in on the same phone.
- Chrome and Edge on Windows, Safari on a Mac, Firefox: switch on, receive, click, log out.
- A wrong `EXPO_ACCESS_TOKEN` raises `push_sender_refused` to the alert numbers within a day.

**To switch off again:** `PUSH_APP=off` / `PUSH_WEB=off` in `dmz.env` (the switch disappears at
the next `/me`), or `NOTIFY_PUSH=off` / `WEB_PUSH=off` in `core.env` (within 5 minutes).
Subscriptions stay in the database and are used again when it is switched back on; delete them
with `DELETE FROM auth.push_subscription` if the switch-off is for good.
