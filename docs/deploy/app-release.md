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

## Retiring an old app version

Set `MIN_APP_VERSION` (DMZ env) to the oldest version still allowed. Older apps get HTTP 426 `app_upgrade_required` on every call and show the "Update myGroNext" screen (Rulings 225, 226). Raise it only after the new version is live in both stores.
