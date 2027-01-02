# Operations contract — Hosted instance

The interfaces the release pipeline and the operator use on the server.
Design rationale is in [research](../research.md).

## Server layout

```text
/opt/spendguard/
  compose.yaml          from deploy/compose.yaml
  Caddyfile             from deploy/Caddyfile (DOMAIN comes from server.env)
  server.env            DOMAIN, ACME_EMAIL, IMAGE, 0600 deploy:deploy
  app.env               runtime settings, 0600 deploy:deploy
  probe.env             DOMAIN, PROBE_PING_URL, 0600 deploy:deploy
  backup.env            backup role URL, restic password and repository, ping URLs, 0600 root
  bin/                  deploy.sh, backup.sh, restore-check.sh, probe.sh
  state/active          blue | green
  state/colors.env      BLUE_TAG, GREEN_TAG for Compose
  state/upstream.caddy  reverse_proxy to the active color (rewritten in place)
  state/releases        current tag first, then up to four previous tags
  state/deploy.lock     flock target
/etc/systemd/system/    spendguard-backup.timer, -restore-check.timer, -probe.timer
```

Network: inbound TCP 80 and 443 (and UDP 443) from the internet; SSH only
from Identity-Aware Proxy (35.235.240.0/20), enforced by the VPC firewall and
`ufw`. Users: `ops` (the operator, full sudo) and `deploy` (the
pipeline, Docker plus `sudo bin/backup.sh` only). App containers publish no
ports and reach the internet only outbound (Supabase, Resend).

## `deploy.sh <tag>`

1. Takes `flock -n state/deploy.lock`, or exits 75 "another deployment is running".
2. Pulls `ghcr.io/cabrizio/spendguard:<tag>`. Rejects tags that are not `v<semver>`.
3. Starts the idle color with `app.env` and waits up to 90 s for
   `GET /health` to return 200 from inside the Compose network.
4. Writes the Caddy upstream for that color and runs `caddy reload`.
   Verifies `https://$DOMAIN/health` reports `<tag>` through the proxy.
5. Stops the previous color after a 15 s drain. Updates `state/active` and
   `state/releases`. Removes the image of a release only when it drops out of
   the last five.

Exit 0 on success. Any failure before step 4 leaves the old color serving
and exits 1 with the failing step. `deploy.sh --rollback` deploys the second
entry of `state/releases`.

## `backup.sh [--tag daily|pre-migration]`

Dumps roles, schema and data with the pinned Supabase CLI through the
session pooler as `spendguard_backup`, writes `manifest.json` (see the
[data model](../data-model.md#operational-records)), pipes each file to
`restic backup --stdin`, applies retention, runs `restic check` and prints
`snapshot=<id>` on the last line. Pings Healthchecks.io `start`, success or
`fail`. Exit 0 only when the snapshot is complete and checked.

## `restore-check.sh [snapshot]`

Restores the latest (or named) snapshot into a disposable
`supabase/postgres` container on an internal Docker network, recomputes the
manifest and compares it. Always removes the container and volume. Exit 0
when counts and digests match. Prints only counts and match results.

## `probe.sh`

Every five minutes: fetches `https://$DOMAIN/health`, reads certificate
expiry, checks disk use of `/`. Pings success, or `fail` with a short reason:
`health 503`, `cert 12d`, `disk 84%`.

## Pipeline interface

| Workflow | Trigger | Secrets (environment) | Calls on server |
| --- | --- | --- | --- |
| `ci.yml` | pull request | none | none |
| `release.yml` | push to `main` | `GITHUB_TOKEN` (packages: write) | none |
| `deploy.yml` | manual with `tag`, `production` environment with required reviewer, `concurrency: production` | `SUPABASE_DB_URL` (postgres, session pooler), `SUPABASE_SERVICE_ROLE_KEY` (smoke only), `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT` (IAP tunnel only), `DEPLOY_SSH_KEY`, `DOMAIN` | `sudo bin/backup.sh --tag pre-migration`, `bin/deploy.sh <tag>`, on smoke failure `bin/deploy.sh --rollback` |

The server's GHCR pull token is read-only and scoped to the package.

## Alerts

| Check | Period | Grace | Fails when |
| --- | --- | --- | --- |
| `spendguard-probe` | 5 min | 10 min | health not 200, certificate under 14 days, disk over 80%, or no ping |
| `spendguard-backup` | 1 day | 2 h | backup or `restic check` fails, or no ping |
| `spendguard-restore-check` | 7 days | 1 day | mismatch or failure, or no ping |
