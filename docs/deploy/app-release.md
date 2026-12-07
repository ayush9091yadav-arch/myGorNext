# App release: in-house builds and self-hosted signed updates (Plan 11, Rulings 223-228, 512)

> **Where to start.** The step-by-step checklist (versions, signing keys by role, TestFlight and Play, reviewer sign-in, OTA on the R440) is [Mobile app release](../operations/mobile-release.md). This page is the full reference behind it: every build setting, the update server routes and the rollout rules.
>
> **Server paths.** Where this page says `infra/compose/dmz.yml`, "the DMZ env file" or "the core env file", the live R440 has one compose file (`/srv/mygronext/deploy/compose.r440.yml`) and one settings file (`/srv/mygronext/config/r440.env`). The update folder is `/srv/mygronext/app-updates`, mounted read-only into the API at `/srv/app-updates`; the routes stay off until `APP_UPDATES_DIR=/srv/app-updates` is set in `r440.env` (it is empty on the live server on 4 December 2026). There is no Cloudflare in front, so the edge cache and rate-limit rules of the go-live checklist do not apply.

Owner decision (Ruling 512, 02-12-2026): myGroNext never uses an Expo account or EAS. Nothing in this repository calls `eas-cli`, `u.expo.dev` or any Expo cloud service. We build the apps on our own machines, sign the store uploads with our own keys, and serve over-the-air (OTA) updates from our own server. The key that signs updates never leaves an offline machine, and the server holds no secret that could make a phone accept an update.

Nothing here can ship until the owner has the company Apple and Google developer accounts (D-U-N-S) and the keys of "One-time setup" below. Until then the app is built and tested locally (Expo web, an Android debug build) and partners use the web (PWA install) as the fallback (roadmap B10).

## How it fits together

```
 owner's machine (offline key)                     the server
 ------------------------------                    -----------------------------
 expo export  ->  manifests per platform           GET /v1/public/app-updates/manifest
 sign each manifest with the PRIVATE key   ----->  GET /v1/public/app-updates/assets/<hash>
 upload folder (OTA_OUT_DIR)  --copy by hand-->    APP_UPDATES_DIR (read-only mount)
                                                   (no private key, never signs)

 phone: asks the manifest URL with expo-channel-name / expo-platform / expo-runtime-version,
        checks the signature against the CERTIFICATE built into the app, then downloads assets
        by hash (each hash is in the signed manifest).
```

## One-time setup (owner)

1. **OTA key pair, on an offline machine** (the tool is a local command of the `expo-updates` package; it talks to nobody):
   `npx expo-updates codesigning:generate --key-output-directory <offline dir> --certificate-output-directory <dir> --certificate-validity-duration-years 10 --certificate-common-name "myGroNext OTA"`
   - The private key stays on that machine, mode 600, with a second offline copy (encrypted USB, sealed). Losing it means no OTA until a new store build carries a new certificate; leaking it means anyone can push code to every phone. Treat it like the Play upload key.
   - The certificate is public. Its path is `OTA_CERTIFICATE_PATH` for staging and production builds and for publishing (a production build refuses the committed dev certificate). Keep a copy outside the repository.
   - The publisher refuses a private key that is inside the repository, not a regular file, or readable by group or others (`chmod 600`), and refuses a key that is not the pair of the certificate.
2. **Android upload keystore** (once, any secure machine): `keytool -genkeypair -v -storetype PKCS12 -keystore /secure/mygronext-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000`, then `chmod 600` it. Keep it and its passwords outside the repository, backed up twice. In Play Console enrol the app in **Play App Signing**: Google holds the real app signing key, our keystore is only the upload key, and a lost upload key can be reset by Google support (a lost app signing key cannot).
3. **Apple**: in Xcode, Settings, Accounts, sign in with the company Apple ID; Xcode creates and keeps the distribution certificate and provisioning profiles in the Mac's keychain (`-allowProvisioningUpdates`). Create the App ID `in.gronext.my` (Push Notifications capability for push) and the App Store Connect record. For uploads create an App Store Connect API key (`.p8`) kept outside the repository, or use Transporter signed in by hand. Back up the keychain items (export the distribution certificate as `.p12`, password-protected, offline).
4. Store listing texts, privacy labels / data-safety form, the privacy URL, and the reviewer's sign-in (see "Reviewer sign-in" below, Ruling 525).
5. On the server: the folder for `APP_UPDATES_DIR` (see "Server setup").

## Profiles and channels

`APP_ENV` picks the profile; there is no other switch.

| Profile       | `APP_ENV`     | Use                                       | Channel      | API                              | Updates                          |
| ------------- | ------------- | ----------------------------------------- | ------------ | -------------------------------- | -------------------------------- |
| `development` | `development` | debug APK / iOS simulator for the team    | none         | `API_BASE_URL` or the default    | off (`OTA_UPDATES_URL` not used) |
| `preview`     | `staging`     | internal testers: release APK, ad-hoc iOS | `staging`    | `API_BASE_URL` (https, required) | `OTA_UPDATES_URL` required       |
| `production`  | `production`  | store                                     | `production` | `API_BASE_URL` (https, required) | `OTA_UPDATES_URL` required       |

`runtimeVersion` is the native runtime of the installed store build, pinned as `NATIVE_RUNTIME_VERSION` in `app.config.ts` (now `1.0.1`): an OTA only reaches builds with that runtime. A JavaScript-only update raises `version` alone (1.0.2 ships over the air to the 1.0.1 build, so the `rollout` / `rollback` / `list` commands below take the runtime `1.0.1`, not the app version). Any change to native modules, permissions or the native app config needs a new store build: raise `version` and set `NATIVE_RUNTIME_VERSION` to it.

**Security rule (review 05-12, M2): any security fix in JavaScript raises the app `version` (and so the `runtimeVersion`) in the same release.** Update signatures cover the manifest, but they carry no expiry. A signed old bundle with a known hole stays installable on phones of its own `runtimeVersion` for ever. The policy is `{ policy: 'appVersion' }` in `app.config.ts`, so the runtime version is always the app version: raising `version` is what makes the policy true. Phones that still hold the old version never receive the fixed bundle by OTA. They must update from the store, and `MIN_APP_VERSION` (426 `app_upgrade_required`) stops serving the old builds. An old signed bundle can no longer be applied to a new build, because its `runtimeVersion` does not match. Keep the OTA signing key offline (`scripts/ota-publish.ts` refuses a key inside the repository).

*Exception while the 1.0.1 store build is current (Schemes release):* `runtimeVersion` is pinned to the binary's `1.0.1` (`NATIVE_RUNTIME_VERSION`), not to `version`, so the 1.0.2 bundle (which also carries the JavaScript security fixes of the 04-12 mobile hardening) reaches installed 1.0.1 phones. The cost is the one this rule describes: a bundle signed for runtime `1.0.1` stays installable on those phones, so publish a newer bundle for every later fix and never sign a bundle with a known hole for that runtime. The next store build moves both back to the app version.

Build settings (environment of the build, never committed):

- `API_BASE_URL`, `OTA_UPDATES_URL` (the manifest address, e.g. `https://my.gronext.in/v1/public/app-updates/manifest`, https only), `OTA_CERTIFICATE_PATH`.
- `ANDROID_VERSION_CODE` (Play needs a higher whole number for every upload; required for the production Android build) and `IOS_BUILD_NUMBER` (likewise for App Store Connect).
- `APP_PUSH`, `GOOGLE_SERVICES_FILE` (below).

`app.config.ts` refuses the build before anything is made when the help number, privacy texts, API address, update address, certificate, build numbers or Firebase file are not right.

## Building

Android (any machine with JDK 17 and the Android SDK):

```
cd apps/mobile
API_BASE_URL=https://my.gronext.in OTA_UPDATES_URL=https://my.gronext.in/v1/public/app-updates/manifest \
OTA_CERTIFICATE_PATH=/secure/ota-certificate.pem ANDROID_VERSION_CODE=12 \
ANDROID_KEYSTORE_PATH=/secure/mygronext-upload.jks ANDROID_KEYSTORE_PASSWORD=... \
ANDROID_KEY_ALIAS=upload ANDROID_KEY_PASSWORD=... \
  pnpm build:android production        # or: preview, development
```

It runs `expo prebuild` and Gradle with `scripts/android-signing.init.gradle`, which signs from those environment variables (nothing is written into the generated `android/` folder, no password is on a command line). The file lands in `apps/mobile/build-out/` (`myGroNext-production.aab` to upload to Play Console, internal testing first). The script refuses a keystore inside the repository, a missing or group/other-readable keystore, and missing passwords. Check the signer afterwards: `keytool -printcert -jarfile build-out/myGroNext-production.aab` must show the upload key, not "Android Debug". Only Gradle gets the keystore and its passwords: `expo`, CocoaPods and `xcodebuild` (and the publisher's `expo export`) run without any signing secret in their environment (`withoutSigningSecrets` in `scripts/safe-files.ts`).

iPhone and iPad (on the owner's Mac with Xcode and CocoaPods only; this cannot be run or tested on the Linux development machines, so the first run on the Mac is its real test):

```
cd apps/mobile
APPLE_TEAM_ID=ABCDE12345 IOS_BUILD_NUMBER=12 API_BASE_URL=https://my.gronext.in \
OTA_UPDATES_URL=https://my.gronext.in/v1/public/app-updates/manifest OTA_CERTIFICATE_PATH=/secure/ota-certificate.pem \
  pnpm build:ios production            # or: preview (ad-hoc), development (simulator)
```

It runs `expo prebuild`, `pod install`, `xcodebuild archive` and `xcodebuild -exportArchive` (generated ExportOptions plist, automatic signing), and leaves the `.xcarchive` and the `.ipa` in `apps/mobile/build-out/`. Upload the production `.ipa` with Transporter or `xcrun altool --upload-app` (App Store Connect API key), then TestFlight, then review. If the script fails on the Mac, the same steps by hand are: `npx expo prebuild --platform ios`, open `ios/*.xcworkspace` in Xcode, Product, Archive, Distribute App.

`pnpm build:*` and `expo prebuild` write `android/` and `ios/` into `apps/mobile`; they are git-ignored, regenerated on every build, and never edited by hand.

## Publishing an update (JavaScript and assets only)

An update is signed on the owner's machine at publish time, written to an upload folder, and copied to the server by hand. The publisher exports with the same environment as a store build of that channel, so use the same `API_BASE_URL`, `OTA_UPDATES_URL`, `OTA_CERTIFICATE_PATH` and `APP_PUSH` as the build the phones have (a different value would change the app config the update carries).

```
cd apps/mobile
export OTA_PRIVATE_KEY_PATH=/secure/offline/ota-private.key OTA_CERTIFICATE_PATH=/secure/ota-certificate.pem
export OTA_UPDATES_URL=https://my.gronext.in/v1/public/app-updates/manifest API_BASE_URL=https://my.gronext.in
export OTA_OUT_DIR=$HOME/ota-uploads            # absolute; accumulates across publishes; default apps/mobile/dist-ota
```

1. **Staging first:** `pnpm ota:staging "message"` publishes to the `staging` channel at 100 %. Copy the folder to the server (below), open a preview build, check the update arrives and the app works.
2. **Production, staged rollout:** `pnpm ota:production "message"` publishes at 10 % (`OTA_ROLLOUT=<1-100>` to change). The group id is printed; `pnpm ota list production <runtime>` lists what is in the folder.
3. **Raise the rollout** after a day without reports: `pnpm ota rollout production 0.2.0 <group id> 50`, then 100. This changes only the stored percentage (`meta.json`); the signed bytes do not change and nothing is re-signed. Copy the folder again. A device that was in at 10 % stays in at 50 %.
4. **Rollback:**
   - Republish an earlier bundle as a new update: `pnpm ota rollback production 0.2.0 <earlier group id>`. It copies that group's manifests, gives them a new id and a new time, and signs them now, so phones that took the bad update move to it (phones take the newest `createdAt`). Rolls out to 100 %.
   - Or send phones back to the bundle inside their store build: `pnpm ota rollback-embedded production 0.2.0` (a signed `rollBackToEmbedded` directive).
     Copy the folder to the server in both cases.

How a device is picked for a staged rollout: a stable hash of the device's `eas-client-id` header (the id expo-updates sends on its own; it is not an Expo account) and the update id, so a device keeps its answer and a higher percentage only adds devices. A request without that header is served to everyone.

The script refuses a key path inside the repository, a missing file, a key readable by group or others, and a key that does not match the certificate. It verifies every signature it makes against the certificate before writing anything.

### Copying the upload folder to the server (by hand; documented only)

Assets first, so no manifest can point at a file that is not there yet; the `current.json` pointers last, so a half-copied update is never offered. Never use `--delete` (old assets are needed for rollbacks). The server folder is the `APP_UPDATES_HOST_DIR` below.

```
rsync -rt  "$OTA_OUT_DIR"/assets/  <server>:<APP_UPDATES_HOST_DIR>/assets/
rsync -rt --exclude current.json "$OTA_OUT_DIR"/updates/  <server>:<APP_UPDATES_HOST_DIR>/updates/
rsync -rt --include '*/' --include current.json --exclude '*' "$OTA_OUT_DIR"/updates/  <server>:<APP_UPDATES_HOST_DIR>/updates/
```

(or any copy that keeps this order). Files must be readable by the API container's user.

## Server setup (once, by the operator)

- In the two-VM plan, `infra/compose/dmz.yml` mounts `${APP_UPDATES_HOST_DIR:-./app-updates}` read-only at `/srv/app-updates` in every API replica (on the R440: `/srv/mygronext/app-updates`, see the note at the top); `APP_UPDATES_DIR=/srv/app-updates` (in `infra/env/dmz.env`) switches the routes on. Empty = the routes answer 404 and the apps simply find no update.
- The API only reads that folder; it holds no key and does not sign. If the folder were replaced by an attacker, phones would reject anything not signed by our offline key.
- **The channel is in the signed bytes** (security review 02-12-2026, L2). The publisher writes `metadata: { "channel": "<staging|production>" }` into every signed manifest and `extra: { "channel": ... }` into every signed directive (a rollback republish keeps it). The server serves an update only when the channel in its signed bytes equals the `expo-channel-name` asked for; the unsigned `meta.json` alone is not trusted. So a validly signed staging update copied (by mistake or by someone with write access to the folder) under `production/` is never served to production phones: the server logs "app update store is damaged" and answers 204. An update signed before this change has no channel in its bytes and is not served either: publish it again.
- **What the channel binding does not cover.** Someone with write access to the folder can still point `current.json` back at an _older_ signed update of the same channel, or edit the unsigned rollout percentage. Keep the host folder owned by root and read-only to everything but the copy step, and after each copy run a check that every `manifest.json` and `directive.json` verifies against the certificate and names its own folder's channel. For a stronger split, a **separate staging key pair** (its own certificate, set as `OTA_CERTIFICATE_PATH` for `preview` builds only) makes a staging update fail the signature check on a production phone even if the server were taken over; it costs a second offline key to keep. Optional; not required by the binding above.
- Routes (public, no session; cloudflare and nginx pass them as for the other `/v1/` paths):
  - `GET /v1/public/app-updates/manifest`: needs `expo-protocol-version: 1`, `expo-platform` (`ios` or `android`), `expo-runtime-version` (x.y.z) and `expo-channel-name` (`staging` or `production`); anything else is 400. Answers `multipart/mixed` with one part (`manifest`, or `directive` for a rollback to the embedded bundle) whose `expo-signature` part header holds the publish-time signature, or `204` with the protocol headers when nothing is published for that platform, runtime and channel (or the device is outside the rollout). Headers: `expo-protocol-version: 1`, `expo-sfv-version: 0`, `cache-control: private, no-cache, max-age=0`.
  - `GET /v1/public/app-updates/assets/<sha256 base64url>`: the file stored under that hash, `cache-control: public, max-age=31536000, immutable`. The name must be exactly 43 base64url characters before any path is built, so no `..`, slash, dot or encoded form can reach the file system; a symlink or directory is never served.
- Why the API serves the assets rather than an nginx `location`: the validation (43-character hash, regular file only) sits in one place under test, nothing in the nginx template or its CSP changes, no extra read-only mount is needed in the web container, and the asset sizes (a few MB, immutable and cacheable at the edge) are well within what the API can stream. If the update traffic ever grows, an nginx `location /v1/public/app-updates/assets/ { alias ...; }` on the same mount is a drop-in replacement (the hash-named files are the same).
- Check from the server's own network after a copy (no phone needed): `curl -si -H 'expo-protocol-version: 1' -H 'expo-platform: android' -H 'expo-runtime-version: 0.2.0' -H 'expo-channel-name: staging' -H 'accept: multipart/mixed' https://my.gronext.in/v1/public/app-updates/manifest | head -20`.
- Back up the folder with the rest of the server data (it is also reproducible from the publisher's `OTA_OUT_DIR`, which is the primary copy; keep that one backed up too).

## Push (plan 15, Rulings 323, 328, 329)

Version 0.2.0 is the first build that can carry push. Push is built in only with `APP_PUSH=on`. Without it the build has no notifications plugin and blocks `POST_NOTIFICATIONS`, `WAKE_LOCK` and `com.google.android.c2dm.permission.RECEIVE`. Every build blocks `RECEIVE_BOOT_COMPLETED` (the app schedules no local notification), the launcher-badge permissions and the install-referrer permission (Ruling 335).

- `APP_PUSH=on`: adds `expo-notifications` (white notification icon, channel `alerts`, the iOS `aps-environment` entitlement: `production` for preview and production builds), `extra.push`, and unblocks `POST_NOTIFICATIONS` only.
- `GOOGLE_SERVICES_FILE`: Firebase's `google-services.json` for the Android app `in.gronext.my`, by absolute path outside the repository. It is wired in only while `expo prebuild` runs (`apps/mobile/plugins/google-services.ts`), so the path is not written into the app's embedded config (review L1). Required for a preview or production build with `APP_PUSH=on`; refused without it.
- The app sends the phone's own token (FCM on Android, APNs on iPhone) to the API; the worker sends straight to Google and Apple. No Expo push token and no Expo account are involved (Ruling 512).
- iPhone: the App ID `in.gronext.my` needs the Push Notifications capability; Xcode's automatic signing then makes a provisioning profile with it. The APNs `.p8` key is for the worker (`docs/push-contract.md`), not for the build.
- Permission check before submitting (Ruling 335): `aapt2 dump permissions` on the release APK must list only:
  - INTERNET, ACCESS_NETWORK_STATE, VIBRATE, DETECT_SCREEN_CAPTURE, and the app's own `in.gronext.my.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`;
  - with `APP_PUSH=on`, also `POST_NOTIFICATIONS`, `WAKE_LOCK` and `com.google.android.c2dm.permission.RECEIVE` (Firebase messaging).

  Every 0.2.0 build links firebase-messaging, ShortcutBadger and the install-referrer library through `expo-notifications`. `blockedPermissions` removes their permissions; a new one appearing means a dependency changed. Debug builds also show SYSTEM_ALERT_WINDOW and ACCESS_LOCAL_NETWORK (dev menu and dev server only).

```
cd apps/mobile
APP_PUSH=on GOOGLE_SERVICES_FILE=/secure/google-services.json ANDROID_VERSION_CODE=12 \
  API_BASE_URL=https://my.gronext.in OTA_UPDATES_URL=... OTA_CERTIFICATE_PATH=<prod cert> \
  ANDROID_KEYSTORE_PATH=... ANDROID_KEYSTORE_PASSWORD=... ANDROID_KEY_ALIAS=... ANDROID_KEY_PASSWORD=... \
  pnpm build:android production
```

Then raise `MIN_APP_VERSION` only when push must reach everyone; 0.1.0 builds keep working without push.

## Retiring an old app version

Set `MIN_APP_VERSION` (DMZ env) to the oldest version still allowed. Older apps get HTTP 426 `app_upgrade_required` on every call and show the "Update myGroNext" screen (Rulings 225, 226). Raise it only after the new version is live in both stores.

## Reviewer sign-in (Ruling 525)

Apple and Google reviewers cannot receive the WhatsApp code and are outside India. For them there is
one number with a fixed code, which works **only while the owner has switched it on in Sales
Connect**. Every other number is unaffected.

**Once, on the server (operator):**

1. Pick a mobile number GroNext holds for the review (it must not be any partner's number).
2. Choose a code of the app's code length (6 digits; not one digit repeated, not a run like
   123456). On any machine with the repository, make its hash (the code is read from the keyboard,
   never from the command line, and is not printed):
   `pnpm --filter @mygronext/api review-code:hash`, type the code, Enter, Ctrl-D.
3. In the DMZ env file (on the R440: `r440.env`, and both names must also be listed under the `api` service in `compose.r440.yml`) set `REVIEW_LOGIN_PHONE=+91XXXXXXXXXX` and `REVIEW_LOGIN_CODE_HASH=scrypt:…`
   (the line printed), then restart the API. Both or neither: one alone refuses to start. Keep the
   code itself in the password manager only.
4. In the core env file (`r440.env` on the R440) set `CONTACT_FEED_URL=https://<sales connect>/api/method/sales_connect.portal.contact_feed?v=1`
   (signed with the catalogue keys) and restart the worker. Without it the reviewer sign-in stays off.
5. Seed the demo store against the production database, from a checkout with the worker built
   (`pnpm build`), with `DATABASE_URL_SYNC` of the production database (TLS, as the worker's):
   `REVIEW_DEMO_ALLOW_PRODUCTION=yes REVIEW_LOGIN_PHONE=+91XXXXXXXXXX pnpm --filter @mygronext/sync-worker review:seed`.
   It creates "Demo Partner" (`C-REVIEW-0001`, flagged demo: no prices, orders never sent to Sales
   Connect, nothing from SAP), its Owner on that number (no privacy pre-accepted) and synthetic
   account data. Re-running it is safe.

**Each review (owner):**

1. Sales Connect, Settings, myGroNext section: tick **Allow app store reviewer login** and set the
   **until** date (a few days after the expected review). It takes effect within 5 minutes.
2. App Store Connect, the version, App Review Information, Sign-In Information: tick "Sign-in
   required"; **User name**: the 10-digit number (without +91); **Password**: the code. Notes:
   "Enter the mobile number on the sign-in screen and tap Continue. No message is sent to this
   demo number: on the next screen type the code given as the password. The account is a demo
   business with sample data; prices show as 'price on request' and orders are not processed."
3. Play Console, App content, App access: "All or some functionality is restricted", add
   instructions with the same number, code and note.
4. **Switch it off in Sales Connect as soon as the app is approved** (or let the until date pass).
   The reviewer's sessions end at their next request; the number then behaves like any other
   number. Also off at once: unset the two env keys and restart the API.

What the reviewer sees: the privacy notice, then the demo business. Turnstile and the India rule
are skipped for this number only while it is switched on; the sign-in limits (codes per minute and
per day, wrong-code locks) apply as for anyone. Each sign-in is in the audit log as `login.review`.
