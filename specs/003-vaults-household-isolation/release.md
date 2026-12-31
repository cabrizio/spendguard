# Release record — 003 Goal vaults and household isolation

[Tasks](tasks.md) · [Plan](plan.md#rollout-and-recovery) · [Quickstart](quickstart.md)

**Status** Pending: T056 volunteers and the open items below. Record only
synthetic data and anonymous observations.

## Platform prerequisites (T004)

Checked 2026-12-31 against the local Supabase stack (read-only queries).

| Item | Local | Hosted |
| --- | --- | --- |
| `pg_cron` | Available, not yet installed | Not yet checked |
| `pg_net` | Available, not yet installed | Not yet checked |
| `supabase_vault` | Installed (0.3.2) | Not yet checked |
| Mailpit from the database container | Reachable at `http://supabase_inbucket_spendguard:8025` | Not applicable |

The [research §7 fallback](research.md#7-durable-security-emails-through-a-database-outbox)
is not needed locally. Before production, confirm the hosted plan enables
`pg_cron` and `pg_net`. `npm run db:check` now reports these items.

## Static verification (2026-12-31)

`npm run check` passed: ESLint, strict TypeScript, 138 Node tests on PGlite
(fresh and staged migrations) and the production build. The PGlite suites
cover the session guard, the entry-point manifest (completeness plus
four-persona denial and dual-member mixing for every function and table),
vault ledger figures and a seeded 500-step balance invariant (SC-002),
permissions, purchases and closing, invitation throttling, the outbox,
step-up, ownership transfer and access activity.

Not yet run: the live Supabase suites (`npm run test:live`, including the new
`test:isolation`, `test:vaults-contract`, `test:vaults`, `test:access`) and
`npm run test:privacy`. 003 migrations have not been applied to the local
stack, which is shared with other checkouts.

## Rebased onto 002 (2026-12-31)

002 merged to `main` (PR #1) with salary expectations and the opt-in
forecast. The uncommitted 003 work was moved onto it, with three doc and
script conflicts resolved. Changes:

- `cash_snapshot` in `0400` and `0700` now builds on 002's
  `20261229001000_forecast_opt_in.sql` version, so the forecast is kept.
  `0700` excludes vault purchases from forecast history, source months and
  current actuals (T044).
- `savedCents`/`combinedCents` are opt-in via `"vaults": true`. 002's
  strict client schemas reject unknown fields, so without the opt-in the
  previous build would break once 003 migrations were applied.
- `set_expectation` and `salary_expectations` are in the entry-point
  manifest and the four-persona denial suites.
- New `tests/vault-upgrade.test.mjs`: on a populated 002 database, applying
  003 leaves every 002 read identical for owner and member, 002 writes keep
  working, and grants change only for 003 objects plus the deliberate
  `redeem_invitation` (v1) revocation. 002's own upgrade test now stops at its
  last migration.

`npm run check` passed afterwards: 175 Node tests, typecheck and build.

## Isolation foundation (T013)

Done 2026-12-31. All eight 003 migrations applied cleanly to the shared local
stack after 002's. `pg_cron` 1.6.4 and `pg_net` 0.20.4 were installed by
`0500`, and the `spendguard-mail-outbox` job runs every 30 seconds.
`database.types.ts` was regenerated from the database, replacing the
hand-written version. The live `test:isolation` passes: every Data API entry
and household route answered the stranger, former member, revoked device and
mixing personas exactly as for a random ID, and Maple stayed unchanged. 002
T048 can be closed.

The live run first reported the revoked persona as able to read. The cause
was the test, not the guard: it copied Alex's own session, which "sign out
others" correctly keeps. The persona now signs in on a real second device,
and the original token is refused everywhere.

## Isolation and alerts (T036)

Done 2026-12-31 on the local stack.

- Denial-response parity: the live `test:isolation` suite matched every
  entry point and household route against a random ID for the stranger,
  former member, revoked device and mixing personas.
- `npm run test:timings` (SC-004): 20 denied `/vaults/snapshot` requests as a
  stranger returned the same 403 and body as a random household ID. The
  operator alert to `ops@example.test` arrived 29.3 s after the 20th denial.
- Quickstart B1–B4 and C5–C6 are covered by the live isolation, vault, access
  and invitation suites, all passing.

## Rollout rehearsal (T054)

2026-12-31.

- Fresh database: every PGlite suite applies all migrations from empty.
- Populated upgrade: `tests/vault-upgrade.test.mjs` applies 003 to a
  populated 002 database. Every 002 read (statements, forecast, category
  totals, opening preview) stays identical for owner and member, 002 writes
  keep working, and grants change only for 003 objects plus the deliberate
  `redeem_invitation` (v1) revocation.
- Backup and restore: the same file restores a populated 003 database (two
  vaults, moves, a vault purchase, a returned close, a removal, queued
  emails) into a separate database. Figures, history, activity and outbox
  rows are identical, retries replay, and the removed member reads nothing.
- Cron pause and resume on the local stack: with the job paused, a queued
  alert stayed pending for 70 s and nothing was sent. After resuming it was
  delivered within 62 s, together with an older pending row. Nothing was
  lost.
- Not done: running the previous (002) app build itself against the 003
  schema. The database-level checks above pass, and the one known break is
  invitation acceptance through v1.

## Known limitations and follow-ups

- Direct Data API reads that RLS filters to zero rows are not recorded in the
  denial log. They disclose nothing (research §8).
- If the owner later moves an explicit opening date past existing vault
  moves, those earlier transfers leave the account total (as 002 does for
  income and purchases) but stay in vault holdings. The SC-002 identity holds
  only while the opening date precedes all vault moves. Consider rejecting such
  opening changes in a follow-up.
- Rollback: the previous build cannot accept invitations against the 003
  schema because `redeem_invitation` (v1) is no longer executable. Everything
  else it reads and writes is unchanged (`tests/vault-upgrade.test.mjs`).
- Hosted setup needs `STEP_UP_SECRET` in the app and the same value as
  `step_up_key` in Supabase Vault, plus `mail_provider`, `mail_endpoint`,
  `mail_api_key`, `mail_from` and `security_alert_to`, and the hosted plan must
  enable `pg_cron` and `pg_net`. Without the step-up key, owner removals,
  revocations and ownership offers fail closed.
- `redeem_invitation` (v1) is no longer executable by clients. Use
  `redeem_invitation_v2`.

## Verification results (T055)

Partial, 2026-12-31, local stack with `npm run dev:local`.

- `npm run check`: ESLint, TypeScript, 175 Node tests and the build pass.
- `npm run test:live`: every suite passes, run one by one after fixes:
  browser setup, `db:check`, cash fixtures, cash ledger, authorization,
  isolation, auth, households, budget, ledger, expenses, invitations,
  spending, account contract, account, forecast, vault contract, vault
  journeys, household access, accessibility (64 axe scans, 3 consecutive
  passes) and imports.
- `npm run test:privacy` (with `PRIVACY_LOG` pointing at the dev server log):
  access events, outbox params, denial and invitation-failure rows, every
  security email and about 1,400 server log lines contain no amounts, payees,
  links, tokens or codes.
- Signing out other devices denied the other browser well within one minute
  (household access suite).

Timings (`npm run test:timings`, 2026-12-31):

| Criterion | Measured | Limit |
| --- | --- | --- |
| SC-004 operator alert after 20 denials | 29.3 s, responses identical to a random ID | 5 min |
| SC-005 removed member's next request | Denied at once on the Data API and the route | Next request |
| SC-005 open screens cleared after removal | Live vault and account suites assert under 5 s | 5 s |
| SC-006 100 identical submissions | 1 change for a move and for a vault purchase | Exactly 1 |
| SC-008 join, leave, misuse emails | 9.8 s each, no amounts or links | 5 min |
| SC-008 removal email | 29.8 s, no amounts or links | 5 min |

Email latency follows the 30-second outbox job. The Data API logging
limitation (research §8) stands: direct reads that RLS filters to zero rows
are not recorded as denials. Not done: the manual Quickstart A–D walkthrough.

### Defects the live run found, all fixed

- Vault dialogs saved nothing in development: React's double effects aborted
  the shared `AbortController`, and later saves were cancelled silently. Each
  mount now gets its own controller.
- "Sign out other devices" pushed every header 3 px past a 320 px screen. The
  controls now wrap.
- The access activity list ignored refreshed server data until a full reload.
  It now remounts on a new event.
- Removing or revoking stacked the code dialog on top of the confirmation
  dialog. The confirmation now closes first and reopens only to show a
  failure.
- The account total repeated the same figure three times for households with
  nothing saved. Saved and combined figures now appear only once something is
  saved (contract updated).
- 002 live tests still used `redeem_invitation` (v1) and removed members
  without a code. They now use v2 and a shared step-up helper.
- Test-only: the step-up helper matched emails by timestamp, which failed
  intermittently when the Docker clock lagged the host. It now matches IDs
  that were not in the inbox before the action. The accessibility scan of the
  code dialog now waits for the settled state, after a scan caught the Confirm
  button mid-fade from disabled.
- A 002 PDF timing test (`test_stalled_worker_stops_at_time_limit`) failed
  once under load and passed on rerun. 003 does not touch the PDF worker.

### Open before release

- T056: five first-time volunteers (SC-001, SC-007).
- PDF import, reported in manual testing and out of 003 scope:
  - Non-USD statements are refused by 002 design (FR-005, FR-006).
    Multi-currency needs its own spec.
  - "Use a horizontal, unrotated document" rejects a whole PDF if any single
    text item is rotated, such as a vertical margin label. This rule is in no
    002 spec, contract or test and is likely a false positive. Fix in a 002
    follow-up. `scripts/pdf-diagnose.mjs` (uncommitted) prints per-page counts
    of horizontal and rotated text without any content.

- The 002 shared-refresh checks in `npm run test:account` (both browsers
  show a change within five seconds) failed intermittently: two different
  tests in each of two consecutive full runs, then 17 of 17 passed, and the
  failing tests passed 3 of 3 on their own. Server snapshot latency stayed
  at a median of about 20 ms. The observer kept the old figure with no error.
  Before release, compare the refresh timing against the 002 build on the
  same stack to confirm or rule out a 003 regression (SC-006).

## Usability observations (T056)

Not yet run. Requires five first-time volunteers.
