# Validate household cash flow

[Plan](plan.md) · [Statement and forecast](contracts/account.md) · [PDF review](contracts/pdf-review.md)

## Check the plan now

From the repository root run the feature-specific prerequisite check.
The existing `npm run spec:check` selects feature 001 and requires its tasks.

```sh
SPECIFY_FEATURE_DIRECTORY=specs/002-household-cash-flow \
  .specify/scripts/bash/check-prerequisites.sh --require-spec --require-tasks --include-tasks --json
```

Expect the 002 directory plus research, data model, contracts, quickstart and [tasks](tasks.md).

## Check the test setup now

After `npm ci`, run `npm test` for fresh and staged migration coverage.
Use `node --test tests/cash-*.test.mjs` to focus on T003–T009 and T013–T016. Expect
unchanged legacy totals, deterministic expense order, revisions on saved
changes, denial after removal and conflicts on changed retries. The input
and route guard tests also exercise precision, dates, session changes,
response cookies and private caching.

Run `node --test tests/cash-ledger.test.mjs` for T009 and T014–T015.
Expect all 13 scenarios to pass. Check inclusive start dates, exact totals,
failed writes and normalized retries. The 1,001-entry statement checks all
41 pages against the full month’s totals and each running balance.
Run `node --test tests/cash-access.test.mjs` to check household isolation,
author aliases, edit permissions and denial after removal.

Call `cash_snapshot(target, query)` with a household UUID and a JSON object.
Use `{"view":"summary"}` for today’s cash or
`{"view":"statement","month":"2024-04","page":1}` for a monthly statement.
The statement defaults to the current household month and page 1. Future
months are invalid. Before an explicit opening, expect `beforeOpening: true`,
null start and balances, and no rows. The top-level cash total still applies
to today. For conditional reads include the `known` object described below.
An exact authorized match returns `{"unchanged":true}`. An inaccessible
household returns SQL null even when the previous revision matches.

Run `node --test tests/cash-entries.test.mjs` to isolate the T013 checks.
They exercise owner and creator policies, household-local dates, amount and
description limits, mixed purchase and income order, rollback and cascading
deletes. The private trigger increments the version on each edit. T014
functions check the expected version in the write and return the
resulting version without assigning it.

For an existing disposable local database, review the five cash flow
[migrations](../../supabase/migrations) and run `npx supabase migration up --local`
followed by `npm run db:check`.
With [local Supabase](../../README.md#local-supabase) running, execute
`npm run test:cash-fixtures`. Expect eight independent verified sessions
across two households. Each owner and current member sees only their own
household. Former members and strangers see neither. The helper signs out
every session.

For T016, [regenerate the local database types](../../README.md#regenerate-supabase-types)
after applying the migrations. Run `node --test tests/cash-adapters.test.mjs`
to check exact totals beyond JavaScript’s safe integer range, the five
command shapes and matching receipts. Invalid replies must return a safe
error without exposing database messages or retrying a write. A missing
snapshot means access was denied. An unchanged result is valid only for
the verified user’s original household and selection.

For T010 and T016, keep Supabase and Mailpit running. No Next.js server is required.

```sh
npm run test:cash-ledger
```

The suite creates its own sessions and uses the local Data API directly.
With migrations through T015, require all seven scenarios to pass. Concurrent
purchases share one order counter, removed members lose access and even
owners cannot write directly to the new tables. Check that only
one competing edit or opening confirmation succeeds, stale previews fail,
deleted payments stay deleted on replay and removed users cannot recover
a previous receipt or read a snapshot. The adapter scenario uses both
sessions to check aliases, exact cash, income corrections and unchanged
reads. Missing tables or functions always fail this suite.

For T011, T017 and T018, start `npm run dev:local` with local Supabase and
Mailpit running. In a second terminal run the account contract suite.

```sh
npm run test:account-contract
```

Expect all 14 tests to pass. The runner signs two synthetic users in through
Mailpit, creates isolated UTC households and sends requests with each
browser’s cookies. New and changed views return 200. Only an authorized,
unchanged [snapshot request](contracts/account.md#post-accountsnapshot)
returns a bodyless 204. A stale page identity or revoked membership returns
403 even with a matching revision. Check `private, no-store` on all
responses, including errors.

For [writes](contracts/account.md#post-accountwrite), verify that only the
owner can confirm an opening. A changed revision or household day invalidates
the preview. Members can correct their own payments and the owner can correct
any payment without changing its author. Replaying a successful create or edit
after deletion must return the original receipt and leave the payment deleted.
The live suite includes both the ledger and contract checks.

### Account refresh

Run `node --test tests/cash-refresh.test.mjs` for T019. The tests use a
controlled clock and simulated responses. Check that polls never overlap,
late responses cannot replace newer data and a household day change refreshes
the view even when its revision stays the same.

Pass `AccountTotal` the server snapshot as `initial`, the `householdName` and
a `scope` with `pageUserId`, `household` and `view`. Use `summary` for the
dashboard and expenses. Use `statement` with any selected `month` and `page`
for Account. Wrap the private rows and editors inside the component so a
denial removes them along with the total.

In editors, use `useAccountSnapshot()` to disable saves while `canWrite` is
false. Keep the draft and its original version in editor state. Call
`afterSave("Income saved.")` with the appropriate confirmation and `denyAccess(status)` on a 401 or 403.
On a failed refresh, verify that Retry restores access only after a successful
read. A suspended view stays hidden until the server rechecks access.

### Two-browser account checks

For feature 002 T012, keep the same local services running. Run the existing
purchase check alone or run the entire suite.

```sh
python3 -B scripts/run-browser.py tests/auth/account.py AccountBrowser.test_existing_two_browser_purchase_and_filter
npm run test:account
```

Two Chromium browsers sign in through Mailpit as an owner and a member.
The member uses a 320 CSS pixel viewport. Each test starts with its own UTC
household and an April 2024 grocery limit. The purchase check discards the
successful response, verifies the purchase in the other browser, retries the
same command and checks for duplicates and filter changes.

Require all 17 scenarios to pass. Check that the signed-out route redirects,
an invalid month reveals no cash and page two retains the running balance.
Preview a negative opening, lose its confirmation and retry. Check that an
expense draft keeps its starting version and user after a remote edit.
For confirmed saves, the writer must request a snapshot before the next
two-second poll. Both views share one five-second deadline measured from
the write response. The test checks that neither document was replaced.
The suite also checks date-only edits, pending drafts, reconnects, sign-out
in another tab and membership removal. It runs in `npm run test:live`.

### Synthetic PDF fixtures

Run T025 with Node 24. No Supabase, PDF.js or personal documents are needed.
The [generator](../../tests/fixtures/cash-flow/generate.mjs) writes about
21 MiB to a directory you choose and refuses to overwrite an existing file.

```sh
node --test tests/pdf-review.test.mjs
fixture_dir="$(mktemp -d)"
node tests/fixtures/cash-flow/generate.mjs "$fixture_dir"
ls "$fixture_dir"
```

Six tests check the bytes, PDF structure and positioned text. Seven more
specify the T034 layout parser's output and rejection behavior. They report
TODO only while `src/lib/cash-flow/pdf-layouts.ts` is absent. Run
`PDF_REVIEW_STRICT=1 node --test tests/pdf-review.test.mjs` to fail on a
missing parser. The tests read the generator's fixed text operators.
Browser tests will exercise actual worker extraction and file rejection.

| Fixtures | What to check |
| --- | --- |
| `statement`, `receipt`, `freelance` | The Market debit and paid total match on April 1, 2024. The statement repeats column headings on page two. |
| `identical`, `overlap`, `rows-20` | Preserve both identical purchases. For the 20-row case, seed Market and Bus from the statement. A transfer and refund are unsupported, leaving 16 new entries. |
| `row-issues`, `ambiguous-date`, `us-date`, `ambiguous-total`, `missing-total` | Fix the test clock at April 30, 2024. Flag the May 1 row as future. Require correction for conflicting or missing fields. |
| `missing-column`, `unknown-layout`, `foreign-statement`, `foreign-receipt` | Reject unsupported grids and currencies. |
| `locked`, `encrypted-empty-password`, `image-only`, `malformed` | Reject both encrypted documents, the raster-only page and the damaged PDF. The generator reuses fixed encrypted receipt streams so repeated runs produce identical bytes. |
| `bytes-10mib`, `oversized`, `pages-50`, `pages-51`, `rows-500`, `rows-501` | Check each limit and one unit beyond it. Reject excess without truncating. |

### Import tests before implementation

T026–T028 define the expected behavior before the database functions,
endpoints and review screen land. Use only a disposable local stack and
the synthetic documents above. Run the embedded database suite with Node 24.

```sh
node --test tests/cash-import.test.mjs
CASH_IMPORT_STRICT=1 node --test tests/cash-import.test.mjs
```

The purchase isolation check and five T029 scenarios must pass. These cover
private claims, access removal, ledger and within-file matches, the 500-key
limit and rejection of raw fields. Five confirmation checks report TODO
until T030. Strict mode runs those checks even if the function is missing.
Check that a forced database error on the second insert leaves no entries,
claims, successful receipt or counter changes.

Start [local Supabase](../../README.md#local-supabase) and Mailpit for the
race suite. Also run `npm run dev:local` for the HTTP and browser suites.

```sh
npm exec --offline --call="node --test tests/auth/import-race.mjs"
python3 -B scripts/run-browser.py tests/auth/import_contract.py
python3 -B scripts/run-browser.py tests/auth/pdf_review.py
```

- The three races require T030. Two callers claiming the same sources can
  commit one batch. Identical retries return the same receipt. Removal can
  win before the write or follow the complete batch. It always blocks replay.
- The 11 HTTP contracts require T035 and T036. They check the account guard,
  both 500-row limits, safe responses, raw field rejection and stale reviews.
- The browser suite generates T025 files in a temporary directory. One control
  checks the privacy observer on Account. The other 13 scenarios require T037
  and its dependencies. Check that the previews clear on cancellation, scope
  changes and access loss, including when a confirmation is already in flight.

Before these steps land, expect missing RPCs (`PGRST202`) and HTTP 404s in
the standalone suites. T038 will add them to `npm run test:live`.

The [import contract](contracts/pdf-review.md) uses the matching function below.
The confirmation signature remains provisional until T030. HTTP requests
add `household` and `pageUserId`. Only the verified session determines the actor.

| Database call | Input | Result |
| --- | --- | --- |
| `import_matches(target, query)` | `candidates` with `rowId`, `sourceToken`, `date`, `direction` and `cents` | `revision`, `today`, explicit `openingDate` or null, and `results` with `rowId` and `status` of `clear`, `possible` or `imported` |
| `confirm_import(target, command)` | `requestId`, `revision`, `today`, `candidateCount` and ordered `rows` | `requestId`, `saved` and `skipped` |

For matching, use a unique UUID per row, a 64-character lowercase hex source
token, an ISO calendar date, `debit` or `credit` and positive integer cents as
a decimal string. Results follow input order. The matching call writes nothing.
The private claim records the household, token, original ledger kind
(`expense`, `salary` or `extra`) and entry UUID at confirmation.

Each reviewed row carries `id`, `sourceToken`, `date`, `cents`, `distinct`
and `kind`. Expenses use `expense` with `payee` and `category`. Credits use
`salary` or `extra` with an optional `description`. The browser tests assume a
**Document type** selector, **PDF file** input and **Review entries** list.

## Local setup after implementation

Use Node 24, npm, Python 3.9+ with venv and pip, Docker and a disposable
local Supabase project. Use synthetic records and Mailpit only. Never import
a personal document. Review pending migrations before applying to an existing
local stack. Follow the [local setup](../../README.md#local-supabase).

```sh
npm ci
npm run check
npm run db:start
npm run db:check
npm run dev:local
```

On this cloud host substitute `npm run db:cloud` for `npm run db:start`.
Keep the server running. In another terminal run the combined checks.
The last command checks the separate 001 fixture and records no human observations.

```sh
npm run test:live
npm run trial -- --check
```

Open `http://127.0.0.1:3000` in two separate browser profiles. Sign in with
distinct synthetic addresses using Mailpit on port 54324 in the requesting
profile. Create Maple in UTC, invite the second user and accept. Create a
separate Cedar household for denial checks. Use a fresh Maple fixture for
each independent scenario.

## A. Statement, corrections and sharing

1. Select the current local month. Set the opening to $500 before day one
   activity and set a $700 grocery limit. Enter all four transactions from
   [Story 1](spec.md#user-scenarios--testing) in order. Use today's date on
   all four for a live same-day ordering test. Verify running cash of $474.95,
   $2,474.95, $2,624.95 and $2,584.95. Remaining budget is $634.95.
2. Keep the second profile open on Expenses. Time from confirmed write to
   the new amount with no reload. Require at most five seconds for each
   update. Repeat during an open draft. Test a change of date with unchanged
   total. Switch users in another tab and verify an older draft cannot be
   submitted under the new identity.
3. Correct $150 to $100, cancel deletion, then confirm. Expect $2,534.95
   after correction and $2,434.95 after deletion. Reject a stale edit from
   the other profile. Simulate a lost response and replay the identical
   income command. Verify a single payment.
4. In a separate fixture use a past month for the original four rows and
   no later activity. Add $10 on that month's last day. Verify the following
   month's opening and today's total both change to $2,574.95. Page through
   more than 25 rows and verify carryover, filters and running totals.
5. Check explicit and assumed zeros, a negative opening, mid-month start,
   leap day, invalid dates, future dates, excess precision and the entry cap.
   Verify owner-only settings, creator-only member edits and anonymous,
   stranger and former-member denial through both app and direct Data API.

## B. PDF review and races

Use the [synthetic PDF fixtures](#synthetic-pdf-fixtures) for these checks
once the import screens are available.

- Preview, then cancel. Confirm no writes. Inspect the network without saving
  payloads. Expect a same-origin worker and only the permitted review keys.
  Confirm the file, extracted text and document identifiers stay out of logs,
  third-party requests and persistent browser storage.
- Review a $23.00 + $2.05 tax receipt. Save one $25.05 purchase. Load a
  statement with that debit, $2,000 payroll and $40 transport. Market defaults
  to skipped. Save two for a net +$1,960.00. Repeat in reverse order.
- In the 20-row case expect 16 saved, two matches and two unsupported rows
  skipped. Replay the request, concurrently confirm the same file with two
  users and reload. Still exactly 16 entries. Exercise two genuine identical
  purchases with explicit distinct approval. Force one invalid selected row
  and verify no entries or tokens commit.
- Verify corrected totals, extra income classification, locked, image-only,
  malformed and over-limit files, cancellation during extraction and sign-out.
  Revoke membership mid-review. The next check clears the preview and a
  delayed confirmation fails. Verify no Cedar entries or metadata appear.
  Repeat worker loading in the production build with local Supabase settings.

## C. Forecast

Use a pure calculation fixture fixed at April 20, with January 1 activity.
For the live run shift the example to the last three complete local months,
using their first days, and replay the four Story 1 entries this month.

| Change | Expected result |
| --- | --- |
| Spend $1,200, $1,500 and $1,800 in those three months. Set current and next salary to $2,000 each. | Average $1,500. Current cash $2,584.95. Next opening $1,150, net +$500, closing $1,650. |
| Lower next salary to $200 | Net −$1,300 and closing −$150 with shortfall text. Cash is unchanged. |
| Restore salary and add $30 in the latest completed month | Average $1,510. Earlier spending before the opening date leaves today's cash intact. |
| Remove enough history to leave two complete months | Identify the gap. No average or dependent forecast. |
| Use a fully tracked empty month, unset pay, then explicit zero | Count the empty month as zero. Distinguish missing pay from a zero estimate. |

Verify a partial paycheck, extra income, negative cash, overspending and the
[rounding examples](spec.md#edge-cases). Advance a test clock over December
and leap February. Change filters, selected month and budgets. The historical
window follows only the local calendar. Never expose a production clock override.

## D. Accessibility and acceptance

Run each journey keyboard-only at 320 CSS pixels and desktop width. Check
focus return, errors, text announcements, contrast, overflow and accessible
names alongside automated WCAG 2.2 AA checks. Use five new volunteers and
synthetic data for SC-004. At least four must enter salary and explain today's
cash, budget remaining and projected closing cash unaided within three minutes.
Record anonymous outcomes separately from [the MVP trial](../001-family-budget/usability.md).
Missing human results remain pending.
