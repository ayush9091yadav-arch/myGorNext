# App attestation for app sign-in ("B+") — design

Who this is for: the owner, developers and the operator. Date: 07-12-2026. **Status: built for app 1.1.0 and the API (Ruling 533 in [decisions](../decisions.md)), switched off (`ATTEST_MODE=off`) until the owner's set-up is done.** This page is the design as written before the build; where it differs from what was built (how the app learns the mode, the CBOR reader, the per-key counter, the API setting names), the Ruling and [Security](../security.md#app-attestation-app-sign-in-from-app-110) are right.

Related: [Security](../security.md#robot-check), [Planned for the next app release](../roadmap/next-app-release.md#2-app-attestation), [Mobile app release](../operations/mobile-release.md), [Security design 16-11](2026-11-16-partner-portal-security-design.md) (point 13 and section D).

## 1. Summary

- The **app** proves "genuine myGroNext app on a genuine phone" with the phone's own platform check instead of Cloudflare Turnstile: **Apple App Attest** on iPhone, **Google Play Integrity (standard request)** on Android. Our API verifies the proof. The **website keeps Turnstile**.
- Every code request from the app carries a proof bound to a **single-use challenge from our API and to the mobile number**, so a proof cannot be farmed in advance or moved to another number.
- When the platform check is not available (simulator, emulator, Huawei without Google Play, very old phone, Google or Apple outage) or does not pass (rooted or modified phone), the app **falls back to the Turnstile check it has today** (the hidden WebView). Nobody is locked out; the fallback is never weaker than today.
- It ships in the **next native store build** (with the OTA certificate embedded), first in **observe** mode (the API records the verdict and still requires Turnstile), then **enforce** (attested app requests skip Turnstile). Builds 1.0.1/1.0.2 keep using Turnstile until `MIN_APP_VERSION` is raised.
- Native module: **`@expo/app-integrity`** (part of the Expo SDK 58 we already use; builds locally with `expo prebuild`, no Expo account, no EAS).

## 2. Goals and non-goals

Goals:

1. App sign-in without the Cloudflare check on normal phones: "Get code" answers in well under a second (attestation is a few hundred ms; the iPhone key is made once per install).
2. Not weaker than today against people scripting the API to burn WhatsApp codes (each code is a paid template message).
3. Old app builds keep working until they update.
4. No Expo account, no Expo cloud, our own builds and our own OTA server.

Non-goals (separate work, same native build may carry them later): signing every API request with a device key ("device-bound login", item 3 of the next-release page), certificate pinning, blocking rooted phones from reading data.

## 3. Threat model

| Attacker                                                   | What they want                                                        | Today (Turnstile)                                                                                | With this design                                                                                                                                                                                         |
| ---------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Script on a server calling `/v1/auth/otp/request`          | Burn paid WhatsApp messages; lock out real stores (number locks)      | Needs a Turnstile token per request (solver services exist, cost money); then the API limits     | App path needs a real attested device per request. Script falls back to the **web** path (Turnstile), so this is **unchanged, not worse**. The limits below stay the real ceiling.                    |
| Script that claims to be an old app (`X-App-Version: 1.0.1`) | Use the Turnstile app path after enforcement                         | n/a                                                                                              | Same as web: needs Turnstile. Closed for good when `MIN_APP_VERSION` passes the first attested build.                                                                                                     |
| Repackaged or modified app                                  | Skip checks, scrape data                                             | Turnstile only proves "a browser engine solved a challenge"                                      | iPhone: a re-signed app has a different Team ID / bundle, so the attestation fails. Android: `appRecognitionVerdict` is not `PLAY_RECOGNIZED`. Falls back to Turnstile (no better than web).            |
| Real phone used as a token farm (one device, many requests) | Generate many valid proofs and replay them from a bot                | n/a                                                                                              | Each proof is bound to a single-use API challenge **and** the number, valid 5 minutes. A farm must call the real app for every request; per-device and per-key counters (section 6) cap it.            |
| Rooted / jailbroken phone                                   | Hook the app                                                          | Turnstile usually passes                                                                         | Android: no `MEETS_DEVICE_INTEGRITY` → Turnstile fallback. iPhone: App Attest still works on many jailbroken phones (Apple does not promise detection); accepted, the limits still apply.              |
| Replay of a captured proof                                  | Reuse a good proof                                                   | Turnstile tokens are single use at Cloudflare                                                    | Challenge is deleted on first use; App Attest assertion counter must increase; Play Integrity tokens are replay-protected by Google (a second decode returns cleared verdicts).                         |

What really bounds the WhatsApp cost, with or without attestation (unchanged, from [Security](../security.md#login-codes)): a code is **only ever sent to a registered number** (an unknown number gets the same answer and no message); per number 1 per 60 s, 3 per 15 min, 10 per 24 h; per IP 10/h and 30/day and 10 numbers/day; per network 30/h, 100/day; global `OTP_GLOBAL_DAILY_CAP` 2000/day with alerts at 70 % and 90 %. So the worst case is "registered numbers × 10 a day", capped at 2000 a day, whatever the check.

Honest conclusion: attestation makes the **app** fast and removes Cloudflare from it; it does not make the login as a whole harder to script while the website (Turnstile) and the old-app path exist. The OTP limits are, and stay, the cost ceiling. Attestation becomes a real extra control for later actions (payments, device-bound login).

## 4. Flows

### 4.1 Common: the challenge

`POST /v1/auth/attest/challenge` (public, app only: needs `X-App-Version` ≥ the first attested build; rate-limited per IP like the OTP request, 30/hour).

- Body: `{ "platform": "ios" | "android" }`.
- Reply: `{ "challenge": "<32 random bytes, base64url>", "expiresInSeconds": 300 }`.
- Stored in Redis as `attest:ch:<sha256(challenge)>` → `{platform, ipKey, createdAt}`, TTL 300 s, deleted by `GETDEL` on first use (single use). Redis down → the API answers 503 and the app falls back to Turnstile.

The app asks for the challenge when the number step appears (the same warm-up idea as the Turnstile warm-up of 07-12-2026), and again after each use.

The **binding string** the platform check signs is
`clientData = "mygronext-otp-v1|" + challenge + "|" + mobile10`
and `clientDataHash = SHA-256(clientData)`. The API rebuilds it from the request body, so a proof for one number is useless for another.

### 4.2 iPhone: Apple App Attest

Once per install (or after the key is lost):

1. `AppIntegrity.isSupported` — false on the simulator and some old devices → fallback (section 5).
2. `keyId = generateKeyAsync()` — key pair in the Secure Enclave. Keep `keyId` in `expo-secure-store` (it is not a secret, but must survive restarts).
3. On the first code request: `attestation = attestKeyAsync(keyId, clientDataHash)`. Send `attest: { platform: 'ios', kind: 'attestation', keyId, data: attestation, challenge }` with the OTP request.

Every later code request: `assertion = generateAssertionAsync(keyId, clientData)` and send `attest: { platform: 'ios', kind: 'assertion', keyId, data: assertion, challenge }`.

API verification of an **attestation** (Apple's "Validating apps that connect to your server", done offline, no call to Apple):

1. CBOR-decode: `fmt == "apple-appattest"`, `attStmt.x5c` (leaf + intermediate), `authData`.
2. Verify the chain to **Apple App Attestation Root CA** (pinned in the repo, `apps/api/src/auth/attest/apple-root.pem`) with node `crypto.X509Certificate`.
3. `nonce = SHA-256(authData ‖ clientDataHash)` must equal the leaf extension `1.2.840.113635.100.8.2`.
4. `keyId == base64(SHA-256(leaf public key, uncompressed point))`.
5. `authData.rpIdHash == SHA-256("<TeamID>.in.gronext.my")`; `signCount == 0`; `aaguid == "appattest" + 7 zero bytes` (production; `"appattestdevelop"` refused when `ATTEST_ENV=production`); `credentialId == keyId`.
6. Store the public key (section 6) with `counter = 0`. The `receipt` is stored for later fraud metrics, not used now.

Verification of an **assertion**:

1. CBOR-decode `{ signature, authenticatorData }`.
2. `nonce = SHA-256(authenticatorData ‖ SHA-256(clientData))`; verify `signature` (ECDSA P-256) over `nonce` with the stored public key.
3. `rpIdHash` as above; `counter` > stored counter; save the new counter in the same transaction.

Server code: a small module of our own (about 250 lines) using node `crypto` and a CBOR decoder (`cbor-x`, already common, no native code). Libraries such as `node-app-attest` exist; we prefer our own small module so every check above is visible and tested with Apple's published sample vectors.

### 4.3 Android: Play Integrity, standard request

Standard, not classic: a few hundred ms instead of seconds, less battery, Google handles replay; Google says to prefer standard and not to cache classic verdicts.

1. At app start (and when the number step appears): `prepareIntegrityTokenProviderAsync(PLAY_CLOUD_PROJECT_NUMBER)`. The project number is public (built into the app config). Re-prepare on `ERR_APP_INTEGRITY_PROVIDER_INVALID`; at most 5 prepares per minute.
2. On "Get code": `token = requestIntegrityCheckAsync(base64url(clientDataHash))` (`requestHash`, at most 500 bytes; ours is 43). Send `attest: { platform: 'android', kind: 'play', data: token, challenge }`.

API verification:

1. `POST https://playintegrity.googleapis.com/v1/in.gronext.my:decodeIntegrityToken` with `{ "integrity_token": token }`, OAuth2 access token of the service account with scope `https://www.googleapis.com/auth/playintegrity` (cached until 5 minutes before expiry; `google-auth-library` or a 40-line JWT exchange). Timeout 5 s, fail → fallback answer (section 5), never a pass.
2. Require:
   - `requestDetails.requestPackageName == "in.gronext.my"` and `requestDetails.requestHash == base64url(clientDataHash)`;
   - `requestDetails.timestampMillis` within the last 5 minutes;
   - `appIntegrity.appRecognitionVerdict == "PLAY_RECOGNIZED"`, `packageName == "in.gronext.my"`, `certificateSha256Digest` contains our **Play app signing** certificate digest (`PLAY_SIGNING_CERT_SHA256`), `versionCode` ≥ the first attested build;
   - `deviceIntegrity.deviceRecognitionVerdict` contains `MEETS_DEVICE_INTEGRITY` (not only `MEETS_BASIC_INTEGRITY`; `MEETS_STRONG_INTEGRITY` is not required, many cheap phones lack it);
   - `accountDetails.appLicensingVerdict`: `LICENSED` passes; `UNLICENSED` → fallback; `UNEVALUATED` passes only if device and app verdicts pass (it happens when the Play account is not set up), and is logged.
3. Optional verdicts, opt-in in the Play Console, **logged only** in the first release: `recentDeviceActivity.deviceActivityLevel` (a high level on one device suggests a farm), `appAccessRiskVerdict`, `playProtectVerdict`.

Google Cloud project: the **existing Google Cloud / Firebase project already used for FCM push** (one project to look after), linked to the app in the Play Console. A **new, separate service account** `mygronext-play-integrity` with **no IAM roles** (decoding only needs the API enabled in the linked project); its JSON key goes to the R440 as a secret file for the **API** container (the FCM key belongs to the worker; keys are not shared between services).

## 5. Fallback: when attestation is not available or fails

The app always keeps the Turnstile path (the hidden `turnstile.html` WebView, with the warm-up built on 07-12-2026). The decision is in the app and in the API:

| Case                                                                              | Detected by                                                         | What happens                                                                                       | What the person sees                                                   |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| iOS simulator, old iPhone, App Attest unsupported                                 | `isSupported == false`                                              | Turnstile                                                                                          | As today ("Checking security…" only if not warm)                       |
| Android emulator, Huawei/HarmonyOS, phone without Google Play services, no Play Store | prepare/request error (`API_NOT_AVAILABLE`, `PLAY_SERVICES_NOT_FOUND`, …) | Turnstile                                                                                          | As today                                                               |
| Rooted / modified / sideloaded Android                                            | API: verdict fails                                                  | API answers 403 `attest_failed` (no code sent, nothing counted against the number); app retries once with Turnstile | As today, after a short extra wait (under 1 s)                          |
| Google or Apple outage, decode timeout, Redis down                                | API: decode error / 503                                             | Same as above: `attest_unavailable`, app uses Turnstile                                            | As today                                                               |
| Apple `ERR_APP_INTEGRITY_SERVER_UNAVAILABLE` during first attestation             | app                                                                 | Keep the key, use Turnstile now, try attesting again next time                                     | As today                                                               |
| Any other attestation error on iPhone                                             | app / API `attest_failed` for an assertion                          | Delete the key id, make a new key next time; Turnstile now                                          | As today                                                               |

`attest_failed` and `attest_unavailable` do **not** go through `auth.request_otp` (they are rejected before it, like `turnstile_failed`), so they never burn a message and never count against the number. They are counted per IP (an attacker probing fallback still meets the Turnstile path and the IP limits).

The fallback also means we never need a "rooted phones cannot sign in" rule; that matches decision 13 of the 16-11 security design ("no hard block on rooted phones").

## 6. API changes and data stored

Request body (shared contract, `packages/shared/src/auth.ts`): `OtpRequestBody` gains an optional `attest` object; `turnstileToken` becomes optional **for `client: 'app'` only**. Exactly one of them must be present. Web requests are unchanged (Turnstile required).

Server rule in `LoginService.requestOtp` (before `auth.request_otp`, after the India check):

```
if client == 'web'                       -> Turnstile (as today)
if client == 'app' and attest present    -> verify attestation; mode decides (below)
if client == 'app' and only turnstile    -> Turnstile (old builds, and the fallback)
```

`ATTEST_MODE`:

- `off` (default, and in dev/test): `attest` is ignored, Turnstile required for everyone (today's behaviour).
- `observe`: the app sends **both** an attestation and a Turnstile token; the API verifies both, decides on Turnstile only, and logs the attestation result (`attest.result` log line with platform, verdict summary, latency; never the token).
- `enforce`: a passing attestation is enough; a failing one gets `attest_failed`, and the app retries with Turnstile.

The app learns the mode from the existing public app config reply (so we can go back to `observe` or `off` without an app update).

New error codes (troubleshooting page and `docs/auth-contract.md` when built): `attest_failed` (403), `attest_unavailable` (503), `attest_challenge_invalid` (400, expired or reused challenge; app gets a new one and retries once).

New table (migration, `auth` schema, owned by `portal_auth`, no per-store data so no RLS, grants to the auth role only):

```
auth.app_attest_key (
  key_id_hash   bytea primary key,        -- sha256(keyId)
  platform      text  not null check (platform = 'ios'),
  public_key    bytea not null,           -- uncompressed P-256 point
  counter       bigint not null,
  receipt       bytea,
  env           text  not null,           -- production | development
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  uses_24h      int   not null default 0  -- farm signal; > 50 a day is logged and alerted
)
```

Android stores nothing per device (Google keeps the state). Retention: an iPhone key not used for 180 days is deleted by the worker's nightly clean-up; a new key is simply attested again.

Config (API, `docs/reference/configuration.md`): `ATTEST_MODE`, `ATTEST_ENV` (`production` refuses development App Attest keys), `APPLE_TEAM_ID`, `APP_BUNDLE_ID` (`in.gronext.my`), `ANDROID_PACKAGE` (`in.gronext.my`), `PLAY_SIGNING_CERT_SHA256`, `PLAY_INTEGRITY_SA_KEY_FILE` (path to the JSON key, mode 0400, outside the repository; refused by the production checks if missing when the mode is not `off`), `ATTEST_MIN_APP_VERSION`. App build setting: `PLAY_CLOUD_PROJECT_NUMBER` (public). Compose and `compose-env.test.ts` updated as usual. Egress from the API container to `playintegrity.googleapis.com` and `oauth2.googleapis.com` (443) must be allowed; App Attest needs no outbound call.

New public routes go into `apps/api/test/route-registry.ts` (`/v1/auth/attest/challenge` as public, with its own rate-limit tests).

## 7. Old app versions (1.0.1, 1.0.2) and removing Turnstile from the app

- Old builds send only `turnstileToken`; the rule above keeps serving them. In `enforce` mode a script can still pretend to be an old build and use Turnstile, which is exactly the web's strength, so nothing gets weaker.
- The new build makes 1.0.1/1.0.2 obsolete. Plan: publish the store build; leave the old path open for **4 weeks** or until **95 % of active app sessions** report the new version (the API already sees `X-App-Version` on every request; add a daily count per version to the usage report); then raise `MIN_APP_VERSION` to the first attested version. Old builds then see the existing "Update the app" screen (426 `app_upgrade_required`), which is already live behaviour.
- After that, Turnstile in the app is used **only as the fallback** (section 5). The WebView, `turnstile.html` and the site key stay. Removing the fallback entirely would lock out Huawei and emulator users and would make any Google/Apple outage an app outage; we keep it.
- The installed 1.0.1/1.0.2 store builds have **no OTA code-signing certificate embedded**, so they cannot be moved to attestation by an over-the-air update anyway (and attestation is native code). The next store build must be built with `OTA_CERTIFICATE_PATH` set to the production certificate; add a release check that refuses a store build without it (the build already refuses the development certificate).

## 8. Native modules and build

- **`@expo/app-integrity`** (Expo SDK module, versioned with SDK 58): iOS App Attest (`isSupported`, `generateKeyAsync`, `attestKeyAsync`, `generateAssertionAsync`) and Android Play Integrity standard requests (`prepareIntegrityTokenProviderAsync`, `requestIntegrityCheckAsync`), plus Android hardware key attestation for later device-bound login. Autolinked by `expo prebuild`; no EAS, no Expo account, no Expo servers at run time. Expo marks it as new (alpha in earlier SDKs), so pin the exact version and keep our wrapper (`apps/mobile/src/security/attest.ts`) the only place that calls it.
- Alternative if it proves unstable: a small **local Expo module** (`apps/mobile/modules/attest`, Swift ~120 lines over `DCAppAttestService`, Kotlin ~120 lines over `com.google.android.play:integrity`). Same JS interface, so the switch is local.
- iOS entitlement through `app.config.ts`: `ios.entitlements['com.apple.developer.devicecheck.appattest-environment'] = 'production'` (`development` for dev builds). The App ID needs the **App Attest** capability, or the provisioning profile will not carry the entitlement.
- Android: the Play Integrity library is pulled in by the module (Gradle). No new permission.
- New native runtime: raise `version` and `NATIVE_RUNTIME_VERSION` (e.g. `1.1.0`); OTA updates for 1.0.1 and 1.1.0 are published separately from then on.

## 9. One-time owner actions

Apple Developer (company account):

1. Certificates, Identifiers & Profiles → Identifiers → `in.gronext.my` → enable **App Attest** → Save.
2. Let Xcode regenerate the distribution provisioning profile (automatic signing on the Mac does it on the next archive), or regenerate it by hand.
3. Note the **Team ID** (Membership page) for `APPLE_TEAM_ID`.
4. Nothing to enable for "production": the environment is chosen by the entitlement value in the build; App Store and TestFlight builds use production.

Google Play Console and Google Cloud:

1. Play Console → the app → **Test and release → App integrity → Play Integrity API → Link a Cloud project** → choose the existing project used for FCM push.
2. Google Cloud console, same project → APIs & Services → **enable "Google Play Integrity API"**.
3. IAM & Admin → Service accounts → **create** `mygronext-play-integrity` (no roles) → Keys → **Add key → JSON**. Hand the file to the operator for the R440 (`/srv/mygronext/secrets/play-integrity.json`, mode 0400). Never e-mail it; never into the repository.
4. Play Console → App integrity → **App signing** → copy the **App signing key certificate SHA-256** for `PLAY_SIGNING_CERT_SHA256`.
5. Play Console → App integrity → Play Integrity API → **Settings**: keep Google-managed response encryption; optionally opt in to `recentDeviceActivity` and Play Protect verdicts (logged only).
6. Note the **Cloud project number** (Cloud console home page) for the app build setting `PLAY_CLOUD_PROJECT_NUMBER`.

## 10. Costs and quotas

| Item                         | Cost      | Quota / note                                                                                                                                  |
| ---------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Apple App Attest             | Free      | No published per-app number; Apple asks for a gradual rollout for large audiences. Our use: one attestation per install, one assertion per code request. |
| Google Play Integrity        | Free      | 10,000 requests a day across all installs by default; an increase can be requested. Our use: one request per code request; the global cap of 2000 codes a day keeps us far below it. |
| Google Cloud project         | Free      | The API call is free; the existing project is reused.                                                                                         |
| Cloudflare Turnstile         | Free      | Still used by the website and the fallback.                                                                                                   |

## 11. Testing plan

- **API unit tests**: App Attest attestation and assertion with Apple's published sample attestation (fixed vectors), and hand-made bad cases (wrong rpId, wrong nonce, development aaguid in production, counter not increasing, reused challenge, other number). Play Integrity with recorded decoded payloads (pass, `MEETS_BASIC_INTEGRITY` only, `UNRECOGNIZED_VERSION`, wrong package, wrong hash, old timestamp, decode timeout) through a fake decoder; the real decoder is behind an interface like `TurnstileVerifier`.
- **API route tests**: the challenge route (public, rate limit, single use); the OTP request in each `ATTEST_MODE`; `attest_failed` never calls `auth.request_otp` and never counts against the number; web still requires Turnstile; old app versions still pass with Turnstile until `MIN_APP_VERSION`.
- **App tests** (node, as today): the decision table of section 5 as a pure function; the binding string; the wrapper never sends a request without a proof.
- **Devices** (manual, before observe): one iPhone (TestFlight, production entitlement), one Play-certified Android (internal testing track), one Android emulator (expect fallback), one phone without Google Play if available (expect fallback). Check latency of "Get code" on each.
- **Observe period**: at least 2 weeks of `attest.result` logs; switch to `enforce` only when ≥ 98 % of attempts from the new build pass.

## 12. Rollout

1. Build API support with `ATTEST_MODE=off`; deploy (no behaviour change).
2. Owner actions (section 9); operator installs the service-account key; set `ATTEST_MODE=observe`.
3. Store build 1.1.0 with `@expo/app-integrity`, the App Attest entitlement and the production OTA certificate; TestFlight and Play internal testing; then both stores.
4. Observe 2 weeks (section 11), then `ATTEST_MODE=enforce` (the app skips the Turnstile WebView on pass).
5. 4 weeks or 95 % on the new version → raise `MIN_APP_VERSION` to 1.1.0.
6. Undo at any step: `ATTEST_MODE=observe` or `off` (no app update needed; the app always has the Turnstile path).

## 13. Effort estimate

| Part                                                                                   | Days  |
| -------------------------------------------------------------------------------------- | ----- |
| API: challenge route, App Attest verifier (CBOR, chain, nonce, counter), migration    | 3     |
| API: Play Integrity decoder (service-account token, verdict rules), modes, tests       | 2     |
| App: wrapper, warm-up, fallback decision, OTA-safe config, tests                       | 2     |
| Native builds (iOS on the Mac, Android on the PC), entitlement, device testing         | 2     |
| Docs (security, configuration, troubleshooting, release, store guide), review fixes    | 1     |
| **Total**                                                                              | **10** |

Calendar time is longer: store review (1–3 days), 2 weeks observe, 4 weeks until old builds are retired.
