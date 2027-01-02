# Implementation plan — Hosted deployment

**Spec Kit feature** `004-hosted-deployment` · **Branch** `spec-004-Docker-environment` ·
**Date** 2026-12-31 · [Specification](spec.md)

## Summary

Package SpendGuard as one multi-arch container image configured entirely at
start-up, and run it on a single Compute Engine VM in Frankfurt behind Caddy, with a
Supabase Cloud Free project in Frankfurt. Releases are built on merge to
`main` and deployed only by an approved GitHub Actions run. Each run
rehearses migrations on a disposable stack, takes an encrypted backup on the
server, migrates, switches traffic blue/green after a health check and
smoke-tests production. Only email addresses the operator approves in
Supabase can create accounts. Nightly restic backups to a Cloud Storage bucket,
weekly automatic restore checks and Healthchecks.io heartbeats replace the
managed backups and monitoring the free tier lacks.

The app changes are small: server-only Supabase variables, standalone build
output, a health endpoint, a canonical origin, and an approved-address check
for invitations. Household behavior is otherwise unchanged.

## Technical Context

| Area | Decision |
| --- | --- |
| Language and platform | Node 24, strict TypeScript 5.9, Next.js 16 App Router with `output: "standalone"`. Server: Ubuntu 24.04 LTS on a Compute Engine e2-small (amd64) in `europe-west3-a`, static IP, Shielded VM ([R12](research.md#r12--google-cloud-instead-of-hetzner-2027-01-02)). |
| Dependencies | Docker Engine with Compose, Caddy 2 (pinned digest), Supabase CLI (version from `package.json`), restic, Identity-Aware Proxy for SSH, Workload Identity Federation for CI, GitHub Actions and GHCR, Healthchecks.io, Resend for SMTP and invitation mail. No new npm runtime dependencies. |
| Storage | Supabase Cloud Free project in `eu-central-1` (Frankfurt). Two new migrations: `health_check()` and `invitee_is_approved()`. Encrypted restic repository in a Cloud Storage bucket in `europe-west3`. The server holds no household data. |
| Testing | Existing `npm run check` and `test:live`. New: Node tests for configuration validation and the origin rules; a Compose test with Caddy `tls internal` for headers, log filtering and blue/green switch; image scan for secrets; restore check; smoke script. |
| Performance | Households page under 2 s for 95% of EU visits. Deploy under 20 minutes from approval. One small server handles tens of households. |
| Scope | One production environment, one server, one database project. No staging, Kubernetes, IaC for public clouds, open sign-up or billing. |
| Constraints | Data, backups and logs stay in the EU. No secrets in images or in GitHub-hosted runners beyond migration and smoke credentials. Logs exclude query strings, bodies, cookies, emails and amounts. |

See [research](research.md) for each decision and its alternatives.

## Constitution Check

[Constitution v1.0.0](../../.specify/memory/constitution.md).

| Principle | Before research | After design |
| --- | --- | --- |
| I. Household privacy | Pass. RLS and verified sessions are unchanged. Hosting must not add a cache, log or key that crosses households. | Pass. Proxy log filter drops callback codes and client IPs are masked ([R3](research.md#r3--reverse-proxy-tls-and-zero-downtime-switch-fr-007-fr-014-fr-016-fr-022)). Only the publishable key reaches the server's app container ([R1](research.md#r1--runtime-configuration-without-rebuilding-fr-003)). Backups are encrypted and stay in the EU ([R5](research.md#r5--database-tier-pausing-and-backups-fr-018-fr-019-fr-021)). The service-role key exists only as a CI environment secret for the smoke check ([R8](research.md#r8--post-deploy-smoke-us3-scenario-5-sc-003)). |
| II. Reproducible balances | Pass. No ledger change. | Pass. Restore checks compare per-household total digests to the cent. Health and approval functions read no amounts. |
| III. Shared control | Pass. Owner-only invitations remain. | Pass. Unapproved invitations fail with a clear owner message. Failed reads during outages stay visibly unavailable. Production deploys require explicit approval. |
| IV. Accessible by default | Pass. No new screens beyond one invitation message. | Pass. The message uses the existing status region and is announced as text. |
| V. Specify and verify | Pass. Four prioritized stories with acceptance scenarios. | Pass. Every requirement maps to a slice and exit evidence below. Migrations are rehearsed on a disposable stack before every deploy. A backup precedes every production change. |

**Exceptions** None. If research task R5's backup role cannot produce a
complete dump, record an exception here (owner: operator, expiry: 90 days)
before the `postgres` credential is placed on the server.

## Project Structure

### Documentation (this feature)

- Phase 0 — [Research and alternatives](research.md)
- Phase 1 — [Data model](data-model.md), [runtime contract](contracts/runtime.md),
  [operations contract](contracts/operations.md) and [validation guide](quickstart.md)
- Phase 2 — Implementation tasks (`tasks.md`, created by `$speckit-tasks`)
- Operator [runbook](../../docs/runbook.md), created during implementation

### Source Code (repository root)

```text
Dockerfile                         multi-stage build, non-root runtime
.dockerignore
next.config.ts                     output: "standalone"
src/
  app/
    health/route.ts                readiness with database check, no private data
    up/route.ts                    process liveness for the container
    auth/session/route.ts          use APP_ORIGIN when set
    invitations/action/route.ts    approved-address check when SIGNUP_MODE=approved
  lib/
    env.ts                         one place to read and validate settings
    supabase/config.ts             SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY
    supabase/client.ts             removed (unused browser client)
supabase/migrations/
  20261231000100_health_check.sql
  20261231000200_invitee_approval.sql
scripts/
  docker-entrypoint.mjs            validate settings, then start server.js
  smoke.mjs                        post-deploy checks
  dev-local.mjs                    renamed variables
deploy/
  compose.yaml                     caddy, app-blue, app-green
  Caddyfile                        TLS, headers, filtered access log
  cloud-init.yaml                  server provisioning
  bin/deploy.sh                    blue/green switch, lock, rollback, cleanup
  bin/backup.sh                    dump, digest, restic, heartbeat
  bin/restore-check.sh             disposable restore and comparison
  bin/probe.sh                     public health, certificate, disk
  systemd/                         backup, restore-check and probe timers
  examples/compose.self-host.yaml  run a release with your own Supabase project
.github/workflows/
  ci.yml                           checks, live suites, image build and scan
  release.yml                      multi-arch image to GHCR
  deploy.yml                       approved production deployment
docs/
  architecture.md                  hosting and operations sections
  runbook.md                       provisioning, approvals, recovery, rotation
  self-hosting.md                  run a release elsewhere (FR-023, FR-024)
tests/
  env.test.mjs                     setting validation and origin rules
  deploy/                          Compose test for proxy, logs and switch
```

**Structure Decision** Application changes stay in the existing Next.js
layout. Everything that runs on the server lives under `deploy/`, so the
image never contains operations scripts or server configuration.

## Delivery sequence and traceability

| Slice | Requirements | Design and exit evidence |
| --- | --- | --- |
| US2 · P1 · Image | FR-001–FR-005 | Rename variables, add standalone output, entrypoint validation, `/up` and `/health`. Image runs read-only as non-root against a local stack. Scan finds no secrets. Run [A](quickstart.md#a-release-image). |
| US1 · P1 · Server and proxy | FR-006–FR-009, FR-021, FR-022 | `cloud-init`, Compose, Caddyfile, canonical origin, probe timer. Compose test proves HTTPS redirect, headers, no-store on private pages and filtered logs. Run [B](quickstart.md#b-proxy-and-logs) locally, then [C](quickstart.md#c-first-production-instance) on the real server. |
| US1 · P1 · Approved addresses | FR-010 | Production sign-up disabled, invitation check, neutral sign-in response test. Run [D](quickstart.md#d-approved-addresses). |
| US3 · P2 · Pipeline | FR-011–FR-017 | `ci.yml`, `release.yml`, `deploy.yml`, `deploy.sh`, N-1 check, smoke. Run [E](quickstart.md#e-deploy-and-rollback). |
| US4 · P3 · Backups and recovery | FR-018–FR-020 | `backup.sh`, `restore-check.sh`, timers, runbook. Verify backup role first. Run [F](quickstart.md#f-backup-and-recovery). |
| Docs | FR-023, FR-024 | `self-hosting.md` with every setting and a compose example. Another person starts a release from it on a clean machine. |

Order: build the image slice first, because every other slice deploys it.
Build backups before the first real household signs in, so production never
runs without a verified backup.

## Rollout and recovery

1. Build and test everything against the local stack and a Compose test.
   Rehearse the runbook end to end on a throwaway VM with a
   temporary Supabase project, then delete both.
2. Create the production Supabase project in Frankfurt, apply migrations,
   disable sign-up, configure Resend SMTP and the redirect allow-list.
3. Provision the production server, place secrets, verify the backup role,
   run the first backup and restore check, then deploy the first release.
4. Approve the operator's own address first and run the smoke check. Then
   approve family addresses.
5. On a bad release, roll back the app with `deploy.yml` and the previous tag.
   On bad data, prefer a forward-fix migration. Restore a backup into a
   temporary project only when a fix cannot recover the data, and announce
   the window of changes that will be lost.

## Complexity Tracking

No constitution violations.
