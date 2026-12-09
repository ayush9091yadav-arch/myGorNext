# Disaster recovery

Who this is for: the operator and the owner, on the worst day. It lists what can be lost, what comes back by itself, and in which order to rebuild. Read the "Current state" box first: it says how far this plan is from what is really in place.

## Current state (4 December 2026)

- **Backups are not scheduled** and there is no copy off the host (see [Backup and restore](backup-restore.md#current-state-9-december-2026)). The only copies of the database are the live one and the hand-made dumps from before releases, all on the same volume. A lost disk today loses everything that is not in SAP or Sales Connect.
- **No full rebuild has been rehearsed.** The steps below are reasoned from the install scripts and the data model. Treat times as estimates.
- **The deploy kit and its settings file exist only on the server** (plus the office PC copy of the kit, and `r440.env` copies in the hand-made backup folders on the same host).
- Install [backups](install-r440.md#step-9-backups) and put an off-host copy of the items in the table below first. That turns most of this page from "very bad" into "a long afternoon".

## What kind of data is where

| Data                                                                                                         | Source of truth                                                   | If lost                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invoices, credit notes, receipts, outstanding, document lists, best-sellers                                  | SAP                                                               | Comes back with the next sync (15 minutes; best-sellers 6 hours), once the stores are active.                                                                                                                                                                                                                                       |
| Catalogue, offers, letters, announcements, team card, contact number, pickup branches, notification settings | Sales Connect                                                     | Comes back with the next feed runs (within about 30 minutes).                                                                                                                                                                                                                                                                       |
| People, their mobile numbers and roles, the stores they belong to                                            | **Sales Connect** (approved Partner Users), copied into myGroNext | Must be sent again (see below).                                                                                                                                                                                                                                                                                                     |
| Stores activated for myGroNext                                                                               | Rebuilt from SAP on first approved login                          | Auto-activated again. The "never reactivated" guard is the store's own row, so it is lost with the database: **a store switched off on purpose (`active=false`) comes back active** after a restore from before the switch-off, or from an empty database. Switch it off again (`firm:deactivate`, or Block firm in Sales Connect). |
| Sessions, trusted devices, number locks, wrong-code counters                                                 | myGroNext only                                                    | Lost. People sign in again with a code.                                                                                                                                                                                                                                                                                             |
| Push subscriptions                                                                                           | The apps                                                          | The app registers again after sign-in.                                                                                                                                                                                                                                                                                              |
| Notices and read marks, notification preferences, wish lists, carts, usage events                            | myGroNext only                                                    | Lost (unless in the backup).                                                                                                                                                                                                                                                                                                        |
| **Order requests and reports waiting to be sent**                                                            | myGroNext only                                                    | Lost if not yet sent. Sent ones are in Sales Connect.                                                                                                                                                                                                                                                                               |
| Audit log, alerts, provisioning event history, held 24-hour changes                                          | myGroNext only                                                    | Lost back to the backup. Held changes must be sent again.                                                                                                                                                                                                                                                                           |
| Admin content (login slides, Home banners, brand art, hero art)                                              | the admin CLI and the picture files                               | Load again from the sources (`scripts/hero-art-load.ts`, `admin.js slides:set`, `banners:set`).                                                                                                                                                                                                                                     |
| Secrets and certificates                                                                                     | the items in the key table below                                  | See each row.                                                                                                                                                                                                                                                                                                                       |

## What the schedule means

|                              | Designed (once backups are installed)                                                                                                                                                                                             | Today                                                                                                 |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **RPO** (data lost at worst) | Up to 24 hours: the nightly backup at 02:30 IST; whatever changed since is lost. The NAS copy means a lost disk loses at most that.                                                                                               | Since the newest hand-made dump (for example `notify-20261204-1101`). With the disk lost: everything. |
| **RTO** (time to be back)    | Not measured. Estimate for a rebuild on a ready machine with the files at hand: **half a day**: most of it is the FortiGate, DNS and certificate steps and re-sending people, not the restore (a 12 MB dump restores in seconds). | Longer: secrets and the kit may have to be recreated.                                                 |

The first drill (a full restore on a spare machine) is the way to turn the estimate into a number.

## Rebuild order

The same order serves for a lost host or a lost disk.

```mermaid
flowchart TD
  A["1. Machine, OS, Docker 28+, time, address 10.0.0.3"] --> B["2. FortiGate VIP and DNS"]
  B --> C["3. Data volume /srv/mygronext"]
  C --> D["4. Kit, r440.env, repo checkout, images"]
  D --> E["5. TLS files (or a new CA)"]
  E --> F["6. Postgres only, then restore the database"]
  F --> G["7. migrate, then start everything"]
  G --> H["8. Firewall, backups, cron lines"]
  H --> I["9. Sales Connect and WhatsApp checks, re-send people"]
  I --> J["10. Smoke tests and an audit-log entry"]
```

1. **Machine.** Ubuntu with Docker engine 28 or newer and the compose plugin, correct time and zone `Asia/Kolkata`, address `10.0.0.3` if you can (the certificate and Sales Connect point at it; for a new address see [TLS and the private CA](tls-and-private-ca.md#if-the-host-address-changes)).
2. **Network.** FortiGate virtual IP for 80 and 443 with NAT off, the egress rules, the DNS record ([Install step 2](install-r440.md#step-2-network-and-dns)).
3. **Volume.** [Install step 3](install-r440.md#step-3-the-data-volume-root-once). After a power cut or reboot also check `mountpoint /srv/mygronext` **before** starting containers.
4. **Files.** The kit into `/srv/mygronext/deploy`; `r440.env` from your off-host copy (mode 600); the repo checkout from a Git bundle (the release commit named in the `MYGRONEXT_TAG`); the three images from the office PC (`docker save ... | ssh ... docker load`) or rebuilt from that commit ([Release step 1](release.md)).
5. **TLS.** Put back `tls/` and `tls-ca-private/ca.key` from the offline copy. Without the CA key make a new CA and re-pair Sales Connect ([TLS](tls-and-private-ca.md#if-the-ca-key-is-lost-or-the-ca-must-be-replaced)). Let's Encrypt asks for a fresh certificate by itself.
6. **Database.** `./setup-r440.sh --check-only` first. Start only Postgres and Redis (`./dc.sh up -d --wait postgres redis-core redis-api`), run `./dc.sh --profile tools run --rm migrate bootstrap`, then restore as in [Backup and restore](backup-restore.md#restore) and make the restored database the live one.
7. **Start.** `./dc.sh --profile tools run --rm migrate` (newer migrations), both `check-config`, then `./dc.sh up -d --wait`.
8. **Firewall and jobs.** pin Traefik and set the journald logging in `compose.r440.yml`, then `sudo ./firewall-r440.sh --apply --persist` ([Install step 7](install-r440.md#step-7-firewall); the script is `infra/r440/firewall-r440.sh`); the NAS mount, `backup.env` and the systemd backup timer ([Backup and restore](backup-restore.md#r440-nightly-backup-single-host), kit in `infra/r440/backup/`); the `demo-fresh.sh` cron line (every 30 minutes).
9. **Links.** In Sales Connect, myGroNext Settings: the status list "last sent" moves. Check the worker log for feed runs. See below for people.
10. **Smoke tests** ([Install step 11](install-r440.md#step-11-smoke-tests)), then write an audit-log entry saying what was restored from which backup.

## The host is lost

Do the rebuild order. If `r440.env` and the kit survive (an off-host copy), keys and passwords stay the same, and **Sales Connect needs nothing**. If the host is replaced by one with another address, the certificate and Sales Connect's provisioning URL change too.

If the volume is intact but the system disk died, install a new OS, mount the volume (step 3), put back the `fstab` line, install Docker, re-create the firewall unit, and start the stack. The data is still there.

## A disk is lost

- **The data volume lost, backups on the NAS:** rebuild order from step 3; restore the newest NAS backup. RPO is up to a day.
- **Data volume lost, no off-host copy (today's situation):** the database is gone. People, devices and everything marked "myGroNext only" above are lost. Rebuild from step 3 with an empty database; re-create people from Sales Connect (below). Order requests not yet sent are lost.
- **System disk lost only:** see the paragraph above.

## Database corrupt or lost

1. Stop the writers: `./dc.sh stop api sync-worker`.
2. Find the newest good backup and restore it **beside** the live database, check it, then switch ([Backup and restore](backup-restore.md#restore)). Keep the old database for a week.
3. If nothing can be restored, start from an empty database (`migrate`). Then:
   - Feeds and SAP data return by themselves.
   - **People must be re-created**: each Partner User needs **Resend current state** in Sales Connect (one per person; a bulk resend is not known to exist, not verified). Until then a person cannot sign in. The 15-minute status list only blocks; it never creates anyone. The portal's own caps (10 new users and 3 contact changes a day) apply, so many resends may hit `new_user_cap` and need several days or a temporary higher `PROVISIONING_DAILY_NEW_USERS`.
   - A store comes back by itself on its first approved login (from SAP; not if the customer is in an internal SAP group, 109 or 110, or is not in SAP).
4. **After a restore from an older backup:** anything done after that backup is gone. In particular, re-apply any "Delete my account" request approved after the backup (an erased person would otherwise reappear), re-block any person or store blocked after it, and tell stores that sign-in may ask for a code again.

## A certificate or the CA key is lost

See [TLS and the private CA](tls-and-private-ca.md). In short: the host certificate can be re-made if you have the CA key; without it make a new CA, replace the files, give Sales Connect the new `ca.crt`, recreate the services. The Let's Encrypt certificate is re-issued automatically (needs port 80 open and DNS right).

## A key or secret is lost or leaked

| What                              | If **lost**                                                                                                                                                                                                                                              | If **leaked**                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `r440.env` (everything)           | Restore from the backup copy. Without one: new passwords (run `migrate` to set them in the database), new Sales Connect keys (`gen-keys.sh`, `apply-sc-config.sh`), and re-issue the Turnstile secret, SES and SAP logins, WhatsApp token and push keys. | Rotate all of it.                                                                                   |
| Shared Sales Connect keys         | Make new ones and pair both sides ([Sales Connect settings](sales-connect-config.md#rotate-a-key)).                                                                                                                                                      | Same, at once.                                                                                      |
| Database role passwords           | Set new ones in `r440.env`, run `./dc.sh --profile tools run --rm migrate`, recreate the services.                                                                                                                                                       | Same.                                                                                               |
| age identity (private backup key) | Every backup made with its public key is **unreadable for ever.** Make a new pair, put the new public key in `backup.env`, take a backup at once.                                                                                                        | Make a new pair; old backups stay readable by the thief: delete the old ones when new ones exist.   |
| CA private key                    | Cannot renew the host certificate: new CA ([TLS](tls-and-private-ca.md)).                                                                                                                                                                                | New CA, at once.                                                                                    |
| WhatsApp token                    | New system-user token in Meta; set it; recreate the worker ([WhatsApp](whatsapp.md#the-token)).                                                                                                                                                          | Revoke it in Meta, then the same.                                                                   |
| APNs `.p8` key                    | Apple lets you download it once. Create a new key in the developer account; set `APNS_KEY_ID` and the file; recreate the worker.                                                                                                                         | Revoke in Apple, then the same.                                                                     |
| FCM service account               | New JSON key in Firebase; replace the file; recreate the worker.                                                                                                                                                                                         | Revoke in Google, then the same.                                                                    |
| OTA signing key (office PC)       | No over-the-air updates until a new store build carries a new certificate ([Mobile app release](mobile-release.md#signing-keys)).                                                                                                                        | Anyone can push code to every phone: rotate by a new store build at once, and remove `app-updates`. |
| Android upload keystore           | Google can reset it (Play App Signing).                                                                                                                                                                                                                  | Ask Google to reset it.                                                                             |
| Apple distribution certificate    | Xcode makes a new one.                                                                                                                                                                                                                                   | Revoke in the developer account.                                                                    |
| Reviewer code                     | It is only in the password manager. Choose a new code and a new hash ([Mobile app release](mobile-release.md#reviewer-sign-in)).                                                                                                                         | Same; switch the review login off in Sales Connect.                                                 |

## Short outages that need no rebuild

- **Power cut:** Docker starts the containers again (they restart unless stopped). Check the volume is mounted, `./dc.sh ps`, the firewall unit (`systemctl status mygronext-firewall`), and that no backup was half-written (`journalctl -u mygronext-backup.service`).
- **Sales Connect down:** myGroNext keeps working on its last copy; events queue in Sales Connect and retry.
- **SAP down:** account data ages; after 24 hours stores see "data is out of date". Alerts `sync_failed` arrive per store.
- **WhatsApp down:** new-device sign-in fails (trusted devices work).
- **Mailbox or SMTP down:** alerts stay in the database until mail works; nothing is lost.

## Related

- [Operations overview](README.md)
- [Backup and restore](backup-restore.md)
- [TLS and the private CA](tls-and-private-ca.md)
- [Install the R440](install-r440.md)
- [Monitoring and alerts](monitoring-and-alerts.md)
- [Security](../security.md)
