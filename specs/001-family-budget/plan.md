# Implementation plan · 001-family-budget

[Specification](spec.md) · [Architecture](../../docs/architecture.md) · [Model](data-model.md) · [Tasks](tasks.md)

Deliver a browser-first shared budget in independently testable slices. The
current deliverable is the scaffold. Use Node 24, Next.js App Router, strict
TypeScript, Tailwind 4, shadcn/ui and Supabase Auth and PostgreSQL. Reuse the
single application and database until scale requires otherwise.

## Constitution check

- Privacy — restrict every table with grants and RLS. Test access as anonymous,
  owner, member, former member and stranger. Verify real sessions before release.
- Balances — parse integer cents, test rounding rejection and overspending.
  Add date and retry cases with the persistent ledger.
- Control — distinguish the disposable demo. Require confirmation and conflict
  handling before adding private edits.
- Accessibility — keyboard, focus, text alternatives and 320px checks for each flow.
- Traceability — link each implementation task to a story and an acceptance check.
  No exceptions proposed.

## Delivery sequence

1. Scaffold the app and policy tests. Run npm run check and the manual demo
   check in the [quickstart](quickstart.md).
2. US1 establishes identity and tenancy. Use two local accounts to test
   direct Data API access before funding any category.
3. US2 and US3 implement the monthly plan and ledger. Test the $700 example,
   conflicting edits, duplicate retries and month boundaries on seeded data.
4. US4 adds invitation transactions and removal. Include concurrency tests.
5. US5 adds filtering and overrun feedback. Exercise the success criteria
   with representative users before release. Track results alongside the spec.

## Risks and rollback

Recheck permissions after schema changes. Aggregate in PostgreSQL so paging
does not truncate totals. Do not mix samples into failed queries. Roll out
additive migrations before dependent UI. Roll back the UI independently and
repair the schema forward per the architecture recovery plan.

### T005 authentication slice

Use Supabase email links with PKCE for both registration and returning accounts. Deliver
only to Mailpit locally. Test the public and protected routes, link delivery,
retry, refresh and logout in Chromium. A same-origin POST handler owns session
changes. Refresh cookies in proxy and verify the user again on the server
before querying households through RLS. Keep session responses private.

### T006 household selection

Use an authenticated server action to create households. Derive ownership from
the caller's session. Source the zone selector and write validation from PostgreSQL.
Generate TypeScript types from the migrated local public schema. Resolve the URL
selection against RLS-visible households and fetch one invoker-rights monthly
summary with half-open date bounds. Test invalid input, membership changes and
month boundaries in PostgreSQL, then create and switch as two local browser users.

### T007 owner budget forms

Link the household summary to /budget with a household ID and calendar month.
Use the household_month function for the default month. Read up to five rows
under RLS and total their integer cents. Recheck the user and ownership in a
server action, validate the period, enum and USD input, then upsert a single
row by its composite key. Refresh the budget and household summary on success.
Test parsing and year rollover, direct database role restrictions, and real
owner and member sessions against the local stack.

### T008 database ledger

Validate dates at write time against the household calendar. Use a stable
creation ID for retries. Restrict changes to functions that compare the
expected version in the write itself and still run under row-level security.
Compute signed monthly and category balances in PostgreSQL before pagination.
Keep the existing current-month API compatible. Exercise migrations in PGlite
and verify the local Supabase stack and generated types before T009.

### T009 private expense screens

Render a protected monthly ledger with paged details and the T008 monthly
aggregate. Use a same-origin JSON POST handler for versioned writes with
the caller’s verified Supabase session. Keep drafts in memory and reuse
the creation UUID after network errors. Navigate to the purchase month
after confirmation. Test two users, competing edits, a lost response,
deletion and reloaded balances with local Supabase and Chromium.

### T010 household sharing

Write policy and live concurrency tests first. Serialize access changes per
household. Restrict operations to functions that verify the caller against
Auth and update membership and invitation state in a single transaction.
Send opaque links through Mailpit locally and a configured mail provider
for hosted deployments. Carry the invitation through email sign-in with a
short-lived HTTP-only cookie and require explicit acceptance. Test with two
browser sessions and verify that removal preserves expense attribution.

### T011 spending review

Use the existing monthly_category_totals function under RLS for both private
views. Sum exact cents across the five categories. Query filtered purchases
separately with the same stable ordering and page size on both routes.
Show explicit balance text alongside bounded progress bars. Exercise exact,
over, zero and unset limits, keyboard access, invalid filters, member access
and a category spanning multiple pages at 320px and desktop sizes.

### T012 release verification

Exercise the local Data API directly with publishable credentials, then run
keyboard and accessibility checks in Chromium against the signed-in pages
and the demo. Correct failures and rerun the regression suites. Prepare a
repeatable moderator workflow and score only observed human attempts. Record
outcomes and remaining release work in the feature directory.
