# Staff guide: running myGroNext from Sales Connect

Who this is for: GroNext office staff (back office, Credit Head, category heads, System Manager) who look after stores on myGroNext. No IT knowledge needed.

myGroNext is the app and website where a store sees its products, offers, invoices and Total Receivable (what it owes). You do almost everything from Sales Connect. myGroNext itself has no staff screens. Sales Connect sends the facts, and myGroNext follows.

A note on names. Where this guide gives the name of a Sales Connect screen or button, it is a name the code or the contracts use. Where it says "the myGroNext section" or "the list of stores", the exact label in Sales Connect was not checked from this repository, so look for the closest match. Ask IT if you cannot find it.

## 1. How a store gets onto myGroNext

Nobody signs up on their own. A person can only sign in if GroNext approved them in Sales Connect.

1. The store asks its salesperson for a login for one person (one mobile number).
2. Someone in the office creates a **Partner User Request** in Sales Connect for that person. You give the store (its SAP customer code), the person's name, mobile number, email (if any) and the role.
3. The **Credit Head** (or a System Manager) approves the request. The person who creates it should not be the one who approves it.
4. Sales Connect sends the approved person to myGroNext within moments.
5. If this store has never been on myGroNext, myGroNext sets the store up by itself. It looks the store up in SAP (read only). You do not need to do anything per store.
6. If the person is new, myGroNext tells the store's Owners on WhatsApp (and by email when an email is on record).
7. The person opens the app or the website, types their mobile number and signs in with a WhatsApp code. See the [store guide](store-guide.md).

The four roles are:

| Role      | What they can do                                                                        |
| --------- | --------------------------------------------------------------------------------------- |
| Owner     | Everything, including prices, orders, letters and PDFs.                                 |
| Purchaser | Prices, orders, letters, PDFs and Total Receivable.                                     |
| Accounts  | Total Receivable, invoices, credit notes and receipts, with PDFs. No prices, no orders. |
| Viewer    | Look at products, Total Receivable and documents. No prices, no PDFs, no orders.        |

All roles can read the announcement bar, see their GroNext team and report a problem.

Mobile numbers must be Indian: ten digits starting with 6, 7, 8 or 9. A person can work for up to 10 stores. More than 3 active stores needs a second approval tick on the Partner User. All the stores of one person must be in the same SAP customer group.

## 2. What happens to each change (the timing rules)

myGroNext applies some changes at once and holds others for 24 hours on purpose. The hold is a safety net against someone adding themselves to a store.

**Since 05-12-2026 the hold is switched off on the live server** (owner's decision; setting `PROVISIONING_HOLD_HOURS=0`): held changes below apply within a minute instead of 24 hours. The person and the store's Owners are still told. IT can switch the hold back on.

| You do this in Sales Connect                                  | What myGroNext does                                                                                                                                                                                                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Approve a new person                                          | Works at once. Owners are told. No more than 10 new people in 24 hours (see the reasons below).                                                                                                                                                               |
| Change a role (not to Owner), add a non-Owner role at a store | At once. A role change signs the person out (they sign in again); adding a store or changing a name does not.                                                                                                                                                 |
| Add an Owner, or change a role to Owner                       | Held 24 hours. The person and the store's other Owners are told. The very first Owner of a brand new store is the only exception: that works at once.                                                                                                         |
| Take away an Owner role                                       | At once. The person and the Owners are told.                                                                                                                                                                                                                  |
| Change a mobile number or email                               | The change works after 24 hours. The old number and email are told. A new **mobile number** also signs the person out everywhere at once and removes their trusted devices; a new **email** alone does not sign them out. No more than 3 changes in 24 hours. |
| Block a person, or remove a person from one store             | At once.                                                                                                                                                                                                                                                      |
| Block store for everyone                                      | At once for everyone of the store. The Owners are told. Only the Credit Head or System Manager, with the store code typed.                                                                                                                                    |
| Unblock store (Credit Head only)                              | Held 24 hours. The Owners are told. Then the store is switched on; people get it back through Restore access.                                                                                                                                                 |
| Unblock a person or a store membership                        | Held 24 hours. The person and the Owners are told.                                                                                                                                                                                                            |
| Leave a store out of a person's list                          | Treated as blocked for that store.                                                                                                                                                                                                                            |
| Log out everywhere                                            | Every session ends at once. Trusted devices stay.                                                                                                                                                                                                             |
| Unlock myGroNext login                                        | The number's sign-in lock is lifted at once. Audited with who pressed it.                                                                                                                                                                                     |

## 3. Statuses and what to do

Each message Sales Connect sends comes back with one answer. You see it as the status of the sent change.

| Status                   | Meaning                                                                                                         | What to do                                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Delivered / applied      | Done.                                                                                                           | Nothing.                                                                                                |
| Held                     | Accepted. Part of it waits 24 hours.                                                                            | Wait. If it was a mistake, send a new correction: a newer message replaces an older held one.           |
| Duplicate                | myGroNext had already done this exact message.                                                                  | Nothing.                                                                                                |
| Quarantined              | A safety rule stopped it. The reason is shown.                                                                  | Read the reason in section 4, fix the cause, then use **Resend current state**.                         |
| Rejected: stale          | The message was older than one myGroNext already applied.                                                       | Use **Resend current state**.                                                                           |
| Rejected: unknown person | A logout or unlock for someone myGroNext has never seen.                                                        | Send the person's approval first.                                                                       |
| Rejected: erased         | The person's login was deleted after an approved deletion request.                                              | Never retry. The same human needs a new Partner User.                                                   |
| Failed (not retried)     | The message was refused for a technical reason (bad signature, wrong source address, too large).                | Tell IT. Block changes still reach myGroNext through the 15-minute backup list once IT fixes the cause. |
| Waiting / retrying       | myGroNext did not answer (for example SAP was down). Sales Connect tries again by itself with the same message. | Wait. If it stays this way for hours, tell IT.                                                          |

A quarantine does not use up anything. After you fix the cause, **Resend current state** sends the person's whole current state again. There is no release button on the myGroNext side.

## 4. Quarantine reasons, one by one

These are every reason myGroNext can give. Each is a fixed code.

| Reason                             | What it means                                                                                                                                                  | What to do                                                                                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `firm_unknown_in_sap`              | The store code is not a customer in SAP.                                                                                                                       | Check the code for typos. Check the customer exists in SAP and is a customer, not a vendor. Fix it in the Partner User, then **Resend current state**. |
| `not_blocked_here` (Unblock store) | The store was switched off by IT on the myGroNext server, not by **Block store for everyone**.                                                                 | Ask IT. Only IT can switch it on.                                                                                                                      |
| `firm_not_activated`               | The store is switched off on purpose, or it sits in a GroNext internal group (109 or 110). A store that was switched off is never switched on again by itself. | If it is an internal account, it cannot be a store. If a real store was switched off by mistake, ask IT to activate it, then **Resend current state**. |
| `firm_groups_differ`               | The person's stores are in different SAP customer groups.                                                                                                      | Give the person only stores of one group. Create another Partner User for the other group.                                                             |
| `second_approval_required`         | More than 3 active stores and the second approval tick is off.                                                                                                 | Get the second approval, then **Resend current state**.                                                                                                |
| `mobile_in_use`                    | This mobile number already belongs to another person (or is waiting in another person's held change).                                                          | Find who has the number. Free it up or use a different number.                                                                                         |
| `new_user_cap`                     | More than 10 new people were approved within 24 hours.                                                                                                         | Wait for a new day, then **Resend current state**. If this was a real bulk onboarding, tell IT first.                                                  |
| `contact_change_cap`               | More than 3 mobile or email changes for this person in 24 hours.                                                                                               | Wait for a new day, then **Resend current state**. Repeated changes are a warning sign: check the person is genuine.                                   |

Other alerts about provisioning that IT may mention (staff action is small):

- **admin_block_kept**: IT blocked the person on the myGroNext side. Sales Connect cannot lift that. Ask IT. After IT lifts it, use **Resend current state**. The normal 24 hour unblock hold then applies.
- **More than 10 blocks in one hour**: IT gets a high priority alert. Expected if you block a whole store's people. Tell IT first if you plan a big block.
- **No status list for 2 hours**: the backup list that carries blocks is not arriving. Tell IT.

## 5. Resend current state

Use this after you fix a quarantine, after a stale rejection, or if a person says myGroNext does not match Sales Connect.

1. Open the Partner User.
2. Press **Resend current state**.
3. Look at the new status (section 3). It should now say delivered or held.

It is always safe: it sends the full current state of that one person.

## 6. Block and unblock a store

**Block store for everyone** stops all logins of a store. Use it for credit stops, closure or fraud. (To stop only one person at one store, use **Remove from this store** on that Partner User. To stop one person everywhere, use **Block user**.)

1. In Sales Connect, open the list of myGroNext stores and choose the store.
2. Press **Block store for everyone**. Write the reason and type the store code to confirm. Only the Credit Head and System Manager can do this.
3. Everyone of the store is signed out on their next tap (about a second when myGroNext can be reached), even people Sales Connect does not list. The store's account data is deleted from myGroNext at the same time. It is filled again from SAP if the store is switched on later. The store's Owners get a message that the store was blocked.
4. To bring the store back, the **Credit Head** presses **Unblock store**. myGroNext waits 24 hours (a safety hold, like every unblock), tells the Owners, then switches the store on. A blocked store is never switched on again by itself, not even when a new approved login arrives. After the 24 hours use **Restore access** to give the store back to the people who lost it.
5. A store that IT switched off on the myGroNext server itself cannot be switched on from Sales Connect: ask IT.

If a block is still not applied 2 minutes after you pressed it (myGroNext cannot be reached), the Credit Head gets a notification, and the Partner User or store form shows a red banner "Block not yet applied in myGroNext - retrying" until it lands. Until then the person may still have access. Call IT if it does not clear.

If you cannot find the store list or buttons, ask IT to run the equivalent command on the server (`firm:deactivate` and `firm:activate`, see [infra README](../../infra/README.md)).

## 7. Dashboard and reports

- **myGroNext Dashboard**: the Sales Connect page that shows what is going on with myGroNext (logins, recent changes and problems). The page name is as given by the project brief. Its exact contents were not checked from this repository.
- **Partner logins report**: lists the Partner Users, their store, role, status and the last sign-in. Use it to answer "who has access to store X" and "has this person ever signed in". Its exact columns were not checked from this repository.

**Which stores can get push notifications:** IT can print, for every app phone, the app version and whether notifications are on, off, or not possible on that build (`admin devices:report`, see the [infra README](../../infra/README.md#admin-cli-core-vm)). This is not in Sales Connect yet.

Every morning at 08:00 IST IT gets an email digest of the last 24 hours of provisioning events (counts and the last 4 digits of numbers).

## 8. Announcements, letters and notifications

All three are made in Sales Connect. There is no screen for them in myGroNext.

### Announcements (the bar at the top of Home)

One short line for all stores or chosen stores, for example a cut-off time or a holiday.

1. Create a Partner Announcement. The maker writes it, **another person** approves it (the maker can never approve their own).
2. Write at most 140 characters. Choose Urgent or Normal. Choose valid-from and valid-till dates (at most 30 days apart).
3. Choose the audience: all stores, or chosen stores (by branch and category).
4. Optional link: a product, an offer, a brand, a letter, Orders, Outstanding (the store sees "Go to Total Receivable") or the Report a problem page.
5. It shows on the app within about 5 minutes of approval.

What is refused: prices or amounts, percentages, links, email addresses, phone numbers. A refused text is dropped and IT is alerted (the code only, not the text). Each store sees one announcement at a time: Urgent before Normal, then the newest. When you withdraw an announcement it leaves the app at the next refresh.

### Letters (scheme letters, price changes, launches, policies)

1. A maker loads a **Partner Letter**: one to five files (PDF, JPEG or PNG, each up to 20 MB), a title and an optional note, a kind (GroNext scheme, Brand scheme, Price change, Launch, Policy, Letter), and the audience.
2. A different person (the checker) approves it and ticks **OK to show to dealers**. Without the tick it is never sent.
3. Stores see it under You, Letters, within about 30 minutes. Only Owners and Purchasers see letters, because letters can contain prices.
4. A letter whose date has passed stays under Older for 12 months, then it is deleted.
5. Sales Connect shows the letter's counts of stores that opened and downloaded it.

If one file of a letter is rejected (wrong type, too big, damaged), the whole letter stays hidden until you fix it, and IT is alerted.

Who writes and publishes letters and announcements by category (IT, CE, SDA Heads for their own category) is a Sales Connect permission rule. The contracts in this repository say only "maker and checker"; the category rule was not verified here.

### Send a notification (broadcast)

A one-off push message to stores. Only the CE, IT and SDA Heads send them. There is no approval step.

1. Use **Send notification** in Sales Connect. Write a title (up to 60 characters) and a text (up to 180).
2. Choose the audience and when to send. Choose where it opens when tapped: Home, a product, a brand or a letter.
3. It goes out within about 2 minutes of the send time.

Rules: no prices or amounts, links, emails, phone numbers, and none of the words NLC, stock, credit limit, firm or portal. A message that breaks them is dropped and IT is alerted. A store receives at most the daily limit (2 by default) per day. A broadcast listed more than 24 hours after its send time is never sent. Stores that switched off notifications will not get a push, but they still see it in the Notifications list.

## 9. myGroNext Settings in Sales Connect

Settings in Sales Connect control what the app does. They reach myGroNext within 5 minutes.

- Which notification types send a push, which show in the Notifications list, and which may show amounts (invoice, credit note, receipt).
- Quiet hours (India time): pushes wait until they end.
- The daily limit of broadcasts per store (1 to 20, default 2).
- GroNext's contact number, shown as **Call GroNext** and **Ask the price** everywhere in the app. If it is empty, those buttons do not appear.
- **Allow app store reviewer login** and its until date (section 13).

Consent: offers, launches and broadcasts are promotional. Pushes for them are on by default. Decide this knowingly.

If Sales Connect cannot be reached, myGroNext keeps the last good copy of the settings.

## 10. Account deletion requests

Any signed-in person can ask to delete their own login (You, Delete my account, or the public page `my.gronext.in/delete-account`). They confirm with a WhatsApp code. They are told it is usually done within 30 days.

1. The request arrives in Sales Connect as a **Partner Account Deletion Request**.
2. The **Sales Manager** reviews it (a review note is required).
3. The **Credit Head** approves or rejects it. A rejection needs a reason, which the person reads. A person cannot both review and decide the same request.
4. Sales Connect reminds both roles on day 7 and day 14 while it is undecided. This is the plan in the contract; check it is built.
5. On approval, myGroNext erases the person within about 5 minutes. All their sessions end. Their mobile number, email and name are cleared. The orders they placed show "Former user". The store's orders, invoices and payments stay.
6. The person cannot come back with the same record. A new login needs a new Partner User.

Look at the `lastOwnerOf` list on the request: if the person is the only Owner of a store, the store loses its Owner. Add another Owner first, or call the store.

The person can cancel while the request is Requested or Being reviewed.

## 11. Catalogue coverage and the price worklist

myGroNext shows what Sales Connect sends every 30 minutes: every enabled item of the listed groups and brands, in stock or not. A store never sees stock.

- A product with a price of 0 shows as "Price on request" and cannot be put in a cart. The store can tap **Ask the price**, which calls GroNext.
- A product with no photo shows a similar product's picture, labelled as such.
- If the catalogue has not synced for 24 hours, stores see "Prices are being updated" instead of prices.

A Sales Connect report or list that shows which items have no price or no photo (a "coverage" report and "price worklist") is part of the plan, but its name and place were not verified from this repository. Ask IT where it is.

## 12. The Report a problem inbox

Stores send a report from You, Report a problem. It reaches Sales Connect as a **Partner Issue** (source "Partner portal") within about 30 seconds.

| Type                              | Goes to                                                |
| --------------------------------- | ------------------------------------------------------ |
| Ledger mismatch, Document missing | Credit Head                                            |
| Delivery                          | Back office                                            |
| Login, Privacy request            | System Manager                                         |
| Other                             | The head of the store's category (IT first if several) |

Category heads get a read-only copy. A report with no reply or change for 2 working days goes to the System Manager. The store is promised a reply within one working day (privacy requests are acknowledged within one working day).

The store sees only a status: Open, In progress or Resolved. They never see your comments. The reply comes by call or email from the person who owns it. Set the issue to In progress when you answer or assign it, and to Closed when done, so the store sees it.

The text is the store's own words. Never paste it somewhere that treats it as HTML.

Limits for a person: 5 reports a day. Each store: 10 open reports. Past that the app says "You have sent several reports already. Please contact GroNext team."

## 13. The store reviewer switch

Apple and Google reviewers cannot receive WhatsApp codes and are outside India. For them there is one demo number with a fixed code.

1. In Sales Connect, Settings, the myGroNext section: tick **Allow app store reviewer login** and set the **until** date.
2. Within 5 minutes the demo number can sign in with the fixed code. The demo store ("Demo Partner") shows no prices. Orders are not processed.
3. **Switch it off as soon as the review is approved**, or let the until date pass. The reviewer's sessions end at their next tap.

If Sales Connect cannot be reached for more than 30 minutes, the reviewer sign-in turns itself off. One-time server setup is IT's job: see [app release](../deploy/app-release.md).

## 13a. Brand logins (a brand's own staff)

A brand's person (for example a promoter or brand manager, kept in Sales Connect as a **Third Party Employee**) can
see the products and brand pages of the brands GroNext allows, in the myGroNext app. They see no store's prices,
orders, invoices or Total Receivable, and they cannot order. See the Sales Connect page "Brand logins" for the buttons.

1. Staff raise a **Brand Login Request** from the Third Party Employee (New login), with the brands.
2. The **Credit Head** calls the person back on the number on record, ticks the box and approves.
3. The person opens the myGroNext app, enters the mobile number and the WhatsApp code. The website does not work for
   them.
4. Removing a brand, an earlier To Date or disabling the Third Party Employee applies at once and signs them out.
   Adding a brand or changing the number needs a new request (a new number waits 24 hours, as for stores).
5. After the To Date the login stops by itself.

## 14. When a store phones you

| They say                     | Look at                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| "I get no code"              | [Troubleshooting](troubleshooting.md), sign-in table. Check the number on the Partner User. Check the Partner User is approved. |
| "It says number locked"      | Press **Unlock myGroNext login** on their Partner User, or wait (15 minutes, then 1 hour, then 4 hours).                        |
| "I changed my number"        | Section 2. The new number works after 24 hours.                                                                                 |
| "Wrong store shows"          | Use the store switcher at the top of Home. If the store is not listed, check the Partner User's stores.                         |
| "I am blocked"               | Check the Partner User and the store status. An unblock takes 24 hours to apply.                                                |
| "I cannot see prices"        | Prices show to Owners and Purchasers only.                                                                                      |
| "My new Owner cannot get in" | An added Owner is held 24 hours.                                                                                                |

## 15. See what a person did in myGroNext (Activity)

On a Partner User in Sales Connect press **Activity** (Partner User Maker, Credit Head and System Manager see it, as they see the Partner User). A panel opens on the right:

1. **Status**: "Active now" (something in the last 5 minutes), "Last seen ..." or "Not logged in to myGroNext yet".
2. **Today at a glance**: logins, searches, products viewed, cart adds, orders.
3. **Timeline**: everything myGroNext recorded for that person, newest first, in plain words ("searched for ...", "placed order ..." with a link to the order, "signed in on a new device"). Press **Load older** for more (last 30 days).
4. **Filters**: store (a person can have several) and type (All, Logins, Searches, Orders).
5. **Last 30 days and devices** (fold-out): first and last login, privacy accepted, counts, top searches, devices and the last 30 login tries (wrong codes and locks too). The mobile shows only its last four digits.

While the panel is open it checks for new events every 30 seconds and puts them on top; it pauses when the browser tab is hidden and stops when you close it. Each opening is recorded with your user name. "myGroNext activity is not set up yet" means IT has not switched it on; "could not be reached" means try again in a minute.

## Related

- [Store guide](store-guide.md)
- [Troubleshooting](troubleshooting.md)
- [Provisioning contract](../provisioning-contract.md)
- [Notification settings and broadcasts](../notify-settings-contract.md)
- [Announcements contract](../announcements-contract.md)
- [Letters contract](../letters-contract.md)
- [Account deletion contract](../account-deletion-contract.md)
- [Team and issues contract](../team-issues-contract.md)
- [Catalogue contract](../catalogue-contract.md)
- [App release and reviewer sign-in](../deploy/app-release.md)
- [Infra README (admin commands)](../../infra/README.md)
