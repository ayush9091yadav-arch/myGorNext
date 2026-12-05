# Troubleshooting: every message and what to do

Who this is for: store staff, GroNext office staff and IT. Each table has three fixes: for the store, for GroNext staff, for IT.

How errors travel. The API answers errors as JSON `{ "error": { "code", "message", "requestId" } }` (`apps/api/src/errors.filter.ts`). The `requestId` is also in the `x-request-id` header. Quote it to IT: it finds the log line. The apps turn codes into the plain sentences below (`packages/shared/src`). Developer detail lives in the [contract docs](#related).

Commands marked "admin" run in the sync-worker container: `docker compose -f infra/compose/core.yml exec sync-worker node dist/cli/admin.js <command>` (see [infra README](../../infra/README.md)).

## 1. Sign-in

| What you see | Cause | Store | Staff | IT |
| --- | --- | --- | --- | --- |
| "Enter your 10-digit mobile number." / "Indian mobile numbers start with 6, 7, 8 or 9." / "Enter all 10 digits ..." | Number typed wrongly. | Retype without +91. | n/a | n/a |
| "The security check did not finish. Try again." / "The security check did not pass. Try again." (`turnstile_failed`) | The bot check failed or was blocked. | Retry. Turn off VPN or content blockers. | n/a | Check `TURNSTILE_*` config and Cloudflare hostnames. |
| "No code yet? This number may not be registered with GroNext." | Every number gets the same reply, so this line is a hint only. Either no code reached WhatsApp or the number has no approved login. | Check the number. Wait a minute, ask again. | Check an approved Partner User has this exact number and is active. | See "no code received" in section 8. |
| "That code is not right. N tries left." (`otp_wrong`) | Wrong code. 3 tries per code. | Retype. After 3: "3 wrong tries, so this code no longer works. Send a new code to continue." | n/a | n/a |
| "This sign-in has timed out. Enter your number again." (`login_ticket_missing`, `otp_expired`) | The code (5 minutes) or the sign-in (10 minutes) expired, or the login was reused. | Start again. | n/a | n/a |
| "Resend code in 0:59" | One code per 60 seconds. | Wait. | n/a | n/a |
| "Too many code requests for now. Try again in N minutes." (`rate_limited`) / "Too many codes" screen | Over 10 codes a day for the number, or per-connection limits. | Wait, or call GroNext. | Check for a shared shop Wi-Fi sending many numbers. | Limits: `packages/shared/src/auth.ts`. Admin `number:unlock <mobile>` clears lock history. |
| "Number locked: Too many wrong tries, so this number is locked for a short while. Wait, or call GroNext to unlock it now." (`login_locked`) | 3 used-up codes, or 9 wrong guesses on a new device. Lock is 15 min, then 1 h, then 4 h within a day. | Wait, or call GroNext. | Press **Unlock myGroNext login** on the Partner User. | Admin `number:unlock <mobile>`. |
| "Sign-in paused: Sign-in on new phones and computers is paused for a short while to keep accounts safe." (`login_paused`) | The spray breaker or the daily global cap (default 2,000 codes) tripped. Phones already trusted still work. | Wait, or call GroNext. | Tell IT. | Check alerts `otp_spray_breaker`, `otp_spray_breaker_global`, `otp_global_cap`. Admin `otp:resume` clears a pause (and `otp:pause` sets one). |
| "Sign-in to myGroNext works only from India." (`region_blocked`) | The request came from outside India and the device is not a trusted one. | Sign in from India. | n/a | Check `COUNTRY_HEADER` edge config if the user is in India. |
| "This change can only be made from India" (403 `region_blocked`) | Confirming a new-device alert from abroad is blocked. | Do it when back in India. | n/a | n/a |
| "No internet connection. Nothing was sent." | The phone is offline. | Reconnect. | n/a | n/a |
| "Something went wrong on our side. Try again." | Unknown server error. | Retry. | If repeated, send the request id to IT. | Look up `requestId` in the API log. |
| 400 "Send either cookies or a bearer token, not both" (`ambiguous_credentials`) | App and web credentials mixed. | Log out and in. | n/a | Check a proxy is not adding headers. |
| 403 "CSRF check failed" (`csrf_failed`) | Website page was open too long or cookies blocked. | Reload the page. | n/a | Check origins in `PORTAL_ORIGINS`. |

Other sign-in codes that exist but a person rarely sees: `privacy_required` (privacy notice not yet accepted: the app shows it) and `firm_required` (a store must be chosen: the app shows "Choose a store").

## 2. After sign-in

| What you see | Cause | Store | Staff | IT |
| --- | --- | --- | --- | --- |
| Signed out suddenly, back at the number screen (401 `unauthenticated`) | Session over (phone: 7 days idle or 30 days; computer: 2 hours idle or 12 hours), logged out elsewhere, person or role changed, store blocked, or "Log out everywhere" pressed. | Sign in again. | Check the Partner User status and the store status. | If it happens at once on a new login: alert `session_binding_killed` (browser or country changed). |
| "Update myGroNext: This version of the app is no longer supported." (426 `app_upgrade_required`, "Update the app") | App older than `MIN_APP_VERSION`. | Tap **Open App Store / Open Play Store**. | n/a | Raise `MIN_APP_VERSION` only after the new build is live. `0.0.0` turns it off. |
| "myGroNext is busy. Try again in a moment." (429 `rate_limited`, "Too many requests") | Per-session request limit (a one-minute window). The app retries once by itself. | Wait a moment. | n/a | Check for a stuck loop in a client (`Retry-After`). |
| "Download limit reached, try again later" (429) | 60 PDFs per person per hour or 300 per store per day. | Wait. | Alert `download_limit` was raised. | Check for scraping. |
| "Forbidden" (403 `forbidden`) | The role may not do this (for example Viewer asking for a PDF). | Ask your Owner or GroNext for a different role. | Change the role in Sales Connect. | n/a |
| "Not found" (404 `not_found`) | The item, document, offer, photo or letter is gone or is not yours. Other stores' data always looks "not found". | Reopen from the list. | n/a | n/a |
| Whole app: "You are offline" / "We could not load this" | No connection or a server fault. | Check connection. "Try again". | n/a | Check `/v1/ready` (503 `not_ready` "Dependencies unavailable"). |

## 3. Account data (Outstanding, Documents, Home credit)

| What you see | Cause | Store | Staff | IT |
| --- | --- | --- | --- | --- |
| "Your account is being set up. Please check back soon." (404 `not_synced`) | A new store: the first SAP read has not finished. | Wait up to 15 minutes. | n/a | Check the account sync ran: worker log `account_sync`. |
| "Your account figures are being refreshed. They were last updated ..." (`data_stale`, "Account data is more than 24 hours old") | No good sync for over 24 hours. | Wait. | Tell IT. | SAP down or a mismatch. Look at alerts `sync_failed`, `sync_mismatch`, `sync_refused`. |
| "PDF not available yet" | PDF not yet picked up from the document store, or failed a check. | Try again in an hour. | Tell IT if a week old. | Alerts `pdf_mismatch`, `pdf_source_failing`. See [pdf contract](../pdf-store-contract.md). |
| "Details not available for this document" | The detail lines are not synced. | Report a problem (Document missing). | n/a | Check the sync for that store. |
| "Choose a valid date range (from on or before to)" (400 `bad_range`) | From-date after to-date or outside the data window. | Fix the dates. | n/a | n/a |
| 400 `bad_query`, `bad_cursor` ("Invalid documents filter", "Invalid page cursor") | Old page or bad filter. | Pull to reload. | n/a | A client bug if it persists. |

Alert codes from the account sync and what they mean:

| Alert | Meaning | IT action |
| --- | --- | --- |
| `sync_failed` | The sync threw for a store (SAP down, query error). Id and error class only. | Check SAP reachability and the worker log. |
| `sync_mismatch` | The totals did not tie to SAP's own check. The data is not published. | Compare the store's SAP totals. |
| `sync_refused` (reason `missing`, `card_mismatch`, `not_customer`, `internal_group`, `not_activated`) | The store cannot be synced: no SAP row, wrong code, not a customer, GroNext internal group, or switched off while reading. | Fix the store row. |
| `probe_failed` | The change check failed though the sync worked. | Look at the log. |
| `os_ledger_gap` | Outstanding does not tie to the ledger (can be a post-dated receipt). Never blocks. | Usually none. |
| `pdf_mismatch`, `pdf_source_failing` | A PDF failed a check, or the manifest cannot be read. | Check Inkwell and the bucket. |

## 4. Catalogue, prices, offers

| What you see | Cause | Store | Staff | IT |
| --- | --- | --- | --- | --- |
| "Price on request" and an **Ask the price** button | The price is 0 in Sales Connect. Also every product for the demo store. | Call GroNext. | Set the price. | Demo: `DEMO_SHOW_PRICES`. |
| "Prices are being updated" | Catalogue not synced for 24 hours. | Try later. | Tell IT. | Alert `catalogue_feed_rejected`; check the feed. |
| "Prices are not shown on this login" | Role is Accounts or Viewer. | Ask your Owner. | Change the role if wanted. | n/a |
| "Price order cannot be shown right now" / "Price filter cannot be used right now" (`price_sort_unavailable`, `price_filter_unavailable`) | Prices are stale, so sorting falls back. | Sort another way. | n/a | As above. |
| 404 "Catalogue not synced yet" | First run not done. | Wait. | n/a | Check catalogue sync. |
| 400 `bad_filter` "Filter not allowed", `bad_sort` "Sort not allowed", `bad_query` "Invalid product filter" | Old or hand-made link. | Reopen Shop. | n/a | n/a |
| No offers anywhere | Offers not refreshed for over 24 hours. | Wait. | Tell IT. | Alerts `offers_stale`, `offers_feed_rejected`, `offers_text_refused`. |
| Offer or letter missing | Offer not approved or not in date, brand not in catalogue, letter not ticked "OK to show to dealers", or the role is not Owner or Purchaser. | n/a | Check in Sales Connect. | Alerts `letters_feed_rejected`, `letters_text_refused`, `letter_file_refused`. |
| "No longer offered by GroNext." / "This product is no longer in the Shop." | Product dropped from the catalogue. | Remove from cart or wish list. | n/a | n/a |

## 5. Cart, orders, order help

Texts come from `packages/shared/src/orders.ts`.

| What you see | Cause | Store | Staff | IT |
| --- | --- | --- | --- | --- |
| No Cart tab; 404 on `/v1/cart` | Ordering switched off (`ORDERING_ENABLED=false`) or role is not Owner or Purchaser. | Ask GroNext. | n/a | Feature switch in config. |
| "Your cart changed. Please check it again before you send it." (`cart_changed`) | Price or availability changed since you opened it. | Review and resend. | n/a | n/a |
| "Some lines cannot be sent. Remove them or contact GroNext team." (`cart_not_ready`) | A line is on request, off the list or has a held price. | Remove it. | n/a | n/a |
| "Your cart is empty." / "A cart holds at most 40 products." / "Saved for later holds at most 200 products." | Limits. | Edit. | n/a | n/a |
| "This product is price on request. Please contact GroNext team." | Price 0. | Call. | Set price. | n/a |
| "This order is above the value one order can have ..." / "Today's orders for your store have reached the day's value limit ..." / "You have sent as many orders as we can take today ..." | `ORDER_MAX_VALUE_INR` (default 10,00,000), `ORDER_DAY_MAX_VALUE_INR` (20,00,000), 20 orders a person a day. | Split or call. | Place it in SAP directly if needed. | Limits are config. |
| "Choose a delivery address." / pickup texts ("Choose a branch...", "That day cannot be booked any more...") | Missing or closed pickup choice. | Choose again. | n/a | Pickup settings feed (`pickup_feed_rejected`). |
| "Please keep remarks under 300 characters." / "Your reference can use letters, numbers, spaces and / . _ - (up to 30)." | Input rules. | Edit. | n/a | n/a |
| Order shows "Not received by GroNext" | Sales Connect refused the order, or it could not be delivered for about a week. | Call GroNext. | Place it by hand. | Alerts `order_push_failing`, `order_push_refused`. Resend SQL is in the [order contract](../order-request-contract.md). |
| "Connect to the internet to place the order" | Offline. | Reconnect. | n/a | n/a |
| "This order is billed. Please contact GroNext team." (`request_closed`) / "You cannot send more requests for this order." (`request_limit`, 3 per order) / "Please say what to change (10 to 300 characters)." (`request_text`) | Change or cancel rules. | Call. | n/a | n/a |
| Order help: "One of the photos could not be used. Please choose a JPEG, PNG or WebP photo." / "Keep the note under 500 characters." / "You have sent as many requests for help as we can take for now." (10 a day a person, 5 per order) / "GroNext has not received this order." | Rules. | Follow the text. | n/a | Alerts `order_issue_push_failing`, `order_issue_status_*`. |
| "Updates from GroNext can take up to 5 minutes to show here." | Order status is pulled every 5 minutes. | Wait. | n/a | Alerts `order_status_stale`, `order_status_not_applied`, `order_status_refused`. |
| Wish List: "Your Wish List holds at most 200 products." | Limit. | Remove some. | n/a | n/a |

## 6. Report a problem

| What you see | Cause | Store | Staff | IT |
| --- | --- | --- | --- | --- |
| "Choose what the problem is about." / "Write at least 10 characters, so we know what to look at." / "Keep it under 1,000 characters." | Form rules. | Edit. | n/a | n/a |
| "You have sent several reports already. Please contact GroNext team." (429 `issue_limit`) | 5 reports a person a day, or 10 open per store. | Call. | Close old ones. | n/a |
| "Not sent. Please try again in a minute." / "Not sent: check your connection and try again." | Server or network fault. | Retry. | n/a | Check API log. |
| Status stays "Open" for days | Sales Connect did not update it. | Call. | Set the issue to In progress or Closed. | Alerts `issue_push_failing` (tries failing), `issue_push_refused` (given up after about a week), `team_feed_rejected`. |

## 7. Notifications and push

| What you see | Cause | Store | Staff | IT |
| --- | --- | --- | --- | --- |
| "Notifications are off for myGroNext in your phone's settings." | Permission denied at the phone. | **Open settings**, allow. | n/a | n/a |
| "That did not go through. Try again." (push switch) | Network or server. | Retry. | n/a | n/a |
| "This browser cannot get notifications" (`push_unsupported`) | Old browser, or iPhone website not added to the Home Screen. | Add to Home Screen, or use the app. | n/a | n/a |
| No push though switched on | `PUSH_APP` or `PUSH_WEB` off; type switched off in Settings; quiet hours; device token gone. | Check quiet hours and message settings. | Check Settings in Sales Connect (type push off). | Alerts `push_sender_refused` (credentials), `notify_send_failed`, `message_send_failed`; worker log "push subscription removed" (token gone). |
| "Your alert settings did not load." / "Your settings were not saved." / "Quiet hours need a start and an end that are not the same." | Rules or network. | Retry. | n/a | n/a |
| Message alerts silent | `NOTIFY_MESSAGES_ENABLED` off, STOP replied, or WhatsApp template problem. | n/a | n/a | Alerts `notify_params_refused`, `message_send_failed`. |

## 8. Alerts for IT (not seen by stores)

Alerts go to the security team by WhatsApp (template `security_alert`) and email, with ids and codes only. Severity 1 is the most urgent.

| Alert | Severity | Meaning | Fix |
| --- | --- | --- | --- |
| `provisioning_quarantined` | 2 | A change was refused: see the reason in the [staff guide](staff-guide.md#4-quarantine-reasons-one-by-one). | Staff fix cause, **Resend current state**. |
| `provisioning_status_list_missing` | 2 | No status list for 2 hours. | Check Sales Connect is sending, the certificate, the source address. |
| `provisioning_mass_block` | 1 | More than 10 blocks in an hour. | Confirm it is intended. |
| `provisioning_admin_block_kept` | 2 | Sales Connect tried to change a person blocked from the portal side. | Admin `person:unblock` if wanted, then **Resend current state**. |
| `provisioning_held_conflict` | 2 | A held contact change could not apply (number now taken). | Resolve the clash. |
| `invalid_event` | n/a | A signed message broke the contract (400). | Fix the sender. |
| `login_alert_cap`, `login_alert_refused`, `trusted_device_evicted` | 1-3 | New-device notices capped or refused. | Look at the number's history. |
| `otp_spray_breaker`, `otp_spray_breaker_global`, `otp_wrong_guess_lock`, `otp_global_cap` (also 70% and 90% warnings) | 1-2 | Someone guessing codes, or a surge. | Check source. Admin `otp:pause` / `otp:resume`. |
| `session_binding_killed` | 1 | A session was cut because the browser, transport or country changed. | Check theft risk. |
| `push_token_rebound`, `push_unknown_host` | 2-3 | Push token moved phone or a bad endpoint host. | Look at the log. |
| `account_deletion_push_failing`, `account_deletion_status_refused`, `account_deletion_status_not_applied`, `account_deletion_status_unknown`, `account_deletion_status_wrong_person`, `account_deletion_cancel_refused` | 2 | The deletion channel with Sales Connect has problems. | Check URLs and keys; see the [account deletion contract](../account-deletion-contract.md). |
| `catalogue_feed_rejected`, `offers_feed_rejected`, `letters_feed_rejected`, `announcements_feed_rejected`, `broadcasts_feed_rejected`, `settings_feed_rejected`, `team_feed_rejected`, `contact_feed_rejected`, `affinity_feed_rejected`, `pickup_feed_rejected` | 2 | The signed feed broke its contract. The last good copy stays. Once a day. | See the key paths in the alert and the matching contract. |
| `announcements_text_refused`, `broadcasts_text_refused`, `offers_text_refused`, `letters_text_refused`, `team_text_refused` | 2 | One text broke the plain-text rules and was dropped. | Staff reword in Sales Connect. |
| `offers_stale`, `team_stale` | 2 | No good run for hours. | Check Sales Connect is up. |

## 9. If and but: edge cases

**A store is blocked.** All its people lose access in about 15 seconds. Its account data is deleted. It stays blocked until staff press Unblock. A new approved login for a blocked store goes to quarantine `firm_not_activated`. It is never reactivated by itself.

**A person moved to another store.** Staff add the new store to the Partner User. A non-Owner role works at once. An Owner role is held 24 hours. Leaving the old store out of the list blocks it for that person.

**A person changed their number.** Staff change it in Sales Connect. The person is signed out everywhere now. The new number starts after 24 hours. The old number and email are told. More than 3 changes in 24 hours are quarantined.

**Number locked.** See section 1. Staff **Unlock myGroNext login**, IT `number:unlock`.

**No code received.** Check: right number; the Partner User is approved and active; WhatsApp installed on that number; ask again after 60 seconds; at most 10 codes a day. IT: WhatsApp account or templates (see below); the worker log `otp sent`. A failed send leaves the code live; the store simply asks again.

**SAP is down.** Account data stops refreshing. After 24 hours stores see "being refreshed". Catalogue, offers and sign-in still work. A new store's first approved login cannot activate: the receiver answers 500 and Sales Connect retries by itself.

**Sales Connect is down.** No new approvals or changes. Everyone already approved keeps working. Feeds keep their last good copy: prices and offers hide after 24 hours, the team cards fall back to desk numbers after 24 hours, the announcement bar hides after 24 hours without a good feed. Orders and reports wait and are sent later (tried again for about a week). The reviewer sign-in turns off after 30 minutes.

**A feed is stale.** See the "stale" and "rejected" alerts above. The app shows the last good data until the 24 hour limit.

**Certificate expired (provisioning).** Sales Connect cannot verify the receiver and its messages fail; blocks still arrive through the 15-minute status list once fixed. IT must renew the certificate and refresh the server's key copy (see [provisioning contract](../provisioning-contract.md) and the deploy docs).

**WhatsApp template rejected by Meta.** Codes or notices fail to send. The worker records only the HTTP status. Alerts `message_send_failed`, `notify_send_failed`. IT: check the template names in config (`WA_TEMPLATE_*`, `NOTIFY_WA_TEMPLATES`) against Meta's approved list. Meanwhile staff can unlock and advise by phone. Never share a code on a call.

**Push denied on the phone.** See section 7. The app still works. Notices still show in the Notifications list.

**Phone abroad.** A phone that already signed in from India on a trusted device keeps working (used 90 days at most). Each day the person gets a "used from outside India" notice. Signing in fresh from abroad is refused ("works only from India"). Confirming a new-device alert from abroad is refused. The store reviewer is the one exception, while the switch is on.

**App too old.** See 426 in section 2. The website is never affected.

**Session expired.** Just sign in again. A computer session lasts at most 12 hours.

**Two stores for one person.** The person chooses at sign-in, and switches from the store line on Home. Their cart is kept per store. More than 3 needs a second approval. All must be one SAP group.

**Wrong store showing.** Switch store at the top of Home.

**Owner second login held for 24 hours.** An Owner added to a store, or a role raised to Owner, is held 24 hours with a notice to the other Owners. Only the very first Owner of a store works at once. Nothing to fix: wait. A newer message replaces the held one.

**Demo store.** "Demo Partner" is for app store reviewers: prices show as "Price on request", orders are not processed, no SAP data. Real stores never see it.

**Price on request.** Price 0. Cannot be added to a cart. Use **Ask the price**.

**PDF not available yet.** See section 3. Credit notes and invoices only; B2B invoices wait for the tax number (up to 3 days).

**Offline mode.** The app shows saved copies of catalogue, cart, outstanding, documents and notifications, with "You're offline". Sending anything (orders, reports) needs a connection.

**Time wrong on the phone.** Codes expire on GroNext's clock, not the phone's, so a wrong clock does not change code validity. The "Resend code in" countdown uses the phone's clock and may look off. A badly wrong date can stop secure connections: the app then looks offline (not verified in code). Set the phone to automatic time.

**Person erased after deletion.** A later message for them is rejected `erased`. Create a new Partner User.

**Screenshots.** On the phone app screens with figures (and the sign-in and Notifications) block screenshots, and the app records that one was taken. Nothing is shown to the person.

## Related

- [Store guide](store-guide.md)
- [Staff guide](staff-guide.md)
- [Provisioning contract](../provisioning-contract.md)
- [Notification settings contract](../notify-settings-contract.md)
- [Team and issues contract](../team-issues-contract.md)
- [Order request contract](../order-request-contract.md)
- [PDF store contract](../pdf-store-contract.md)
- [Push contract](../push-contract.md)
- [Infra README](../../infra/README.md)
- [App release](../deploy/app-release.md)
