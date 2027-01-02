# Goal vaults and household isolation design decisions

[Plan](plan.md) · [Clarified requirements](spec.md#clarifications) · 2026-12-30

The [constitution](../../.specify/memory/constitution.md), the
[002 ledger](../002-household-cash-flow/data-model.md) and the
[invitation functions](../../supabase/migrations/20261228000400_household_invitations.sql)
allow an additive design. The review found no exception needed. These are
design decisions to verify during implementation.

Naming: code uses **goal vault** (`goal_vaults`, `goal_vault_moves`) so it is
never confused with Supabase Vault, the database secret store used in §7.

## 1. Vaults as a second ledger beside the account

**Decision.** Store vaults and their moves in new tables. A move into a vault
is an account debit and a vault credit. A move out is the reverse. A purchase
paid from a vault keeps its row in `expenses` with a nullable `goal_vault_id`.
Derive every balance in SQL from these rows, as 002 does. Persist no balances.

**Rationale.** 002 derives cash from openings, income and expenses under one
household save order and revision. Transfers are a third account row kind
in the same order, so running balances, backdating and the five-second refresh
work unchanged. Keeping vault purchases in `expenses` preserves category
totals, budgets, author rules and the existing editor. Only the account sum
and the forecast average need to skip them (see §2).

**Alternatives.** Storing purchases from a vault as vault moves would hide them
from category budgets. A materialized holding column needs repair on every
backdated edit and invites drift that SC-002 forbids.

## 2. Amend the 002 read models in place

**Decision.** In `cash_snapshot`, the account total and statement rows exclude
expenses with a vault and include transfers. The forecast's three-month mean
excludes expenses with a vault. `monthly_category_totals`, `monthly_totals` and
`household_month` stay unchanged and keep counting every purchase.

**Rationale.** This implements FR-005 and FR-006 with the smallest change and
keeps 002 acceptance examples valid for households without vaults. Existing
tests become regression checks. Add new cases where a vault purchase is present.

**Alternatives.** A separate snapshot function for households with vaults would
fork the statement logic and double the surface for isolation tests.

## 3. Make cross-household references impossible in the schema

**Decision.** Give every new table a composite unique key `(household_id, id)`.
Reference vaults with composite foreign keys `(household_id, goal_vault_id)`
from moves and expenses. Add the same pattern to new private tables. Keep RLS
on every table and the household lock on every write.

**Rationale.** RLS stops a stranger reading or writing rows. It does not stop
Alex, who belongs to Maple and Birch, from attaching a Birch expense to a Maple
vault, because both rows are visible to Alex. A composite foreign key makes
that state unrepresentable, whatever path writes it, including direct Data API
calls (US2-3, FR-010).

**Alternatives.** Trigger-only checks are easy to miss when a new write path is
added. Application checks do not cover direct API calls.

## 4. Inventory every entry point and test it from a manifest

**Decision.** Add `tests/isolation/entry-points.mjs`, a manifest listing every
route handler action, page loader, server action, RPC and table grant that
reads or changes household data, each with a sample request builder. Two
suites use it.

- **Completeness.** Enumerate `src/app/**/route.ts` methods and `"use server"`
  modules from the file system, and functions executable by `authenticated`
  plus tables granted to it from `pg_catalog`. Fail if anything is missing
  from the manifest, or the manifest names something that no longer exists.
- **Denial.** For each entry, run as a stranger, a former member, an unverified
  account and a dual member mixing households. Use real IDs from the victim
  household. Compare the status, safe error code and body with the response
  for a random nonexistent ID. Assert the victim's revision and row counts are
  unchanged.

Run the database part on PGlite in `npm test` and the route part on local
Supabase in `npm run test:live`.

**Rationale.** FR-014 requires that a new entry point without checks fails
release verification. Deriving the list from the code and catalog, rather than
from memory, is what makes that enforceable. The existing
[authorization suite](../../tests/auth/authorization.mjs) becomes one consumer.

**Alternatives.** Hand-written tests per feature drift as features are added.
A static lint on SQL cannot see route handlers.

## 5. Enforce live sessions in the database

**Decision.** Add `private.session_active()`. It is a definer helper that
returns true only if `auth.jwt() ->> 'session_id'` names a row in
`auth.sessions` for `auth.uid()` that has not expired. Add it to the
existing restrictive `verified_household_access` policy and to
`lock_cash_household`. Sign-out of other devices calls Supabase Auth
`signOut({ scope: 'others' })` from the server.

**Rationale.** [JWTs last 3,600 seconds](../../supabase/config.jsonc). Revoking
refresh tokens alone leaves a stolen access token usable for up to an hour.
Every household read and write already passes the restrictive policy, and
polling runs every two seconds. Checking the session row ends other devices
within seconds (FR-018, US4-5). The PGlite auth double gains
`auth.sessions` and a `request.jwt.claims` setting.

**Alternatives.** Shortening JWT expiry to 60 seconds multiplies refresh
traffic and still leaves a one-minute window. Proxy-only checks miss direct
Data API calls.

## 6. Owner step-up with an app-issued code

**Decision.** `POST /invitations/action` with `requestCode` generates a
6-digit code with `crypto.randomInt`. It stores a salted SHA-256 digest in
`private.step_up_challenges`, bound to the user and session, and emails the
code with the existing mailer. `verifyCode` checks the code with a constant-time
comparison in SQL. It counts attempts and, on success, writes
`private.step_up_grants(session_id, user_id, expires_at = now() + 10 min)`.
`remove_member`, `revoke_invitation` and `offer_ownership` call
`private.require_step_up()` before acting.

**Rationale.** Supabase `reauthenticate()` nonces only work for password
changes. Using a second email OTP sign-in would reuse the sign-in template,
change the 3,600-second OTP expiry for normal sign-in, and cannot enforce five
wrong entries per code. An app-issued code matches FR-017 exactly. Binding the
grant to `session_id` makes it per device and lets sign-out revoke it.

**Alternatives.** TOTP or passkeys are out of scope (spec assumptions). A
confirmation dialog alone is the option the clarification rejected.

## 7. Durable security emails through a database outbox

**Decision.** Membership changes, ownership transfers and invitation misuse
insert a row into `private.mail_outbox` in the same transaction. Operator
alerts from §8 use the same outbox. A `pg_cron` job runs every 30 seconds.
It claims unsent rows with `for update skip locked`, renders plain-text
messages from fixed templates and posts them to the mail provider with `pg_net`.
The next run marks sent rows from `net._http_response` and retries failures
with backoff for 24 hours. The provider key and sender live in Supabase Vault.
Locally the job posts to Mailpit inside the Supabase Docker network.

Step-up codes are not sent this way. The app sends them synchronously, like
invitations, so the plaintext code never touches the database.

**Rationale.** The Next 16 docs (`node_modules/next/dist/docs/app/api-reference/functions/after.md`,
`.../guides/background-jobs.md`) state that `after()` is best-effort and should
not be used for emails. A failed or aborted request must still alert the owner
within five minutes (SC-008), including when the actor is an attacker who never
returns. An outbox written in the membership transaction cannot be skipped.
Running delivery in the database keeps elevated credentials out of request
handlers, as [the architecture](../../docs/architecture.md) requires.

**Verify early.** Confirm `pg_cron` and `pg_net` on the hosted plan and that the
local database container can reach Mailpit. If local reachability fails, a
test-only script drains the outbox through the app mailer, and hosted
delivery stays in the database.

**Alternatives.** Workflow SDK adds a dependency and platform-specific run
storage. A cron route in Next needs a service credential in the app. Draining
on later user requests misses households where nobody returns.

## 8. Record denials at the app boundary

**Decision.** Route all household routes through a shared `guardHousehold()`
helper in `src/lib/security/`. On a denied or not-found outcome it calls the
`record_denial(kind)` RPC as the caller. The helper uses a fixed request-kind
enum and inserts into `private.security_denials`. When the caller reaches 20
denials in 10 minutes, it enqueues one operator alert per person per hour. The
response is computed before recording and never depends on it. Rows older
than 90 days are deleted opportunistically on insert.

**Rationale.** A PostgreSQL exception rolls back any insert in the same
transaction, so denial logging cannot live inside the failing function. Doing
it at the boundary covers every app route and RPC failure without changing what
the requester sees (FR-010). The helper also becomes the single place the
entry-point manifest (§4) checks.

**Limitation.** Direct Data API reads that RLS filters to zero rows cannot be
told apart from empty results and are not logged. They still disclose
nothing. Record this in the release notes.

**Alternatives.** Database audit extensions log full statements, which would
include amounts and payees and violate Principle I.

## 9. Invitation hardening and household lifecycle

**Decision.**

- Tighten `issue_invitation` to 10 per household per rolling 24 hours.
- Replace exception-based redemption failures with a status result from a new
  `redeem_invitation_v2`, so failures persist in `private.invitation_failures`.
  The app also records malformed tokens there. Five failures in 15 minutes
  block that person for 15 minutes with `PT429` and a `retryAt`.
- Three failures in an hour that resolve to one household's invitation enqueue
  one owner alert per hour.
- Add `leave_household`. Ownership transfer uses `offer_ownership` (owner,
  step-up) and `accept_ownership` (recipient). The offer expires after 48 hours
  and can be cancelled. Acceptance swaps `households.owner_id` and the
  membership rows under the household lock.

**Rationale.** These follow the existing locked, definer-function pattern with
a pinned search path and keep direct membership writes unavailable.

**Alternatives.** An owners table with roles would allow several owners,
contradicting FR-016.

## 10. Reuse polling for vault screens

**Decision.** Vault writes advance the household `cash_state.revision`. The
vault list and detail use a `POST /vaults/snapshot` endpoint with the same
conditional 204 protocol, two-second poll and scope rules as
`/account/snapshot`.

**Rationale.** One revision per household keeps account and vault figures
consistent after a transfer, which changes both. Local startup still excludes
Supabase Realtime, as in 002 §3.

**Alternatives.** A vault-only revision could show a new vault holding beside a
stale account total.
