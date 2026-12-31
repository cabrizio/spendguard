---
description: "Implementation tasks for SpendGuard goal vaults and household isolation"
---

# Tasks — 003 Goal vaults and household isolation

[Specification](spec.md) · [Plan](plan.md) · [Research](research.md) · [Data model](data-model.md) · [Vault contract](contracts/vaults.md) · [Access contract](contracts/access.md) · [Quickstart](quickstart.md)

Task IDs are scoped to feature 003. Paths start at the repository root. `[P]`
marks work that touches different files and has no dependency on unfinished
tasks in the same group. Tests are required. The constitution demands
regression tests for permission and balance changes. Write each story's tests
first and watch them fail. Use synthetic data only. Apply migrations in
filename order on a disposable local stack and never edit an applied migration.

Every task that adds a route, server action, database function or table grant
also adds its entry to `tests/isolation/entry-points.mjs` in the same change.
Otherwise the completeness suite (T007) fails.

**Migration split.** These tasks refine the plan's file list. The denial log
moves into the foundation, and invitation throttling and vault purchases get
their own files.

| File | Contents | Phase |
| --- | --- | --- |
| `20261230000100_session_guard.sql` | Session guard and denial log | Foundation |
| `20261230000200_goal_vaults.sql` | Vault tables, keys and writer role | US1 |
| `20261230000300_vault_writes.sql` | Vault commands | US1 |
| `20261230000400_vault_reads.sql` | Amended `cash_snapshot`, `vault_snapshot` | US1 |
| `20261230000500_security_outbox.sql` | Outbox and operator alerts | US2 |
| `20261230000600_invitation_throttle.sql` | Invitation limits and failure log | US2 |
| `20261230000700_vault_purchases.sql` | Paying from and closing vaults, forecast excludes vault purchases | US3 |
| `20261230000800_access_controls.sql` | Step-up, transfer, leave, activity | US4 |

**Dependency on 002 (resolved 2026-12-31).** 002 US3 landed on `main`
(`20261229000800`–`20261229001000`), and every 003 migration sorts after it.
003 rebuilds `cash_snapshot` on top of 002's opt-in forecast version and never
edits a 002 file. The forecast exclusion (T044) lives in
`20261230000700_vault_purchases.sql`, the migration that introduces vault
purchases, so no state exists where they count toward the forecast. Tasks T006–T009 here supersede 002 T048
(cross-household authorization), which can be closed when T013 passes.

## Phase 1 — Setup

**Goal** Prepare test doubles, fixtures, mail and platform checks shared by every story.

- [X] T001 [P] Extend the PGlite auth double in `tests/database.mjs` with an `auth.sessions` table (`id`, `user_id`, `not_after`), an `auth.jwt()` that reads `request.jwt.claims`, and helpers `seedSession(db, user)` and `actAs(db, user, session)` that set `sub` and `session_id`. Keep every existing test passing unchanged.
- [X] T002 [P] Add `tests/auth/vault-fixtures.mjs` on top of `tests/auth/local-client.mjs` and the 002 cash fixtures. It sets up Maple (Sam owner, Alex member), Birch (Riley owner, Alex member), a removed member, an unverified user and Maple at a $2,584.95 account total on a fixed April 20 local date. Reject nonlocal targets and keep secrets and amounts out of test output.
- [X] T003 [P] Move the mailer from `src/app/invitations/action/delivery.ts` into `src/lib/mail.ts` as `sendMail(template, recipient, params)` with fixed plain-text templates. Keep invitation emails byte-identical and route the invitation action through it. Add server-only `MAIL_FROM` (falling back to `INVITATION_FROM`) and `SECURITY_ALERT_TO` to `.env.example`.
- [X] T004 Extend `scripts/check-supabase.mjs` to report whether `pg_cron`, `pg_net` and `supabase_vault` are available and whether the database container can reach Mailpit. Create `specs/003-vaults-household-isolation/release.md` and record the local and hosted results there, including whether the [research §7 fallback](research.md#7-durable-security-emails-through-a-database-outbox) is needed.

**Checkpoint** `npm test` passes unchanged, invitation emails are unchanged in Mailpit and platform support is recorded.

## Phase 2 — Isolation foundation (blocks all stories)

**Goal** Prove and enforce isolation across the existing 001 and 002 surface before any vault exists ([plan slice 0](plan.md#delivery-sequence-and-traceability)).

**Independent test** [Quickstart B1](quickstart.md#b-isolation-us2) passes against the existing routes, functions and grants.

### Tests first

- [X] T005 [P] Write `tests/session-guard.test.mjs`. A deleted or expired `auth.sessions` row must deny reads of every household table and make every lock helper fail. A live session must keep working. Unverified users stay denied. A denied response must not depend on whether denial recording succeeded.
- [X] T006 [P] Create `tests/isolation/entry-points.mjs`, the manifest of every existing entry point that reads or changes household data, each with a request builder and a stable request kind. Cover:
  - the route handlers in `src/app/account/snapshot/route.ts`, `src/app/account/write/route.ts`, `src/app/account/matches/route.ts`, `src/app/account/import/confirm/route.ts`, `src/app/expenses/write/route.ts`, `src/app/invitations/action/route.ts` and `src/app/auth/session/route.ts`
  - the server actions in `src/app/households/actions.ts` and `src/app/budget/actions.ts`
  - the page loaders for `/households`, `/budget`, `/expenses`, `/account` and `/invitations`
  - every public function and table granted to `authenticated`

  Export the request-kind enum for reuse by `src/lib/security/guard.ts`.
- [X] T007 [P] Write `tests/isolation/completeness.test.mjs`. Read `route.ts` methods and `"use server"` modules under `src/app` from the file system, and functions executable by `authenticated` and tables granted to it from `pg_catalog` on a fresh PGlite database. Fail on any difference with the manifest in either direction.
- [X] T008 [P] Write `tests/isolation/denial.test.mjs` for database entries on PGlite. For every entry, act as a stranger, a former member, an unverified account and a dual member who mixes two households, using real IDs from the victim household. Assert that the result equals the result for a random UUID and that the victim's `cash_state.revision` and row counts are unchanged.
- [X] T009 [P] Write `tests/auth/isolation.mjs` for the route and direct Data API entries against local Supabase, using the T002 fixtures and the same four personas and assertions. For the unverified persona, also assert that the denied request carries no verification hint and that sign-in shows the verification guidance. Add `test:isolation` to `package.json` and include it in `test:live`.

### Implementation

- [X] T010 Create `supabase/migrations/20261230000100_session_guard.sql`.
  - Add the definer helper `private.session_active()` ([research §5](research.md#5-enforce-live-sessions-in-the-database)).
  - Require it in the restrictive `verified_household_access` policy, `private.lock_cash_household`, `private.lock_owned_household` and `public.household_access`.
  - Create `private.security_denials` and the `public.record_denial(kind)` RPC, which deletes rows older than 90 days on insert. Apply [data-model.md](data-model.md#access-and-security) for `private.security_denials.id`, `private.security_denials.actor_id`, `private.security_denials.request_kind` and `private.security_denials.occurred_at`.
  - Revoke defaults and grant execute only to `authenticated`.
- [X] T011 Implement `guardHousehold()` in `src/lib/security/guard.ts`, generalizing `src/app/account/request.ts`. It enforces same-origin JSON POST, a verified session, the `pageUserId` precondition and household scope. It maps every miss to the same 403 body. Missing and inaccessible records take one code path: a single authorized lookup whose empty result produces the denial, with no earlier existence check. Note this in a code comment for review. It computes the response first and then calls `record_denial` with the manifest request kind, ignoring recording errors. It keeps refresh cookies and `private, no-store` headers.
- [X] T012 Route every existing entry point through `guardHousehold()` or a page-loader equivalent:
  - `src/app/account/snapshot/route.ts`, `src/app/account/write/route.ts`, `src/app/account/matches/route.ts` and `src/app/account/import/confirm/route.ts`
  - `src/app/expenses/write/route.ts` and `src/app/invitations/action/route.ts`
  - `src/app/households/actions.ts` and `src/app/budget/actions.ts`

  Keep their success responses unchanged.
- [X] T013 Apply migrations locally, regenerate `src/lib/supabase/database.types.ts` and run T005–T009. Fix any isolation gap they reveal with a new forward migration plus a regression case in the manifest. Record findings and the mark-off of 002 T048 in `specs/003-vaults-household-isolation/release.md`.

**Checkpoint** All four isolation suites pass on the 001 and 002 surface, and revoked sessions are denied on their next request.

## Phase 3 — User Story 1 · Create a goal vault and move money into it (P1, MVP)

**Goal** Create vaults, move money in and out, and see the account total, the amount saved and progress.

**Independent test** [Quickstart A1–A3 and A6](quickstart.md#a-vaults-us1-us3). Figures match US1 to the cent and a second session updates within five seconds.

### Tests first

- [X] T014 [P] [US1] Write `tests/vault-progress.test.mjs` for every row of the [progress table](data-model.md#vault-progress), plus past and current-month target dates, no date, over 100% and the decimal-string inputs.
- [X] T015 [P] [US1] Write `tests/vault-ledger.test.mjs` for US1 scenarios 1–8. Cover:
  - transfer rows and running balances on the statement, with unchanged income and spending totals
  - starting amounts with no statement effect, and backdated moves
  - dates before the cash start and in the future
  - `exceeds_account`, `exceeds_holding`, `name_taken` and `limit_reached`
  - replay of an identical command and conflict on a changed one
  - two concurrent moves that together exceed the account
  - unchanged `cash_snapshot` output for a populated 002 household with no vaults
  - the date floor with an assumed cash start: a transfer counts as the earliest posted entry and a starting amount does not
  - a seeded random sequence of at least 500 creates, moves, corrections, deletions and replays. After every step, check that each holding equals its starting amount plus moves in minus moves out, and that the account total plus all holdings equals the 002 account total plus starting amounts (SC-002). Print the seed when it fails.
- [X] T016 [P] [US1] Write `tests/vault-access.test.mjs` for the US1 rows of the [permission table](data-model.md#authorization-and-writes), for owner, creator, other member, stranger, former member and unverified account. Add the cross-household cases: a dual member naming a Birch vault in a Maple command, and direct inserts with a mismatched `household_id` rejected by the composite keys.
- [X] T017 [P] [US1] Write `tests/auth/vaults_contract.py` for `POST /vaults/snapshot` and `POST /vaults/write`, following [contracts/vaults.md](contracts/vaults.md). Cover full and 204 reads, headers, `can` flags, reason codes, stale `pageUserId`, unknown fields and the same 403 for a foreign or random vault.
- [X] T018 [P] [US1] Write `tests/auth/vaults.py` with two browsers. Run the US1 scenarios through the UI, time the remote refresh (five seconds or less), and cover a lost response with replay and the "who can do this" explanation for Alex. Deleting a move or a vault must ask for confirmation, keep focus on "Cancel", and change nothing when cancelled.

### Implementation

- [X] T019 [US1] Create `supabase/migrations/20261230000200_goal_vaults.sql` with the category enum, both tables, composite unique keys and composite foreign keys, the partial unique name index, a trigger enforcing at most 20 open vaults, the `spendguard_vault_writer` role following the 002 writer checks, RLS, explicit grants, save-order allocation from `cash_state` and revision triggers. Apply [data-model.md](data-model.md#vaults) for:
  - `goal_vaults.id`, `goal_vaults.household_id`, `goal_vaults.name`, `goal_vaults.category`, `goal_vaults.target_cents`, `goal_vaults.target_on`, `goal_vaults.starting_cents`, `goal_vaults.starting_on`, `goal_vaults.status`, `goal_vaults.created_by`, `goal_vaults.created_at`, `goal_vaults.closed_at`, `goal_vaults.closed_by`, `goal_vaults.close_disposition` and `goal_vaults.version`
  - `goal_vault_moves.id`, `goal_vault_moves.household_id`, `goal_vault_moves.goal_vault_id`, `goal_vault_moves.direction`, `goal_vault_moves.kind`, `goal_vault_moves.moved_on`, `goal_vault_moves.amount_cents`, `goal_vault_moves.note`, `goal_vault_moves.created_by`, `goal_vault_moves.created_at`, `goal_vault_moves.save_order` and `goal_vault_moves.version`
- [X] T020 [US1] Create `supabase/migrations/20261230000300_vault_writes.sql` with jsonb commands `create_goal_vault`, `update_goal_vault`, `move_goal_vault` (in and out), `update_goal_vault_move`, `delete_goal_vault_move` and `delete_goal_vault`.
  - Run the [write sequence](data-model.md#authorization-and-writes) with the 002 lock and replay helpers.
  - Enforce owner and creator rights in SQL, and recheck holdings ≥ 0 and moves in ≤ today's account total after the change.
  - Narrowing: a starting amount may be corrected only by the owner or creator, and not below the amount already moved out or paid.
- [X] T021 [US1] Create `supabase/migrations/20261230000400_vault_reads.sql`.
  - Amend `cash_snapshot` with transfer rows, `savedCents` and `combinedCents`, following the [account read model](data-model.md#account-amends-002).
  - Add the invoker-rights `vault_snapshot(target, query)` with the vault list, `can` flags, a 25-row history page computed after balances, and conditional reads by revision and today.
- [X] T022 [P] [US1] Implement the progress, suggestion and decimal input helpers in `src/lib/cash-flow/vaults.ts` with `bigint`, reusing `src/lib/cash-flow/input.ts`.
- [X] T023 [US1] Apply migrations, regenerate `src/lib/supabase/database.types.ts`, add typed loaders and command adapters in `src/lib/supabase/vaults.ts`, and add all T019–T021 functions and grants to `tests/isolation/entry-points.mjs`.
- [X] T024 [P] [US1] Implement `src/app/vaults/snapshot/route.ts` with `guardHousehold()`, returning 204 only for an authorized, unchanged scope.
- [X] T025 [P] [US1] Implement `src/app/vaults/write/route.ts` for `createVault`, `updateVault`, `moveIn`, `moveOut`, `updateMove`, `deleteMove` and `deleteVault`, with stable IDs, expected versions and the safe reason codes from [contracts/vaults.md](contracts/vaults.md#post-vaultswrite).
- [X] T026 [US1] Generalize `src/components/use-account-snapshot.ts` so `src/components/use-vault-snapshot.ts` reuses its two-second poll, scope discard, stale and denied states. Build `src/app/vaults/page.tsx`, `src/app/vaults/loading.tsx`, `src/app/vaults/vault-list.tsx`, `src/app/vaults/vault-detail.tsx`, `src/app/vaults/vault-form.tsx`, `src/app/vaults/move-dialog.tsx` and `src/app/vaults/delete-dialog.tsx`, the confirmation for deleting a move or a vault ([contract](contracts/vaults.md#screen-behavior)), with "Cancel" focused by default. Add `/vaults` to the matcher in `src/proxy.ts` and to the household navigation.
- [X] T027 [US1] Show account total, saved in vaults and combined in `src/components/account-total.tsx` and `src/components/account-summary.tsx` on `/households`, `/expenses` and `/account`. Render transfer rows in `src/app/account/statement.tsx`, and update `specs/002-household-cash-flow/contracts/account.md` for the new snapshot fields.

**Checkpoint** T014–T018 pass, isolation suites pass with vault entries, and Quickstart A1–A3 and A6 pass in the browser. This is the MVP.

## Phase 4 — User Story 2 · Keep every household completely isolated (P1)

**Goal** Extend isolation to vault lifecycles, household switching and invitations, and alert operators about probing.

**Independent test** [Quickstart B1–B4](quickstart.md#b-isolation-us2) and [C5–C6](quickstart.md#c-access-controls-and-alerts-us4).

### Tests first

- [X] T028 [P] [US2] Extend `tests/auth/vaults.py`. Remove Alex while Alex has a vault form open on two devices: private content must clear and a late submit fail within five seconds. Switch Alex from Maple to Birch with a form open and leave no Maple data. Re-invite Alex and confirm earlier authorship is kept.
- [X] T029 [P] [US2] Write `tests/invitation-throttle.test.mjs` and extend `tests/auth/invitations.py`. Cover the 10-per-household limit over a rolling 24 hours, a recorded failure for each reason, a 15-minute block with `retryAt` after 5 failures, and an identical body and page for wrong-address, expired, revoked, used and malformed links.
- [X] T030 [P] [US2] Write `tests/security-outbox.test.mjs`.
  - 20 denials by one person in 10 minutes enqueue one operator alert per hour.
  - Outbox rows roll back with their transaction, and claims use `skip locked`.
  - Params never contain amounts, payees, tokens or links.
  - With the extensions present, a delivery run marks rows sent from `net._http_response` and backs off failures.

### Implementation

- [X] T031 [US2] Create `supabase/migrations/20261230000500_security_outbox.sql`.
  - Create `private.mail_outbox`.
  - Add the extension-guarded `pg_cron` job (every 30 seconds) and `pg_net` delivery, with secrets read from Supabase Vault, response reconciliation and 24-hour backoff.
  - Extend `record_denial` to enqueue `operator_denials` at the threshold.

  Apply [data-model.md](data-model.md#access-and-security) for `private.mail_outbox.id`, `private.mail_outbox.kind`, `private.mail_outbox.recipient_user_id`, `private.mail_outbox.operator`, `private.mail_outbox.household_id`, `private.mail_outbox.params`, `private.mail_outbox.created_at`, `private.mail_outbox.claimed_until`, `private.mail_outbox.attempts`, `private.mail_outbox.sent_at` and `private.mail_outbox.request_id`. Narrowing: `operator_denials` params hold only the user ID, request kinds and counts.
- [X] T032 [US2] Configure local delivery. Set the Supabase Vault secrets for Mailpit in `scripts/dev-local.mjs`. If T004 recorded that the container cannot reach Mailpit, add a test-only `scripts/drain-outbox.mjs` that sends through `src/lib/mail.ts`, run it from `test:live`, and never use it in hosted environments.
- [X] T033 [US2] Create `supabase/migrations/20261230000600_invitation_throttle.sql`.
  - Create `private.invitation_failures`.
  - Add `redeem_invitation_v2`, which returns a status instead of raising so failures persist, plus `record_invitation_failure` for malformed tokens.
  - Enforce the 5-in-15-minutes block and lower `issue_invitation` to 10 per rolling 24 hours.

  Apply [data-model.md](data-model.md#access-and-security) for `private.invitation_failures.id`, `private.invitation_failures.user_id`, `private.invitation_failures.household_id`, `private.invitation_failures.reason` and `private.invitation_failures.failed_at`.
- [X] T034 [US2] Switch the accept path in `src/app/invitations/action/route.ts` to `redeem_invitation_v2`. Record malformed tokens, return 429 with `retryAt`, and give every failure reason the same 409 body. Update `src/app/invitations/accept/accept.tsx` to show the retry time. Add the new functions to `tests/isolation/entry-points.mjs`.
- [X] T035 [US2] Harden client scope in `src/components/use-vault-snapshot.ts` and the `src/app/vaults/` forms. Discard drafts, pending commands and responses on a change of user or household, on 401 or 403, and on sign-out. Verify `private, no-store` on every vault response and on the `/vaults` page.
- [ ] T036 [US2] Run T008, T009, T028–T030 and [Quickstart B1–B4, C5–C6](quickstart.md#b-isolation-us2). Record denial-response parity and operator-alert timing in `specs/003-vaults-household-isolation/release.md`.

**Checkpoint** Every vault entry passes the four-persona denial suite, removal and switching leave no data behind, and probing raises one operator alert.

## Phase 5 — User Story 3 · Pay from, reach and close a goal (P2)

**Goal** Pay purchases from a vault, show goals as reached, and close or reopen vaults.

**Independent test** [Quickstart A4–A5](quickstart.md#a-vaults-us1-us3) plus the unchanged 002 suite.

### Tests first

- [X] T037 [P] [US3] Write `tests/vault-purchases.test.mjs` for US3 scenarios 1–5.
  - "Goal reached" and progress above 100%.
  - A purchase paid from a vault: the account is unchanged, the vault falls and category totals rise.
  - `exceeds_holding`; deleting or unlinking the purchase; closing with `returned` and with `released`; reopening, including `name_taken`.
  - Close as `released`, reopen, then close as `returned`. Every earlier statement balance stays identical and only the new closing move adds money to the account.
  - While the vault is closed, deleting, unlinking or changing the amount of a linked purchase returns `vault_closed` through both the commands and the legacy paths. Date, payee, category and description edits still save.
  - Extend the T015 seeded sequence with vault purchases, closes of both kinds and reopens, still asserting SC-002 after every step.
  - Legacy `create_expense`, `update_expense` and direct inserts cannot set `goal_vault_id`.
  - A dual member cannot link a Birch purchase to a Maple vault.
- [X] T038 [P] [US3] Add vault-purchase cases to `tests/cash-ledger.test.mjs` and, once 002 T039 exists, to `tests/forecast.test.mjs`. The account total and the three-month mean exclude vault purchases, `monthly_category_totals` still includes them, and every existing 002 expectation stays unchanged.
- [X] T039 [P] [US3] Extend `tests/auth/vaults.py` and `tests/auth/expenses.py` for the "Paid from" select (only vaults with `can.payFrom`), the over-holding message with its three options, and the close dialog with no default choice. Cancelling must change nothing.

### Implementation

- [X] T040 [US3] Create `supabase/migrations/20261230000700_vault_purchases.sql`.
  - Add `expenses.goal_vault_id` with a composite FK.
  - Add expense triggers that enforce open-vault, permission and holding rules on every path and reject the column from legacy functions and direct writes. While the linked vault is closed, block deletion, unlinking and amount changes, and allow edits to date, payee, category and description.
  - `close_goal_vault` writes one `out` move of kind `closing_returned` or `closing_released`. Account math reads the move's own kind and never `goal_vaults.close_disposition`.
  - Add the jsonb commands `create_purchase` and `update_purchase` with replay, and `close_goal_vault` and `reopen_goal_vault`.
  - Amend `cash_snapshot` so the account total and statement exclude vault purchases, and `vault_snapshot` so history includes purchase and closing rows.

  Apply [data-model.md](data-model.md#vaults) for `expenses.goal_vault_id`, `goal_vaults.status`, `goal_vaults.closed_at`, `goal_vaults.closed_by`, `goal_vaults.close_disposition` and `goal_vault_moves.kind`.
- [X] T041 [US3] Regenerate types. Add `createPurchase` and `updatePurchase` to `src/app/expenses/write/route.ts`, and `closeVault` and `reopenVault` to `src/app/vaults/write/route.ts`. Add the new functions to `tests/isolation/entry-points.mjs`.
- [X] T042 [US3] Add the "Paid from" select and the over-holding options to `src/app/expenses/expense-editor.tsx`, and label vault purchases in `src/app/expenses/expense-list.tsx`. For a purchase linked to a closed vault, disable amount, "Paid from" and delete, and say why ([contract](contracts/vaults.md#screen-behavior)).
- [X] T043 [US3] Add `src/app/vaults/close-dialog.tsx`, the reopen action, "Goal reached" and "Target date passed" states, and the closed-goals section in `src/app/vaults/vault-list.tsx`.
- [X] T044 [US3] Exclude vault purchases from the three-month mean and current actual spending in the 002 forecast. Done in `cash_snapshot` in `supabase/migrations/20261230000700_vault_purchases.sql` (history start, source months and current actuals). `src/lib/cash-flow/forecast.ts` needs no change because it only computes from those inputs. Regression: `tests/vault-purchases.test.mjs` ("T044"). Record the amendment in `specs/002-household-cash-flow/data-model.md` and `specs/002-household-cash-flow/contracts/account.md`.

**Checkpoint** T037–T039 pass, every 002 test passes unchanged for households without vaults, and Quickstart A4–A5 pass.

## Phase 6 — User Story 4 · See and control who can access the household (P2)

**Goal** Owner step-up, access activity, ownership transfer, leaving, sign-out of other devices and owner alert emails.

**Independent test** [Quickstart C1–C4](quickstart.md#c-access-controls-and-alerts-us4).

### Tests first

- [X] T045 [P] [US4] Write `tests/access-security.test.mjs`.
  - Step-up: replacing a code, 10-minute expiry, 5 wrong attempts, 5 requests per hour, grants bound to the session and cleared on sign-out.
  - `remove_member`, `revoke_invitation` and `offer_ownership` fail without a grant.
  - Leaving; offer, accept, decline, cancel and the 48-hour expiry; exactly one owner after every path.
  - Activity rows for every kind, readable only by the owner, paged 50 at a time with a `before` cursor until every event from the last 12 months has been reached, with a 13-month purge, and no access across households even for someone who owns both.
  - Outbox rows for join, leave, remove and transfer, plus misuse after 3 failures in an hour, with at most one misuse email per hour.
- [X] T046 [P] [US4] Write `tests/auth/access.py`.
  - The step-up dialog through Mailpit, then a second action within ten minutes with no new code.
  - Transfer and leave, and the activity list.
  - Sign-out of other devices denies the other browser and its saved token on a direct Data API call within one minute.
  - Join, leave, remove, transfer and misuse emails arrive within five minutes with no amounts or links, including after the app server is stopped right after a removal.

### Implementation

- [X] T047 [US4] Create `supabase/migrations/20261230000800_access_controls.sql`.
  - Create the access tables.
  - Add `request_step_up(salt, digest)` and `verify_step_up(code)`, with a constant-time comparison and attempt counting, plus `private.require_step_up()`. Add the grant check to `remove_member` and `revoke_invitation`.
  - Add `leave_household`, `offer_ownership`, `accept_ownership`, `decline_ownership`, `cancel_ownership` and `household_activity(target, before)`, which returns pages of 50 with a `next` cursor.
  - Add triggers or function calls that write activity rows and enqueue owner alerts in the same transaction as each change, and an `invitation_failures` trigger for misuse.

  Apply [data-model.md](data-model.md#access-and-security) for:
  - `private.access_events.id`, `private.access_events.household_id`, `private.access_events.kind`, `private.access_events.actor_id`, `private.access_events.subject_user_id`, `private.access_events.subject_email` and `private.access_events.occurred_at`
  - `private.ownership_offers.household_id`, `private.ownership_offers.offered_to`, `private.ownership_offers.offered_by` and `private.ownership_offers.expires_at`
  - `private.step_up_challenges.session_id`, `private.step_up_challenges.user_id`, `private.step_up_challenges.salt`, `private.step_up_challenges.code_digest`, `private.step_up_challenges.attempts` and `private.step_up_challenges.expires_at`
  - `private.step_up_grants.session_id`, `private.step_up_grants.user_id` and `private.step_up_grants.expires_at`
  - `private.step_up_requests.user_id` and `private.step_up_requests.requested_at`
- [X] T048 [US4] Regenerate types. In `src/app/invitations/action/route.ts`, add `requestCode`, which generates the code with `crypto.randomInt`, stores only the salt and digest, and sends the `step_up_code` template through `src/lib/mail.ts`. Add `verifyCode`, `offerOwnership`, `cancelOwnership`, `acceptOwnership`, `declineOwnership`, `leave` and `activity`, and map a missing grant to 428 `step_up_required`. Add all of them to `tests/isolation/entry-points.mjs`.
- [X] T049 [US4] Add `signOutOthers` to `src/app/auth/session/route.ts`. It calls `auth.signOut({ scope: 'others' })` with the caller's session, records `sessions_signed_out` in each of the caller's households and deletes the caller's other grants. Add the confirmed menu action to the shared layout in `src/app/layout.tsx`.
- [X] T050 [US4] Rename `src/app/invitations/page.tsx` to "Household access". Add the paged activity list with "Show older", the ownership offer and the leave action to `src/app/invitations/controls.tsx`, the step-up dialog in `src/app/invitations/step-up-dialog.tsx`, and the offer banner to `src/app/households/page.tsx`. Each dialog runs its original action once after verification.

**Checkpoint** T045–T046 pass and Quickstart C1–C4 pass with emails in Mailpit.

## Phase 7 — Polish and release verification

- [X] T051 [P] Extend `tests/auth/accessibility.py` to `/vaults`, the vault detail, the move, close and step-up dialogs, the expense "Paid from" field and the access activity list, at 320 CSS pixels and by keyboard. Require zero axe-core WCAG 2.2 AA violations (SC-009).
- [X] T052 [P] Write `tests/auth/privacy-audit.mjs`. After a full `test:live` run, scan the server logs, `private.access_events`, `private.mail_outbox.params`, `private.security_denials` and the Mailpit messages for amounts, payees, invitation tokens, step-up codes and access links. Fail on any match.
- [X] T053 [P] Update `docs/architecture.md` (vaults, session guard, step-up, outbox, entry-point manifest), `README.md` (vaults, household access, new commands) and `.env.example`.
- [ ] T054 Rehearse the [rollout and recovery](plan.md#rollout-and-recovery) on fresh and populated disposable databases. Confirm identical 002 snapshots, category totals and forecasts for households without vaults, that the previous app build works, that pausing and resuming the cron job leaves no lost emails, and that a restore succeeds. Record the results in `specs/003-vaults-household-isolation/release.md`.
- [ ] T055 Run `npm run check`, `npm run test:live` and [Quickstart A–D](quickstart.md). Record refresh latency (SC-006), removal timing (SC-005), email delivery times (SC-008), probe alert timing (SC-004), the Data API logging limitation from [research §8](research.md#8-record-denials-at-the-app-boundary) and any gaps in `specs/003-vaults-household-isolation/release.md`.
- [ ] T056 Observe five first-time volunteers using synthetic data. Record only anonymous timing for creating a first vault and move (SC-001, under one minute) and for finding the last join (SC-007, under 30 seconds) in `specs/003-vaults-household-isolation/release.md`. Keep the release pending if observations are missing or a criterion fails.

## Dependencies and execution order

```text
Setup T001–T004 → Isolation foundation T005–T013 → US1 T014–T027 (MVP)
                                                    ├─ US2 T028–T036 ─┐
                                                    ├─ US3 T037–T044 ─┼─ Polish T051–T056
                                                    └─ US4 T045–T050 ─┘
002 T039–T046 (forecast) ───────────────────────────── T044
```

- The foundation blocks every story. US1 blocks US2, US3 and US4, because all
  of them extend vault routes or the manifest.
- US2, US3 and US4 are otherwise independent. US4's misuse alerts use the US2
  outbox (T031) and failure log (T033), so finish those two tasks before T047.
- Apply migrations in filename order. Serialize regeneration of
  `src/lib/supabase/database.types.ts` and changes to `tests/isolation/entry-points.mjs`,
  `package.json`, `src/app/invitations/action/route.ts` and `src/proxy.ts`.

### Parallel examples

| Stage | Tasks that can run together | Join point |
| --- | --- | --- |
| Setup | T001, T002, T003 | Before T004 |
| Foundation | T005–T009 | Before T010 |
| US1 | T014–T018, then T022 with T019–T021, then T024 and T025 after T023 | Before T026 |
| US2 | T028–T030 | Before T031 |
| US3 | T037–T039 | Before T040 |
| US4 | T045 and T046 | Before T047 |
| Across stories | US3 (T037–T044) alongside US2 T028–T030, on separate migration files | Reapply the full migration set on a fresh database before merging |
| Polish | T051, T052, T053 | Before T054 |

### Requirements and exit evidence

| Scope | Requirements | Tasks | Evidence |
| --- | --- | --- | --- |
| Isolation foundation | FR-009, FR-010, FR-011, FR-014 | T005–T013 | SC-003 |
| Vault ledger and screens | FR-001–FR-005, FR-008 | T014–T027 | SC-001, SC-002, SC-006 |
| Lifecycle isolation and alerts | FR-010–FR-013 | T028–T036 | SC-003, SC-004, SC-005 |
| Pay from and close | FR-006, FR-007 | T037–T044 | SC-002 |
| Access controls | FR-015–FR-018 | T045–T050 | SC-007, SC-008 |
| Accessibility, privacy, release | FR-019, Principle I | T051–T056 | SC-001, SC-007, SC-009 |

## Implementation strategy

1. **Foundation first.** Ship T001–T013 on their own. They harden the
   existing app before any new data type exists. Watch session-guard and denial
   metrics for a day ([rollout step 3](plan.md#rollout-and-recovery)).
2. **MVP.** Deliver US1 through T027 and validate Quickstart A1–A3 and A6.
   Vaults are usable with moves in and out.
3. **Increments.** Add US2 (isolation and alerts), then US3 (paying from and
   closing) and US4 (access controls), each behind its checkpoint.
4. **Release.** Run Phase 7 and keep the release pending until T055 and T056
   meet their criteria.
