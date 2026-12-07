# Planned for the next app release

Who this is for: the owner, developers and the operator. Nothing on this page is live unless it says so. It describes work planned for after both the App Store and Google Play have approved version 1.0.x.

## Summary

| #   | Item                                           | Needs a new native build and store review? | Status                                             |
| --- | ---------------------------------------------- | ------------------------------------------ | -------------------------------------------------- |
| 1   | Notification permission popup, no Alerts block | No: JavaScript only, can ship by OTA       | Built on branch `feat/push-prompt-no-alerts`, held |
| 2   | App attestation                                | Yes                                        | Built for 1.1.0 (Ruling 533), off until switched on |
| 3   | Device-bound login                             | Yes (same build as 2)                      | Planned                                            |
| 4   | WhatsApp alerts opt-out                        | No                                         | In place: no webhook; staff use an admin command   |
| 5   | Certificate pinning                            | Yes (config only, no native code)          | Design only, optional                              |

## 1. Notification permission popup and no Alerts block

- On the first open, the app asks for permission to send notifications, with a short explanation in front of the system popup.
- The "Alerts" settings block in the app is removed.
- Built on the local branch `feat/push-prompt-no-alerts` and held. It is JavaScript only, so it can ship as an over-the-air update (see [Mobile app release](../operations/mobile-release.md)) without a store review.
- Docs to update when it ships: [Store guide](../guides/store-guide.md) (notifications), [push contract](../push-contract.md).

## 2. App attestation

- **What:** Apple App Attest and Google Play Integrity. The API accepts requests only from the genuine, unmodified app on a real device.
- **Why:** CORS and the `Origin` check only protect browsers. A script can copy any header (see [Security](../security.md#what-protects-browsers-and-what-does-not)). Attestation is the control against non-browser callers.
- **How it ships:** a new native build and a store review. First in **observe-only** mode (the API records whether each request would have passed, and refuses nothing). When the numbers show real users pass, switch to **enforce**.
- **Old builds:** `MIN_APP_VERSION` is how the API stops serving older builds once enforcement is on (426 `app_upgrade_required`).
- **Status:** built for app 1.1.0 and the API, on the code request, with `ATTEST_MODE` `off` by default (Ruling 533). What is live and how to switch it on: [Security](../security.md#app-attestation-app-sign-in-from-app-110), [Mobile app release](../operations/mobile-release.md#app-attestation-set-up-once). The same build has the native start-up screen.
- **Design (07-12-2026):** [App attestation for app sign-in](../specs/2026-12-07-app-attestation-design.md): App Attest and Play Integrity replace Turnstile in the app (Turnstile stays as the fallback and on the website).

## 3. Device-bound login

- **What:** at login the app creates a key pair that never leaves the phone (Secure Enclave on iPhone, Keystore on Android). Every request is signed with it.
- **Why:** a copied session token is useless on another device.
- **How it ships:** in the same native build as item 2, and in the same observe-first, then enforce order.

## 4. WhatsApp alerts opt-out (no webhook)

There will be no WhatsApp webhook endpoint at all; the owner decided against it, and the old optional route is being removed (branch `chore/remove-whatsapp-webhook`). Instead:

- A store that wants no more WhatsApp alerts raises an issue (Report a problem, or tells its GroNext contact).
- Staff stop alerts with the sync-worker admin command `whatsapp-alerts stop <mobile>`, and resume them with `whatsapp-alerts start <mobile>`.

See [WhatsApp](../operations/whatsapp.md) and [Security](../security.md#no-inbound-webhook-from-meta-by-design).

## Server hardening (not tied to an app release)

- **nginx per-IP rate limits** in front of the API, as a second layer after the limits in the API itself.
- **Cloudflare in front** with its web application firewall, and the R440 ports 80 and 443 open only to Cloudflare's address ranges.
- **PgBouncer** connection pooler. Planned: work on the branch `feat/pgbouncer`, not on main, not live.
- **Database performance work.** Planned: work on the branch `feat/db-perf`, not on main, not live.

## Related

- [Mobile app release](../operations/mobile-release.md)
- [Security](../security.md)
- [Push contract](../push-contract.md)
- [Operations](../operations/README.md)

## Certificate pinning (design note, review M1)

- **Status:** design only, nothing built. Optional: Android already ignores user-installed certificate authorities for apps targeting API 24 and above, which removes most of the practical risk.
- **Pin the CA roots, never the leaf.** The front (Cloudflare) rotates leaf and intermediate certificates, so pin the public-key hash (SPKI) of two CA roots, plus at least one backup pin, so a rotation never locks every phone out.
- **Android:** a config plugin writes `res/xml/network_security_config.xml` with a `<pin-set>` for `my.gronext.in` (two root pins, one backup, an expiry date) and sets `android:networkSecurityConfig` in the manifest. No native code.
- **iOS:** a config plugin adds `NSAppTransportSecurity` > `NSPinnedDomains` in `Info.plist` for `my.gronext.in` with `NSPinnedCAIdentities` (same SPKI hashes, includes subdomains). No native code.
- **Risks:** a wrong or expired pin breaks every installed phone until a store update, and an OTA cannot fix it (the pins are native). Ship it first to the staging channel build, keep the backup pin, and note the pin expiry in the release checklist.
