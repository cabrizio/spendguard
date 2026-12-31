# Feature 002 release verification

**Decision — Pending.** The automated checks pass. Two conditions remain:

1. **Rollback compatibility.** With `20261229000900_forecast_inputs.sql`
   applied, the build before US3 rejects every statement snapshot, so its
   Account page is unavailable. Summaries still work. This contradicts the
   [rollout plan](plan.md#rollout-and-recovery), which deploys compatible
   database changes first and keeps the previous build for rollback. Either
   make the forecast inputs opt-in with a follow-up migration, or deploy the
   migration together with this application and treat rollback as restoring
   the database too.
2. **SC-004 human evidence.** Zero of five first-time volunteers observed.
   See [Human evidence](#human-evidence-t051).

This record does not change the demo or the [feature 001 release](../001-family-budget/release.md).

## Local verification · 2026-12-31 UTC

The checks ran on `cdbd2c5` plus the T047–T050 changes, with Node 22.19.0,
Next.js 16.5.3, PDF.js 6.5.438, Python Playwright 1.62 with Chromium,
axe-core 4.14.1, Supabase CLI 3.8.0 and the local Supabase services. The live
suites used synthetic accounts and Mailpit. No hosted project or real email
delivery was involved.

| Check | Outcome |
| --- | --- |
| `npm run check` | Passed lint, type checking, 126 Node tests and the production build. |
| `npm run db:check` | Passed. All 13 migrations are applied to the shared local volume. |
| `npm run test:live` | Passed all 19 suites: browser setup, service checks, cash fixtures and ledger, authorization, auth, households, budget, ledger, expenses, invitations, spending, account contract (14), account (17), forecast (9), accessibility, import race (5), import contract (11) and PDF review (17). |
| `npm run test:authorization` | Passed. See [Authorization](#authorization-t048). |
| `npm run test:accessibility` | Passed twice in a row. 52 scans with zero violations and zero incomplete results. See [Accessibility](#accessibility-t047). |
| Production build | Passed the same-origin worker privacy test, all 9 forecast tests and all 17 two-browser account tests on `npm start`. |

## Upgrade and recovery rehearsal (T049)

| Rehearsal | Evidence | Outcome |
| --- | --- | --- |
| Fresh install | `npm test` applies all 13 migrations to an empty PGlite database for every suite. | Passed. |
| Populated upgrade | [forecast-upgrade.test.mjs](../../tests/forecast-upgrade.test.mjs) stops at `…0700`, records purchases before and after an opening, member income and a confirmed import, then applies `…0800` and `…0900`. | Passed. Summaries, `monthly_totals`, `monthly_category_totals` and an import replay are identical. Statements gain only `forecast`. No existing grant changed. New grants cover only `salary_expectations`, `set_expectation` and `write_expectation`. |
| Earlier upgrades | [cash-upgrade.test.mjs](../../tests/cash-upgrade.test.mjs) upgrades a 001 database with legacy timestamp ties. | Passed. Totals and grants are unchanged and direct inserts receive the next order. |
| Previous app on the new schema | The `main` snapshot parser (`d63aefe`) read a fully migrated database. Old RPC writes and direct expense inserts were also run after the upgrade. | Writes and summaries work. **Statements are rejected.** See condition 1. |
| Imported purchases in the forecast | An import in the latest complete month and one four months back. | The recent purchase counts once. Replays, a second review and a reused source token never add it again. The older one stays outside the window but sets history start. |
| Backup and restore, embedded | A PGlite data directory dump restored into a new instance. | Identical summary and statement reads. Owner-only and version rules still apply. |
| Backup and restore, PostgreSQL | `pg_dump -Fc` of the local database restored with `pg_restore` into a separate database in the same container, then dropped. | Row counts and cent totals match for expenses, income, openings, expectations, claims, receipts, cash state and migration history. `pg_restore` reported 33 errors for Supabase-managed objects that already exist in a new database. Rehearse against a hosted backup before production. |

Not rehearsed: a hosted backup and restore, deployment to a staging project,
and a rollback of a deployed build.

## Production build checks

- **Worker.** The PDF.js worker loads from the application origin. Requests
  and browser storage contain no unselected rows, filenames or page text.
- **Refresh latency.** Over 11 shared saves in three two-browser tests, the
  second session showed the confirmed change 1.84 to 2.36 seconds after the
  write (median 1.85 s), within the five-second requirement.
- **Logs.** The development server (2,066 lines), production server and
  database logs contain no fixture payees, descriptions, amounts, PDF
  markers, source tokens or test email addresses.
- **Load.** During this work, `test:account` missed the five-second budget
  once when the machine's load average was about 60. It passed at loads
  between 7 and 20. Watch refresh latency on shared CI runners.

## Authorization (T048)

[authorization.mjs](../../tests/auth/authorization.mjs) uses the live Data
API with ordinary sessions and no service key:

- Anonymous callers are refused by every new function and table, and the
  private receipt and claim tables are not exposed.
- Two households hold identical income, purchases and expectations. Neither
  owner nor a stranger can read rows, totals or forecasts of the other
  household, or call its opening, expectation, income or import functions.
- A claim in one household leaves the identical entry in the other as a
  possible match, never as imported.
- A member records income as self but cannot edit the owner's income, set the
  opening or an expectation, or write any new table directly.
- A switched session cannot reuse the previous user's view or `unchanged`
  validator.
- Removal during a review blocks the confirmation, cached validators and all
  later reads. The removed member's confirmed income keeps its attribution.
- An unverified sign-up receives no session and stays anonymous.
- Error responses carry only a code, never household names, payees or amounts.

## Accessibility (T047)

The keyboard walkthrough now continues from the statement to the forecast
and PDF review. It covers the missing-input forecast, expectation validation,
focus return to the trigger, the confirmed-save announcement, the shortfall
note, PDF document type and file selection, review rows, cancel and a
rejected file. All 26 states were scanned at 1280 and 320 CSS pixels with
axe rules tagged WCAG A and AA through 2.2. The forecast and review screens
had no violations.

Findings, both in the test harness:

- `enter()` cleared fields with Control+A, which moves the caret on macOS.
  Typing then produced values such as 25.050, and validation correctly
  rejected them. This caused the earlier failure at Budget remaining. The
  helper now uses ControlOrMeta+A.
- A scan right after enabling **Confirm import** measured the button during
  its 150 ms opacity transition (2.8:1). Scans now wait for running
  animations, and the settled button passes.

Choosing a file and selecting a review category use Playwright actions after
reaching the control by Tab, because the system file picker and native
select popups are outside the page. These checks cover Chromium. Human
screen-reader evaluation and other browsers remain outside the automated
evidence. No full WCAG conformance claim is made.

## Human evidence (T051)

**Pending. Zero of five observed.** The moderator observes five first-time
volunteers using synthetic data, following [Quickstart D](quickstart.md#d-accessibility-and-acceptance).
At least four must, unaided and within three minutes, enter an expected
salary and correctly explain today's cash, budget remaining and the
projected closing cash. Record only anonymous outcomes below. Automated runs,
rehearsals and team members who built the feature never count. Keep T051 and
the release pending until all five slots are filled and the criterion is met.

| Participant | Date | Salary entered | Cash explained | Budget explained | Closing explained | Seconds | Unaided | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | | | | | | | | |
| P2 | | | | | | | | |
| P3 | | | | | | | | |
| P4 | | | | | | | | |
| P5 | | | | | | | | |
