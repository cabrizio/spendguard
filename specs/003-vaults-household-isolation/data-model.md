# Goal vaults and household isolation data model

[Plan](plan.md) · [Vault interface](contracts/vaults.md) · [Access interface](contracts/access.md) · [002 model](../002-household-cash-flow/data-model.md)

## Stored records

Every household record has a non-null `household_id` with cascading household
deletion and a composite unique key `(household_id, id)` for composite foreign
keys ([research §3](research.md#3-make-cross-household-references-impossible-in-the-schema)).
Amounts are integer USD cents up to 999,999,999 per value. Dates are household
calendar dates. Versions start at 1.

### Vaults

| Record | Key and fields | Invariants |
| --- | --- | --- |
| `goal_vaults` | `id`, `household_id`, `name`, `category`, `target_cents`, `target_on`, `starting_cents`, `starting_on`, `status`, `created_by`, `created_at`, `closed_at`, `closed_by`, `close_disposition`, `version` | Name trimmed to 1–60 characters. Unique on `(household_id, lower(name))` where `status = 'open'`. Category enum: holiday, home, car, emergency, education, other. Target 1–999,999,999. Optional `target_on` after local today when set or changed. Starting amount 0–999,999,999, dated on creation. Status `open` or `closed`. On close, disposition is `returned` or `released`. It records only the latest close for display. Account math uses the closing move's own `kind`. At most 20 open per household. |
| `goal_vault_moves` | `id`, `household_id`, `goal_vault_id`, `direction` (`in`, `out`), `kind` (`transfer`, `closing_returned`, `closing_released`), `moved_on`, `amount_cents`, `note`, `created_by`, `created_at`, `save_order`, `version` | FK `(household_id, goal_vault_id)`. Positive amount. Date from the 002 cash start through local today. Note trimmed, at most 80 characters. Allocate `save_order` from `cash_state.last_order` like income and expenses. Closing kinds are written only by `close_goal_vault`, always with direction `out`. A move's kind never changes after insert. Date floor narrowed: for an assumed cash start, transfers count as posted entries and starting amounts do not. |
| `expenses` (amended) | Adds nullable `goal_vault_id` | FK `(household_id, goal_vault_id)`. The vault must be open when a purchase is linked, unlinked, deleted or changes amount. Date, payee, category and description stay editable while the vault is closed. Changing the link counts as an edit. |

**Holding** of a vault = `starting_cents` + Σ in − Σ out − Σ linked expenses.
A close writes one `out` move for the remaining holding. Its kind is
`closing_returned`, which the account counts as money in, or
`closing_released`, which the account ignores. The kind is fixed on the move,
so reopening and closing again with the other choice adds a new move and
never changes an earlier one.

Every write keeps all holdings ≥ 0. Moves in must not exceed today's account
total. Evaluate both under the household lock after applying the change, so
concurrent writers serialize ([edge cases](spec.md#edge-cases)).

### Access and security

| Record | Key and fields | Invariants |
| --- | --- | --- |
| `private.access_events` | `id`, `household_id`, `kind`, `actor_id`, `subject_user_id`, `subject_email`, `occurred_at` | Append-only. Kinds: invitation_sent, invitation_revoked, invitation_accepted, invitation_refused, member_removed, member_left, ownership_offered, ownership_transferred, sessions_signed_out. Keep subject email only for invitation kinds. No amounts, tokens or links. Delete rows older than 13 months on insert. |
| `private.ownership_offers` | `household_id` (PK), `offered_to`, `offered_by`, `expires_at` | At most one pending offer. 48-hour expiry. Removed when accepted, cancelled, the recipient leaves or is removed, or the owner changes. |
| `private.step_up_challenges` | `session_id` (PK), `user_id`, `salt`, `code_digest`, `attempts`, `expires_at` | A new request replaces the row. Expires after 10 minutes or 5 failed attempts. At most 5 requests per user per rolling hour, counted in `private.step_up_requests(user_id, requested_at)`. |
| `private.step_up_grants` | `session_id` (PK), `user_id`, `expires_at` | 10 minutes from verification. Deleted with the session and on sign-out. |
| `private.invitation_failures` | `id`, `user_id`, `household_id` (nullable), `reason`, `failed_at` | Reasons: malformed, unknown, expired, revoked, used, wrong_address. Household set only when the token resolves to an invitation. |
| `private.security_denials` | `id`, `actor_id`, `request_kind`, `occurred_at` | Request kind from a fixed enum shared with the [entry-point manifest](research.md#4-inventory-every-entry-point-and-test-it-from-a-manifest). No household, record ID or payload. Delete rows older than 90 days on insert. |
| `private.mail_outbox` | `id`, `kind`, `recipient_user_id` (nullable), `operator` (boolean, default false), `household_id`, `params`, `created_at`, `claimed_until`, `attempts`, `sent_at`, `request_id` | Kinds: member_joined, member_left, member_removed, ownership_transferred, invitation_misuse, operator_denials. Store only names, aliases, kinds and times in `params`. Exactly one recipient: `operator` is true if and only if `recipient_user_id` is null, and only `operator_denials` rows set `operator`. Resolve the recipient address at send time. The operator address comes from Supabase Vault. |

The private tables sit outside exposed schemas. No role except the narrow
writers below can select from them.

## Authorization and writes

Follow the 002 pattern: a non-login, non-table-owning writer role per area
(`spendguard_vault_writer`, `spendguard_access_writer`) that inherits
`authenticated` RLS. Functions use a pinned empty search path and qualified
names. Revoke all default grants. Derive the actor from `auth.uid()`. Every
lock helper checks `private.cash_verified()` and `private.session_active()`.

| Operation | Owner | Vault creator | Other member | Everyone else |
| --- | --- | --- | --- | --- |
| Read vaults, moves, holdings | Yes | Yes | Yes | Denied |
| Create vault, move money in | Yes | Yes | Yes | Denied |
| Move out, pay from, edit target or date, close | Yes | Yes | Denied | Denied |
| Correct starting amount | Yes | Yes | Denied | Denied |
| Correct or delete a move | Any | Own moves | Own moves in | Denied |
| Reopen, delete a vault with no moves | Yes | Delete only | Denied | Denied |
| Read access list and activity | Yes | — | Denied | Denied |
| Remove member, revoke invitation, offer ownership | With step-up | — | Denied | Denied |
| Leave household | Denied | — | Yes | Denied |
| Accept ownership | — | — | If offered | Denied |

A member can still correct their own `out` move only while they remain
allowed to move money out of that vault.

Each vault command uses the [002 request replay](../002-household-cash-flow/data-model.md#authorization-and-writes).

1. Lock the household with `lock_cash_household`.
2. Check the replay.
3. Validate the input and permissions.
4. Write the rows.
5. Recheck holdings and the account total.
6. Advance `cash_state.revision`.

Direct table writes stay revoked. The amended `expenses` triggers enforce
the vault rules on every path, including the legacy `create_expense`,
`update_expense` and direct inserts. Those legacy paths may not set
`goal_vault_id`. Only the new expense commands may set it.

## Read models

### Account (amends 002)

Signed account activity is the 002 activity plus transfer rows.

- `+amount` for `out` moves of kind `transfer` or `closing_returned`
  (never `closing_released`)
- `−amount` for `in` moves
- expenses only where `goal_vault_id is null`

Statement rows gain kind `transfer` with the vault name, direction and author.
`cash_snapshot` returns `savedCents` (Σ open holdings) and `combinedCents`.
Monthly income and spending totals on the statement exclude transfers. Monthly
spending on the statement excludes vault purchases. Category totals still
include them.

### Forecast (amends 002 FR-011)

The three-month mean and the current month's actual spending exclude expenses
with a vault. All other 002 forecast rules are unchanged.

### Vault progress

- **Still to save** = max(0, target − holding).
- **Percent** = floor(holding × 100 / target).
- **Suggested monthly amount** = ceil(still to save / months), where months
  counts the calendar months from next month through the target month,
  inclusive. If the target month is the current month, use 1. Withhold the
  suggestion if the target date has passed or no date is set.

Compute with `bigint` in TypeScript from decimal strings, as 002 does.

| Holding | Target | Target on (today Apr 20) | Percent | Still to save | Suggested |
| ---: | ---: | --- | ---: | ---: | ---: |
| 30000 | 120000 | Jul 31 | 25 | 90000 | 30000 |
| 15000 | 80000 | — | 18 | 65000 | — |
| 500000 | 1200000 | — | 41 | 700000 | — |
| 20000 | 120000 | Jul 31 | 16 | 100000 | 33334 |
| 120000 | 120000 | Jul 31 | 100 | 0 | 0 |

### Access activity

`household_activity(target, before)` is a definer function for the verified
owner only. It returns up to 50 events older than the optional `before` cursor,
newest first, with actor and subject aliases, kind and time, plus a `next`
cursor while older rows remain. Every event from the last 12 months is
reachable by paging.
It never returns another household's rows, even to someone who owns both.

## Upgrade and recovery

Additive migrations only. `goal_vault_id` is nullable with no backfill, so
002 totals are unchanged until a vault exists. Verify on a populated disposable
database that `cash_snapshot`, category totals and forecasts match before and
after the migration for households without vaults. Enabling the restrictive
`session_active` check is the one behavior change for existing sessions.
Test that live sessions keep working and that revoked ones fail. See the
[rollout plan](plan.md#rollout-and-recovery).
