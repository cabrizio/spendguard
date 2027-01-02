# Validation guide — Hosted deployment

Runnable checks that prove each slice of the [plan](plan.md). Settings and
endpoints are defined in the [runtime contract](contracts/runtime.md),
server commands in the [operations contract](contracts/operations.md).
Use synthetic data everywhere. Production data never leaves the EU.

## Prerequisites

- Node 24, Docker with Compose and buildx, the local Supabase stack
  (`npm run db:start`) and Python Playwright as for `test:live`.
- For C–F: a Google Cloud project with a Compute Engine VM in
  `europe-west3`, a domain with DNS access (or `<ip>.sslip.io` for the
  rehearsal), a Supabase project in Frankfurt, a Resend account with the
  domain verified, a Cloud Storage bucket in `europe-west3` and a
  Healthchecks.io project. For the rehearsal,
  use a throwaway server and a temporary Supabase project.

## A. Release image

1. `npm run check` passes, including the new `tests/env.test.mjs`.
2. `docker buildx build --platform linux/amd64,linux/arm64 -t spendguard:test .`
   succeeds on a clean checkout.
3. Run the image with `--read-only --tmpfs /tmp --user 1000` and local stack
   settings. `GET /up` and `GET /health` return 200, and `npm run test:live`
   passes against the container instead of `next dev`.
4. Remove `SUPABASE_PUBLISHABLE_KEY` and restart. The container exits 64 and
   prints the setting's name, not its value. Repeat with a malformed URL.
5. Stop the local database. `GET /health` returns 503 with `database:
   unavailable`. A private page shows the unavailable state, not sample data.
6. Scan the image: no `sb_secret_`, `re_` keys, `.env` files or private keys
   in any layer, and no `NEXT_PUBLIC_` reference in `src/`.

**Expected** SC-007 holds for the image. FR-001–FR-005 pass.

## B. Proxy and logs

Run `tests/deploy/` with Compose, Caddy `tls internal` and the image from A.

1. `http://` redirects to `https://`. Responses carry HSTS, `nosniff`,
   `Referrer-Policy` and frame protection. Private pages are `no-store`.
2. Complete a sign-in through the proxy with Mailpit. The Caddy access log
   shows `/auth/callback` with no query string, no cookies and masked IPs.
   Search all container logs for the code, the email address and a recorded
   amount: zero matches.
3. Run `deploy.sh` from tag A to tag B while a loop requests `/health` every
   100 ms. No request fails outside the in-flight one. Run a deliberately
   unhealthy image: the old color keeps serving and the script exits 1.
4. Start two `deploy.sh` runs at once. The second exits 75.

**Expected** FR-007, FR-014, FR-016, FR-022 pass locally.

## C. First production instance

Follow `docs/runbook.md` → *Provision a server* on the throwaway server first.

1. From an empty Google Cloud project, time the runbook until `https://<domain>`
   serves the demo. Target under 60 minutes (SC-001).
2. From outside the tailnet, `nc -z <server-ip> 22` fails. Only 80 and 443
   answer.
3. The certificate is valid and HTTP redirects to HTTPS.
4. Destroy the server and rebuild it from the runbook. Target under 30
   minutes with all data intact.

## D. Approved addresses

1. In the Supabase dashboard, confirm sign-up is disabled.
   `GET https://<ref>.supabase.co/auth/v1/settings` shows `disable_signup: true`.
2. Request a sign-in link for an unapproved address. The page shows the
   normal confirmation, no email arrives and no user appears in Auth.
3. Invite and confirm a synthetic address from the dashboard. Its sign-in link
   arrives within one minute from the SpendGuard domain and opens the public
   address.
4. As an owner, invite an unapproved address: the approval message appears and
   nothing is sent. Approve it, invite again, accept.
5. Ban the address. New sign-in links no longer work. Its household data and
   membership are unchanged.
6. Locally, the PGlite suite covers `invitee_is_approved` denial cases.

**Expected** FR-010 and US1 scenarios 2–4 pass.

## E. Deploy and rollback

1. Merge a change with a harmless additive migration. `release.yml` publishes
   a new tag for both platforms.
2. Run `deploy.yml` with that tag. It waits for approval, then shows
   rehearsal, N-1 check, pending migrations, backup snapshot ID, migration,
   switch and smoke in order. Time from approval: under 20 minutes (SC-002).
3. Start a second run during the first. It queues and does not overlap.
4. Deploy a tag whose `/health` fails. Production keeps serving the previous
   release and the run names the failing step.
5. Run the rollback path. The previous tag serves within five minutes.
6. Introduce a migration that drops a column the deployed release reads.
   The N-1 check fails before production is touched.

**Expected** FR-012–FR-017 and US3 pass.

## F. Backup and recovery

1. Before anything else, run `backup.sh` as `spendguard_backup` and confirm
   the dump includes roles, schema and the `auth` and `public` data. If not,
   stop and record the plan exception.
2. `backup.sh --tag daily` prints a snapshot ID. `restic snapshots` lists it
   in the Cloud Storage bucket.
3. `restore-check.sh` reports matching counts and household digests.
   Healthchecks.io shows the ping.
4. Corrupt one synthetic row in the restored copy and rerun the comparison:
   it fails and pings `/fail`.
5. Follow *Restore to a temporary project*. Every synthetic household's
   account total matches the source to the cent (SC-006). Delete the
   temporary project.
6. Stop the probe timer for 15 minutes. Healthchecks.io alerts the operator.

**Expected** FR-018–FR-021 and US4 pass.

## Release record

Record results, timings and any skipped checks in `release.md` with the
same structure as [002](../002-household-cash-flow/release.md).
