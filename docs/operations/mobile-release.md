# Mobile app release

Who this is for: the person who builds and ships the myGroNext iPhone and Android apps, publishes over-the-air updates, and keeps the signing keys. It is the checklist. The full command reference (every build setting, the update server routes, the rollout maths) is in [App release notes](../deploy/app-release.md); this page does not repeat it.

There is **no Expo account and no EAS** (Ruling 512). Apps are built on our own machines, store uploads are signed with our own keys, updates are signed with our own key and served from our own server. Nothing in the repository calls an Expo cloud service. Push goes straight to Google (FCM) and Apple (APNs).

The same app is also the website (a PWA): stores that do not install the app use `my.gronext.in`, which is not affected by anything on this page.

## The pieces

| Piece         | Where                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| App code      | `apps/mobile` (Expo and React Native)                                                                                                 |
| Build scripts | `apps/mobile/scripts/build-android.ts`, `build-ios.ts` (`pnpm build:android`, `pnpm build:ios`)                                       |
| OTA publisher | `apps/mobile/scripts/ota-publish.ts` (`pnpm ota ...`)                                                                                 |
| App identity  | `in.gronext.my` (iOS bundle id and Android package). iPhone only for the first store release.                                         |
| Update server | The API serves `GET /v1/public/app-updates/manifest` and `/assets/<hash>` from a read-only folder. It holds no key and signs nothing. |

## Versions and what each number means

| Number                | Where                                                                                          | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App version `x.y.z`   | `apps/mobile/app.config.ts` (`version`) and `package.json`                                     | Now `1.1.0`. Raise it for any change to native modules, permissions or app config, and for a JavaScript-only update. The version the phone reports is sent on every request as `X-App-Version`.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `runtimeVersion`      | the native runtime of a store build (`NATIVE_RUNTIME_VERSION` in `app.config.ts`, now `1.1.0`) | An over-the-air update reaches only phones of the **same** runtime. 1.1.0 is a native build (native start-up screen, app attestation: Ruling 533), so its runtime is `1.1.0`. Phones still on the 1.0.1 store build have runtime `1.0.1` (see [After 1.1.0: two runtimes](#after-110-two-runtimes)). A JavaScript-only update raises `version` and leaves the runtime. The "Turn on notifications" reminder and the device report (Ruling 534) are JavaScript only: they use no new native module, so an update carries them. Phones on a build without push never show the reminder; `admin devices:report` counts them. |
| Android `versionCode` | build setting `ANDROID_VERSION_CODE`                                                           | A whole number; Play needs a higher one for **every** upload. Required for a production Android build. The first store build used 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| iOS build number      | build setting `IOS_BUILD_NUMBER`                                                               | Higher for every App Store Connect upload of the same version.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `MIN_APP_VERSION`     | `r440.env` (API)                                                                               | The oldest app version the API still serves. Live: `0.1.0`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

**Which version is in which store is not recorded in the repository.** Write it in the audit log when you submit.

### Retiring old versions with `MIN_APP_VERSION`

An app below `MIN_APP_VERSION` gets HTTP 426 `app_upgrade_required` on every call and shows the "Update myGroNext" screen. The website is not affected (it sends no version header). Health checks stay open. Steps:

1. Ship the new version to **both** stores and wait until it is live (review takes days; the old app keeps working meanwhile).
2. Set `MIN_APP_VERSION=<x.y.z>` in `r440.env`, `check-config-api`, `./dc.sh up -d --wait api` ([Release](release.md)).
3. To undo at once: set `0.0.0` (check off) and recreate the API.

Raise it only when push or a fix must reach everyone. A stuck store sees a hard stop, so give notice.

### After 1.1.0: two runtimes

Until every store has updated from the store, there are phones on two native builds:

| Phones                                    | Runtime | Updates come from                                                                                                                                                                                                      |
| ----------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Store build 1.0.1 (with the 1.0.2 update) | `1.0.1` | Branch `fix/push-tap-switch-1.0.1` (it replaces the bare tag `mobile-1.0.1-last` as the base; publish from a checkout of that branch). Its JavaScript does not use the new native modules. Never merge it into `main`. |
| Store build 1.1.0                         | `1.1.0` | `main`                                                                                                                                                                                                                 |

- `pnpm ota:production` on `main` now publishes for runtime `1.1.0` only. It reaches **no** 1.0.1 phone. Do not publish an update to 1.0.1 phones from `main`.
- A fix that both need is published twice: once from the `fix/push-tap-switch-1.0.1` checkout, once from `main`.
- The 1.0.1 line ends when `MIN_APP_VERSION` is raised to `1.1.0` (below). Plan: 4 weeks after 1.1.0 is in both stores, or when nearly all app requests carry `X-App-Version: 1.1.0`.
- Build 1.1.0 for the stores with the **production OTA certificate** (`OTA_CERTIFICATE_PATH`); the production profile refuses the development one. A store build without the right certificate can never take an update. `OTA_CERTIFICATE_PATH` may be an absolute path outside the repository; `app.config.ts` hands it to Expo relative to `apps/mobile` (Expo joins the path onto the project folder, so an absolute one used to fail prebuild with "File not found"). Check the built app: the Android `AndroidManifest.xml` must carry the `CODE_SIGNING_CERTIFICATE` meta-data.

## Signing keys

Contents never appear in documents, chats or Git. This table says only **what, role, and where**.

| Key                                                          | Role                                                                                 | Where it lives                                                                                                                                                 | If lost                                                                    |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **OTA signing key** (private)                                | Signs every over-the-air update. Pair of the certificate built into the app.         | Office PC, secure folder (`ota/`), mode 600, **never on the server or in the repository**. Needs a second offline copy (encrypted USB, sealed).                | No over-the-air updates until a new store build carries a new certificate. |
| OTA certificate (public)                                     | Built into every app; used by the publisher to check its signatures.                 | `OTA_CERTIFICATE_PATH` for staging and production builds; a development one is committed under `apps/mobile/certs` and refused for production.                 | Re-create from the key.                                                    |
| **Android upload keystore**                                  | Signs the uploads to Play Console.                                                   | Office PC, secure folder (`android/`), passwords in a separate file, mode 600. Back it up twice.                                                               | Google can reset an upload key (Play App Signing).                         |
| Android app signing key                                      | The real signing key.                                                                | **Held by Google** (Play App Signing).                                                                                                                         | Cannot be recovered; this is why Google holds it.                          |
| **Apple distribution certificate and provisioning profiles** | Sign iPhone builds.                                                                  | In the Mac's keychain, made by Xcode (automatic signing) from the company Apple ID. Export the certificate as a password-protected `.p12` for an offline copy. | Xcode makes a new one.                                                     |
| App Store Connect API key (`.p8`), optional                  | Lets a script upload builds.                                                         | Outside the repository, on the Mac.                                                                                                                            | Make a new one.                                                            |
| **APNs key (`.p8`)**                                         | The server's key to send push to iPhones.                                            | On the R440 in `/srv/mygronext/push-keys` (mode 600), sealed copy elsewhere (Apple shows it once). Not part of a build.                                        | Create a new key in the developer account.                                 |
| **Play Integrity service account** (JSON)                    | Lets the API ask Google to decode Play Integrity tokens (app attestation). No roles. | On the R440 as a secret file for the **API** container only (mode 0400), never in the repository.                                                              | New key in Google Cloud; delete the old one.                               |
| **FCM service account**                                      | The server's key to send push to Android.                                            | The same folder on the R440. `google-services.json` (for the **build**, different file) is kept outside the repository and named in `GOOGLE_SERVICES_FILE`.    | New key in Firebase.                                                       |

The publisher refuses a private key that is inside the repository, readable by group or others, or not the pair of the certificate. The build scripts refuse a keystore inside the repository and give signing secrets only to Gradle.

The first OTA and Android upload keys were made on 3 December 2026 (audit log); keep the offline copies up to date. Whether the offline copies exist is **not verified**.

## Build and submit

All steps on the office PC (Android) or the Mac (iPhone). Build settings are environment variables of the build and are never committed. The full list is in [App release notes: building](../deploy/app-release.md#building).

### Common first

1. The release is merged and the version raised on its `release/x.y.z` branch. The owner has said go.
2. Settings for the build: `API_BASE_URL=https://my.gronext.in`, `OTA_UPDATES_URL=https://my.gronext.in/v1/public/app-updates/manifest`, `OTA_CERTIFICATE_PATH`, the version number setting for the platform, and `APP_PUSH=on` with `GOOGLE_SERVICES_FILE` if the build carries push.
3. The build refuses to start when the help number, the privacy texts, the API address, the update address, the certificate or the build numbers are wrong.

### Android and Google Play

1. `pnpm build:android production` (needs JDK 17, the Android SDK and the keystore settings; set `PLAY_CLOUD_PROJECT_NUMBER` so the build can attest). It writes `apps/mobile/build-out/myGroNext-production.aab`.
2. Check the signer: `keytool -printcert -jarfile build-out/myGroNext-production.aab` must show the upload key, not "Android Debug".
3. Check permissions with `aapt2 dump permissions` on a release APK against the list in the [app release notes](../deploy/app-release.md#push-plan-15-rulings-323-328-329).
4. Play Console: upload the `.aab` to **Internal testing** first; install from there on a real phone; then promote to Production. Fill the listing, data-safety form and privacy URL once.
5. **App access** (reviewers): "All or some functionality is restricted", with the reviewer number and code (see below).

### iPhone, TestFlight and the App Store

1. On the Mac with Xcode and CocoaPods: `pnpm build:ios production` (needs `APPLE_TEAM_ID`; from 1.1.0 the App ID must have the **App Attest** capability, see below). It archives and exports an `.ipa` into `build-out/`.
2. Upload the `.ipa` with Transporter or `xcrun altool --upload-app` (App Store Connect API key).
3. **TestFlight:** the build appears after processing. Add internal testers (company accounts), install, test sign-in and push.
4. **App Store:** attach the build to a version, fill App Review Information (reviewer sign-in below), submit for review. Release manually after approval.
5. If the script fails, do the same steps by hand: `npx expo prebuild --platform ios`, open the workspace, Product, Archive, Distribute App.

The iOS script was written for the Mac and could not be run on Linux. The first run on the Mac is its real test.

### What 1.1.0 adds to a build

- **Native start-up screen** (`expo-splash-screen`): the full myGroNext logo (amber "my" + GroNext wordmark, owner 09-12-2026) on white, written into the Android theme and the iOS launch storyboard by `expo prebuild` (settings: `SPLASH` in `app.config.ts`; sizes in [Design tokens](../design-tokens.md#app-start-up-screen-owner-09-12-2026)). Nothing to set. Check on a real phone, light and dark mode, Android 12 or later and an older Android: white screen with the whole word "myGroNext", nothing cut at the edges, then the first screen, no blank frame and no jump.
- **The native start-up screen changes only with a store build.** It is native (Android theme, iOS storyboard), so an over-the-air update can never change it: phones see the new full-logo screen only after they install the next store build (1.1.0). Phones on the 1.0.1 store build keep the system's own launch screen (the launcher icon) until then. The JavaScript `BootScreen` that follows it (`src/security/BootScreen.tsx`, the same art at the same size) is JavaScript, so an update carries it to phones of the same runtime.
- **App attestation** (`@expo/app-integrity`, pinned to one version): no new permission. iPhone builds carry the entitlement `com.apple.developer.devicecheck.appattest-environment` (`production` for `staging` and `production` builds, `development` for a local build). Android builds that should attest need `PLAY_CLOUD_PROJECT_NUMBER` in the build environment.
- Permissions check (`aapt2 dump permissions`): run it on the first 1.1.0 release APK. The two new modules declare no permission in their own manifests, so the list should be the same as for 1.0.1; Google's Play Integrity library is linked in for the first time, so a new line there must be looked at before the upload (add it to `blockedPermissions` if the app does not need it).

- **Search and product page redesign** (owner 11-12-2026, branch `design/home-hero`): JavaScript only. No new native module or permission, so it can ship as an OTA update to the 1.0.1 and 1.1.0 binaries. The photo zoom uses React Native's own touch handling; haptics on add use the optional module (a no-op where the binary lacks it).
- **Native feel, wave 2** (owner 11-12-2026): `expo-haptics`, `expo-blur`, `expo-image`, `react-native-gesture-handler`, `react-native-reanimated` and `react-native-worklets` are dependencies, so the next store build links them. The app never imports them at the top of a file: `src/native/optional.ts` checks the binary for each native half and only then loads the library, with a JavaScript fallback for each. An OTA update built with them therefore runs on the 1.0.1 and earlier 1.1.0 binaries exactly as before. What lights up only in a store build that has them:
  - real haptics: iOS Taptic Engine (light impact on Add, selection tick on the + and − steppers, success and error), Android haptic constants (Confirm, Reject, Segment tick) with no VIBRATE use;
  - the iOS tab bar's real frosted glass (`expo-blur`), in place of the near-white fill;
  - product photos through `expo-image` (disk cache, native cross-fade), in place of React Native's Image and the JavaScript fade;
  - the gesture handler's root view (groundwork for swipe rows and a native stack); Reanimated and Worklets are linked for that later work and draw nothing yet.
  - Not yet added: `react-native-screens` (native stack: real iOS swipe-back, Android predictive back) and `@expo/ui` (native sheets and menus). Their SDK 58 versions are younger than the repository's 7-day `minimumReleaseAge` (pnpm-workspace.yaml), so pnpm refuses them; add them once they clear it (react-native-screens 4.31 from 11-12-2026, @expo/ui 58.1 from 16-12-2026) and before the 1.1.0 build.
  - Check on the first 1.1.0 build: `aapt2 dump permissions` as above (none of these declares a permission), then a tap on Add and on + / − (a tick, not a buzz), the iOS tab bar blurred over a scrolled photo, and a product photo that shows offline after one view.

## App attestation: set up once

Ruling 533. Until all of this is done the app signs in with the security check (Turnstile) exactly as before, so 1.1.0 can ship first and attestation can be switched on later. What it does and the rules: [Security](../security.md#app-attestation-app-sign-in-from-app-110).

### Owner: Apple (company developer account)

1. developer.apple.com, **Certificates, Identifiers & Profiles**, **Identifiers**, `in.gronext.my`: tick **App Attest**, Save. Without it the provisioning profile does not carry the entitlement and the archive fails to sign.
2. On the Mac, the next `pnpm build:ios production` lets Xcode make a new distribution profile (automatic signing). If it complains about the entitlement, delete the old profile in Xcode, Settings, Accounts, Download Manual Profiles, and build again.
3. Note the **Team ID** (Membership details, 10 characters): it is `APPLE_TEAM_ID` for the build (already used) **and** for the API.
4. There is nothing to switch on for "production": TestFlight and App Store builds attest in Apple's production environment because of the entitlement value.

### Owner: Google (Play Console and Google Cloud)

1. Play Console, the app, **Test and release**, **App integrity**, **Play Integrity API**, **Link a Cloud project**: choose the Google Cloud / Firebase project already used for push.
2. Google Cloud console, the same project, **APIs & Services**: enable **Google Play Integrity API**.
3. **IAM & Admin**, **Service accounts**, create `mygronext-play-integrity` with **no roles**. Open it, **Keys**, **Add key**, **JSON**. This file is a secret: hand it to the operator directly (not by e-mail or chat) and delete the download.
4. Play Console, **App integrity**, **App signing**: copy the **App signing key certificate, SHA-256 fingerprint** (not the upload key's). It is `PLAY_SIGNING_CERT_SHA256`.
5. Play Console, **App integrity**, **Play Integrity API**, **Settings**: leave the response encryption managed by Google.
6. Google Cloud console home: note the **Project number** (digits). It is `PLAY_CLOUD_PROJECT_NUMBER` for the Android build. It is public.

Play Integrity only gives a passing verdict to a build **installed from Google Play** (internal testing counts). A sideloaded APK always falls back to the security check.

### Operator: the server

1. Put the JSON key on the server outside the release folder, for example `/srv/mygronext/secrets/play-integrity.json`, mode `0400`, owned by the user the API container runs as. It is for the **API** only (the push key stays with the worker).
2. Mount it read-only into the API container at `/run/secrets/play-integrity.json` and pass the settings below to the API. In the repository's two-VM compose (`infra/compose/dmz.yml`) that is `PLAY_INTEGRITY_HOST_FILE`. **The live R440 compose file (`compose.r440.yml`) is not in the repository: add the mount and the nine settings to its API service by hand**, as was done for the reviewer settings.
3. In the settings file: `APPLE_TEAM_ID`, `PLAY_SIGNING_CERT_SHA256`, `PLAY_INTEGRITY_SA_KEY_FILE=/run/secrets/play-integrity.json`, and once the first attested Android build is in Play, its version code as `PLAY_MIN_VERSION_CODE`. Leave `ATTEST_MODE=off` for now. All settings: [configuration reference](../reference/configuration.md#api-appsapisrcconfigts).
4. The API container must reach `oauth2.googleapis.com` and `playintegrity.googleapis.com` on 443. App Attest needs no outbound call.
5. `check-config-api`, then recreate the API ([Release](release.md)).

### Switching it on, step by step

| Step | Do                                                                                 | Check                                                                                                                                                                                                                                      |
| ---- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | Deploy the API with `ATTEST_MODE=off` (migration 090 runs).                        | Nothing changes. `POST /v1/auth/attest/challenge` answers `{"mode":"off"}`.                                                                                                                                                                |
| 2    | Ship 1.1.0 to TestFlight and Play internal testing, then both stores.              | Sign-in works as before.                                                                                                                                                                                                                   |
| 3    | Set `ATTEST_MODE=observe`, recreate the API.                                       | Sign in on one iPhone and one Play-installed Android. The API log shows `attest.result` with `result: pass` for each ([Logs](logs-and-audit.md#app-attestation-lines-api-log)). An emulator shows no line or a `fail`, and still signs in. |
| 4    | Watch two weeks.                                                                   | At least 98 % `pass` from 1.1.0 phones; read the reasons of the rest.                                                                                                                                                                      |
| 5    | Set `ATTEST_MODE=enforce`, recreate the API.                                       | A normal phone gets its code without the Cloudflare check. A rooted phone or emulator still signs in (a moment slower).                                                                                                                    |
| 6    | 4 weeks later, or when nearly every app request is 1.1.0: `MIN_APP_VERSION=1.1.0`. | Old builds see "Update myGroNext".                                                                                                                                                                                                         |

**To undo at any step:** `ATTEST_MODE=off` (or back to `observe`), recreate the API. No app update is needed; the app reads the mode with each sign-in.

If the Team ID, the signing certificate or the key file is wrong, every proof fails or cannot be checked, and every phone quietly uses the security check: nobody is locked out, but `observe` shows no `pass`. Fix the setting and recreate the API.

## Reviewer sign-in

Apple and Google reviewers are outside India and cannot get a WhatsApp code. For them there is **one number with a fixed code**, which works only while the owner has switched it on in Sales Connect. Every other number is unaffected.

**Once, on the server (operator):**

1. Pick a number GroNext holds for the review (never a store's number).
2. Make the code's hash on any machine with the repository: `pnpm --filter @mygronext/api review-code:hash`, type the code, Enter, Ctrl-D. The code is 6 digits, not one digit repeated and not a run. The output is an scrypt hash. Keep the code itself only in the password manager.
3. In `r440.env` set `REVIEW_LOGIN_PHONE` (`+91...`) and `REVIEW_LOGIN_CODE_HASH`. **Both or neither.** Both names must also be passed to the **API** container in `compose.r440.yml` (they were once only on the worker, so the API refused the reviewer; fixed 3 December 2026). Recreate the API and worker.
4. `CONTACT_FEED_URL` must be set (the contact feed) or the reviewer sign-in stays off.
5. Seed the demo store "Demo Partner" (`C-REVIEW-0001`: demo flag, no prices unless `DEMO_SHOW_PRICES`, orders never sent to Sales Connect, nothing from SAP) with the worker's `review:seed` script. On the R440 the image has no PDF library, so it was run in a one-off worker container from a copy of the repository script, with test documents made on the office PC. A cron line (`*/30 min`, `demo-fresh.sh`) refreshes only the demo store's "last synced" time so its figures never read as stale. Real stores are never touched.

**Each review (owner):**

1. Sales Connect, myGroNext Settings: tick **Allow app store reviewer login** and set the **until** date. It takes effect within 5 minutes.
2. App Store Connect, App Review Information, Sign-In Information: the 10-digit number and the code, with a note that no message is sent to the demo number and the code is typed on the next screen.
3. Play Console, App access: the same number and code and note.
4. **Switch it off in Sales Connect as soon as the app is approved** (or let the date pass). Their sessions end at the next request. Each sign-in is audited as `login.review`.
5. **Demo use** (Ruling 561): while the switch is on, the same number and code also serve presentations. Up to 20 new phones a day, all at once if needed (no per-minute limit, and one phone's code no longer cancels another's). Phones already signed in do not count, and up to 20 phones stay signed in together (Ruling 562; every other login keeps 3). Everyone shares the demo store "Demo Partner".

Details: [App release notes, reviewer sign-in](../deploy/app-release.md#reviewer-sign-in-ruling-525).

## Over-the-air (OTA) updates

OTA changes JavaScript and assets only. A native change needs a store build and a version raise.

### Every OTA bundle is built with push on (lesson of 08-12-2026)

The update bundle carries its own `extra` (the app config at build time). A bundle built **without** `APP_PUSH=on` and `GOOGLE_SERVICES_FILE` has `extra.push` off, and the phone then switched push off in the app. So, for **every** update, on both lines:

- Set `APP_PUSH=on` and `GOOGLE_SERVICES_FILE=<absolute path outside the repository>` in the shell, next to the other settings below. Never publish from a shell that lacks them.
- **Before copying to the server**, compare the new manifest's `extra.expoClient` (in `$OTA_OUT_DIR/updates/<channel>/<runtime>/<group>/manifest.json`, or the `expoClient` block of the signed manifest) with the one of the update that is live now (`current.json` points to it). `extra.push` must be on and the rest (API base URL, channel, version, native settings) must match. Any other difference is a stop: find out why before copying.
- Phones keep an update until the next one replaces it, so a bad bundle that was copied is fixed only by publishing a corrected one (or `pnpm ota rollback`).

### Which checkout publishes which line

- **Runtime `1.1.0` (store build 1.1.0, iPhone and Android):** build from `main` (or from the integration branch that is about to become `main`), always with the settings above. The Android 1.1.0 AAB was built from commit `9c592042` of `fix/push-tap-switch`, which is contained in `main` after the integration merge.
- **Runtime `1.0.1`:** build from a checkout of `fix/push-tap-switch-1.0.1`, with the same settings and the same `extra.expoClient` comparison. It is a separate line; do not merge it into `main`, and port every fix to both.

### Switch the server side on (once)

On the R440 the compose file already mounts `/srv/mygronext/app-updates` read-only at `/srv/app-updates` in the API. **The routes stay off until `APP_UPDATES_DIR=/srv/app-updates` is set in `r440.env`.** It is empty on the live server today (4 December 2026), so the routes answer 404 and the apps find no update. Set it, `check-config-api`, recreate the API ([Release](release.md)). No Cloudflare edge cache or rate limit exists in front of these routes on the R440; the API serves the files itself (`cache-control: immutable`), and the host's network port ran at 100 Mb/s when checked on 3 December, so use staged rollouts.

### Publish

On the office PC, with the same settings as the store build of that channel:

```sh
cd apps/mobile
export OTA_PRIVATE_KEY_PATH=<offline key path> OTA_CERTIFICATE_PATH=<certificate path>
export OTA_UPDATES_URL=https://my.gronext.in/v1/public/app-updates/manifest API_BASE_URL=https://my.gronext.in
export OTA_OUT_DIR=$HOME/ota-uploads                     # keeps every publish; needed for rollbacks
pnpm ota:staging "message"                               # 100 % to the staging channel
pnpm ota:production "message"                            # 10 % to production (OTA_ROLLOUT=1-100 to change)
pnpm ota list production <runtime>                       # what is in the folder
pnpm ota rollout production <runtime> <group id> 50      # then 100, after a day without reports
pnpm ota rollback production <runtime> <earlier group id>   # republish an earlier bundle as a NEW signed update
pnpm ota rollback-embedded production <runtime>          # send phones back to the bundle inside their store build
```

### Copy to the server (by hand, in this order)

Assets first, then manifests, then the `current.json` pointers last, so a half-copied update is never offered. Never use `--delete`: old assets are needed for rollbacks.

```sh
rsync -rt  "$OTA_OUT_DIR"/assets/  shubham@10.0.0.3:/srv/mygronext/app-updates/assets/
rsync -rt --exclude current.json "$OTA_OUT_DIR"/updates/  shubham@10.0.0.3:/srv/mygronext/app-updates/updates/
rsync -rt --include '*/' --include current.json --exclude '*' "$OTA_OUT_DIR"/updates/  shubham@10.0.0.3:/srv/mygronext/app-updates/updates/
```

Check without a phone: `curl -si -H 'expo-protocol-version: 1' -H 'expo-platform: android' -H 'expo-runtime-version: <x.y.z>' -H 'expo-channel-name: staging' -H 'accept: multipart/mixed' https://my.gronext.in/v1/public/app-updates/manifest | head`. Publish to staging first and watch a test phone take it. The folder is not backed up on the server; `OTA_OUT_DIR` on the PC is the primary copy.

The channel (`staging` or `production`) is inside the signed bytes, so a staging update copied under production is never served. The server holds no key: if someone replaced the folder, phones would reject anything not signed by our key.

### When a phone uses an update (Ruling 542)

The app never waits for an update at start-up. It downloads a newer one in the background and restarts into it when
nothing is lost: on the start-up screen, right after a sign-in, or when the person comes back to the app after 5 minutes or
more away while signed in (never during a sign-in, never while the order review screen is open). A fresh install still starts with the code built into the store binary until that
binary carries this (1.1.0 and later).

## Related

- [Operations overview](README.md)
- [App release notes (full reference)](../deploy/app-release.md)
- [Release the server](release.md)
- [Push contract](../push-contract.md)
- [Disaster recovery: lost keys](disaster-recovery.md#a-key-or-secret-is-lost-or-leaked)
- [Security](../security.md)
