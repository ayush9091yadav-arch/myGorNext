# Push contract (plan 15)

> **Status and layout (4 December 2026).** Push for the app (FCM and APNs) is **live on the R440** since 3 December 2026 (`NOTIFY_PUSH=direct`, `PUSH_APP=on`, `APNS_ENV=production`); web push is off (`WEB_PUSH=off`, `PUSH_WEB=off`). On the R440 there is one settings file, `/srv/mygronext/config/r440.env`, and one compose file: where this page says `core.env` it means the worker's settings, `dmz.env` the API's, and `infra/compose/core.push.yml` is replaced by a mount of `/srv/mygronext/push-keys` at `/run/secrets/push` in `compose.r440.yml`. Operations: [docs/operations](operations/README.md), keys: [mobile release](operations/mobile-release.md#signing-keys).

Rulings 304-331, 457-459, 534 and 544 in `docs/decisions.md`. Push notifications for the Expo app (Android, iOS)
and the web (browser Web Push). App push is live (above); web push is built and off. While a channel is off, nothing
about push is shown on its screens: no hint, no service worker, no permission prompt.

**There is no alert settings screen in the app or on the web** (push review 09-12-2026). A person cannot pick
groups, quiet hours or "Show amounts", and cannot switch push off inside the app: the phone's own notification
settings (per Android channel, or the whole app on an iPhone) or a log out do that. What a person gets is decided by
their role and by GroNext's per-type switch in Sales Connect (`catalogue.notify_settings`,
[notify settings contract](notify-settings-contract.md)), with the fixed rules below (Ruling 544).

Push is a third channel (`push`) of the notification outbox (`core.notify_message`, plan 10): the
same notices, the same role map, the same groups, quiet hours, 24-hour expiry, retries and alerts
as the WhatsApp message and the e-mail copy (`docs/notifications-contract.md`).

## 1. What pushes

Every notice kind of the in-app list pushes to every registered phone of each person whose role may see it, unless
GroNext's per-type switch for that kind says push off.

| Group (Android channel)                  | Kinds                       | Pushes                                           |
| ---------------------------------------- | --------------------------- | ------------------------------------------------ |
| Invoices and credit notes                | `invoice`, `credit_note`    | yes                                              |
| Payments received                        | `receipt`                   | yes                                              |
| Deliveries (while deliveries on)         | `dispatched`, `delivered`   | yes                                              |
| Customer offers (channel "Brand offers") | `offer`                     | yes (Ruling 544); at most 2 a week with launches |
| New launches                             | `launch`                    | yes (Ruling 544); at most 2 a week with offers   |
| Order updates (push only)                | `order` (while ordering on) | yes                                              |
| Schemes (push only)                      | `scheme`                    | yes                                              |
| no group (channel "Order updates")       | `broadcast`                 | yes, by its own settings row                     |

- **Offers and launches (Ruling 544, 09-12-2026).** They follow GroNext's per-type switch only and go to every
  registered phone; no person can turn them on or off. The marketing caps hold: at most **2 offer or launch pushes a
  week** per person, and every push counts toward **20 a day**. (WhatsApp and the e-mail copy keep the opt-in rule of
  Ruling 192; both are off on live.)
- A choice saved earlier by an older app or the web (`dealer.notify_pref`, one row on live) still counts for the
  other groups; nothing can save a new one.
- Order updates and schemes push only: there is no WhatsApp template and no e-mail copy (Ruling 259, amended by 316).
- **Quiet hours are fixed at 21:00-09:00 IST for every push.** A push due in that time waits until 09:00. They cannot
  be changed per person; GroNext's own quiet hours (Sales Connect settings) hold a push as well when set. A push not
  sent within 24 hours of its notice is dropped. Per person at most 20 pushes in 24 hours; the rest stay in the in-app
  list.
- **Send order (push review 09-12-2026).** Each run (every 30 seconds, 20 messages) sends transactional notices
  first (documents, payments, deliveries, orders, schemes), then broadcasts, then offers and launches, oldest first
  within each, so a large broadcast never holds up an order update.

Who may get what (Ruling 317, `NOTIFICATION_PERMISSION`), checked at fan-out and again at send:

| Role      | Documents | Payments | Offers | Launches | Deliveries | Orders | Schemes | Broadcasts |
| --------- | --------- | -------- | ------ | -------- | ---------- | ------ | ------- | ---------- |
| Owner     | yes       | yes      | yes    | yes      | yes        | yes    | yes     | yes        |
| Purchaser | yes       | no       | yes    | yes      | yes        | yes    | yes     | yes        |
| Accounts  | yes       | yes      | yes    | yes      | yes        | no     | no      | yes        |
| Viewer    | yes       | no       | yes    | yes      | yes        | no     | no      | yes        |

Every role may register its own device for push (`notifications.view`).

## 2. Words

`pushText` in `@mygronext/shared` (Ruling 318). System values only: a document or order
reference, a date, a brand. Never a price, an outstanding or ledger figure, stock, a firm name, a
person's name, a serial or a link. Never an offer's title or an item's name. A scheme's title only when it holds no
figure (below). The amount of an invoice, a credit note, a goods return or a receipt (Ruling 457, below) is built
but **off for everyone**: no screen can switch it on.

| Kind          | Title                                                                                  | Body                                                                               |
| ------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `invoice`     | Invoice IN 12345 raised                                                                | Dated 20-11-2026. See it in Documents.                                             |
| `credit_note` | Credit note CN 1 issued / Goods return GR 1 recorded                                   | Dated 20-11-2026. See it in Documents.                                             |
| `receipt`     | Payment received: RCT 456                                                              | Dated 20-11-2026. Thank you.                                                       |
| `dispatched`  | Invoice IN 9 dispatched                                                                | Dispatched on 20-11-2026.                                                          |
| `delivered`   | Invoice IN 9 delivered                                                                 | Delivered on 20-11-2026.                                                           |
| `offer`       | New customer offer from HP                                                             | Valid to 30-11-2026                                                                |
| `launch`      | New launch from Lenovo                                                                 | Open myGroNext to see it.                                                          |
| `order`       | Order MG-1A2B3C4D approved (and the other states)                                      | the in-app body of that state                                                      |
| `scheme`      | New scheme for you / Reward reached / Reward confirmed by GroNext / Scheme ending soon | the scheme's title when it holds no figure, else "A scheme update for your store." |
| `broadcast`   | GroNext's title                                                                        | GroNext's text, cut to 120 characters                                              |

**Scheme titles (push review 09-12-2026).** A scheme's partner title is GroNext's own words and may quote a figure
("Buy 10, get Rs 5,000 credit"). The push carries it only when it passes `amountFree` (no digit, no ₹, no %, no
"Rs", "INR", "rupees", "per cent", "lakh", "crore"), as a letter's title; otherwise the body is the fixed text
`SCHEME_PUSH_GENERIC_BODY` ("A scheme update for your store."). The in-app list and the scheme page are unchanged.

**Amounts (Ruling 457, amends 318 for push only; off for everyone).** An `invoice`, `credit_note` (CN and GR) or
`receipt` push would carry the amount first only when all hold: GroNext's type row has `show_amounts` on, the
person's setting `dealer.notify_pref.push_amounts` is on (default off, migration 067; **no screen sets it any more**,
so it stays off) and the role may see that figure (`documents.pdf` for the three document kinds, `credit.view` for a receipt;
`canSeePushAmount`). The worker reads it at send time: `dealer.document.total` of the notice's
document in the same firm, or for a receipt the sum of `credit` of the firm's `RCT` ledger lines
with that number that are not cancelled. None found, or not positive: the plain words, never a
failure. The title is unchanged; the body is `₹1,23,456.00 · ` (Indian grouping, 2 decimals) before
its usual words, e.g. "₹1,23,456.00 · Dated 20-11-2026. See it in Documents." or "₹50,000.00 ·
Dated 20-11-2026. Thank you." The amount is `NotificationFields.amount`, a decimal string
accepted by `pushTextProblem` only as `^\d{1,12}\.\d{2}$` and only for those three kinds; the
80/120 length limits still hold.

`pushTextProblem` must pass before any send, else the message fails `bad_params` and raises
`notify_params_refused`: the document reference, date and brand by `messageParamsProblem`; an
order by its `MG-` reference and one of the seven notice states; the title at most 80 characters
and the body at most 120.

The data payload is `{ "n": "<notice id>", "firm": "<firm id>" }` and nothing else (`PushData`).
A tap opens that notice exactly as a tap in the list does (Ruling 319).

**Tap handling on the phone (Ruling 326, amended 08-12-2026).** A tap reaches the app three ways:
the live tap event, the tap that started the app, and the phone's "last tapped notification",
which `App.tsx` reads again every time the app comes to the front (`push/tap-feed.ts`), so a live
event lost while the app slept or started is still found. The provider hands each tapped response
over once (it clears the iPhone's last response after reading it), and `setPendingNotice` ignores
the same notice arriving twice within 3 seconds, so a tap is opened once. The signed-in Home runs
`routeNotice` (`push/pending.ts`) on mount, on every change of `me` (the 5-minute foreground
re-check, a switch) and on a tap: it opens the notice of the open store, switches first to another
store of the person (a switch already running is never started twice and a repeat call never
drops the notice), or opens the list for a store that is not theirs or a switch that failed. The
notice stays pending through the switch; the Home of the new store opens it, once.

**Where the phone finds `n` and `firm` in a tap (Ruling 543).** The two fields are sent at the top
of the payload (above), and the two systems hand them to the app in different places. The app
reads all of them (`tapOf` in `push/provider.ts`), in this order:

| Phone   | Where the fields are                                                                                                                                                               |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android | `notification.request.content.data`: the tapped notification's extras (app in the background or closed) or the FCM data (banner shown while the app is open).                      |
| iPhone  | `notification.request.trigger.payload`: the whole APNs payload. On iPhone `content.data` is only the payload's `body` object, which we do not send, so it is empty for our pushes. |
| Android | `notification.request.trigger.remoteMessage.data`: the FCM message, read last in case a phone leaves `content.data` empty.                                                         |

Until 09-12-2026 only `content.data` was read, so **every tap on an iPhone was ignored**: the app
came to the front on the screen it was on, and neither switched store nor opened the notice.
Anything that is not two UUIDs is still ignored. (Not done: also sending the two fields under a
`body` object in the APNs payload. An iPhone app without this fix would then read them too, but
the payload would carry them twice; the app update makes it unnecessary.)

A tap that arrives while the person is already switching store by hand is kept (not dropped) and
runs from the store they land on. The switch itself is described in
[security.md](security.md#switching-store-the-session-id-is-replaced-not-ended).

## 3. API

`/v1/me` carries `features.push`: true only when push is offered on the caller's own channel
(bearer session = app, cookie session = web; Ruling 314). Offered = the API setting is on, the
worker's heartbeat row in `core.push_channel` is under 5 minutes old and its mode is `live` (or
`fake` outside production); for the web in mode `live` the row also holds the VAPID public key.

All routes need `notifications.view` and answer 404 while the caller's channel is not offered.

| Route                             | Body                   | Answer                                                                                                                                                                                     |
| --------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v1/push/subscription`       |                        | `PushStateResponse` (`on` = this device has a row)                                                                                                                                         |
| `PUT /v1/push/subscription`       | `PushSubscriptionBody` | `PushStateResponse` with `on: true`; 400 bad body or platform not matching the transport (web = cookie, ios/android = bearer); 422 `push_unsupported` for an unknown web host              |
| `POST /v1/push/subscription/sync` | `PushSyncBody`         | `PushStateResponse`; never creates a row. The app (Ruling 540) calls `PUT /v1/push/subscription` instead when the system already allows notifications and this route last said `on: false` |
| `DELETE /v1/push/subscription`    |                        | 204                                                                                                                                                                                        |

`GET /v1/notifications/prefs` and `PUT` still answer when message alerts or push are offered (the Order updates
group is listed only while push is offered; `amounts`, Ruling 457, only while push is offered on the caller's
channel and the role has `documents.pdf` or `credit.view`). **No client calls them any more**: the app and the web
have no alert settings screen. A saved row still counts as section 1 says, except for offers, launches and quiet
hours of a push (Ruling 544).

**App icon badge (Ruling 458).** Every app push carries the person's unread count for that firm,
worked out by the worker at send time by the bell's rule (`apps/sync-worker/src/notify/unread.ts`
mirrors the API's `VISIBLE` query; capped at `NOTIFY_COUNT_CAP`): APNs `aps.badge`, FCM
`android.notification.notification_count`. A count that cannot be read sends no badge. Web push
ignores it. The app sets the badge again whenever the bell's count is known (`setBadge` on the
provider; nothing when push is off or not granted), and to 0 on log out. On log out the phone also drops its own push token (Ruling 541), so an offline log out stops pushes too. A push while the app is
in front still changes no badge (Ruling 320). It does show its banner and play its sound (Ruling 320 amended 08-12-2026); the bell and badge count are asked again at once, and tapping that banner takes the same tap path as any push (switch store, open the notice once).

**Android channels (Ruling 459).** One channel per group, `PUSH_CHANNELS` in `@mygronext/shared`:
documents "Invoices and credit notes", payments "Payments received", deliveries "Deliveries" and
orders "Order updates" and schemes "Schemes" (high importance); offers "Brand offers" and launches "New launches"
(default). The app creates exactly these (idempotent) and deletes the old `alerts` channel; FCM
sends `channel_id` = the notice's group (a broadcast: `orders`). A person who wants fewer pushes turns a channel
off in the phone's settings for myGroNext.

### Device info (Ruling 534)

`PUT /v1/device-info` (any role with `notifications.view`; app sessions only, a cookie session is 400; answers 204;
**not** gated by "push offered", because the point is to learn about phones that cannot get push). The app sends
`DeviceInfoBody` (`@mygronext/shared`, strict, every text length-checked and pattern-checked, again by the table's
CHECKs): `appVersion` (`x.y.z`), `build` (or null), `updateId` (the over-the-air update running now, a UUID, null for
the bundled build), `runtimeVersion`, `os` (`ios` or `android`), `osVersion`, `pushCapable` (this build has
`extra.push`) and `pushPermission` (`granted`, `denied`, `undetermined`, or `unknown` when the phone cannot say).
The API keeps the latest values per trusted device in `auth.device_info` (migration 097, one row per device,
removed with the device). A report that changed nothing is not written again for an hour. Whether the phone is
registered is not sent: the API already knows it (a row in `auth.push_subscription`).

Why a route and not a header on every request: a header would cost a database write per call, and the push
permission needs an async system call and a validated object. The app sends the report after sign-in and when it
comes to the front, at most every 30 minutes for the same values. The existing `X-App-Version` header and
`MIN_APP_VERSION` (Ruling 225) are unchanged. **The values are the phone's own words**: used for the staff report
only, never for access, security or what is sent.

The native build number cannot be read without a native module (`expo-application`) that an over-the-air update
cannot add, so `build` is the number in the app config (an update may carry a newer config than the binary);
`runtimeVersion` is the reliable marker of which binary a phone has. On Android `osVersion` is the API level.

Phone name (09-12-2026, migration 099): the report also carries optional `maker` and `model`, as JavaScript can read them without a native module: Android `Platform.constants` `Manufacturer` and `Model` (e.g. OnePlus, KB2001); iOS `Apple` and `iPhone` or `iPad` (from `interfaceIdiom`). The exact iPhone model (iPhone 15) needs a native module, so it is not reported. Apps before 1.0.2 send neither (the API accepts both shapes; deploy the API before the update, because the body is strict). The staff Activity panel builds its device label from these ([partner activity contract](partner-activity-contract.md)).

Staff see it with `pnpm admin devices:report` ([infra README](../infra/README.md#admin-cli-core-vm)): per app phone the
store, person, platform, app version, build, OTA update (first 8 characters, `embedded` for the bundled build), push
capable, permission, registered and last used; then counts by app version and by push state (push on / can get push
but not asked / can get push but the phone said no / allowed but not registered / this build cannot get push / no
report). Phones with no report are older apps that have not been opened since the server learned this route.

**Reading the permission (owner 08-12-2026).** `provider.permission()` is `granted` if the system granted it,
`undetermined` if it can still ask (`canAskAgain`), else `denied`. Android 13 and newer report status `denied` with
`canAskAgain` true before the first request, so the status alone is not used. Granted but not registered (Android 12
and older never ask) is registered silently by `syncPush`, with no prompt.

### The full-screen ask on app open (owner 08-12-2026)

It replaces the one-time explainer of 4 December. On the signed-in Home, once per app open and ahead of the scheme
pop-up (when both are due the ask wins; the pop-up comes next open), a white full screen: a 150 px amber bell, "Don't
miss your orders and offers", "Turn on notifications for <store>", three rows (orders approved, invoiced and delivered;
new offers and schemes the day they start; payments received and documents ready), a yellow **Turn on notifications**
button (**Open Settings** when the system will not ask again) and a teal **Not now**; the cross at the top right is
**Not now**. Due while push is offered, this build can do it, the session may be reminded (never a brand login), this
phone is not registered and the system permission is not already granted (that case is registered silently by
`syncPush`). At most once a day per phone (`ask-schedule.ts`, state `pask2` in the keychain file: when last shown and
how often **Not now** was tapped); after 5 taps of **Not now**, every 7 days. **Turn on** asks the system and
registers; **Open Settings** opens the phone's Settings, and when the app comes back to the front the permission is read
again and `syncPush` registers the phone, so no restart is needed. The app also re-runs `syncPush` whenever it comes to
the front while push is offered (at most every 10 minutes). The Home card and the bell banner below stay.

### Reminder to turn notifications on (Ruling 534)

A dismissible white card (radius 12, round amber bell) on Home (under the first rail) and the same card on the
Notifications list: bold "Notifications are off" with a grey line, then a yellow pill button and a teal **Not now**
link lined up under the text. Never asked: "Turn them on to hear about new offers, orders and deliveries." and **Turn
on**. Asked before and the phone will not ask again: "Switch on "Allow Notifications" for myGroNext in your phone's
Settings." and **Open Settings** (owner 08-12-2026, second look). Shown only while all hold: push is
offered on the app channel (`features.push`), this build can do push, this phone is not registered (the switch's
`off` or `blocked` state), and the session may be reminded (`reminderSessionOk` in `apps/mobile/src/push/reminder.ts`,
the one place to extend: a brand-view session must return false there). **Turn on** does what the existing switch
does: asks the system, or opens the phone's settings when the system will not ask again. **Not now** hides that
surface for 14 days (kept on the phone, per surface); after 3 dismissals the Home card stops for good, and the
Notifications banner keeps coming back after each 14 days. The reminder reaches existing push-capable builds with
an over-the-air update; phones on a build without push never see it (device info counts them).

## 4. Settings

Worker (`core.env`, `infra/compose/core.yml`). The app goes directly to Google FCM and Apple APNs
(Ruling 328); there is no Expo push.

| Setting                      | Values                            | Notes                                                              |
| ---------------------------- | --------------------------------- | ------------------------------------------------------------------ |
| `NOTIFY_PUSH`                | `off` (default), `fake`, `direct` | `fake` only in development and test; `direct` needs all five below |
| `FCM_SERVICE_ACCOUNT_FILE`   | path to the service-account JSON  | absolute, outside the repository; production: mode 0600 or 0400    |
| `APNS_KEY_FILE`              | path to the APNs `.p8` key        | absolute, outside the repository; production: mode 0600 or 0400    |
| `APNS_KEY_ID`                | the key's 10-character id         |                                                                    |
| `APNS_TEAM_ID`               | the Apple team's 10-character id  |                                                                    |
| `APNS_BUNDLE_ID`             | `in.gronext.my`                   | the `apns-topic`                                                   |
| `APNS_ENV`                   | `production` (default), `sandbox` | `sandbox` for development builds only                              |
| `WEB_PUSH`                   | `off` (default), `fake`, `vapid`  | `fake` only in development and test                                |
| `WEB_PUSH_VAPID_PUBLIC_KEY`  | base64url, 65 bytes               | needed with `vapid`, refused otherwise                             |
| `WEB_PUSH_VAPID_PRIVATE_KEY` | base64url, 32 bytes               | needed with `vapid`, refused otherwise; must make the public key   |
| `WEB_PUSH_SUBJECT`           | an https address of the portal    | needed with `vapid`, refused otherwise                             |

Each app setting is refused when `NOTIFY_PUSH` is not `direct`. The two key files are mounted
read-only into the worker container by `infra/compose/core.push.yml`
(`PUSH_KEYS_DIR` -> `/run/secrets/push`): `FCM_SERVICE_ACCOUNT_FILE=/run/secrets/push/fcm-service-account.json`,
`APNS_KEY_FILE=/run/secrets/push/apns-key.p8`. In production each file must not be readable by
group or others and must lie outside the repository; the service account must be an RSA key whose
`token_uri` is Google's, the `.p8` an EC P-256 key. The worker logs only the modes, never a path, a
token or a key. In mode `fake` an app token starts `fa4ef00d` and a web endpoint is on
`fake.push.invalid`; the API accepts them only while the heartbeat says `fake`, and refuses them
while it says `live`.

API (`dmz.env`, `infra/compose/dmz.yml`): `PUSH_APP` and `PUSH_WEB`, `off` (default) or `on`.

App build: `APP_PUSH=on` adds `expo-notifications`' config plugin, the Android
`POST_NOTIFICATIONS` permission, the notification icon and `extra.push`. `GOOGLE_SERVICES_FILE`
(absolute path outside the repository) is needed for a preview or production build with
`APP_PUSH=on`. The app registers the native device token (`getDevicePushTokenAsync`); no Expo
project id is needed for push.

None of these limits the pilot: push may be on while `PILOT_READ_ONLY` is true (Ruling 305).

## 5. Removal and limits

- One subscription per trusted device (`auth.push_subscription`, Ruling 311); the API may write a
  token and never read it back.
- A subscription goes (Ruling 312) when: the device logs out; "Log out everywhere"; "Log out this device" or the eviction of a fourth device (cascade);
  the push service says the token is dead (Rulings 330, 332: FCM 404 with `UNREGISTERED` or 400 on
  the token; APNs 410 or `BadDeviceToken`; web 404 or 410); the device was not
  used for 90 days; the person is deleted. A blocked person or an inactive firm or membership keeps
  the row and gets nothing.
- A token belongs to one person at a time (Ruling 313): registering a token another row holds
  replaces that row; after every sign-in and app start the client syncs what the device holds.
- Outbox (Ruling 321): one `push` row per notice per person, with `delivered` (which devices got
  it) so a retry sends only to the devices that failed. Backoff 1, 5, 30, 60 minutes (never sooner
  than a `Retry-After`); 5 tries; `notify_send_failed` once a day. A web push carries a `Topic`, an
  APNs push an `apns-collapse-id` and an FCM push a `collapse_key` (the notice id).
- Credential errors (401/403, FCM `SENDER_ID_MISMATCH` and APNs `DeviceTokenNotForTopic`, a wrong
  bundle id) raise `push_sender_refused` (once a day, the error class and channel only), retry and
  keep the row (Ruling 332). Any other FCM 404 is an ordinary failure. After an APNs 401/403 the
  provider token is made again at most once per 20 minutes.
- The APNs HTTP/2 session is closed after 5 idle minutes and never reused after a timeout, a
  transport error or GOAWAY (Ruling 333).
- `push_unknown_host` is raised at most once a day in total, naming the first host (Ruling 334).
- Caps count a message once it reached any device (Ruling 336).
- Rich alerts (Ruling 331): a push may carry an image on a catalogue photo host; no notice uses it
  yet.

## 6. Owner switch-on

Nothing below is needed to build or to pass the gate. Until it is done, push stays off and
invisible.

**Common (both VMs)**

1. FortiGate, core VM outbound 443 to (the full list is in `infra/README.md`): `fcm.googleapis.com`, `oauth2.googleapis.com` (Android);
   `api.push.apple.com` (and `api.sandbox.push.apple.com` only for a development build) (iPhone);
   `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`,
   `*.push.apple.com`, `*.notify.windows.com` (web).
2. Privacy notice and store forms: name the push token (a device identifier kept until the person
   switches push off, logs out, or the device is unused for 90 days) and that Google, Apple, Mozilla
   and Microsoft carry the notice text.

**Android**

1. A Firebase project on the company Google account; add the Android app `in.gronext.my`; download
   `google-services.json`. Keep it outside the repository; give its path to the build as
   `GOOGLE_SERVICES_FILE`.
2. Firebase Cloud Messaging API (V1) on; a service account with the "Firebase Cloud Messaging API
   Admin" role; download its JSON key. Put it on the core VM outside the repository (mode 0600,
   owned by the worker's user), mount it into the worker and set `FCM_SERVICE_ACCOUNT_FILE`.
3. Build with `APP_PUSH=on` in the environment of the local build (`docs/deploy/app-release.md`;
   there is no `eas.json` since Ruling 512).

**iPhone**

1. The company Apple Developer account (D-U-N-S, already carried from plan 11), with the Push
   Notifications capability on the App ID `in.gronext.my`.
2. Keys → create an APNs authentication key (`.p8`); note its key id and the team id. Put the file
   on the core VM outside the repository (mode 0600), mount it into the worker and set
   `APNS_KEY_FILE`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID=in.gronext.my`,
   `APNS_ENV=production`. The `.p8` can be downloaded only once: keep a sealed copy.
   Check before the first send: `APNS_ENV` must match the build type. `production` is for preview
   (TestFlight) and store builds. `sandbox` is only for a development build run from Xcode. A mismatch makes APNs answer `BadDeviceToken`, and that deletes the iPhone
   subscriptions it touches (Ruling 332).
3. The build with `APP_PUSH=on` carries the push entitlement (`aps-environment`).
4. Later (Ruling 331): images on an iPhone need a Notification Service Extension (native target).

**Switch the app on**

1. `core.env`: `NOTIFY_PUSH=direct` and the six settings above. `dmz.env`: `PUSH_APP=on`. Restart
   the worker first, then the API.

**Web**

1. On the core VM, once: `docker compose -f infra/compose/core.yml run --rm --no-deps sync-worker
node dist/cli/vapid-keys.js`; put both lines into `core.env`. Keep a sealed copy with the other secrets: losing the private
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
- A wrong service account or APNs key raises `push_sender_refused` to the alert numbers within a
  day.

**To stop sending:** `NOTIFY_PUSH=off` (app) / `WEB_PUSH=off` (web) in `core.env`, then recreate the worker. Only
these stop pushes: the worker sends to every registered phone while its sender is on. Within 5 minutes the heartbeat
says off and the API stops offering push too.

**`PUSH_APP=off` / `PUSH_WEB=off` alone does not stop pushes** (push review 09-12-2026, finding 10). It only stops
the API offering push on that channel: `features.push` is false at the next `/me`, the app asks no one and
registers no new phone, and every `/v1/push/*` route answers 404 (also `DELETE`). Phones already registered keep
getting pushes while the worker's sender is on. Use it to pause new registrations, never to stop sending; to stop
for good set both (`NOTIFY_PUSH=off` and `PUSH_APP=off`). Subscriptions stay in the database and are used again
when it is switched back on; delete them with `DELETE FROM auth.push_subscription` if the switch-off is for good.
