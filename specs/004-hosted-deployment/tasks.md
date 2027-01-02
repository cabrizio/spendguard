---
description: "Implementation tasks for SpendGuard hosted deployment"
---

# Tasks — 004 Hosted deployment

[Specification](spec.md) · [Plan](plan.md) · [Research](research.md) · [Data model](data-model.md) · [Runtime contract](contracts/runtime.md) · [Operations contract](contracts/operations.md) · [Quickstart](quickstart.md)

Task IDs are scoped to feature 004. Paths start at the repository root.
`[P]` marks work in different files with no dependency on unfinished tasks in
the same phase. Start each slice by showing its failing expectations, as the
[plan](plan.md#delivery-sequence-and-traceability) requires. Use synthetic
data only. Apply migrations in filename order on a disposable local stack and
never edit an applied migration. Production data never leaves the EU and is
never copied to a developer machine.

**Phase order** Phases follow dependencies rather than strict priority. The
image (US2) comes first because every other story deploys it. Backups (US4)
come before the deploy pipeline (US3), because each deployment takes a
backup, and before any real household signs in.

## Phase 1 — Setup

**Goal** Prepare the repository for container builds and server files.

- [X] T001 [P] Add `.dockerignore` excluding `.git`, `node_modules`, `.next`, `.env*` except `.env.example`, `tests/`, `specs/`, `supabase/.temp`, `deploy/`, `.specify/` and `.agents/`.
- [X] T002 [P] Create `deploy/` with `README.md` describing each file's role from the [operations contract](contracts/operations.md#server-layout). Exclude it from the image and from ESLint where needed in `eslint.config.mjs`.
- [X] T003 [P] Add a `.github/workflows/` directory with a shared composite action in `.github/actions/setup/action.yml` that installs Node 24 from `.nvmrc`, restores the npm cache and runs `npm ci`.

**Checkpoint** `npm run check` still passes with no behavior change.

## Phase 2 — Shared prerequisites

**Goal** Read every setting at run time, validate it in one place and expose health without private data. Every later phase depends on this.

- [X] T004 Write failing cases in `tests/env.test.mjs` for each setting in the [runtime contract](contracts/runtime.md#settings): missing, malformed, local exemptions for `APP_ORIGIN`, `INVITATION_FROM` and `RESEND_API_KEY`, `SIGNUP_MODE` values, and messages that name the setting without its value.
- [X] T005 Implement `src/lib/env.ts` exporting a validated, typed settings reader and an `appOrigin()` helper so `tests/env.test.mjs` passes. Do not import Next or Zod, so `scripts/docker-entrypoint.mjs` can reuse the same rules.
- [X] T006 Rename `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `src/lib/supabase/config.ts`, `src/app/invitations/action/delivery.ts`, `scripts/dev-local.mjs`, `scripts/check-supabase.mjs`, `.env.example`, `README.md` and any test helper under `tests/`. Read values through `src/lib/env.ts`. Pass the sign-in flag to the client demo from a per-request server `src/app/page.tsx` (`src/app/demo-dashboard.tsx`). Delete the unused `src/lib/supabase/client.ts` ([R1](research.md#r1--runtime-configuration-without-rebuilding-fr-003)). After 003 the mailer lives in `src/lib/mail.ts`; it now uses the same readers, and `APP_ORIGIN` wins over the local default.
- [X] T007 Add a check to `npm run lint` in `package.json` (for example `scripts/check-public-env.mjs`) that fails when `src/` references `NEXT_PUBLIC_`.
- [X] T008 [P] Add failing PGlite tests in `tests/health.test.mjs` for `health_check()`: `anon` and `authenticated` may execute it, `public` may not, and it reads no tables. Then create `supabase/migrations/20261231000100_health_check.sql` per [data-model.md](data-model.md#publichealth_check-returns-boolean) and regenerate `src/lib/supabase/database.types.ts`.
- [X] T009 Implement `src/app/up/route.ts` and `src/app/health/route.ts` per the [runtime contract](contracts/runtime.md#endpoints). `/health` calls `health_check()` with a 2 s timeout, reports `APP_RELEASE` (default `dev`) and returns only the documented fields with `Cache-Control: no-store`. Keep both paths out of the `src/proxy.ts` matcher.
- [X] T010 Use `appOrigin()` through `src/lib/origin.ts` in `src/app/auth/session/route.ts`, `src/app/invitations/action/route.ts`, `src/app/expenses/write/route.ts`, `src/lib/security/guard.ts` and `src/lib/supabase/server.ts` for the origin check, `emailRedirectTo` and the cookie `secure` flag ([R11](research.md#r11--canonical-origin-behind-the-proxy-fr-009)). Add cases to `tests/env.test.mjs` for HTTPS `APP_ORIGIN` behind an HTTP request URL, and confirm the local flow is unchanged with `npm run test:auth`.

**Checkpoint** `npm run check` and `npm run test:live` pass with the renamed settings. `/health` returns 503 when the local stack stops.

## Phase 3 — User Story 2 · Run any release from one image (P1)

**Goal** Publish one numbered multi-arch image that starts anywhere from settings alone.

**Independent test** [Quickstart A](quickstart.md#a-release-image): run a built image read-only against the local stack and pass `test:live`.

- [X] T011 [US2] Set `output: "standalone"` in `next.config.ts`. Confirm `npm run build` still copies the PDF.js worker into `public/pdfjs/` and that `.next/standalone/server.js` serves it.
- [X] T012 [US2] Implement `scripts/docker-entrypoint.mjs`: validate settings with the rules from `src/lib/env.ts` (shared module or a built copy), exit 64 with one line per problem, then start `server.js` with `HOSTNAME=0.0.0.0`. Add its cases to `tests/env.test.mjs`.
- [X] T013 [US2] Write `Dockerfile` per [R2](research.md#r2--image-build-fr-001-fr-002-fr-005): pinned `node:24-bookworm-slim` digest, build stage with `npm ci` and `npm run build`, runtime stage with standalone output, `.next/static`, `public/` and the entrypoint, user `node`, `EXPOSE 3000`, a `HEALTHCHECK` on `/up`, `APP_RELEASE` and OCI labels from build args per [data-model.md](data-model.md#operational-records) `Release.version` and `Release.commit SHA`.
- [X] T014 [US2] Add `scripts/scan-image.sh` that exports an image's filesystem and history and fails on `sb_secret_`, `sb_publishable_`, `re_`, `-----BEGIN`, `.env` files or a `NEXT_PUBLIC_` value (SC-007). Add `npm run image:scan`.
- [X] T015 [US2] Add `npm run test:image` (`scripts/test-image.mjs`) that builds the image, runs it with `--read-only --tmpfs /tmp --user 1000` against the local stack, waits for `/health`, runs `test:live` with `BASE_URL` pointing to the container, then repeats with a missing and a malformed setting and expects exit 64. The suites keep using `127.0.0.1:3000`: Linux runs the container on the host network; on macOS, where Docker Desktop's host network can't publish ports back, the test publishes 3000 and a relay in the container's network forwards `127.0.0.1:54321` and `:54324` to the host. Share the local-stack setup with `scripts/dev-local.mjs` through `scripts/local-stack.mjs`, and run `test:privacy` on the container's logs afterwards.
- [ ] T016 [P] [US2] Create `.github/workflows/ci.yml`: on pull requests, run `npm run check`, start the local Supabase stack, run `npm run test:live`, build the image for `linux/amd64` and run `npm run image:scan`.
- [ ] T017 [P] [US2] Create `.github/workflows/release.yml`: on push to `main`, tag `v<major>.<minor>.<run number>` from `package.json` (bump major or minor by hand), build natively on `ubuntu-24.04` and `ubuntu-24.04-arm`, push both to `ghcr.io/cabrizio/spendguard` and merge one manifest tagged `v<semver>` and `sha-<commit>`. Never publish `latest`. Create a GitHub release with the changelog. Cite [data-model.md](data-model.md#operational-records) `Release.version`.
- [X] T018 [P] [US2] Write `docs/self-hosting.md` with every setting from the [runtime contract](contracts/runtime.md#settings), the Supabase project steps (migrations, SMTP, redirect URLs), and `deploy/examples/compose.self-host.yaml`. Add short notes for one other platform (FR-023, FR-024). Link it from `README.md`.

**Status 2026-12-31** T016 and T017 are written and pass `actionlint`, but have not run on GitHub yet. Tick them after the first pull request run and the first merge to `main`.

**Checkpoint** `npm run test:image` passes locally. A merge to `main` publishes a tag for both platforms. Another person starts it from `docs/self-hosting.md` alone.

## Phase 4 — User Story 1 · Use SpendGuard at a public address (P1)

**Goal** Serve the image over HTTPS from the Compute Engine VM to approved addresses only, with monitored health and filtered logs.

**Independent test** [Quickstart B](quickstart.md#b-proxy-and-logs) locally, then [C](quickstart.md#c-first-production-instance) and [D](quickstart.md#d-approved-addresses) on a throwaway server and temporary Supabase project.

### Approved addresses

- [X] T019 [P] [US1] Add failing PGlite tests in `tests/invitations.test.mjs` for `invitee_is_approved`: stranger, former member and non-owner member get `42501`; owner gets `true` for an existing user and `false` for unknown or banned addresses. Then create `supabase/migrations/20261231000200_invitee_approval.sql` per [data-model.md](data-model.md#publicinvitee_is_approvedtarget-uuid-recipient-text-returns-boolean), citing `Approved address.banned until`, and regenerate `src/lib/supabase/database.types.ts`.
- [X] T020 [US1] With `SIGNUP_MODE=approved`, call `invitee_is_approved` in `src/app/invitations/action/route.ts` before issuing and return 422 without sending. Show the contract message in `src/app/invitations/controls.tsx` through the existing status region. Cover it in `tests/auth/approved_addresses.py` (`npm run test:approved`), which `npm run test:image` runs against a second container with `SIGNUP_MODE=approved`.
- [X] T021 [US1] Extract the provider-response mapping into `src/lib/auth/sign-in-outcome.ts` and test in `tests/sign-in-outcome.test.mjs` that a 422 `signup_disabled` response returns the same 204 as success. The real hosted response is checked in the rehearsal ([Quickstart D](quickstart.md#d-approved-addresses)) and by the smoke check (R8).

### Server and proxy

- [X] T022 [P] [US1] Write `deploy/Caddyfile`: site block for `{$DOMAIN}`, HTTP to HTTPS redirect, HSTS, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, a `Permissions-Policy`, `reverse_proxy` to an imported upstream file, and an access log using the `filter` encoder that deletes the query string, `Cookie`, `Set-Cookie` and `Authorization` and masks client IPs, with `roll_keep_for 720h` ([R3](research.md#r3--reverse-proxy-tls-and-zero-downtime-switch-fr-007-fr-014-fr-016-fr-022)). Never cache responses.
- [X] T023 [P] [US1] Write `deploy/compose.yaml` with `caddy` (pinned digest, ports 80 and 443, data volume) and `app-blue` and `app-green` (image from `${TAG}`, `env_file: app.env`, read-only, tmpfs `/tmp`, non-root, `journald` logging, no published ports; outbound access to Supabase and Resend only). Cite [data-model.md](data-model.md#operational-records) `Environment settings.where it lives` for `app.env`.
- [X] T024 [P] [US1] Write `deploy/cloud-init.yaml` per [R9](research.md#r9--server-access-and-hardening-fr-008): an `ops` user for the operator and a limited `deploy` user for the pipeline, Docker Engine and Compose plugin, `unattended-upgrades` with 04:00 reboot, SSH only from the IAP range (35.235.240.0/20) with password and root login off ([R12](research.md#r12--google-cloud-instead-of-hetzner-2027-01-02); first written for Tailscale), `journald.conf` with `MaxRetentionSec=30day` and `SystemMaxUse=1G`, and `/opt/spendguard` laid out per the [operations contract](contracts/operations.md#server-layout).
- [X] T025 [US1] Implement `deploy/bin/deploy.sh` per the [operations contract](contracts/operations.md#deploysh-tag): lock, tag validation, pull, start idle color, wait for `/health`, switch the Caddy upstream, reload, verify the release through the proxy, drain and stop, record state, prune images. Cite [data-model.md](data-model.md#operational-records) `Deployment state.active`, `Deployment state.current` and `Deployment state.previous` (last five). Include `--rollback`.
- [X] T026 [US1] Add `tests/deploy/compose.test.mjs` (`npm run test:deploy`) that runs `deploy/compose.yaml` locally with `tls internal` and Mailpit. Cover [Quickstart B](quickstart.md#b-proxy-and-logs): redirect and headers, `no-store` on private pages, a full sign-in with logs searched for the callback code, the email and an amount, a blue/green switch under a 100 ms request loop, an unhealthy image that keeps the old color, and a concurrent deploy that exits 75.
- [X] T027 [P] [US1] Implement `deploy/bin/probe.sh` and `deploy/systemd/spendguard-probe.{service,timer}` per the [operations contract](contracts/operations.md#probesh), pinging Healthchecks.io with a short failure reason.
- [X] T028 [US1] Write the *Provision a server*, *Create the Supabase project* (Frankfurt, migrations, sign-up off, Resend SMTP, redirect allow-list for `APP_ORIGIN` only), *Approve and ban addresses* and *Rotate secrets* sections of `docs/runbook.md`. List every secret with where it lives and how to rotate it, including the 003 Vault secrets (`mail_provider`, `mail_endpoint`, `mail_from`, `security_alert_to`, `step_up_key`) and that `STEP_UP_SECRET` must equal `step_up_key`.
- [ ] T029 [US1] Rehearse the runbook on the Compute Engine VM `spendguard` at `34-141-13-186.sslip.io` and the rehearsal Supabase project. Run [Quickstart C](quickstart.md#c-first-production-instance) and [D](quickstart.md#d-approved-addresses) and record timings for SC-001. Delete both and fix every runbook gap found.

**Checkpoint** `npm run test:deploy` passes. The rehearsal meets SC-001. Do not approve any real household address until Phase 5 is complete.

## Phase 5 — User Story 4 · Recover from a lost server or a bad migration (P3)

**Goal** Verified, encrypted EU backups and a rehearsed restore, in place before real data exists.

**Independent test** [Quickstart F](quickstart.md#f-backup-and-recovery).

- [ ] T030 [US4] On the rehearsal project, create the `spendguard_backup` role with `pg_read_all_data` and confirm `supabase db dump` produces complete roles, schema and data, including `auth` ([R5](research.md#r5--database-tier-pausing-and-backups-fr-018-fr-019-fr-021)). If it cannot, stop and add the exception to [plan.md](plan.md#constitution-check) before continuing.
- [ ] T031 [US4] Implement `deploy/bin/backup.sh` per the [operations contract](contracts/operations.md#backupsh---tag-dailypre-migration). Write the manifest per [data-model.md](data-model.md#operational-records) `Backup manifest.Postgres version`, `Backup manifest.per-table row counts` and `Backup manifest.household digests`. Apply retention per `Backup snapshot.keep 14 daily and 4 weekly` and print `snapshot=<id>` last.
- [ ] T032 [US4] Implement `deploy/bin/restore-check.sh` per the [operations contract](contracts/operations.md#restore-checksh-snapshot). Keep the container on an internal network with no egress and unschedule `pg_cron` jobs before restoring data, so the 003 security outbox can't send email from a restored copy. Vault secrets won't decrypt outside the source project; the check must not depend on them. Always remove the container and volume, and report per [data-model.md](data-model.md#operational-records) `Restore check result`.
- [ ] T033 [P] [US4] Add `deploy/systemd/spendguard-backup.{service,timer}` (daily 02:30 Europe/Berlin) and `spendguard-restore-check.{service,timer}` (weekly) with Healthchecks.io pings, and install them from `deploy/cloud-init.yaml`.
- [ ] T034 [P] [US4] Add a shell test harness in `tests/deploy/backup.test.mjs` that runs `backup.sh` and `restore-check.sh` against the local stack with a local restic repository, then corrupts one restored row and expects a failure.
- [ ] T035 [US4] Write the *Back up and verify*, *Restore to a temporary project*, *Rebuild a lost server* and *Forward repair or restore* sections of `docs/runbook.md`, including how to tell members which hours of changes a restore discards (US4 scenario 3).
- [ ] T036 [US4] Rehearse [Quickstart F](quickstart.md#f-backup-and-recovery) and the lost-server rebuild on the throwaway server and temporary project. Record SC-001 and SC-006 results.

**Checkpoint** A verified backup and a matching restore check exist before the first real household signs in.

## Phase 6 — User Story 3 · Ship an update without breaking households (P2)

**Goal** Approved, locked, rehearsed deployments with backup, migration, health-gated switch, smoke test and rollback.

**Independent test** [Quickstart E](quickstart.md#e-deploy-and-rollback).

- [ ] T037 [P] [US3] Implement `scripts/smoke.mjs` per [R8](research.md#r8--post-deploy-smoke-us3-scenario-5-sc-003): health and release, `/auth` render, `disable_signup: true`, then sign in the synthetic smoke account with an admin-generated link, record and delete a $0.01 purchase in its household and confirm the total is restored. Refuse to run against any host other than `DOMAIN`. Print no tokens or amounts.
- [ ] T038 [P] [US3] Add an N-1 compatibility step in `scripts/n-minus-one.mjs`: start the currently deployed tag against the local stack after the new migrations, run the smoke journey against it, fail on any error ([R7](research.md#r7--expand-then-contract-check-fr-015)).
- [ ] T039 [US3] Create `.github/workflows/deploy.yml` per [R6](research.md#r6--release-pipeline-approval-and-migrations-fr-012-fr-013-fr-015-fr-017) and the [pipeline interface](contracts/operations.md#pipeline-interface): manual with `tag`, `production` environment with required reviewer, `concurrency: production`, Workload Identity Federation and an IAP tunnel to the VM, rehearsal with `test:live` and N-1, `supabase db push --dry-run`, `backup.sh --tag pre-migration` over SSH capturing the snapshot ID, `supabase db push`, `deploy.sh <tag>`, smoke and automatic `deploy.sh --rollback` on smoke failure. Record each step's outcome per [data-model.md](data-model.md#operational-records) `Deployment record`.
- [ ] T040 [US3] Document the expand-then-contract rule and the deployment states from [data-model.md](data-model.md#state-transitions) in `docs/architecture.md`, and add *Deploy a release* and *Roll back* to `docs/runbook.md`.
- [ ] T041 [US3] Deploy the first release to production per the [plan rollout](plan.md#rollout-and-recovery), approve only the operator's address and the smoke account, then run [Quickstart E](quickstart.md#e-deploy-and-rollback) with a harmless migration, an unhealthy tag, a concurrent run, a rollback and a breaking migration that the N-1 check must stop. Record SC-002 timings.

**Checkpoint** A production deploy completes in under 20 minutes from approval, and every failure mode in Quickstart E leaves the previous release serving.

## Phase 7 — Polish and release

- [ ] T042 [P] Update `docs/architecture.md` *Operations* with the hosting diagram (browser → Caddy → app → Supabase; backups → Cloud Storage; probes → Healthchecks.io) and replace the "no Docker needed" note in `README.md` with a link to `docs/self-hosting.md`.
- [ ] T043 [P] Search logs from a full production journey for query strings, cookies, emails, amounts, payees and raw database errors (FR-022, SC-007). Fix any finding at its source.
- [ ] T044 Measure SC-004 (households page load and sign-in email delivery from an EU connection) and SC-005 tracking in Healthchecks.io over the first month. Confirm monthly costs against SC-008.
- [ ] T045 Write `specs/004-hosted-deployment/release.md` with results for Quickstart A–F, timings, skipped checks and open risks, in the structure of [002](../002-household-cash-flow/release.md). Then approve family addresses.

## Dependencies

```text
Phase 1 → Phase 2 → US2 (image) → US1 (server, approvals) → US4 (backups) → US3 (pipeline) → Polish
```

- US1 needs a published image (T013, T017).
- US4 needs the server layout and timers from US1 (T023, T024).
- US3 needs `deploy.sh` (T025) and `backup.sh` (T031).
- Within each phase, tests precede the code they cover: T004 before T005, T008 and T019 before their migrations.

## Parallel examples

- **Phase 2** T008 alongside T004–T007 (different files).
- **US2** T016, T017 and T018 once T013 is done.
- **US1** T019, T022, T023, T024 and T027 in parallel. T025 after T023, then T026.
- **US4** T033 and T034 in parallel after T031 and T032.
- **US3** T037 and T038 in parallel, then T039.

## Implementation strategy

1. **MVP** Phases 1–3. A published image anyone can run with their own Supabase project.
2. **Rehearsed instance** Phase 4 on a throwaway server and temporary Supabase project.
3. **Recoverable** Phase 5, still on the rehearsal environment.
4. **Production** Phase 6 deploys the first release through the approved pipeline with only the operator's address. Phase 7 closes the release, then family addresses are approved.
