# App release: store builds and OTA updates (Plan 11, Rulings 223-228)

Nothing here can run until the owner has the company Apple and Google developer accounts (D-U-N-S), has run `eas init` on the company Expo account, and holds the production OTA key pair. Until then the app is built and tested locally (Expo web, an Android debug build) and partners use the web (PWA install) as the fallback (roadmap B10).

## One-time setup (owner)

1. `eas init` in `apps/mobile` on the company Expo account. Keep the project id: it is `EAS_PROJECT_ID` (never committed; set it in the shell or as an EAS secret).
2. Make the production OTA pair on an offline machine: `npx expo-updates codesigning:generate --key-output-directory <offline dir> --certificate-output-directory <dir> --certificate-validity-duration-years 10 --certificate-common-name "myGroNext OTA"`.
   - The private key stays offline (and a second offline copy). Losing it means no OTA until a new store build carries a new certificate.
   - The certificate is public. Give its path as `OTA_CERTIFICATE_PATH` for production builds (a production build refuses the committed dev certificate).
3. Store listing texts, privacy labels / data-safety form, the privacy URL, and the reviewer's sign-in path (Ruling 231).

## Profiles and channels

| Profile       | Use                                          | Channel      | API                              |
| ------------- | -------------------------------------------- | ------------ | -------------------------------- |
| `development` | debug APK / iOS simulator for the team       | none         | `API_BASE_URL` or the default    |
| `preview`     | internal testers, TestFlight / Play internal | `staging`    | `API_BASE_URL` (https, required) |
| `production`  | store                                        | `production` | `API_BASE_URL` (https, required) |

`runtimeVersion` is the app version: an OTA only reaches builds of the same version. Any change to native modules, permissions or the app config needs a new store build and a version raise (`version` in `app.config.ts`).

## Building

```
cd apps/mobile
EAS_PROJECT_ID=<id> API_BASE_URL=https://my.gronext.in OTA_CERTIFICATE_PATH=<prod cert> \
  npx eas-cli build --profile production --platform all
```

The config refuses the build (before anything is uploaded) when the help number, privacy texts, project id, certificate or API address are not right.

## OTA updates (JavaScript only)

1. Staging first: `OTA_PRIVATE_KEY_PATH=<offline key> pnpm --filter @mygronext/mobile ota:staging "<message>"`. Check on a preview build.
2. Production as a staged rollout: `OTA_PRIVATE_KEY_PATH=<key> OTA_CERTIFICATE_PATH=<cert> pnpm --filter @mygronext/mobile ota:production "<message>"` publishes to 10 % (`OTA_ROLLOUT` to change).
3. After a day without reports: `npx eas-cli update:edit` to raise the percentage to 100.
4. Rollback: `npx eas-cli update:republish --group <previous group id>` on the production channel.

The script refuses a key path inside the repository, a missing file, or a key readable by group or others.

## Push (plan 15, Rulings 323, 328, 329)

Version 0.2.0 is the first build that can carry push. Push is built in only with `APP_PUSH=on`. Without it the build has no notifications plugin and blocks `POST_NOTIFICATIONS`, `WAKE_LOCK` and `com.google.android.c2dm.permission.RECEIVE`. Every build blocks `RECEIVE_BOOT_COMPLETED` (the app schedules no local notification), the launcher-badge permissions and the install-referrer permission (Ruling 335).

- `APP_PUSH=on`: adds `expo-notifications` (white notification icon, channel `alerts`, the iOS `aps-environment` entitlement: `production` for preview and production builds), `extra.push`, and unblocks `POST_NOTIFICATIONS` only.
- `GOOGLE_SERVICES_FILE`: Firebase's `google-services.json` for the Android app `in.gronext.my`, by absolute path outside the repository (an EAS file secret). Required for a preview or production build with `APP_PUSH=on`; refused without it.
- The app sends the phone's own token (FCM on Android, APNs on iPhone) to the API; the worker sends straight to Google and Apple. No Expo push token and no EAS project id are needed for push itself.
- iPhone: the App ID `in.gronext.my` needs the Push Notifications capability; EAS credentials then make a provisioning profile with it. The APNs `.p8` key is for the worker (`docs/push-contract.md`), not for the build.
- Permission check before submitting (Ruling 335): `aapt2 dump permissions` on the release APK must list only:
  - INTERNET, ACCESS_NETWORK_STATE, VIBRATE, DETECT_SCREEN_CAPTURE, and the app's own `in.gronext.my.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`;
  - with `APP_PUSH=on`, also `POST_NOTIFICATIONS`, `WAKE_LOCK` and `com.google.android.c2dm.permission.RECEIVE` (Firebase messaging).

  Every 0.2.0 build links firebase-messaging, ShortcutBadger and the install-referrer library through `expo-notifications`. `blockedPermissions` removes their permissions; a new one appearing means a dependency changed. Debug builds also show SYSTEM_ALERT_WINDOW and ACCESS_LOCAL_NETWORK (dev menu and dev server only).

```
cd apps/mobile
APP_PUSH=on GOOGLE_SERVICES_FILE=/secure/google-services.json EAS_PROJECT_ID=<id> \
  API_BASE_URL=https://my.gronext.in OTA_CERTIFICATE_PATH=<prod cert> \
  npx eas-cli build --profile production --platform all
```

Then raise `MIN_APP_VERSION` only when push must reach everyone; 0.1.0 builds keep working without push.

## Retiring an old app version

Set `MIN_APP_VERSION` (DMZ env) to the oldest version still allowed. Older apps get HTTP 426 `app_upgrade_required` on every call and show the "Update myGroNext" screen (Rulings 225, 226). Raise it only after the new version is live in both stores.
