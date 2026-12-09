# R440 deploy kit (the parts now in Git)

The R440 (`10.0.0.3`) runs the whole stack from a deploy kit in `/srv/mygronext/deploy`. Most of that kit (`compose.r440.yml`, `setup-r440.sh`, `dc.sh`, `gen-keys.sh`, `apply-sc-config.sh`, `CHECKLIST.md`) still exists **only on the server**. This folder holds the pieces that are now kept and tested in Git. Nothing here runs by itself: an operator copies it to the server and follows [Install](../../docs/operations/install-r440.md).

| Path                                                     | What it is                                                                                                                                                       |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `firewall-r440.sh`                                       | Keeps the API and the edge containers from opening new connections to the LAN, with one exception: Traefik may reach Xcelerate (`10.0.0.2`) on ports 80 and 443. |
| `backup/backup-run.sh`, `backup/restore-drill.sh`        | Nightly encrypted database backup with a copy to the NAS, and the monthly restore drill. They call the shared scripts in `infra/backup/`.                        |
| `backup/age`, `backup/Dockerfile.age`                    | A stand-in for the `age` program, for a host that does not have it.                                                                                              |
| `backup/backup.env.example`                              | The settings file for `/srv/mygronext/config/backup.env`.                                                                                                        |
| `backup/mygronext-backup.*`, `mygronext-restore-drill.*` | systemd service and timer units for the deploy login (no root at run time). The units in `infra/backup/systemd/` are for the old two-VM layout only.             |

Tests: `infra/test/r440-firewall.sh` and `infra/test/r440-backup.sh` (no Docker, no root, no real host).

## One-time edit of the live `compose.r440.yml`

The firewall rule that keeps Xcelerate and Prism reachable names Traefik's address, so Traefik must have a fixed one. Today it gets a dynamic address (`172.30.2.2`). Also move the logs of Traefik, nginx and Postgres into the host journal, like the API and the worker, so they survive a release.

In `compose.r440.yml`, for the `traefik` service, replace `networks: [edge]` with:

```yaml
traefik:
  networks:
    edge:
      ipv4_address: 172.30.2.10
  logging:
    driver: journald
    options:
      tag: mygronext-traefik
```

For `nginx` and `postgres`, replace `logging: *logging` with:

```yaml
nginx:
  logging:
    driver: journald
    options:
      tag: mygronext-nginx
postgres:
  logging:
    driver: journald
    options:
      tag: mygronext-postgres
```

Then recreate those services (`./dc.sh up -d traefik nginx postgres`) in a quiet moment, and check that Traefik has the new address:

```sh
docker inspect -f '{{(index .NetworkSettings.Networks "mygronext_edge").IPAddress}}' mygronext-traefik-1
```

`firewall-r440.sh --apply` refuses to run if that address is not `172.30.2.10`. Recreating Postgres restarts the database for a few seconds; do it with the API stopped or outside working hours.
