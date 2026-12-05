# TLS and the private CA

Who this is for: the operator. It lists every certificate on the R440, which one breaks what when it expires, and the exact steps to renew the private one. The step that people forget is refreshing the worker's key copy.

## Which certificates exist

| Certificate                       | Made by                                               | Used for                                                                                                                                     | Lifetime                                       | Renewal                                                                             |
| --------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| `my.gronext.in` (public)          | Let's Encrypt, through Traefik (HTTP-01 over port 80) | Browsers and apps talking to the site                                                                                                        | 90 days. Current one valid until 3 March 2027. | **Automatic**, by Traefik. Stored in `/srv/mygronext/traefik/acme.json` (mode 600). |
| Private CA `myGroNext private CA` | `infra/tls/make-certs.sh` at install                  | Signs the host certificate below. Trusted by the apps that talk to us over the LAN.                                                          | 10 years (to 30 November 2036)                 | Not needed before 2036.                                                             |
| Host certificate (`server.crt`)   | the private CA, at install, 3 December 2026           | (1) Postgres TLS. (2) The provisioning receiver on `10.0.0.3:4102`. Names (SAN): `postgres`, `dell-server-r440`, IP `10.0.0.3`, `localhost`. | 825 days. Valid until **7 March 2029**.        | **By hand**, steps below.                                                           |

Files in `/srv/mygronext/tls/`:

| File                                   | Owner and mode                       | What it is                                                                                                                          | Who reads it                                                    |
| -------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `ca.crt`                               | 644                                  | The CA certificate (public)                                                                                                         | Postgres clients (`sslrootcert`), copied to Sales Connect       |
| `server.crt`                           | 644                                  | The host certificate (public)                                                                                                       | Postgres; mounted into the worker as the receiver's certificate |
| `server.key`                           | uid 999, mode 600                    | The host private key. A host listing may show the owner as `dnsmasq` or another name: that is only the name the host gives uid 999. | Postgres only                                                   |
| `worker-server.key`                    | uid 1000 (the deploy user), mode 400 | **A copy** of `server.key` for the worker, which runs as uid 1000 and cannot read the original                                      | The worker (receiver key)                                       |
| `/srv/mygronext/tls-ca-private/ca.key` | mode 700 folder                      | The CA private key. **Needs an offline copy.** Used only to renew the host certificate.                                             | Nobody running                                                  |

Why two copies of the key: Postgres insists its key is owned by its own user with mode 600, and the worker container runs as another user. Rather than loosen Postgres, the worker gets its own read-only copy (added on 4 December 2026 when provisioning moved to https).

## Why the provisioning receiver needs a certificate

Sales Connect posts signed events to `https://10.0.0.3:4102/provisioning/v1/events`. It refuses plain `http://` for anything off localhost, and verifies the certificate against the private CA (`partner_portal_provisioning_ca`, a file in the site's private folder). The name checked is the **IP** `10.0.0.3`, which is in the certificate's SAN. The receiver loads the certificate and key at start.

## What breaks if a certificate expires

| Certificate                      | What breaks                                                                                                                                                                                      | How you see it                                                                                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host certificate (Postgres side) | The API and the worker verify Postgres with `sslmode=verify-full`. An expired certificate makes **every database connection fail**: the whole of myGroNext stops (503 and failed health checks). | `/v1/health` still answers (it does not touch the database); `/v1/ready` (inside only) fails; login fails; `./dc.sh logs api` shows connection errors.                 |
| Host certificate (receiver side) | Sales Connect refuses to send. Events pile up as Retrying; unblocks, new logins and blocks do not reach myGroNext. Nothing else stops.                                                           | In Sales Connect the events show Retrying or Failed with a TLS reason. In myGroNext, the alert `provisioning_status_list_missing` after 2 hours (e-mail).              |
| Let's Encrypt                    | Browsers show a warning; the apps cannot connect.                                                                                                                                                | Traefik log lines about ACME. Also visible: `echo \| openssl s_client -connect my.gronext.in:443 -servername my.gronext.in 2>/dev/null \| openssl x509 -noout -dates`. |
| CA                               | Same as the host certificate: nothing is trusted. Not before 2036.                                                                                                                               |                                                                                                                                                                        |

**Nothing warns you before expiry.** `check-config` verifies that the certificate and key _match_ and can be read, but it does not check the dates. There is no monitor. Put the dates in a calendar now: renew the host certificate by **January 2029**, and look at the Let's Encrypt certificate in early February 2027 (Traefik normally renews 30 days before expiry; not verified here).

Check dates at any time:

```sh
openssl x509 -in /srv/mygronext/tls/server.crt -noout -dates
echo | openssl s_client -connect 10.0.0.3:4102 -CAfile /srv/mygronext/tls/ca.crt 2>/dev/null | openssl x509 -noout -dates -subject
```

## Renew the host certificate (private CA)

Do this in quiet hours. It restarts Postgres, so the API is unavailable for a few seconds. **Order matters: refresh the worker's key copy before the worker restarts**, or the worker refuses to start (its key no longer matches the certificate).

The script `make-certs.sh --renew` keeps the CA and makes a **new key pair** and a new certificate each time. That is why the worker's key copy goes stale.

1. **Take a backup** (see [Release step 2](release.md#2-take-a-backup-and-write-the-audit-log-entry-on-the-host-before-touching-anything)) and add an audit-log entry. Copy the old `tls/` folder into the backup folder.
2. **Make the new certificate** in a private temporary folder, using the CA key from the offline copy or from `tls-ca-private`:

   ```sh
   umask 077
   tmp=$(mktemp -d)
   cp /srv/mygronext/tls/ca.crt /srv/mygronext/tls-ca-private/ca.key "$tmp"/
   /srv/mygronext/repo/infra/tls/make-certs.sh --renew "$tmp" "$(hostname)" 10.0.0.3 localhost
   openssl verify -CAfile "$tmp/ca.crt" "$tmp/server.crt"      # -> server.crt: OK
   ```

   Give the same names as at install (host name, `10.0.0.3`, `localhost`); `postgres` is added by the script. If the host IP changed, give the new one here and read [the IP change note](#if-the-host-address-changes).

3. **Install the files.**

   ```sh
   install -m 644 "$tmp/server.crt" /srv/mygronext/tls/server.crt
   # the worker's key copy: new key, mode 400, owned by the deploy user (uid 1000)
   install -m 400 "$tmp/server.key" /srv/mygronext/tls/worker-server.key
   # Postgres's key: owned by uid 999, mode 600. The deploy user has no sudo, so use a throw-away root container
   # with the Postgres image already on the host (the same trick setup-r440.sh uses):
   img=$(docker inspect mygronext-postgres-1 --format '{{.Config.Image}}')
   install -m 600 "$tmp/server.key" /srv/mygronext/tls/server.key.new
   docker run --rm --user 0 --entrypoint sh -v /srv/mygronext/tls:/d "$img" \
     -c 'chown 999:999 /d/server.key.new && chmod 600 /d/server.key.new && mv /d/server.key.new /d/server.key'
   rm -rf "$tmp"
   ```

4. **Check before restarting:** `./dc.sh --profile tools run --rm check-config` must print `config ok`. If it says the key is "not a PEM private key for PROVISIONING_TLS_CERT_FILE", the worker key copy does not match the new certificate: repeat the `worker-server.key` line from the _same_ `$tmp`.
5. **Restart.** Recreate so the containers see the new files:

   ```sh
   cd /srv/mygronext/deploy
   ./dc.sh up -d --force-recreate --wait postgres
   ./dc.sh up -d --force-recreate --wait sync-worker api
   ```

6. **Verify:**
   - `./dc.sh ps`: everything healthy.
   - `./dc.sh logs --since 2m sync-worker | grep 'provisioning receiver listening'` shows `transport: https`.
   - From the host: `echo | openssl s_client -connect 10.0.0.3:4102 -CAfile /srv/mygronext/tls/ca.crt 2>/dev/null | openssl x509 -noout -dates` shows the new dates, and `Verification: OK` if you drop the `x509` pipe.
   - Within 15 minutes Sales Connect's status list is accepted: in Sales Connect, myGroNext Settings, "Status list last sent" moves and "last error" stays empty.
   - A real sign-in works (database connection is fine).
7. **Write the audit-log entry** with the new `notAfter` date.

Sales Connect trusts the **CA**, not the host certificate, so it needs **no change** when only the host certificate is renewed.

## If the host address changes

The IP `10.0.0.3` is inside the certificate and in Sales Connect's provisioning URL. A new address needs: a new certificate with the new IP in its SAN (step 2), the new `HOST_LAN_IP` in `r440.env`, the new provisioning URL in Sales Connect's myGroNext Settings, and the new address on the FortiGate rules. Old events for the old address fail until then.

## If the CA key is lost or the CA must be replaced

You cannot renew the host certificate without the CA key. Make a new CA and certificate (`make-certs.sh <dir> <names>`, without `--renew`), then:

1. Replace `ca.crt`, `server.crt`, `server.key` and the worker's key copy in `/srv/mygronext/tls`.
2. Give Sales Connect the new `ca.crt` (copy it into the site's `private` folder and set `partner_portal_provisioning_ca` to its file name).
3. Recreate every service that has `ca.crt` mounted: `postgres`, `api`, `sync-worker` and the tools (`./dc.sh up -d --force-recreate --wait`).
4. Keep the new `ca.key` offline.

See also [Disaster recovery](disaster-recovery.md#a-certificate-or-the-ca-key-is-lost).

## Let's Encrypt problems

- Traefik needs port 80 reachable from the internet at renewal time (FortiGate VIP, DNS record unchanged). If renewal fails, run `./dc.sh logs traefik | grep -i acme`.
- `acme.json` must stay mode 600 and owned by the deploy user. If it is lost, Traefik asks for a new certificate on the next start (Let's Encrypt limits how many it issues per week).
- `ACME_EMAIL` in `r440.env` receives Let's Encrypt's expiry notices.

## Related

- [Operations overview](README.md)
- [Install the R440](install-r440.md)
- [Sales Connect settings](sales-connect-config.md)
- [Disaster recovery](disaster-recovery.md)
- [Provisioning contract](../provisioning-contract.md)
- [Monitoring and alerts](monitoring-and-alerts.md)
