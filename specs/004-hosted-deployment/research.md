# Research — Hosted deployment

Phase 0 for the [hosted deployment plan](plan.md). Each entry records the
decision, why it was chosen and what else was considered. Facts about
third-party services were checked on 2026-12-31 and must be re-verified when
the task that depends on them starts.

## R1 — Runtime configuration without rebuilding (FR-003)

**Decision** Rename `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to server-only `SUPABASE_URL` and
`SUPABASE_PUBLISHABLE_KEY`. Delete the unused `browserClient()` in
`src/lib/supabase/client.ts`. Add a build check that fails if any
`NEXT_PUBLIC_` reference appears in `src/`.

**Rationale** The Next 16 [environment variable guide](../../node_modules/next/dist/docs/app/guides/environment-variables.md)
states that `NEXT_PUBLIC_` values are inlined at `next build` time,
including in server code, and frozen for every environment the image runs in.
`browserClient()` is not imported anywhere: every Supabase call already runs
on the server through `server.ts` and `require-user.ts`. Server-only
variables are read from `process.env` at request time, so one image serves
any environment and the publishable key never needs to reach the browser.

**Correction found in implementation** The client-side demo dashboard
(`src/app/page.tsx`) called `isConfigured()` to decide whether to show
**Sign in**. It now lives in `src/app/demo-dashboard.tsx` and receives that
flag from a server `page.tsx` that renders per request with `connection()`.
A static `/` would freeze the flag at build time.

**Alternatives** A runtime `/config.json` route or an injected
`window.__CONFIG__` script would add a client-side configuration path that
nothing uses. Replacing placeholder strings in `.next/` at container start
needs a writable image and breaks FR-002. Building one image per environment
breaks FR-003.

## R2 — Image build (FR-001, FR-002, FR-005)

**Decision** Set `output: "standalone"` in `next.config.ts`. Use a multi-stage
`Dockerfile` on a pinned `node:24-bookworm-slim` digest: `npm ci`, `npm run
build` (which also copies the PDF.js worker), then copy `.next/standalone`,
`.next/static` and `public/` into a runtime stage that runs as the `node` user
with a read-only root filesystem and `/tmp` as tmpfs. Build `linux/amd64`
and `linux/arm64` natively on GitHub's x86 and ARM runners and merge them
into one manifest in GHCR. Tag with the release number and the source
revision. Add OCI labels for source, revision and version.

**Rationale** Standalone output is the self-hosting path in the Next 16
[deploying guide](../../node_modules/next/dist/docs/app/getting-started/deploying.md).
Native ARM runners avoid slow QEMU emulation. The ARM build matters because
Hetzner's cheapest servers are ARM (CAX line).

**Alternatives** Distroless Node images give a smaller attack surface but
no shell for the health check and debugging. Revisit after the first release.
Building with QEMU on one runner works but is several times slower.

## R3 — Reverse proxy, TLS and zero-downtime switch (FR-007, FR-014, FR-016, FR-022)

**Decision** Use Caddy and Docker Compose on the server with two app
services, `app-blue` and `app-green`. A deploy script starts the idle color
with the new image, waits for `/health` to report ready, rewrites the Caddy
upstream to that color, reloads Caddy gracefully and stops the old color.
`flock` on the server serializes deploys. Rollback runs the same script with
an earlier tag. Caddy obtains and renews Let's Encrypt certificates
automatically and writes access logs through its `filter` encoder with the
query string, cookies and authorization headers deleted and client IPs masked.

**Rationale** Caddy's automatic HTTPS and graceful reload cover TLS and the
switch with one small binary. The deploy script stays short and is testable
locally with Compose and `tls internal`. The access log filter enforces
FR-022 at the proxy: `/auth/callback?code=…` is a PKCE code, and the
architecture already excludes callback URLs from logs. Invitation tokens
travel in the URL fragment and never reach the server.

**Alternatives** Kamal 2 provides deploy locks, health-gated rollout and
`kamal rollback` out of the box, but kamal-proxy's request log includes
the query string (per its request logging docs) and its log fields are not
configurable beyond headers. Avoiding that would mean discarding all proxy
logs. It also needs Ruby in CI. Traefik with Docker labels works but adds
more configuration than Caddy for one host. nginx with certbot needs a
separate renewal process.

## R4 — Approved addresses only (FR-010)

**Decision**
1. In the production Supabase project, turn off **Allow new users to sign
   up** in Auth settings. Keep the Email provider enabled. Local
   `supabase/config.jsonc` keeps sign-up open for tests.
2. The operator approves an address by adding the user in the Supabase
   dashboard with **Send invitation**, which also validates the address.
   Removal uses **Ban user**, never delete, so household data and memberships
   stay intact until an owner removes them.
3. `/auth/session` already returns the same 204 for any non-5xx, non-429
   provider error, so the 422 `signup_disabled` response for unknown
   addresses already shows the neutral confirmation. Add a test for it.
4. A new `SIGNUP_MODE=approved` setting makes the invitation route call a new
   owner-only `invitee_is_approved` function before creating an invitation,
   and return 422 with a message for the owner when the address is not
   approved.
5. The post-deploy smoke reads the public `GET /auth/v1/settings` and fails
   if `disable_signup` is not `true`.

**Rationale** Enforcement sits in Supabase Auth, so the publishable key
cannot be used to create accounts by calling Auth directly. The app only
improves the message. The invitation check is UX: an invitation to an
unapproved address could never be accepted anyway, because its recipient
cannot sign in.

**Risks** `invitee_is_approved` tells a household owner whether an address
has an account. Owners are themselves approved and calls are scoped to their
own household, so this is accepted without a separate rate limit for now. An open
Supabase Auth issue reports that some OTP responses can reveal whether an
account exists. Verify the production project's responses with the smoke check (R8).

**Alternatives** A "before user created" Auth hook backed by an allow-list
table would add a database-managed list, but duplicates what disabling
sign-up and dashboard invitations already do. Passing
`shouldCreateUser: false` is client-controlled and not an enforcement point.

## R5 — Database tier, pausing and backups (FR-018, FR-019, FR-021)

**Facts (verify at task start)** Supabase's Free plan pauses projects after
about a week of low activity, and a few requests per day usually prevent it.
It has no automatic backups, a 500 MB database limit per project and two
active projects. Supabase recommends regular exports with the CLI for Free
projects. See [project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)
and [pricing](https://supabase.com/pricing).

**Decision** Run backups on the Hetzner server with systemd timers:
- `supabase db dump` (CLI version pinned to `package.json`) writes roles,
  schema and data (`--use-copy --data-only`) through the session pooler,
  following Supabase's documented CLI backup and restore procedure.
- The same run records per-table row counts and a SHA-256 digest of each
  household's account total, sorted by household ID. Amounts are not stored.
- `restic backup --stdin` encrypts and uploads to a Cloud Storage bucket in
  `europe-west3` ([R12](#r12--google-cloud-instead-of-hetzner-2027-01-02);
  first planned as a Hetzner Storage Box over SFTP). `restic forget --keep-daily
  14 --keep-weekly 4 --prune` applies retention, then `restic check`.
- Daily at 02:30 Europe/Berlin and on demand before every migration.
- Weekly, a restore check starts a disposable `supabase/postgres` container
  matching the production major version, restores the latest snapshot,
  compares counts and digests, then removes the container and volume.

**Rationale** Everything stays in the EU. GitHub-hosted runners can't hold
production data. The digest makes SC-006 checkable to the cent without
storing amounts outside the database. restic adds encryption, deduplication,
retention and integrity checks in one tool that Storage Box supports natively.

**Credential** Use a dedicated login role `spendguard_backup` granted
`pg_read_all_data`, created once by the operator in the SQL editor. The
server never holds the `postgres` password, so FR-017 holds. **Verify in the
first task** that this role can produce a complete dump, including the
`auth` schema and role definitions. If it cannot, record an exception in
the plan before using the `postgres` credential on the server.

**Pausing** The external health check calls `/health` every five minutes,
which runs one query in Postgres. This keeps the project active.

**Alternatives** Supabase Pro ($25/month) adds managed daily backups and no
pausing, and was declined for now. Hetzner Object Storage costs more than a
Storage Box at this size. Backups from GitHub Actions would move household
data outside the EU.

## R6 — Release pipeline, approval and migrations (FR-012, FR-013, FR-015, FR-017)

**Decision** Three GitHub Actions workflows:
- `ci.yml` runs on pull requests: `npm run check`, then the live suites
  against a local Supabase stack, the image build and the image scan.
- `release.yml` runs on merge to `main`: builds and pushes the multi-arch
  image tagged `v<semver>` and the commit SHA, and drafts a changelog.
- `deploy.yml` is manual (`workflow_dispatch` with a release tag) and uses a
  `production` environment with a required reviewer for approval and
  `concurrency: production` to block parallel runs. Steps:
  1. Rehearse: start a disposable local Supabase stack, apply every
     migration, run `test:live` and the N-1 compatibility check (R7).
  2. List pending production migrations with `supabase db push --db-url … --dry-run`.
  3. Back up: trigger the backup service on the server over SSH and wait
     for a verified snapshot ID.
  4. Migrate: `supabase db push --db-url` against the session pooler.
  5. Roll out: run the deploy script on the server.
  6. Smoke (R8). On failure, roll back the app to the previous tag.

The production database URL with the `postgres` password lives only in the
`production` environment's secrets. Steps 3 and 5 need only SSH.

**Rationale** Approval, locking and secrets scoping are built into GitHub
environments. Migration statements contain no household data, so running
them from a runner keeps data in the EU. GitHub runners have no IPv6, so
they use the IPv4 session pooler rather than the direct connection.

**Alternatives** Running migrations on the server would put the `postgres`
password there (FR-017). A pull-based deployer on the server (Watchtower)
skips migrations and approvals.

## R7 — Expand-then-contract check (FR-015)

**Decision** In the deploy rehearsal, after applying the new migrations to the
disposable stack, start the **currently deployed** image against it and run
the smoke journey. A failure stops the deployment. Document the rule in
`docs/architecture.md` and the release checklist: column drops, renames and
narrowing constraints ship only in a later release than the code that stops
using them.

**Rationale** Catching an incompatible migration before production is
cheaper than a restore, which discards up to a day of household changes.

## R8 — Post-deploy smoke (US3 scenario 5, SC-003)

**Decision** A Node script, `scripts/smoke.mjs`, run from the deploy job:
1. `GET /health` returns ready with the expected release.
2. `GET /auth` renders. `GET /auth/v1/settings` reports `disable_signup: true`.
3. Signs in as a dedicated synthetic account (`smoke@<domain>`) using an
   admin-generated magic link, opens its synthetic household, records and
   deletes a $0.01 purchase, and verifies the account total is restored.

Step 3 needs the service-role key, stored only as a `production` environment
secret and never given to the server or app (FR-005). The synthetic
household holds no real data.

**Risk** It adds an elevated secret to CI. Rotate it with the other secrets.
If that is unacceptable, steps 1–2 alone still detect a broken release,
but not a broken authenticated write path.

## R9 — Server access and hardening (FR-008)

**Superseded in part by [R12](#r12--google-cloud-instead-of-hetzner-2027-01-02)**:
Identity-Aware Proxy and the VPC firewall replace Tailscale and the Hetzner
firewall.

**Decision** Provision with a committed `cloud-init` file: a `deploy` user,
Docker Engine, Tailscale, `unattended-upgrades` with automatic reboot at
04:00, and SSH listening only on the Tailscale interface with password and
root login disabled. A Hetzner Cloud Firewall allows only TCP 80 and 443
inbound. CI joins the tailnet with an ephemeral, tagged OAuth key to run SSH
commands. Tailscale's control plane never sees household data: traffic is
end-to-end encrypted WireGuard.

**Rationale** It satisfies "only web traffic from the internet" while still
letting CI reach the server, whose runner IPs are not fixed.

**Alternatives** Allow-listing GitHub's published runner IP ranges is
thousands of addresses. A pull-based agent would need its own approval and
lock design.

## R10 — Monitoring and log retention (FR-021, FR-022)

**Decision**
- [Healthchecks.io](https://healthchecks.io) (free tier, EU-operated) receives
  pings from: the backup timer, the restore check timer, and a five-minute
  probe timer on the server that fetches the **public** `https://<domain>/health`,
  checks certificate days remaining (alert below 14) and disk use (alert
  above 80%). If the server dies, the pings stop and Healthchecks alerts.
- Containers use Docker's `journald` log driver. `journald.conf` sets
  `MaxRetentionSec=30day` and `SystemMaxUse=1G`. Caddy access logs use
  `roll_keep_for 720h`.
- Image cleanup keeps the last five release tags (FR-014).

**Rationale** One free EU service covers uptime, jobs and disk. A dead
server is caught because its heartbeats stop.

**Alternatives** UptimeRobot or Better Stack add an independent outside
probe and can be added later. A full observability stack is excessive for
tens of households.

## R11 — Canonical origin behind the proxy (FR-009)

**Decision** When `APP_ORIGIN` is set, `/auth/session`, `/invitations/action`
and cookie `secure` flags use it as the trusted origin and redirect base
instead of `request.nextUrl`. Locally it stays unset and current behavior
remains. Caddy forwards `Host` and sets `X-Forwarded-Proto`.

**Rationale** Behind TLS termination, the container sees plain HTTP. Deriving
the origin from the request could reject valid same-origin posts or build
`http://` sign-in redirects. A single configured origin also guarantees that
production emails never link elsewhere.

## R12 — Google Cloud instead of Hetzner (2027-01-02)

**Decision** The operator chose Google Cloud. This supersedes the Hetzner and
Tailscale parts of R5, R9 and the cost table. Everything else stands: the
image, Caddy, Compose, `deploy.sh`, the probe and the pipeline design.

- **Server**: one Compute Engine **e2-small** (2 shared vCPU, 2 GB) in
  `europe-west3-a`, Ubuntu 24.04 LTS, 20 GB balanced disk, static external IP,
  Shielded VM, deletion protection, network tag `spendguard`. E2 is amd64
  only; GCP's ARM machines (C4A) start larger and cost more. Peak memory is
  two app containers during a switch plus Caddy, about 1–1.3 GB.
- **Identity**: a dedicated service account `spendguard-vm` with only
  `roles/logging.logWriter` and `roles/monitoring.metricWriter`, plus object
  access on the backup bucket alone (Phase 5).
- **Access (replaces Tailscale)**: SSH only through Identity-Aware Proxy TCP
  forwarding. The VPC firewall allows TCP 22 only from `35.235.240.0/20`
  and `ufw` repeats the rule on the VM. The default world-open SSH and RDP
  rules are deleted. OS Login is off and project-wide SSH keys are blocked,
  so only the cloud-init `ops` key and, later, the pipeline's `deploy` key
  work. CI authenticates with Workload Identity Federation, so no
  long-lived Google key is stored in GitHub, then uses an IAP tunnel.
- **Backups (replaces the Storage Box)**: a Cloud Storage bucket in
  `europe-west3` with uniform access, public access prevention and a
  retention policy, written by restic's `gs:` backend with the VM's service
  account. Verify in T031 that restic uses the metadata-server credentials;
  otherwise use a key-less token from `gcloud auth print-access-token`.
- **Address**: no domain yet, so the rehearsal uses `34-141-13-186.sslip.io`,
  which resolves to the static IP. If Let's Encrypt rate-limits the shared
  name, use `34-141-13-186.nip.io`. Switching to a real domain changes only
  `DOMAIN`, `APP_ORIGIN`, `MAIL_FROM` and the two Supabase URLs.
- **Monitoring**: Healthchecks.io stays (free, EU-operated, already wired into
  the probe). Cloud Monitoring uptime checks are an optional second probe.

**Verified 2027-01-02** on the created VM over IAP: cloud-init finished
without errors; `ufw` allows 80, 443 and 22 from the IAP range only; sshd
refuses passwords and root and allows only `ops` and `deploy`; Docker
29.10.2 logs to journald for 30 days; port 22 times out from the internet.

**Alternatives** Cloud Run would remove the VM, Caddy and patching and cost
less at this traffic, but discards the tested Phase 4 design, logs full
request URLs (sign-in codes) unless excluded, may miss the two-second target
on cold starts and needs a custom-domain check in Frankfurt.

## Costs (SC-008)

Google Cloud, from 2027-01-02 ([R12](#r12--google-cloud-instead-of-hetzner-2027-01-02)):

| Item | Monthly estimate |
| --- | ---: |
| e2-small in `europe-west3`, with sustained-use discount | check the pricing calculator; third-party trackers disagree |
| Static external IPv4 in use | about $3–4 |
| 20 GB balanced persistent disk | about $2–3 |
| Cloud Storage for backups (well under 1 GB), operations and egress | under $1 |
| Supabase Free, Healthchecks.io free, Resend free tier, GHCR, IAP | $0 |

SC-008 was raised to €40 to cover the VM. Confirm the VM price on the first
invoice. The domain is excluded. The Hetzner estimate (about €8) is kept in
git history.
