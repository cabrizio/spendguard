# SpendGuard architecture

## Boundaries and current state

The application is a single Next.js App Router deployment with a Supabase project
per environment. This keeps authorization close to the data and avoids maintaining
a separate API server. The initial route is a static sample with interactive React
state. It never authenticates, stores personal information or calls Supabase.
The separate /auth flow opens /households for creation, selection and
current-month totals. The household query parameter identifies the selection.
An absent parameter selects the first visible household by name and ID. An
explicit selection must match an RLS-visible row, even on reload.

```mermaid
flowchart LR
  A[Browser] --> D[Sample dashboard in memory]
  A -->|Private pages| N[Next.js server]
  N -->|User session| S[Supabase Auth]
  N -->|User JWT| R[PostgREST]
  R --> P[(Postgres with RLS)]
```

- **UI.** Server components own authenticated reads. Client components
  handle forms and filters. Keep Tailwind tokens in src/app/globals.css and
  shadcn components in src/components/ui. Self-host fonts. Keep demo state
  separate from private routes even when configuration or a query fails.
- **Session.** A same-origin JSON POST starts email sign-in or signs out the
  current browser. Supabase sends a one-time link. The callback exchanges its
  code using the requesting browser’s PKCE verifier and redirects to
  /households or /invitations/accept for a staged invitation. Exclude callback URLs from logs. Session cookies are HTTP-only,
  SameSite=Lax and secure on HTTPS. Keep authenticated operations server-side.
  Next.js proxy refreshes cookies and gates navigation. The household page
  verifies identity with Auth again and reads with the caller’s session under
  RLS. Mark private responses uncached. Use a publishable key only.
- **Data.** The Supabase Data API applies PostgreSQL grants and row-level
  security (RLS) even for direct calls. See the [schema](../specs/001-family-budget/data-model.md).
  Migrations are the source of truth for src/lib/supabase/database.types.ts.
  The creation action verifies the caller, keeps a stable form ID for retries
  and lets PostgreSQL set the owner from auth.uid(). The household_month
  function sums expenses and limits as the caller, independently of pagination.
  Use separate projects for local,
  staging and production. Keep elevated access out of request handlers.
- **Operations.** Run migrations against a disposable local stack first, take
  a backup before production changes and use a reviewed forward repair or
  restore to a separate database after failure. Track error class, request ID
  and latency only. Never log request bodies, raw database errors or auth cookies.

## Monthly category limits

The protected /budget and /expenses routes share a server-side ledger query.
It verifies the session, checks household visibility under RLS and reads all
five rows from monthly_category_totals. It sums planned and spent cents with
BigInt. The budget displays exact differences and caps only the visual bars.
A saved zero uses an empty or full bar depending on whether there is spending.
An unset limit has no bar and contributes zero to the plan.

The budget server action checks ownership again and validates the month,
category and decimal amount. It upserts one row using the household,
month start and category as its key.
The existing owner policy applies to both inserts and updates. Only a confirmed
save refreshes the budget, expenses and household summary.

## Private expenses

Both routes validate the optional category against the database enum. Only
the detail query applies this filter, before ordering by descending date
and ascending UUID and fetching one extra row to detect the next page of 25.
Category and month changes start at page one. The filter persists in the URL.
The server labels purchases by the viewer, owner or a stable household-specific
member alias. Only owners and creators see edit controls on /expenses.

The editor keeps its draft and creation UUID in memory. A same-origin JSON
POST to /expenses/write verifies the session, validates input and invokes
the appropriate database function. Only a confirmed response navigates to
a fresh ledger for the saved month. An interrupted request leaves the draft
open for retry. A version conflict requires a reload. Deletion requires a
separate confirmation in the editor.

## Monthly read and write path

1. Verify the session. Resolve household membership on every request.
   Return a generic unavailable response for unknown or inaccessible IDs.
2. Select the local calendar month in the household's IANA time zone. Use
   date-only bounds [month start, next month start). The invoker-rights
   functions `monthly_category_totals` and `monthly_totals` aggregate all
   visible purchases independently of detail pagination. `household_month`
   calls the same aggregate for the current month.
   Order details by date descending and ID for stable pagination.
3. Accept decimal strings and convert to integer cents without multiplication of
   decimal floats. Use bigint sums and serialize as strings if unsafe in JS.
   Display currency with Intl. Clamp progress bars only. Preserve negative balances.
4. Call `create_expense` with a stable UUID. A retry succeeds only for the
   creator’s matching, unedited row. The database trims payees and checks
   dates against the household calendar on inserts and edits.
5. Call `update_expense` or `delete_expense` with the last known version.
   Each function checks the version in the write statement. Its non-login
   owner inherits authenticated RLS policies and uses the caller’s JWT.
   Direct updates and deletes are revoked from authenticated users. A missing,
   inaccessible or stale row returns the same HTTP 409. Reload before editing
   again. Refetch affected months after confirmation.

## Household invitations

Owners use /invitations for the selected household. A same-origin POST to
/invitations/action checks the Auth session and uses its JWT for database
operations. The application generates 32 random bytes, sends the hexadecimal
token by email and stores its SHA-256 digest in a private table. Mailpit
captures local messages. Hosted delivery uses the configured HTTPS origin
and Resend. Delivery errors trigger a revocation attempt scoped to the new ID.

The email link carries its token in a fragment. The public /invitations/join
page removes the fragment and posts it to stage a 30-minute HTTP-only,
SameSite=Lax cookie, secure on HTTPS. The sign-in callback uses only fixed
destinations. An explicit confirmation bound to both the account and staged
link prevents a stale tab from accepting a different invitation.

The database functions use a pinned search path and restricted execution
grants. They check ownership or the current verified email in auth.users.
Writes lock the household row. Redemption checks expiry and state under
that lock and commits consumption together with membership. The owner list
contains only pending invitations and current members. Direct membership
writes remain unavailable to application users. Removal preserves ledger
attribution. Existing RLS policies enforce loss of access on the next query.

## Verification

Run the fast migration and policy suite with PGlite for each change. Its auth
schema is a test double. Also run the migration on local Supabase and exercise
real authenticated Data API requests before shipping private pages. Test UI
states at narrow and wide sizes, by keyboard, and with failed saves. Release
criteria live in the [MVP specification](../specs/001-family-budget/spec.md).
