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

## Household cash flow (feature 002)

Feature 002 adds a shared account statement, PDF review and a next-month
forecast. Its [specification](../specs/002-household-cash-flow/spec.md),
[data model](../specs/002-household-cash-flow/data-model.md) and
[contracts](../specs/002-household-cash-flow/contracts/account.md) are the
reference. Its release status is tracked separately in
[release.md](../specs/002-household-cash-flow/release.md) and does not
change the demo or the feature 001 release.

### Routes

| Route | Purpose |
| --- | --- |
| `/account?household=&month=&page=` | Protected statement, income and opening editors, and the forecast |
| `/account/import?household=` | Protected on-device PDF review |
| `POST /account/snapshot` | Summary or statement snapshot, with a 204 for an unchanged validator |
| `POST /account/write` | `previewOpening`, `setOpening`, `setExpectation`, `createIncome`, `updateIncome`, `deleteIncome` |
| `POST /account/matches` | Duplicate check from row keys only, no writes |
| `POST /account/import/confirm` | One atomic confirmation of reviewed rows |

All four POST routes share [one guard](../src/app/account/request.ts): a
same-origin JSON body up to 1 MiB, a verified and confirmed session, the
page's original user ID, current household visibility and a strict field
list. Responses are `private, no-store` and errors carry only a safe code.
`proxy.ts` gates `/account` and `/account/import`.

### Permissions

| Action | Owner | Member | Anyone else |
| --- | --- | --- | --- |
| Read statement, account total, expectations and forecast | Yes | Yes | Denied |
| Set the opening balance or a salary expectation | Yes | Denied | Denied |
| Record income, purchases or imports | As self | As self | Denied |
| Edit or delete a posted entry | Any | Own | Denied |

New tables enable RLS and revoke default grants. Authenticated users may only
read through the household visibility policy. Writes go through
`security definer` wrappers owned by the non-login `spendguard_cash_writer`,
which inherits caller RLS and has no bypass. Each write locks the household,
rechecks membership after the wait, replays a successful request with the
same digest and compares the expected version in the write itself. Request
receipts and import claims live in the unexposed `private` schema.

### Refresh

The [refresh hook](../src/components/use-account-snapshot.ts) polls every
two seconds with one request in flight and sends the last `revision` and
`today` as a validator. The database returns `unchanged` only for the same
user, household, selection, revision and local date, so a switched session or
removed member never reuses a view. Saves, focus, reconnect, page restore and
day changes refresh immediately. On 401 or 403 the hook clears private data
and drafts.

### PDF review

PDF.js 6.5.438 runs in a same-origin worker loaded on file selection. Limits
are 10 MiB, 50 pages, 500 rows and 30 seconds, rejected without truncation.
Encrypted, image-only, malformed and unsupported layouts are refused. Bytes,
filenames and page text stay on the device. The server receives row keys for
matching and only the reviewed rows at confirmation. Source claims are scoped
to the household, so identical rows in two households never block each other.

### Forecast

[`cash_snapshot`](../supabase/migrations/20261229001000_forecast_opt_in.sql)
adds raw inputs to statement views that pass `"forecast": true`, which the
server loader always does: history start, the three household
months before the current one, this month's salary and spending through
today, and both salary expectations with versions. The server applies the
pure [calculation](../src/lib/cash-flow/forecast.ts) once and sends six
outputs as exact cent strings. Assumptions:

- The window follows the household's local date only, never the selected
  statement month, page, filters or budgets.
- A month counts only if history starts on or before its first day. A
  partial or missing month withholds the average and every dependent figure.
  An older month is never substituted. A tracked month without purchases is
  $0.00.
- The mean of three totals is rounded once to the nearest cent. Salary still
  due and spending still to come floor at zero. Extra income is already in
  cash and never recurs.
- Unset expectations are `null` with a reason. A saved $0.00 is a value.
  Expectations never post income, change cash or touch budgets.

### Local commands

| Command | What it checks |
| --- | --- |
| `npm test` | PGlite migrations, policies, adapters, forecast arithmetic and upgrade rehearsal |
| `npm run db:check` | Local services, anonymous denial and missing migrations in the shared volume |
| `npm run test:forecast` | `setExpectation`, forecast snapshots and two browsers |
| `npm run test:currency` | Spec 003 EUR journeys in two browsers |
| `npm run test:authorization` | Live Data API isolation for every 001 and 002 read and write |
| `npm run test:accessibility` | Keyboard walkthrough and axe WCAG 2.2 AA scans at 1280 and 320 pixels |
| `npm run test:live` | Every live suite against `npm run dev:local` |

All worktrees share one local database volume. Run `npx supabase migration up`
after switching to a branch with new migrations.

### Release conditions

Deploy the 002 migrations before the application. Without the opt-in flag
`cash_snapshot` returns the pre-US3 statement, so the previous build keeps
working and stays a rollback target. Release still waits for the
five-volunteer SC-004 observation recorded in
[release.md](../specs/002-household-cash-flow/release.md).

## Goal vaults (003)

`/vaults` lists a household's savings goals. Moving money into a vault is a
transfer out of the account and moving it out is a transfer back. Both appear
on the statement but never as income or spending. A purchase can be paid from
a vault through `/expenses/write` (`createPurchase`, `updatePurchase`). It
keeps its category budget but draws on the vault, not the account. All
balances are derived from rows in the invoker-rights views
`goal_vault_holdings` and `household_accounts`. Composite foreign keys
`(household_id, goal_vault_id)` make cross-household links impossible on every
path. Commands run under the non-login `spendguard_vault_writer` with the 002
lock and request replay. See [spec 003](../specs/003-vaults-household-isolation/spec.md).

`cash_snapshot` adds `savedCents` and `combinedCents` only for selections with
`"vaults": true`, which the server loader always sends. Earlier builds keep the
exact 002 shape. Purchases paid from a vault stay out of the forecast's
history, source months and current spending, but still count in category
budgets.

## Isolation and session guard (003)

- **Live sessions.** `private.session_active()` requires the JWT's
  `session_id` to name a live row in `auth.sessions`. `private.cash_verified()`
  (used by every household policy and lock) includes it, so "Sign out of other
  devices" ends access on the next request, including direct Data API calls.
- **One guard.** Household JSON routes use `guardHousehold()`
  (`src/lib/security/guard.ts`). Missing and inaccessible records take the same
  path and return the same 403. Denials are recorded afterwards through
  `record_denial(kind)` into an operator-only log (no household, record or
  payload, 90 days). Pages record through `notePageDenial()` after rendering.
  Direct Data API reads that RLS filters to zero rows are not logged.
- **Entry-point manifest.** `tests/isolation/entry-points.mjs` lists every
  route, server action, page, function and table grant. The completeness suite
  compares it with the code and `pg_catalog`, and the denial suites drive every
  entry as a stranger, a former member, an unverified member, a revoked
  session and a dual member who mixes households. A new entry point without a
  manifest entry fails `npm test`.

## Household access and security emails (003)

Owners confirm removals, revocations and ownership offers with a 6-digit
code. The app generates it, emails it and stores only
`sha256(STEP_UP_SECRET || salt || code)`. The database holds the same key in
Supabase Vault (`step_up_key`), so a client cannot mint a digest for a code it
chose. A verified code grants ten minutes on that session only. Members can
leave. Ownership moves only when the owner offers it and the member accepts.
Access activity is append-only, owner-only and paged 50 at a time.

Security emails (member joined, left or removed, ownership transferred,
invitation misuse, operator denial alerts) are written to
`private.mail_outbox` in the same transaction as the event. A `pg_cron` job
sends them every 30 seconds through `pg_net`, reading the provider settings
from Supabase Vault, so a failed request cannot skip an alert and no mail key
sits in request handlers. Invitations are limited to 10 per household per day.
Five failed redemptions in 15 minutes block that person for 15 minutes.

## Household currency (feature 003)

Each household has one currency, USD or EUR, chosen at creation and fixed
for good ([spec](../specs/003-household-currency/spec.md)).

- **Schema.** [`20270102000100_household_currency.sql`](../supabase/migrations/20270102000100_household_currency.sql)
  adds the `household_currency` enum and `households.currency`, `not null
  default 'USD'`, so existing households read as USD without a rewrite and an
  older build still creates USD households. Authenticated users have no
  update grant on households (42501). The `private.keep_household_currency()`
  trigger also stops the service role and security-definer code (23514).
  Never drop the column once a EUR household exists.
- **Amounts.** Ledger tables, RPCs, snapshots and wire bodies stay integer
  cents with no currency field; the household ID determines the currency.
  Browsers parse what people type in the household's style and send the
  existing canonical form (`"1234.56"` to expense and limit writes, cent
  strings to cash writes). Servers validate only canonical input.
- **Money module.** [`src/lib/money.ts`](../src/lib/money.ts) is pure bigint
  code with no `Intl`, so server and browser output is byte-identical.
  `formatMoney` keeps USD exactly as before (`-$1,300.00`) and writes EUR as
  `-1.300,00 €` with U+00A0 before the sign. `parseMoneyInput` keeps USD input
  rules unchanged and accepts EUR comma decimals with dot thousands only.
  `moneyHint` returns the existing USD message per field and specific EUR
  hints.
- **Pages.** Every loader selects `currency` with the household row and
  validates it with [`readCurrency`](../src/lib/supabase/household-currency.ts).
  An unknown value makes the page unavailable; it never falls back to USD.
  `AccountTotal` and the budget page provide the
  [`HouseholdCurrency`](../src/components/household-currency.tsx) context;
  client components call `useMoney()`, which throws without a provider. The
  static demo stays USD and outside the context.
- **PDF review.** `parsePdfLayout` takes the household currency. Titles,
  summaries and Debit, Credit or paid-total amounts must state exactly one
  currency, equal to the household's; otherwise the file is rejected
  (`missing-currency`, `mixed-currency`, `currency-mismatch`). Descriptions,
  receipt item lines and a second amount on the paid-total line never decide
  the currency; another currency there flags the row `foreign`, which stays
  deselected until the reviewer ticks "Amount is in EUR" (or USD). EUR
  documents read `1.234,56`, `1 234,56` (space, U+00A0, U+202F) or
  `1,234.56`, one style per document, and day-first dates.
- **Import confirmation.** The command carries the review's `currency`. The
  [adapter](../src/lib/supabase/cash-import.ts) compares it with the
  household's before `confirm_import` and returns a `PT409` error with the
  body `{"code":"currency"}`, which `guardHousehold()` sends as 409
  `{"error":"conflict","code":"currency"}`. The RPC never receives the field.
- **Goal vaults.** `/vaults` provides `HouseholdCurrency` like the account
  pages, so vault figures, inputs and conflict messages follow the household.
  Vault commands keep sending cent strings.
- **Invitations.** The `invitation` template in
  [`src/lib/mail.ts`](../src/lib/mail.ts) says "in euros (EUR)" or "in US
  dollars (USD)" and still never names the household.

| Command | What it checks |
| --- | --- |
| `node --test tests/currency.test.mjs tests/money.test.mjs` | Migration, default, immutability, USD parity and EUR rules |
| `npm run test:pdf` | EUR, mixed, unlabeled and foreign PDF fixtures, plus unchanged USD rows and tokens |
| `npm run test:currency` | EUR household journeys, forecast and invitation email in two browsers |

## Verification

Run the fast migration and policy suite with PGlite for each change. Its auth
schema is a test double. Also run the migration on local Supabase and exercise
real authenticated Data API requests before shipping private pages. Test UI
states at narrow and wide sizes, by keyboard, and with failed saves. Release
criteria live in the [MVP specification](../specs/001-family-budget/spec.md).
