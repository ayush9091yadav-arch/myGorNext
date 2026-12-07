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

| Number                | Where                                                      | Rule                                                                                                                                                                                                                                                                              |
| --------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App version `x.y.z`   | `apps/mobile/app.config.ts` (`version`) and `package.json` | Raise it for any change to native modules, permissions or app config. Store builds are cut from a `release/x.y.z` branch (branches `release/0.3.0` and `release/1.0.1` exist; `main` carries `0.2.0`). The version the phone reports is sent on every request as `X-App-Version`. |
| `runtimeVersion`      | the native runtime of the installed store build (`NATIVE_RUNTIME_VERSION`, now `1.0.1`); normally the same as the app version | An over-the-air update reaches only phones of the **same** runtime. 1.0.2 (Schemes) is JavaScript only and ships over the air to the 1.0.1 build, so it is published for runtime `1.0.1`. A new store build sets both to its version. |
| Android `versionCode` | build setting `ANDROID_VERSION_CODE`                       | A whole number; Play needs a higher one for **every** upload. Required for a production Android build. The first store build used 1.                                                                                                                                              |
| iOS build number      | build setting `IOS_BUILD_NUMBER`                           | Higher for every App Store Connect upload of the same version.                                                                                                                                                                                                                    |
| `MIN_APP_VERSION`     | `r440.env` (API)                                           | The oldest app version the API still serves. Live: `0.1.0`.                                                                                                                                                                                                                       |

**Which version is in which store is not recorded in the repository.** Write it in the audit log when you submit.

### Retiring old versions with `MIN_APP_VERSION`

An app below `MIN_APP_VERSION` gets HTTP 426 `app_upgrade_required` on every call and shows the "Update myGroNext" screen. The website is not affected (it sends no version header). Health checks stay open. Steps:

1. Ship the new version to **both** stores and wait until it is live (review takes days; the old app keeps working meanwhile).
2. Set `MIN_APP_VERSION=<x.y.z>` in `r440.env`, `check-config-api`, `./dc.sh up -d --wait api` ([Release](release.md)).
3. To undo at once: set `0.0.0` (check off) and recreate the API.

Raise it only when push or a fix must reach everyone. A stuck store sees a hard stop, so give notice.

## Signing keys

Contents never appear in documents, chats or Git. This table says only **what, role, and where**.

| Key                                                          | Role                                                                         | Where it lives                                                                                                                                                 | If lost                                                                    |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **OTA signing key** (private)                                | Signs every over-the-air update. Pair of the certificate built into the app. | Office PC, secure folder (`ota/`), mode 600, **never on the server or in the repository**. Needs a second offline copy (encrypted USB, sealed).                | No over-the-air updates until a new store build carries a new certificate. |
| OTA certificate (public)                                     | Built into every app; used by the publisher to check its signatures.         | `OTA_CERTIFICATE_PATH` for staging and production builds; a development one is committed under `apps/mobile/certs` and refused for production.                 | Re-create from the key.                                                    |
| **Android upload keystore**                                  | Signs the uploads to Play Console.                                           | Office PC, secure folder (`android/`), passwords in a separate file, mode 600. Back it up twice.                                                               | Google can reset an upload key (Play App Signing).                         |
| Android app signing key                                      | The real signing key.                                                        | **Held by Google** (Play App Signing).                                                                                                                         | Cannot be recovered; this is why Google holds it.                          |
| **Apple distribution certificate and provisioning profiles** | Sign iPhone builds.                                                          | In the Mac's keychain, made by Xcode (automatic signing) from the company Apple ID. Export the certificate as a password-protected `.p12` for an offline copy. | Xcode makes a new one.                                                     |
| App Store Connect API key (`.p8`), optional                  | Lets a script upload builds.                                                 | Outside the repository, on the Mac.                                                                                                                            | Make a new one.                                                            |
| **APNs key (`.p8`)**                                         | The server's key to send push to iPhones.                                    | On the R440 in `/srv/mygronext/push-keys` (mode 600), sealed copy elsewhere (Apple shows it once). Not part of a build.                                        | Create a new key in the developer account.                                 |
| **FCM service account**                                      | The server's key to send push to Android.                                    | The same folder on the R440. `google-services.json` (for the **build**, different file) is kept outside the repository and named in `GOOGLE_SERVICES_FILE`.    | New key in Firebase.                                                       |

The publisher refuses a private key that is inside the repository, readable by group or others, or not the pair of the certificate. The build scripts refuse a keystore inside the repository and give signing secrets only to Gradle.

The first OTA and Android upload keys were made on 3 December 2026 (audit log); keep the offline copies up to date. Whether the offline copies exist is **not verified**.

## Build and submit

All steps on the office PC (Android) or the Mac (iPhone). Build settings are environment variables of the build and are never committed. The full list is in [App release notes: building](../deploy/app-release.md#building).

### Common first

1. The release is merged and the version raised on its `release/x.y.z` branch. The owner has said go.
2. Settings for the build: `API_BASE_URL=https://my.gronext.in`, `OTA_UPDATES_URL=https://my.gronext.in/v1/public/app-updates/manifest`, `OTA_CERTIFICATE_PATH`, the version number setting for the platform, and `APP_PUSH=on` with `GOOGLE_SERVICES_FILE` if the build carries push.
3. The build refuses to start when the help number, the privacy texts, the API address, the update address, the certificate or the build numbers are wrong.

### Android and Google Play

1. `pnpm build:android production` (needs JDK 17, the Android SDK and the keystore settings). It writes `apps/mobile/build-out/myGroNext-production.aab`.
2. Check the signer: `keytool -printcert -jarfile build-out/myGroNext-production.aab` must show the upload key, not "Android Debug".
3. Check permissions with `aapt2 dump permissions` on a release APK against the list in the [app release notes](../deploy/app-release.md#push-plan-15-rulings-323-328-329).
4. Play Console: upload the `.aab` to **Internal testing** first; install from there on a real phone; then promote to Production. Fill the listing, data-safety form and privacy URL once.
5. **App access** (reviewers): "All or some functionality is restricted", with the reviewer number and code (see below).

### iPhone, TestFlight and the App Store

1. On the Mac with Xcode and CocoaPods: `pnpm build:ios production` (needs `APPLE_TEAM_ID`). It archives and exports an `.ipa` into `build-out/`.
2. Upload the `.ipa` with Transporter or `xcrun altool --upload-app` (App Store Connect API key).
3. **TestFlight:** the build appears after processing. Add internal testers (company accounts), install, test sign-in and push.
4. **App Store:** attach the build to a version, fill App Review Information (reviewer sign-in below), submit for review. Release manually after approval.
5. If the script fails, do the same steps by hand: `npx expo prebuild --platform ios`, open the workspace, Product, Archive, Distribute App.

The iOS script was written for the Mac and could not be run on Linux. The first run on the Mac is its real test.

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

Details: [App release notes, reviewer sign-in](../deploy/app-release.md#reviewer-sign-in-ruling-525).

## Over-the-air (OTA) updates

OTA changes JavaScript and assets only. A native change needs a store build and a version raise.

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

## Related

- [Operations overview](README.md)
- [App release notes (full reference)](../deploy/app-release.md)
- [Release the server](release.md)
- [Push contract](../push-contract.md)
- [Disaster recovery: lost keys](disaster-recovery.md#a-key-or-secret-is-lost-or-leaked)
- [Security](../security.md)
