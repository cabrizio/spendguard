# Feature Specification — Hosted deployment

**Feature** `004-hosted-deployment` · **Branch** `spec-004-Docker-environment` ·
**Created** 2026-12-31 · **Status** Draft

**Input** Package SpendGuard as a versioned container image that anyone can
run, and operate one hosted instance on a Hetzner server in the EU backed by
a Supabase Cloud project in an EU region.

Today SpendGuard runs only on a developer's machine. Approved families should
be able to sign in at a public HTTPS address and know their financial data
stays in the EU. The operator needs repeatable releases, safe database changes
and a documented way back after a failure. The same release must stay usable
by anyone who prefers to run SpendGuard elsewhere.

## Clarifications

### Session 2026-12-31

- Q: Which hosting strategy? → A: One reusable container image plus a single
  hosted instance on a Hetzner VM with Supabase Cloud in an EU region.
  Kubernetes packaging and per-cloud infrastructure templates are excluded.
- Q: Is the hosted instance a multi-tenant SaaS? → A: Tenancy already exists
  through households and database row-level security, so one instance serves
  every household. Billing, plans and commercial terms are a later feature.
- Q: Which people can create a SpendGuard account on the hosted website?
  → A: Only email addresses the operator has approved and validated.
- Q: Which database plan? → A: The free tier, with SpendGuard's own encrypted
  nightly backups stored outside the database provider.
- Q: Is a staging environment needed? → A: Not yet. Releases are verified
  locally, and backups plus image rollback provide the way back.

### Session 2027-01-02

- Q: Which provider hosts the server? → A: Google Cloud instead of Hetzner:
  one Compute Engine e2-small VM in `europe-west3` (Frankfurt), the same
  city as the Supabase project. SSH goes through Identity-Aware Proxy instead
  of Tailscale, and backups go to a Cloud Storage bucket in the same region.
  Cloud Run was considered and set aside to keep the tested VM design.
- Q: Which address does the first instance use? → A: No domain yet. The
  rehearsal runs at `34-141-13-186.sslip.io`, which resolves to the VM's
  static IP. Emails to people other than the operator need a domain
  verified with the email provider, so family addresses wait for it.

## User Scenarios & Testing

### User Story 1 — Use SpendGuard at a public address (P1)

The operator approves Sam's email address. Sam opens the SpendGuard address
on a phone, requests a sign-in link and receives it within a minute. Sam
creates a household, records a purchase and invites Alex, whose address the
operator has also approved. Alex accepts from the emailed link. Every page
loads over HTTPS and the household's data is stored and processed only in
the EU.

**Why this priority** This is the first time real families can use
SpendGuard without running it themselves.

**Independent test** On a freshly provisioned server, follow the runbook from
an empty account to a live address. Approve two synthetic mailboxes, then
complete sign-in, household creation, a purchase, an invitation and
acceptance. Repeat sign-in with an unapproved address.

**Acceptance scenarios**

1. **Given** a provisioned server and database project, **when** the operator
   follows the runbook, **then** the public address serves SpendGuard over
   HTTPS with a valid certificate and redirects plain HTTP to HTTPS.
2. **Given** an approved address, **when** its owner requests a sign-in link,
   **then** the email arrives from the SpendGuard domain and returns them
   to the public address, never to a local address.
3. **Given** an address the operator has not approved, **when** someone
   requests a sign-in link for it, **then** no account is created, no email
   is sent and the page shows the same neutral confirmation as for an
   approved address.
4. **Given** a household owner, **when** they invite an unapproved address,
   **then** no invitation is sent and the owner is told the person must be
   approved by the operator first.
5. **Given** two households on the hosted instance, **when** a member of one
   requests the other's records by reference, **then** the request is denied
   exactly as in local verification.
6. **Given** the database is unreachable, **when** a member opens a private
   page, **then** the page says the data is unavailable and never shows
   sample records in its place.

### User Story 2 — Run any release from one image (P1)

The operator, or anyone running their own copy, pulls a numbered SpendGuard
release and starts it on a machine with a container runtime by supplying the
public address, the database project details and the email settings.
The same image runs against the local database stack and in production.

**Why this priority** Every other story depends on a repeatable artifact.
It also lets other people host SpendGuard without rebuilding it.

**Independent test** On a clean machine with only a container runtime,
start a published release against a local database stack using the
documented settings, then sign in and record a purchase.

**Acceptance scenarios**

1. **Given** a change merged to the main branch with passing checks, **when**
   the release pipeline finishes, **then** a numbered image is published for
   both common server processor types, along with the source revision it
   was built from.
2. **Given** one published image, **when** it starts with local settings
   and again with production settings, **then** each instance talks only to
   its own database without rebuilding.
3. **Given** a required setting is missing or malformed, **when** the image
   starts, **then** it stops with a message naming the setting and never
   falls back to sample data or another environment.
4. **Given** a published image, **when** its contents are inspected, **then**
   it contains no secrets, keys or private configuration values.

### User Story 3 — Ship an update without breaking households (P2)

The operator releases a new version that includes a database migration.
The migration is rehearsed on a disposable database, a backup is taken,
the migration is applied and the new version replaces the old one only after
it reports healthy. Members notice at most a brief pause.

**Why this priority** The constitution requires a rehearsal, a backup and a
recovery approach before every production database change.

**Independent test** Deploy a release with a harmless migration to
production. Then deploy a deliberately unhealthy version and confirm the
previous version keeps serving.

**Acceptance scenarios**

1. **Given** a release with a new migration, **when** the operator starts
   a production deployment, **then** the migration runs first against a
   disposable copy of the schema, then a backup completes, then the
   production migration runs, in that order. Any failure stops the deployment.
2. **Given** a new version that fails its health check, **when** it is
   deployed, **then** the previous version keeps serving and the operator
   sees which check failed.
3. **Given** a member saving a purchase during a deployment, **when** the
   versions switch, **then** the save either completes or fails visibly so
   the existing retry behavior applies. No confirmed balance changes.
4. **Given** a release, **when** a production deployment starts, **then** it
   runs only after operator approval of a release whose automated checks,
   including the live journeys against a local stack, have passed.
5. **Given** a successful deployment, **when** it finishes, **then** a short
   journey with a dedicated synthetic household passes against production.

### User Story 4 — Recover from a lost server or a bad migration (P3)

The server is deleted by mistake. The operator provisions a new one and
restores service from the runbook. Separately, a reviewed migration
corrupts data and the operator restores the last backup into a temporary
database project to repair it.

**Why this priority** Rare but serious. The server holds no household data,
so recovery is mostly reprovisioning. The free database tier has no managed
backups, so SpendGuard's own backups are the only source for data recovery.

**Independent test** Provision a throwaway server, destroy it and rebuild it
from the runbook. Restore the latest backup into a temporary EU database
project and compare household, expense and cash entry counts with the source.
Delete the temporary project afterwards.

**Acceptance scenarios**

1. **Given** a lost server, **when** the operator follows the runbook on a new
   one, **then** service returns at the same address with no data loss.
2. **Given** the latest backup, **when** it is restored into a temporary
   database project, **then** row counts and a sample of household totals
   match the source at the time of the backup.
3. **Given** a data problem after a migration, **when** the operator chooses
   between a forward repair and a full restore, **then** the runbook shows how
   many hours of changes a restore would discard. Members are told which
   changes to re-enter before production is restored.

### Edge Cases

- A new version must still work with the schema before its migration,
  and the old version with the schema after, so a stopped deployment or app
  rollback never leaves the running version incompatible with the database.
  Destructive schema changes ship in a later release than the code that stops
  using the affected data.
- Restoring a backup discards every change made after it. Prefer a forward
  repair. Use a full restore only when a repair cannot recover the data.
- The free database project pauses after a period without activity. The
  health check reaches the database so a quiet week cannot pause production.
  If the project is paused anyway, the operator is alerted.
- Certificate renewal fails or the domain stops resolving. The operator is
  alerted at least 14 days before the certificate expires.
- The email provider rejects or rate-limits messages. Sign-in and invitation
  forms say the email could not be sent and do not claim success.
- The operator removes an approved address. New sign-in links stop working
  for it. Existing data and household memberships are unchanged until
  the operator or a household owner removes them.
- The server disk fills with logs or old images. Retention limits keep usage
  bounded and the operator is alerted before the disk is full.
- A sign-in or invitation link created by a local stack is opened against
  production, or the reverse. The link fails safely without signing in.
- Two deployments start at once. The second waits or is refused.
- The database provider is in maintenance. Private pages report unavailability
  and the health check distinguishes the app from its database.

## Requirements

### Functional Requirements

**Release image**

- **FR-001 (US2)** Each merge to the main branch with passing checks produces
  one immutable image tagged with a release number and its source revision.
  Images for 64-bit x86 and ARM servers share the same tag.
- **FR-002 (US2)** The image runs as an unprivileged user, needs no writable
  storage beyond temporary files and reports readiness through a health
  endpoint that never exposes private data.
- **FR-003 (US2)** All environment-specific settings, including those the
  browser uses, are supplied when the container starts. Rebuilding the image
  to change environments is not allowed.
- **FR-004 (US2)** Startup validates every required setting and stops with
  a message naming any missing or invalid one without printing its value.
- **FR-005 (US2)** The image and its build history contain no secrets.
  Only the publishable database key reaches the browser. Elevated database
  credentials are never given to the running application.

**Hosted instance**

- **FR-006 (US1)** Production runs on one Google Compute Engine VM in
  `europe-west3` (Frankfurt) with a database project in an EU region. Household data, backups and logs
  stay in the EU.
- **FR-007 (US1)** The public address serves only HTTPS with automatically
  renewed certificates, redirects HTTP to HTTPS and sends standard security
  headers. Private responses are never cached by any proxy.
- **FR-008 (US1)** The server accepts only web traffic from the internet.
  Administrative access uses keys, is restricted and is never open to
  password login. Security updates install automatically.
- **FR-009 (US1)** Sign-in and invitation emails come from the SpendGuard
  domain through a dedicated email provider with authenticated sending.
  Production sign-in links and redirect allow-lists name only the public
  address.
- **FR-010 (US1)** A SpendGuard user account can be created on the hosted
  instance only for an email address the operator has approved. The operator
  adds and removes approved addresses without a new release. Requests for
  unapproved addresses create nothing, send nothing and show the same
  neutral confirmation, so they never reveal which addresses are approved.
  Household invitations require an approved address. Server administration
  access is covered by FR-008.
- **FR-011 (US1)** Production is the only hosted environment. Releases are
  verified against the local database stack before deployment. A staging
  environment is excluded until uptime commitments require one.

**Releases and database changes**

- **FR-012 (US3)** Deployments run from the release pipeline, never by hand
  on the server. Production requires explicit operator approval of a release
  whose automated checks have passed.
- **FR-013 (US3)** Before applying migrations, the pipeline applies them to
  a disposable database, then takes and verifies a production backup.
  Any failed step stops the deployment before production changes.
- **FR-014 (US3)** The new version receives traffic only after passing its
  health check. Otherwise the previous version keeps serving. The operator
  can return to any of the last five releases with one approved action.
- **FR-015 (US3)** Migrations follow expand-then-contract so each release
  works with the schema immediately before and after it.
- **FR-016 (US3)** Only one deployment runs at a time.
- **FR-017 (US3)** Database migration credentials live only in the release
  pipeline's secret store, never on the server.

**Backups and recovery**

- **FR-018 (US4)** Production data is backed up at least daily and before
  every migration, encrypted and kept for at least 14 days in an EU location
  independent of the database provider. Backups never contain authentication
  secrets in plain text.
- **FR-019 (US4)** At least weekly, the latest backup is restored
  automatically into a disposable database and checked. A failed backup or
  restore check alerts the operator.
- **FR-020 (US4)** A runbook covers provisioning a server from nothing,
  restoring a backup into a temporary database project, approving and
  removing email addresses, rotating each secret and returning to a previous
  release. Each procedure is rehearsed before the first production release.

**Monitoring and privacy**

- **FR-021 (US1)** An external check alerts the operator when the public
  address or its health check fails for more than five minutes, and when the
  certificate or disk approaches its limit. The health check reaches the
  database so production is never idle long enough to pause.
- **FR-022 (US1)** Application and proxy logs record only error class,
  request ID, route, status and latency. They exclude query strings on
  sign-in callbacks and invitation links, request bodies, cookies, email
  addresses, amounts, payees and raw database errors. Logs rotate and are
  kept at most 30 days.

**Documentation**

- **FR-023 (US2)** The README explains how to run a published release with
  one's own database project, every setting and an example compose file.
- **FR-024 (US2)** Short notes describe running the same image on at least
  one other platform. They are guidance, not maintained infrastructure.

### Key Entities

- **Release** — a numbered, immutable image with its source revision,
  build date and changelog.
- **Environment** — local or production, each with its own address,
  database, email sender and secrets.
- **Approved address** — an email address the operator allows to create a
  SpendGuard account, with when and by whom it was approved.
- **Deployment** — one attempt to move production to a release, with
  its approval, migration rehearsal, backup, health result and outcome.
- **Backup** — an encrypted point-in-time copy of production data with its
  creation time, location, retention date and last restore check.
- **Runbook** — the reviewed procedures for provisioning, recovery,
  rollback, approvals and secret rotation.

## Success Criteria

### Measurable Outcomes

- **SC-001** Following only the runbook, the operator brings an empty server
  to a working public instance in under 60 minutes, and rebuilds a lost server
  with no data loss in under 30 minutes.
- **SC-002** A release with a migration reaches production in under 20
  minutes from approval. A deliberately unhealthy release leaves the previous
  version serving with no failed requests other than in-flight ones.
- **SC-003** All existing authorization and live journey checks pass against
  the release image on a local stack, including denial for strangers and
  former members. No unapproved address can create an account in production.
- **SC-004** On a typical home connection in the EU, the households page loads
  in under two seconds for 95% of visits. Sign-in emails arrive within one
  minute for 95% of requests.
- **SC-005** The hosted instance is reachable for at least 99% of each
  month, excluding announced maintenance.
- **SC-006** A restore check reproduces every household's account total
  to the cent from the latest backup. At most 24 hours of changes are at
  risk between scheduled backups.
- **SC-007** A scan of the published image, logs from a full journey and
  the browser's downloaded files reveals no secret, elevated key, sign-in
  code or invitation token.
- **SC-008** Hosting, backup storage and monitoring cost under €40 per month
  in total, excluding the domain, using the free database tier. (Revised
  from €15 with the move from Hetzner to Google Cloud on 2027-01-02.)

## Assumptions

This feature extends the [household cash flow](../002-household-cash-flow/spec.md)
release and changes no household behavior other than the approved-address
check. It follows the [architecture](../../docs/architecture.md): one
application deployment and one database project per environment.

- The operator provides the Google Cloud project, a domain and an
  email-sending account.
  The server keeps no household data, so the provider's own server backups
  are unnecessary.
- The expected scale is tens of households, so one server is enough.
  Horizontal scaling and multiple regions are excluded.
- The free database tier's limits on storage, pausing and the number of
  projects are checked during planning. Moving to a paid tier changes no
  requirement here.
- Production data never leaves the EU and is never restored onto a developer
  machine. Local testing uses synthetic data only.
- The demo dashboard remains public and keeps its sample-session labels.
- Staging, Kubernetes packaging, infrastructure templates for AWS, Azure or
  GCP, self-hosting the database platform, self-service sign-up, billing,
  plans, terms of service and a public privacy policy are outside this
  feature. Open sign-up belongs to a later SaaS feature.
