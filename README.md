# SpendGuard

Keep your family budget under control. Explore a fictional household's monthly
limits, add sample expenses and see what remains. SpendGuard uses Next.js
App Router, TypeScript, Tailwind CSS, shadcn/ui and Supabase.

**Current scope.** The dashboard runs entirely in memory for June 2026.
Refresh resets sample changes. With Supabase enabled, sign in to create
households, switch between them, plan category limits and record purchases.
Review spending by category and see where you’re over budget. Private expenses
and balances persist across reloads. Owners can invite household members by
email, revoke pending links and remove access. [Account statements](#track-household-cash)
show salary, other income, purchases and the running household balance.
Members can [review PDF statements and receipts](#import-a-bank-statement-or-receipt)
and confirm selected transactions together.

**Goal vaults and household access (003).** Households can save towards
goals in [vaults](specs/003-vaults-household-isolation/spec.md), move money in
and out, pay purchases from a vault and close goals. Owners confirm access
changes with an emailed code, see access activity and can hand ownership to a
member. Members can leave. Anyone can sign out of their other devices.

## Run locally

Use Node 24 and npm. From the repository root run

```sh
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3000
```

Open the root route on port 3000. No secrets, Docker or external fonts are
needed to run the demo. To run a published container image with your own
Supabase project, see [self-hosting](docs/self-hosting.md). Run `npm run check` for ESLint, TypeScript, Node tests
(including PostgreSQL policies via PGlite) and the production build.
See the [walkthrough](specs/001-family-budget/quickstart.md) for UI checks.

## Release verification

**Release pending.** Local authorization and accessibility checks passed.
The [release record](specs/001-family-budget/release.md) tracks the outstanding
five-person usability trial.

With the local Supabase stack and `npm run dev:local` running, use
`npm run test:live` to run the API and Chromium suites. They create synthetic
local users, mail, household data and purchases. For focused checks, run
`npm run test:authorization`, `npm run test:isolation` or
`npm run test:accessibility`. After a live run, `npm run test:privacy` scans
activity, outbox, denial logs and emails for amounts, links and codes.

`npm run check:release` runs the Spec Kit, build, live and trial checks.
It exits nonzero until five real observations are recorded and at least
four participants meet the unaided 60-second target.

### Run the usability trial on macOS or Linux

Use Node 24, Docker, and Python 3.9+ with `venv` and `pip`. On macOS, start
Docker Desktop. From a fresh checkout, start the local app in one terminal
and leave it running on port 3000.

```sh
npm ci
npm run db:start
npm run dev:local
```

In a second terminal at the repository root, rehearse the trial.

```sh
npm run trial -- --check
```

The browser commands reuse a matching Python Playwright installation or
install it in a virtual environment under `node_modules/.cache` on first use.
They look for Chromium or Google Chrome on your path and Chrome in the
standard macOS Applications folders. If none is installed, Playwright
downloads Chromium. Allow network access for first-time downloads.
No global pip install or manual activation is needed.

The rehearsal uses synthetic data and leaves the scorecard untouched.
Follow the [moderator guide](specs/001-family-budget/usability.md) and run
`npm run trial` once per participant on a desktop with a visible browser.

## Develop with Spec Kit

Read the [constitution](.specify/memory/constitution.md), [MVP](specs/001-family-budget/spec.md),
[architecture](docs/architecture.md), [plan](specs/001-family-budget/plan.md)
and [task list](specs/001-family-budget/tasks.md). Checked tasks describe what exists.

**Feature 002 is implemented and pending release.** See [release.md](specs/002-household-cash-flow/release.md)
for the open conditions. The [household cash flow specification](specs/002-household-cash-flow/spec.md)
covers PDF bank statements and receipts, monthly salary and extra income,
and a running account balance that updates after each saved expense.
Next month's forecast uses expected salary and average spending over the
last three complete calendar months. The [clarifications](specs/002-household-cash-flow/spec.md#clarifications)
supersede the initial forecast assumptions in the [requirements review](specs/002-household-cash-flow/checklists/requirements.md).
See the [implementation plan](specs/002-household-cash-flow/plan.md),
[task list](specs/002-household-cash-flow/tasks.md),
[data model](specs/002-household-cash-flow/data-model.md) and
[validation guide](specs/002-household-cash-flow/quickstart.md).

The first cash flow milestone (T001–T024) covers [manual entry and
statements](src/app/account/page.tsx). The [Account total](src/components/account-total.tsx)
on Households, Expenses and Account uses the same [snapshot](src/app/account/snapshot/route.ts)
and [refresh hook](src/components/use-account-snapshot.ts). It refreshes
after saves and checks every two seconds for changes by other members.

### Import a bank statement or receipt

From **Account**, choose **Import PDF** and select the document type.
Use an unencrypted, text-based USD PDF with a horizontal Date, Description,
Debit and Credit grid on each statement page, or a single-page receipt
with a merchant, date and final paid total. Scans and arbitrary layouts are
unsupported. The reader stops at 10 MiB, 50 pages, 500 rows or 30 seconds.

Check the date, description and amount on each row. Assign a category to purchases and
choose Salary or Extra income for credits. Use **Include** to select each
entry. A possible duplicate starts unchecked. Choose **Record as distinct**
only for a separate transaction. Already imported rows stay excluded.
Check the selected count and cash change before **Confirm import**. If the
response is lost, **Retry** sends the same reviewed command safely.

PDF.js 6.5.438 loads on file selection. The dev and build scripts copy its
matching worker to the same origin. PDF bytes, filenames and raw page text
stay on the device. Duplicate checks send only scoped row keys,
dates, directions and cents. Only confirmed rows are shared with the household.
Cancel or leave the review to discard the preview.

Run `npm run test:pdf` for the offline [fixture and import checks](specs/002-household-cash-flow/quickstart.md#import-tests).
With local Supabase and `npm run dev:local` running, use `npm run test:imports`
for races, HTTP contracts and browser checks. These also run in
`npm run test:live`. Use the [synthetic PDF guide](specs/002-household-cash-flow/quickstart.md#synthetic-pdf-fixtures)
for examples.

### Forecast next month

The **Next month forecast** on **Account** averages spending over the last
three complete calendar months in the household's time zone. It shows the
estimated spending, next month's net change, salary still due, spending
still to come and the estimated opening and closing balances, and calls a
negative closing balance a shortfall. The owner uses **Set expected salary**
for this and next month. Members see the same figures. An estimate creates
no income entry and never changes cash or budgets. A month that starts
before the household's first entry or opening is incomplete, and the
forecast says which month is missing instead of showing a misleading zero.

The [calculation](src/lib/cash-flow/forecast.ts) and the PGlite
[history](tests/forecast-history.test.mjs) and [upgrade](tests/forecast-upgrade.test.mjs)
tests run with `npm test`. For an existing local stack, review the
[salary expectation](supabase/migrations/20261229000800_salary_expectations.sql),
[forecast input](supabase/migrations/20261229000900_forecast_inputs.sql) and
[opt-in](supabase/migrations/20261229001000_forecast_opt_in.sql) migrations,
then run `npx supabase migration up --local`. Older checkouts sharing the
local database keep working, because they never request forecast inputs.
With `npm run dev:local` running, `npm run test:forecast` runs the
[live forecast checks](specs/002-household-cash-flow/quickstart.md#forecast-tests).
The [cash flow trial guide](specs/002-household-cash-flow/usability.md) covers the
SC-004 sessions: `npm run trial:cash` prepares each volunteer's household and
`npm run trial:cash:score` checks the anonymous results.
Routes, permissions and release conditions are summarized in the
[architecture](docs/architecture.md#household-cash-flow-feature-002).

### Spec Kit

GitHub Spec Kit 1.5.1 is initialized with Codex skills in .agents/skills and
Bash scripts in .specify. Install the matching CLI with
`uv tool install specify-cli==1.5.1` if needed. No reinitialization is required.
Use `npm run spec:check` to select and validate the MVP artifacts locally.
For 002, use the [feature-specific check](specs/002-household-cash-flow/quickstart.md#check-the-plan-now).
To work on feature 002, set `export SPECIFY_FEATURE_DIRECTORY=specs/002-household-cash-flow`
in your shell before running Spec Kit. Use `unset SPECIFY_FEATURE_DIRECTORY`
to clear the override.
For a new feature, use `$speckit-specify`, `$speckit-clarify`,
`$speckit-plan`, `$speckit-tasks`, `$speckit-analyze` and
`$speckit-implement` in sequence. Review requirements before implementation.

### Cash flow migrations and tests

For an existing local stack, review the [cash state](supabase/migrations/20261229000100_cash_state.sql),
[request replay](supabase/migrations/20261229000200_cash_requests.sql),
[cash entries](supabase/migrations/20261229000300_cash_entries.sql),
[cash writes](supabase/migrations/20261229000400_cash_writes.sql),
[cash snapshots](supabase/migrations/20261229000500_cash_snapshot.sql)
[import sources](supabase/migrations/20261229000600_import_sources.sql)
and [import confirmation](supabase/migrations/20261229000700_confirm_import.sql)
migrations, then run `npx supabase migration up --local` and `npm run db:check`.
The first migration backfills purchases by creation time and ID within each
household. Household access now requires a confirmed email. The second stores
private receipts for successful commands so a retry can return the original
result after checking current access.

The third migration lets verified household members read openings and
income. Only the owner can set an opening. Members can correct their own
payments and the owner can correct any payment. Direct client writes are
blocked. Income and purchases share one save order. Neither income nor a
change to the opening affects the monthly budget.

The fourth migration adds five database functions. The owner can compare
current and proposed cash with `preview_opening`. If the ledger, opening
version or household date changes before `set_opening`, review the new
preview before confirming. Use `create_income`, `update_income` and
`delete_income` for individual payments. Edits and deletions require the
current version. If a response is lost, retry the same command with the
original request ID to retrieve its receipt.

The fifth migration adds `cash_snapshot`. The summary shows cash through
today in the household’s time zone. A statement also shows the selected
month’s totals and 25 entries per page. Running balances include entries
on earlier pages. Selecting an older month leaves today’s total unchanged.
For example, an April closing balance of $2,574.95 carries through an
empty May. A $5 June purchase lowers current cash to $2,569.95.

The sixth migration adds `import_matches`. Verified members can check up to
500 candidate keys without saving the preview. An exact source claim marks
a row as already imported, even after the original entry changes or is deleted.
A shared date, direction and amount flags a possible match in the household
ledger or within the same file. Matching includes entries before the opening date.

The seventh migration adds `confirm_import`. It locks the household, verifies
membership again, checks for a successful retry and validates the review against
current activity. Claims, ledger rows and the receipt commit together. A stale
review requires another match check. A failed batch leaves the balance unchanged.

Use `loadCashSnapshot` to read a summary or statement and `runCashCommand`
to preview or save an opening and manage income. Both use the caller’s
Supabase session. They validate JSON with Zod, keep cents and revisions as
decimal strings and preserve the existing author labels. A change of user,
household, view, month or page triggers a full read.

Run `node --test tests/cash-*.test.mjs` for the focused database, adapter,
amount, date, request guard and [refresh tests](tests/cash-refresh.test.mjs).
All snapshot tests are required, including
the 1,001-entry statement and conditional reads after an access change.

The [shared guard](src/app/account/request.ts)
requires same-origin JSON POSTs with the original `pageUserId` and `household`.
It limits JSON to 1 MiB. PDF files stay on the user's device.

`npm test` exercises both fresh and staged PGlite databases without Docker.
Use `testDatabase(t)` for the latest schema. For upgrades, pass the last
migration filename to `stagedDatabase(t, filename)`, populate the returned
`db` and call `applyRemaining()`. The [fixture test](tests/database.test.mjs)
shows both verified and unverified users.

With [local Supabase](#local-supabase) running, use `npm run test:cash-fixtures`
to check access without starting Next.js. The command also runs in
`npm run test:live`. Each run creates two synthetic households and eight
local accounts. Each household has a separate owner, member, former member
and stranger. The [fixture helper](tests/auth/cash-fixtures.mjs) signs out the
sessions after use. Synthetic accounts, households and test mail remain local.

Run the standalone ledger and adapter suite against local Supabase.

```sh
npm run test:cash-ledger
```

Expect all seven scenarios to pass, including concurrent edits, stale opening
reviews, typed command receipts and denied retries after membership removal.
See the [validation guide](specs/002-household-cash-flow/quickstart.md#check-the-test-setup-now)
for the expected results.

With local Supabase and `npm run dev:local` running, check both account
endpoints in another terminal.

```sh
npm run test:account-contract
```

All 14 checks should pass. A new or changed view returns 200 with a full
snapshot. A matching [`known` object](specs/002-household-cash-flow/contracts/account.md#post-accountsnapshot)
returns a bodyless 204 only while access remains valid. Removed members
receive 403, including on retries.

The [write endpoint](specs/002-household-cash-flow/contracts/account.md#post-accountwrite)
accepts `previewOpening`, `setOpening`, `createIncome`, `updateIncome` and
`deleteIncome`. A successful save returns `requestId`, `key` and `version`.
Retry an uncertain save with the same request ID and unchanged fields.
A 409 means the caller must review the latest data before saving again.

Run `npm run test:account` for the [two-browser suite](tests/auth/account.py).
All 17 scenarios should pass, including the five-second refresh deadline,
lost confirmations, pagination, stale drafts and access loss. See the
[quickstart](specs/002-household-cash-flow/quickstart.md#two-browser-account-checks)
for the timing checks. The ledger, contract and browser suites all run in
`npm run test:live`.

## Local Supabase

Docker is needed for live integration work. The CLI is pinned by package-lock.json.
Run `npm run db:start` on a standard Docker host or `npm run db:cloud` on this
Linux cloud host. The latter uses GHCR and consolidates the pinned PostgreSQL
image on Docker vfs to limit disk usage. Review the image tag and digest in
scripts/cloud-postgres.sh when upgrading Supabase. Keep development services
private. In this cloud environment the Auth container's own wget probe
receives a proxy 403. The cloud command allows that Docker status and
requires separate gateway, Auth, mail, REST and SQL checks to pass. Only the database, gateway, Auth, REST and test mail services are needed.

Run `npm run db:check` after startup. All worktrees share one local database,
and `npm run db:start` does not apply newer migrations to it, so `db:check`
fails and lists any migration in this checkout that the database is missing.
Review the SQL, then run `npx supabase migration up --local`.
Use `npm run db:stop` to stop services and retain local data.

## Test email sign-in

After starting local Supabase, run `npm run dev:local` **instead of** `npm run dev`.
This passes the local API URL and publishable key to Next.js without writing a
credentials file. Restart a pre-existing Supabase stack once after updating
supabase/config.jsonc so the Auth settings take effect.

Use 127.0.0.1 on port 3000 throughout. Choose **Sign in**, enter a synthetic
email address and open the link from Mailpit on port 54324 in the same browser.
Local Supabase captures all email. No real inbox or hosted project is needed.
The sign-in link works once. The sample dashboard remains separate from private data.

Run `npm run test:auth` in another terminal for the new and returning account
flow. It uses the same browser setup as the usability trial.
Each run creates a synthetic local Auth account and two test messages.
Use only against the local stack.

For a separate Supabase project, enable email confirmations and allow the exact
app origin plus /auth/callback as a redirect. Keep the default confirmation
and magic-link templates. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in
.env.local or the environment before starting the app. They are server-only
settings read at run time, so one build works with any project. Never use a
privileged key.
Exclude callback query strings from access logs.

## Create and switch households

Use the signed-in **Your households** page. Enter a name, choose a time zone
and select **Create household**. The first budget starts at zero. The owner
and any members see the current month in the household’s local time zone.
Choose **New household** to add another. Select a name to switch. Reloading
keeps the active household. A link alone never grants access.

Existing installations need the household selection migration. Review
`supabase/migrations/20261228000200_household_selection.sql` and apply it with
`npx supabase migration up --local` on your local stack. Run
`npm run test:households` alongside `npm run dev:local` to check two-account
isolation, invalid input, creation and switching. This adds two synthetic users
and two households to local Supabase.

### Regenerate Supabase types

After schema changes, regenerate the typed client schema from your local stack.

```sh
npx supabase gen types typescript --schema public > src/lib/supabase/database.types.ts
npx prettier --write src/lib/supabase/database.types.ts
```

## Plan monthly limits

Open **Manage limits** from a household you own. Start with the household’s
current local month or use the arrows to choose another month. Select **Set**
or **Edit** beside a category, enter a USD amount and choose **Save limit**.
Enter digits and an optional decimal point with up to two decimal places.
Limits range from $0.00 to $9,999,999.99. An unset category adds nothing to
the total and stays marked **Not set** until you save a value.

Each save applies only to the displayed household, month and category.
Members can open **View limits** to see the saved amounts. Limits do not
carry over to the next month.

Run `npm run test:budget` with local Supabase and `npm run dev:local` running.
The test uses Chromium and two synthetic accounts. It adds one membership
directly to the local Docker database to verify read-only access.

## Find overspending

On the budget page, each saved limit shows the amount spent and how much is
left or over. For example, spending $610 against a $600 grocery limit shows
**$10 over** even if the household has $90 left. A $0 limit flags the first
cent spent. Purchases without a saved limit still count toward the household
total and their category stays marked **Not set**.

Select a category name to jump to **Monthly purchases**. Both Budget and
Expenses let you filter the list and choose **Clear filter** to see everything
again. The selected category stays active when you change months. Each page
lists up to 25 purchases. The category and household totals cover the whole
month. Other members have short household-specific labels to distinguish
their purchases without displaying their email addresses.

Run `npm run test:spending` with local Supabase and `npm run dev:local` running.
It creates a synthetic owner, member, household, limits and purchases to test
overspending, zero limits and filtered pagination in Chromium.

## Track household cash

Choose **View statement** from Households or Expenses. **Account total**
shows today's cash in the household’s time zone, even while you browse an
earlier statement. Use the month arrows to see opening and closing balances,
salary, extra income and expenses. Entries run from oldest to newest, with
25 per page. Each row shows the balance after that transaction.

1. Owners can choose **Set opening balance**, enter the amount before the
   first transaction on the effective date, and select **Preview**. Review
   the effect on today's cash before confirming. You can start below zero.
   Without an opening, SpendGuard assumes $0.00 before the earliest entry.
2. Choose **Add income** for each salary or extra payment. Enter a positive
   USD amount, received date and optional description. **Save income**
   shares it with the household. Choose **Add expense** to record a purchase.
3. Choose **Edit** beside your entry to correct it or confirm deletion.
   Owners can correct any entry. An earlier correction updates later balances.
   If a save is unconfirmed, use **Retry** in the open dialog. If someone
   else changed the entry, choose **Reload** and review their changes.

A stale balance blocks saves until access and totals are verified again.
An open draft survives a connection interruption. Signing out or losing
household access clears the statement and draft.

## Record and review private expenses

Choose **View expenses** from a household or monthly budget. Use the arrows
to switch months. **Budget remaining** subtracts every purchase that
month from the planned limits, even when the list is filtered or paginated.
Income and the opening balance only affect cash. Select **Budget** to review limits.

Choose **Add expense**, enter a payee, positive USD amount, category and
purchase date, then **Save expense**. Today follows the household’s time zone.
If the save is unconfirmed, keep the dialog open and use **Retry**. The draft
and retry ID live in memory until you close the dialog or leave the page.

Use **Edit** to correct your purchases. Owners can edit any household purchase.
Changing the date to another month opens that month after saving. If another
person changed the purchase first, reload to review the latest version.
To remove a purchase, choose **Edit**, **Delete**, then **Confirm deletion**.

Run `npm run test:expenses` alongside local Supabase and `npm run dev:local`.
This Chromium test adds two synthetic users, a household, a test membership,
limits and purchases to the local database.

## Expense ledger database

For an existing local stack, review
[the ledger migration](supabase/migrations/20261228000300_expense_ledger.sql)
and run `npx supabase migration up --local`. The migration creates a restricted
PostgreSQL role for version-checked edits and deletions. Existing purchases
start at version 1.

Use `create_expense` with a stable UUID for retries. Purchase dates cannot
exceed today in the household’s time zone. Pass the last known version to
`update_expense` or `delete_expense` and reload on HTTP 409. Direct updates and
deletes are disabled for signed-in users. For a household and the first day
of a month, `monthly_totals` and `monthly_category_totals` return planned,
spent and remaining cents as decimal strings, including negative balances.

Run `npm run test:ledger` with local Supabase running. It creates a synthetic
account and household, races identical submissions and conflicting edits
through the Data API, then checks deletion and balances. The account and
empty household remain local. This test runs without a Next.js server.

## Invite household members

Apply [the sharing migration](supabase/migrations/20261228000400_household_invitations.sql)
with `npx supabase migration up --local` on an existing local stack.

1. As the household owner, choose **Manage access**, enter an email address
   and choose **Send invitation**. For local testing, use a synthetic address
   and open Mailpit at `http://127.0.0.1:54324`.
2. Open the invitation in a separate browser profile. Sign in with the invited
   address, open the sign-in email in that same browser and choose **Accept
   invitation**. Members can see household purchases and manage their own.
3. Return to **Manage access** to revoke a pending invitation or remove a
   member. Both actions require confirmation. Removing someone preserves
   their earlier expenses and blocks access on the next request.

Links are single-use and expire after 48 hours. Sending a replacement to the
same address invalidates the previous link. Each household can issue up to
20 invitations per rolling hour. Reopen the email if sign-in takes longer
than 30 minutes. Choosing **Not now** leaves the invitation pending.

Run `npm run test:invitations` with local Supabase and `npm run dev:local`.
This creates synthetic local accounts, households, mail and a sample purchase.
The tests race API requests and check the owner and recipient flows in Chromium.

### Hosted invitation delivery

The local Supabase URL always uses Mailpit. For hosted invitations, configure
the following server settings from [.env.example](.env.example) before starting
Next.js. Supabase Auth continues to deliver sign-in mail separately.

| Setting | Value |
| --- | --- |
| `APP_ORIGIN` | Public HTTPS origin without a trailing slash, e.g. `https://budget.example.com` |
| `INVITATION_FROM` | Sender address from a verified Resend domain |
| `RESEND_API_KEY` | Server-only Resend sending key |

Disable email click tracking for invitation links. Keep tokens, message
bodies and cookies out of logs. Missing hosted delivery settings disable
sending. If delivery fails, the app attempts to revoke that new link.
Review pending invitations before retrying.

## UI components and attribution

The shadcn configuration lives in components.json. Use `npx shadcn add` with
a component name when ui.shadcn.com is accessible. The included Button is
adapted from [shadcn/ui](https://github.com/shadcn-ui/ui) ([license](docs/LICENSE-shadcn.md)).
[Spec Kit](https://github.com/github/spec-kit) assets retain their
[license](docs/LICENSE-spec-kit.md).
