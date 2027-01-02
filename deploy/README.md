# Server files

Everything that runs on the hosted SpendGuard server lives here, outside the
application image. `.dockerignore` excludes this folder, so the image never
contains operations scripts or server configuration.

See the [operations contract](../specs/004-hosted-deployment/contracts/operations.md#server-layout)
for where each file is installed and the [runbook](../docs/runbook.md) for
how to use it.

| Path | Role |
| --- | --- |
| `compose.yaml` | Caddy plus the `app-blue` and `app-green` services |
| `Caddyfile` | TLS, security headers and the filtered access log |
| `cloud-init.yaml` | Provisions the Compute Engine VM: users, Docker, IAP-only SSH, updates, journald |
| `bin/deploy.sh` | Blue/green switch with a lock, health gate, rollback and image cleanup |
| `bin/backup.sh` | Encrypted database backup to the Cloud Storage bucket with a manifest |
| `bin/restore-check.sh` | Restores the latest backup into a disposable database and compares it |
| `bin/probe.sh` | Public health, certificate expiry and disk checks |
| `systemd/` | Timers for backups, restore checks and the probe |
| `examples/compose.self-host.yaml` | Run a release with your own Supabase project |

Files are added as the [004 tasks](../specs/004-hosted-deployment/tasks.md)
are completed. Nothing here may hold a secret. Settings live in
`/opt/spendguard/app.env` and `backup.env` on the server only.
