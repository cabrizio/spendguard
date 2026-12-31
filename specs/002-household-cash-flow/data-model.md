# Household cash flow data model

[Plan](plan.md) · [Interfaces](contracts/account.md) · [Existing model](../001-family-budget/data-model.md)

## Stored records

All additions belong to one `households.id` via a non-null `household_id`
with cascading household deletion. Store USD cents as integers up to
999,999,999 in magnitude per entry. Use finite calendar dates, a server
timestamp for creation, and UUIDs for actors and transaction IDs. Removing
a membership preserves that person's confirmed entries and attribution.

| Record | Key and fields | Invariants |
| --- | --- | --- |
| `account_openings` | Primary key `household_id`, `effective_on`, signed `amount_cents`, `version` | Optional. One owner-controlled starting point through local today. Explicit zero differs from absent. |
| `income_payments` | UUID primary key `id`, `household_id`, `received_on`, `kind`, `amount_cents`, optional `description`, `created_by`, `created_at`, `save_order`, `version` | Salary or extra. Positive amount received through local today. Trim description to null if empty, reject over 80 characters. |
| `expenses` | Existing `id`, `household_id`, `spent_on`, `category`, `payee`, `amount_cents`, `created_by`, `created_at`, `version` plus immutable `save_order` | Preserve [MVP expense rules](../001-family-budget/data-model.md), defaults, creator rules and budget queries. |
| `salary_expectations` | Primary key `household_id` + `month` (first day), `amount_cents`, `version` | Owner-maintained nonnegative monthly total, zero allowed. Absence means unknown. No posted income side effect. |
| `cash_state` | Primary key `household_id`, bigint `last_order` and `revision` | Shared ordering counter and change signal. Default both to zero. No stored financial total. |
| `private.cash_requests` | Primary key `household_id` + `actor_id` + `request_id`, `command_digest`, `operation`, `result` | Successful commands only. Bind the normalized digest to the verified actor and request UUID. Store only the affected key and version or import counts in the result. Never store original request bodies. |
| `private.import_sources` | Primary key `household_id` + `source_token`, original `entry_kind` and `entry_id` | Unique claim for a confirmed source row with its ledger kind and UUID. Keep its nonfinancial marker through edits and deletion so replay cannot resurrect a purchase. |

Index payments by household, received date and save order. Keep the existing
expense index for reverse date paging. Add household, date and save order for
ascending statement reads on expenses. Index match searches by household,
date and amount on each ledger if representative query plans warrant it.
Return all totals, counters and order values as decimal strings.

## Authorization and writes

Enable RLS and explicitly revoke default grants on every new table and function.
Grant authenticated callers read access to visible public records through the
household visibility policy. Keep private tables outside exposed schemas. Apply
household and actor policies there too. No direct client writes to new tables,
counters, source claims or version columns.

| Operation | Owner | Current member | Everyone else |
| --- | --- | --- | --- |
| Read shared ledger, total, expectations or forecast | Yes | Yes | Denied |
| Set opening or salary expectation | Yes | Denied | Denied |
| Record income, purchase or import | As self | As self | Denied |
| Edit or delete a posted entry | Any | Own | Denied |
| Inspect an unconfirmed PDF | Own device only | Own device only | Denied |

Use invoker rights for public reads. For restricted writes and private metadata
adopt the existing non-login, non-table-owning writer pattern. Give the writer
only required privileges and no RLS bypass. Pin an empty search path and use
qualified names. Apply creator and owner checks in RLS as well as command validation.
Revoke public and anonymous execution. Restrict internal helpers to their
calling roles. Verify confirmed identity from Auth, derive actor from `auth.uid()`
and never accept an owner flag. The server uses the caller's session. For
database identity checks use a narrow helper returning only the current
caller's verification status. Keep Auth tables inaccessible to app roles.
Include confirmed and unconfirmed identities in the PGlite Auth fixture.

1. Serialize per household before touching entries. Use a private lock helper
   for the same household row used by membership changes. The existing
   `private.lock_owned_household` is owner-only. The new helper must admit
   current members, lock only an authorized row, then check membership again
   after waiting. Isolate any privilege needed solely for the row lock from
   ledger writes. Bind direct expense inserts to the same guard via a trigger.
   Acquire the guard before child locks in existing update/delete routines too.
2. Check request replay after authorization. Same actor, household, ID and
   canonical validated command return the original result. Conflicting reuse
   fails. Compute the digest in PostgreSQL over normalized operation, target,
   versions, fields and ordered selections. Never retry by issuing a new ID
   after an unknown outcome. Keep the existing expense RPC signatures and
   matching-create semantics for compatibility.
3. New versions start at 1. Opening and expectation creation require expected
   version 0. Updates and deletions compare the expected version in the write.
   Increment on each edit. Never change identity, author, creation time or
   order on edit. Opening saves also compare the preview's revision and date.
4. Allocate the next household order on inserts in either ledger, including
   direct purchases, in file order within a batch. Disallow caller-supplied
   order. Gaps are harmless. After actual financial inserts, changes and
   deletions, advance the revision in the same transaction, including expectation
   and opening changes. No-op replays need no revision change.
5. For imports, follow the [confirmation protocol](contracts/pdf-review.md).
   Save all entries, claims, request result and counter changes together or
   roll everything back. No PDF, preview, unselected row or account number is
   a persistent entity.

## Read models

Use one stable statement per authorized snapshot, anchored on a visible
household row. An inaccessible household returns no row, never a zero total.
Derive local today from the statement timestamp and household IANA zone.
Use half-open calendar periods. Distinguish two dates.

- **Cash start** is the explicit opening date, otherwise the earliest posted
  entry with an assumed zero balance. With no entries or opening show assumed
  zero and no history. Earlier activity stays available to budgets and history.
- **History start** is the earliest non-null opening date, expense date or income
  date. Exclude expectations. Recompute after backdating and deletion.

### Statement and account

Combine expenses as debits and received income as credits with `UNION ALL`.
Cash today is opening cents plus signed activity from cash start through today.
Use exact wide sums. For the selected month compute the balance strictly before
the later of cash start and month start. Add a cumulative sum over the month's
eligible rows ordered by date and save order with a row-based window.
Return 25 rows per page plus a continuation indicator **after** calculating
all running balances and full-period totals. A month preceding an explicit
start shows an explanation. A partial first month shows its actual start.
A later empty month carries the prior balance. The household's current cash
figure is independent of page, selected month and filters.

### Forecast

> **003 amendment (spec 003 FR-006).** Purchases paid from a goal vault
> (`expenses.goal_vault_id is not null`) do not draw on the account. Exclude
> them from history start, the three-month mean and current actual spending.
> They still count in category budgets. Implemented by 003
> `20261230000700_vault_purchases.sql` on top of 002's forecast inputs (003
> T044).

Read three consecutive complete months preceding the local current month.
A month whose first day predates history start is incomplete. Missing history
gives three unavailable periods. For a covered month with no expenses use
zero. Include purchases before an explicit cash start in spending history.
Read the full current month's actual salary and expenses through today, plus
expected salaries for this and next month, separately from the account total.

Convert exact cent strings to TypeScript `bigint`. For nonnegative spending
compute `(sum + 1n) / 3n` once. For example, 450001 cents yields 150000 and
450002 yields 150001. Preserve missing inputs as null with reasons.

| Output | Calculation when inputs exist |
| --- | --- |
| Spending estimate | Mean of all three covered months |
| Next net | Next expected salary − mean |
| Current salary due | Maximum of zero and current expected salary − received salary |
| Current spending left | Maximum of zero and mean − current expenses |
| Next opening | Current cash + salary due − spending left |
| Next closing | Next opening + next net |

Only the two remaining amounts have a zero floor. Extra income already affects
cash. It neither reduces salary due nor recurs. Keep net available even if
current expected salary is missing. All projections are read-only.

## Upgrade and recovery

Backfill immutable orders once under a write lock, using `created_at, id`
within each household. Initialize counters to the maximum assigned value,
including an empty-household path for future first writes. Enforce non-null
orders after the backfill. Historical timestamp ties use UUID order because
their original order is unavailable. Leave all existing IDs, values, category
aggregates and expense list ordering intact. Compare pre/post counts, sums,
permissions and versions on a populated disposable database. See the
[rollout and recovery plan](plan.md#rollout-and-recovery).
