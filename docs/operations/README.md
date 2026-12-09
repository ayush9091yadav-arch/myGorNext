# Operations on the R440 server

Who this is for: the person who runs the myGroNext server (the owner, or whoever holds the `shubham@10.0.0.3` login) and developers who deploy to it.

myGroNext runs on one machine: the office Dell R440 at `10.0.0.3`. This section says how it was installed, how to release to it, how it is backed up, and what to do when something breaks. Every page was written from the scripts on the server, the compose file, the audit log and the code on `main` (4 December 2026).

Sign-in feels slow? See [Login speed](login-speed.md): measurements, what was fixed and what needs a decision about the internet line.

## Which layout is the real one

Two layouts exist in this repository. Only one is live.

| Layout                                                                                          | Where it is described                                                                                                                                                                                    | Status                                                        |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **R440 single host** (one machine, Docker project `mygronext`, Traefik in front, no Cloudflare) | this section, and `/srv/mygronext/deploy` on the server                                                                                                                                                  | **Production since 3 December 2026**                          |
| Two VMs (a DMZ VM with a Cloudflare tunnel, a core VM)                                          | `infra/compose/dmz.yml`, `infra/compose/core.yml`, [deploy runbook](../deploy/deploy-runbook.md), [rollback runbook](../deploy/rollback-runbook.md), [go-live checklist](../deploy/go-live-checklist.md) | The original plan. Kept as a reference. Not running anywhere. |

The deploy kit of the R440 (`compose.r440.yml`, `setup-r440.sh`, `gen-keys.sh`, `dc.sh`, `apply-sc-config.sh`, `CHECKLIST.md`) lives on the server in `/srv/mygronext/deploy`. Most of it is not in this repository yet (see [Install](install-r440.md)). The firewall script and the backup kit are: `infra/r440/` (see its [README](../../infra/r440/README.md)).

```mermaid
flowchart LR
  phone["Store phone / browser"] -->|"https 443"| fg["FortiGate VIP (NAT off)"]
  fg --> traefik["Traefik<br/>Let's Encrypt, HSTS"]
  subgraph r440["R440 10.0.0.3, project mygronext"]
    traefik --> nginx["nginx (web image)"]
    nginx --> api["api x2"]
    api --> redisapi["redis-api<br/>rate counters"]
    api --> pg[("Postgres 19<br/>TLS, private CA")]
    worker["sync-worker<br/>port 4102 on the LAN"] --> pg
    worker --> rediscore["redis-core<br/>job queue"]
  end
  sc["Sales Connect (Xcelerate 10.0.0.2)"] -->|"signed events, https 4102"| worker
  worker -->|"signed feeds, https"| sc
  worker -->|"SELECT only"| sap[("SAP SQL")]
  worker -->|"Cloud API"| wa["WhatsApp (Meta)"]
  worker --> push["FCM / APNs / web push"]
  worker --> smtp["SES SMTP (alert e-mail)"]
```

Only the sync worker may leave the host towards SAP, Sales Connect, WhatsApp, SMTP and push. The API and nginx are meant to be blocked from the LAN by the firewall rules in [Install](install-r440.md#step-7-firewall). **These rules are not applied yet (verified 9 December 2026)**; step 7 applies them.

## Pages

| Page                                              | Read it when                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------------- |
| [Install the R440 from scratch](install-r440.md)  | The host is new, or you want to know why each setup step exists             |
| [Release a new version](release.md)               | You are putting new code or a new setting on the server                     |
| [Backup and restore](backup-restore.md)           | You want to know what is backed up, or must restore                         |
| [TLS and the private CA](tls-and-private-ca.md)   | A certificate renews or expires, or Sales Connect cannot reach the receiver |
| [WhatsApp](whatsapp.md)                           | Login codes do not arrive, a template is rejected, or you change the token  |
| [Sales Connect settings](sales-connect-config.md) | You pair keys, URLs and settings between the two systems                    |
| [Monitoring and alerts](monitoring-and-alerts.md) | An alert arrived, or you ask "what watches this?"                           |
| [Login speed](login-speed.md)                     | Sign-in or the first screen is slow: measurements, fixes, line capacity     |
| [Logs and the audit log](logs-and-audit.md)       | You need to find out what happened                                          |
| [Disaster recovery](disaster-recovery.md)         | The host, a disk, the database, a certificate or a key is lost              |
| [Mobile app release](mobile-release.md)           | You build the iPhone or Android app, or publish an over-the-air update      |

## Facts to keep in mind

- **Live servers are changed by hand, with the owner's word.** Nothing in the repository applies itself to the R440.
- **The login is `shubham`** (member of the `docker` group, no `sudo`). Root is needed only twice in the life of the host: the data volume and the firewall rules.
- **Everything of ours lives under `/srv/mygronext`**, a separate 200 GB volume.
- **The settings file is `/srv/mygronext/config/r440.env`** (mode 600). Never print it. To list names only: `cut -d= -f1`.
- **Every action is written in `/srv/mygronext/AUDIT-LOG.md`** (see [Logs and the audit log](logs-and-audit.md#the-server-audit-log)).
- **Backups are not scheduled yet.** The script exists, but its cron line is not installed on the server. See [Backup and restore](backup-restore.md#current-state-9-december-2026). This is the biggest open gap.
- **Monitoring is parked** (Ruling 168). Alerts are e-mail only today. See [Monitoring and alerts](monitoring-and-alerts.md#what-is-not-monitored).
- **In flight, not live:** a PgBouncer pooler and database performance work are in progress on branches. They are not on `main` and not described here.

## Related

- [Architecture](../architecture.md)
- [Security](../security.md)
- [Decisions](../decisions.md)
- [Infra README](../../infra/README.md)
- [Provisioning contract](../provisioning-contract.md)
