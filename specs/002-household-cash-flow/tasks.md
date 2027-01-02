---
description: "Implementation tasks for SpendGuard household cash flow"
---

# Tasks — 002 Household cash flow

[Specification](spec.md) · [Plan](plan.md) · [Research](research.md) · [Data model](data-model.md) · [Account contract](contracts/account.md) · [PDF contract](contracts/pdf-review.md) · [Quickstart](quickstart.md)

Task IDs are scoped to feature 002. Paths start at the repository root.
`[P]` identifies independent work within the groups listed below. Start each
slice by demonstrating its failing expectations, as required by the
[plan](plan.md#delivery-sequence-and-traceability). Use synthetic data only.
Apply migrations in filename order on a disposable local stack. Never edit
an applied migration. Keep the public demo independent of private data.

## Phase 1 — Setup

**Goal** Make existing tests reusable for both fresh installs and upgrades.

- [X] T001 [P] Extend `tests/database.mjs` to load migrations through a chosen cutoff, seed verified and unverified users, then apply later migrations. Preserve the default fresh-database path and check existing fixtures in `tests/access.test.mjs` and `tests/ledger.test.mjs`.
- [X] T002 [P] Add synthetic owner, member, former-member and stranger sessions for two households in `tests/auth/cash-fixtures.mjs` using `tests/auth/local-client.mjs`. Reject nonlocal targets and keep secrets and financial inputs out of test output.

**Checkpoint** Existing Node tests pass and both local households have independent test identities.

## Phase 2 — Shared prerequisites

**Goal** Establish authorization, stable ordering, safe retries and exact input handling before adding financial workflows.

- [X] T003 [P] Add fresh and populated upgrade tests in `tests/cash-upgrade.test.mjs` for timestamp ties, empty households, immutable order, direct expense inserts, unchanged versions, grants, existing budget totals and old RPC compatibility.
- [X] T004 [P] Cover authorization after membership changes, verified identity, cross-household denial and request replay conflicts in `tests/cash-access.test.mjs`. Exercise direct grants, private metadata and caller-supplied actor or order attempts.
- [X] T005 [P] Add input boundary cases in `tests/cash-input.test.mjs` and implement signed opening amounts, unsigned payments, expectation amounts, dates and wire cent strings in `src/lib/cash-flow/input.ts` using `src/lib/budget.ts`. Reject invalid precision before conversion.
- [X] T006 Create `supabase/migrations/20261229000100_cash_state.sql` with the restricted writer, verification helper, household lock and post-lock membership check. Backfill expense order, install direct-insert and revision triggers and guard existing edit/delete functions. Apply [data-model.md](data-model.md#stored-records) for `households.id`, `cash_state.household_id`, `cash_state.last_order`, `cash_state.revision`, `expenses.id`, `expenses.household_id`, `expenses.spent_on`, `expenses.category`, `expenses.payee`, `expenses.amount_cents`, `expenses.created_by`, `expenses.created_at`, `expenses.version` and `expenses.save_order`.
- [X] T007 Implement private successful-command storage and replay helpers in `supabase/migrations/20261229000200_cash_requests.sql`. Authorize before replay and compare the normalized command before checking stale versions. Apply [data-model.md](data-model.md#stored-records) for `private.cash_requests.household_id`, `private.cash_requests.actor_id`, `private.cash_requests.request_id`, `private.cash_requests.command_digest`, `private.cash_requests.operation` and `private.cash_requests.result`.
- [X] T008 Write failing guard checks in `tests/cash-request.test.mjs`, then implement the shared route guard in `src/app/account/request.ts` using `src/lib/supabase/server.ts`. Enforce same-origin JSON POST, verified session, original page identity, household scope and strict payloads. Preserve refresh cookies and private no-store headers. Map failures to the [contract outcomes](contracts/account.md#error-outcomes-for-all-account-routes) without leaking sensitive details.

**Checkpoint** Run `npm test`. Confirm legacy purchases still work and the new guard, input and migration expectations pass. Apply RLS, explicit grants and the [write protocol](data-model.md#authorization-and-writes) to every later migration.

## Phase 3 — User Story 1 · Monthly statement and running account balance (P1, MVP)

**Goal** Record salary and additional income, see cash alongside budget remaining and share up-to-date balances.

**Independent test** Follow [Quickstart A](quickstart.md#a-statement-corrections-and-sharing) using manual entries only. Verify $2,584.95 cash, $634.95 budget remaining and a second session updated within five seconds. A late $10 expense changes the next opening to $2,574.95.

### Tests first

- [X] T009 [P] [US1] Add statement and write tests in `tests/cash-ledger.test.mjs` for assumed, explicit, negative and mid-month openings, empty months, same-day ordering, backdating, version conflicts, duplicate retries and running totals before pagination over 1,000 entries.
- [X] T010 [P] [US1] Exercise concurrent income changes, opening preview conflicts, replay after deletion and direct Data API role boundaries in `tests/auth/cash-ledger.mjs` using independent users.
- [X] T011 [P] [US1] Add POST contract tests for `/account/snapshot` and `/account/write` in `tests/auth/account_contract.py`. Cover full and unchanged responses, headers, errors, stale page identity, unauthorized changes, invalid selections and unknown fields.
- [X] T012 [P] [US1] Add two-browser scenarios in `tests/auth/account.py` for all six US1 examples, immediate and remote refresh, filters, date changes with unchanged totals, lost responses, open drafts, reconnect, sign-out and revoked membership.

### Implementation

- [X] T013 [US1] Create owner-controlled openings and attributed income with RLS, grants, indexes, ordering and revision triggers in `supabase/migrations/20261229000300_cash_entries.sql`. Apply [data-model.md](data-model.md#stored-records) for `account_openings.household_id`, `account_openings.effective_on`, `account_openings.amount_cents`, `account_openings.version`, `income_payments.id`, `income_payments.household_id`, `income_payments.received_on`, `income_payments.kind`, `income_payments.amount_cents`, `income_payments.description`, `income_payments.created_by`, `income_payments.created_at`, `income_payments.save_order` and `income_payments.version`.
- [X] T014 [US1] Implement opening preview, revision/date-bound confirmation and versioned income create, edit and delete RPCs in `supabase/migrations/20261229000400_cash_writes.sql`. Use the shared lock and replay helpers, enforce owner and creator rights and preserve confirmed balances on failure.
- [X] T015 [US1] Implement the invoker-rights `cash_snapshot` in `supabase/migrations/20261229000500_cash_snapshot.sql`. Derive household today, current cash, period totals and running balances from one authorized read. Apply the [statement rules](data-model.md#statement-and-account) before paging and support conditional reads by revision and date.
- [X] T016 [US1] Apply migrations through T015 locally, regenerate `src/lib/supabase/database.types.ts` and implement the typed snapshot loader and command adapters in `src/lib/supabase/cash-flow.ts`. Preserve exact cent strings and existing author aliases.
- [X] T017 [P] [US1] Implement `src/app/account/snapshot/route.ts` using the shared guard and loader. Verify the complete user, household and query scope before returning 204. Return 200 for new or changed views.
- [X] T018 [P] [US1] Implement opening and income actions in `src/app/account/write/route.ts` with stable IDs, expected versions, validated inputs and the [write response format](contracts/account.md#post-accountwrite).
- [X] T019 [US1] Build `src/components/account-total.tsx` and `src/components/use-account-snapshot.ts`. Poll every two seconds with one active request, refresh on save, focus, resume and day change, discard stale replies and clear data on denial. Disable writes on stale reads and preserve same-user drafts.
- [X] T020 [US1] Add the exact protected account page in `src/proxy.ts`, `src/app/account/page.tsx` and `src/app/account/loading.tsx`. Render the initial snapshot, named totals, dated running rows, navigation, author labels, purchase controls and distinct unavailable, empty and partial-month states.
- [X] T021 [US1] Implement owner preview and confirmation in `src/app/account/opening-editor.tsx` and income creation, correction and confirmed deletion in `src/app/account/income-editor.tsx`. Connect both in `src/app/account/page.tsx` with sharing notices, accessible errors, draft recovery, unchanged retries and stale-version reloads.
- [X] T022 [US1] Integrate the shared account region into `src/app/households/page.tsx` and `src/app/expenses/page.tsx`. Update `src/app/expenses/expense-editor.tsx` to refresh confirmed cash and related views without a full reload, retaining the saved month and applicable filter.
- [X] T023 [US1] Scope existing budget assertions in `tests/auth/households.py`, `tests/auth/expenses.py`, `tests/auth/spending.py`, `tests/auth/accessibility.py` and `tests/auth/usability.py` to named regions. Keep the 001 trial exercise, timing rules, scoring and observations unchanged.
- [X] T024 [US1] Wire the US1 database, contract and browser checks into `package.json` using the existing browser runner. Run `npm run check`, `npm run test:live` and `npm run trial -- --check` against the local stack and resolve regressions.

**Checkpoint** US1 works alone. Verify the original monthly budget remains independent of income and no other household can see its transactions.

## Phase 4 — User Story 2 · Review PDF bank statements and receipts (P1)

**Goal** Review local PDFs privately, identify repeats and confirm selected entries together.

**Independent test** Follow [Quickstart B](quickstart.md#b-pdf-review-and-races) on a fresh US1 household. A receipt and its matching debit produce one $25.05 purchase in either order. The 20-row case saves exactly 16 entries even after replay.

### Tests first

- [X] T025 [P] [US2] Create a deterministic synthetic PDF generator in `tests/fixtures/cash-flow/generate.mjs` for statement and receipt examples, ambiguous dates and totals, locked, image-only, malformed and oversized files. Assert parsed fields and rejected layouts in `tests/pdf-review.test.mjs`.
- [X] T026 [P] [US2] Cover source claims, possible matches, duplicate overrides and all-or-nothing failures in `tests/cash-import.test.mjs`. Race simultaneous confirmations and membership removal against local Supabase in `tests/auth/import-race.mjs`.
- [X] T027 [P] [US2] Add request and response tests for `/account/matches` and `/account/import/confirm` in `tests/auth/import_contract.py`. Exercise minimal keys, scope denial, count limits, changed revisions or day, replay, invalid rows and rejected raw document fields.
- [X] T028 [US2] Add all seven US2 scenarios in `tests/auth/pdf_review.py` using T025 fixtures. Check both import orders, manual and overlapping matches, legitimate identical charges, worker cancellation, household changes, revocation and absence of raw data in requests and persistent storage.

### Implementation

- [X] T029 [US2] Add private claims with household isolation and the transient matching RPC in `supabase/migrations/20261229000600_import_sources.sql`. Distinguish exact claims from reviewable date, direction and amount matches. Apply [data-model.md](data-model.md#stored-records) for `private.import_sources.household_id`, `private.import_sources.source_token`, `private.import_sources.entry_kind` and `private.import_sources.entry_id`.
- [X] T030 [US2] Implement the [atomic confirmation protocol](contracts/pdf-review.md#post-accountimportconfirm) in `supabase/migrations/20261229000700_confirm_import.sql`. Lock and reauthorize, handle replay, validate every selection, recheck matches, claim sources and write in original order. Return saved and skipped counts and roll back all changes on failure.
- [X] T031 [US2] Apply the import migrations locally, regenerate `src/lib/supabase/database.types.ts` and add typed matching and confirmation adapters in `src/lib/supabase/cash-import.ts`.
- [X] T032 [US2] Review and pin PDF.js in `package.json` and `package-lock.json`. Prepare its matching versioned same-origin worker via `scripts/prepare-pdf-worker.mjs` before dev, dev:local and build. Ignore generated assets in `.gitignore`.
- [X] T033 [US2] Implement browser-only lazy loading, signature and encryption checks, positioned text extraction, worker teardown and [resource limits](contracts/pdf-review.md#local-review) in `src/lib/cash-flow/pdf-reader.ts`. Keep original bytes local and discard raw buffers after parsing or cancellation.
- [X] T034 [US2] Implement separate statement and receipt parsers in `src/lib/cash-flow/pdf-layouts.ts` and stable household-scoped source tokens in `src/lib/cash-flow/pdf-source.ts`. Preserve source positions before correction, flag ambiguous fields and exclude summary and subtotal lines.
- [X] T035 [P] [US2] Implement `src/app/account/matches/route.ts` with the shared guard and key-only validation. Return the three match outcomes, local date, opening date and revision without retaining candidate details.
- [X] T036 [P] [US2] Implement `src/app/account/import/confirm/route.ts` with the shared guard, strict selection validation, a single confirmation RPC and safe conflict or retry responses.
- [X] T037 [US2] Protect `/account/import` in `src/proxy.ts`, link it from `src/app/account/page.tsx` and implement `src/app/account/import/page.tsx` and `src/app/account/import/review.tsx`. Show format limits, editable rows, required classifications, skipped matches, distinct overrides, selected counts and signed cash effect. Recheck on changes, confirm once, refresh totals and discard private state on completion, cancellation or loss of scope.
- [X] T038 [US2] Add fixture preparation and US2 suites to `package.json`. Run Quickstart B in development and verify the same-origin worker in a production build. Exercise the limits without truncation and verify no PDF contents or private values enter logs.

**Checkpoint** The import workflow works independently of forecasting. Rejecting a document, cancelling review or failing one selection commits no entries or claims.

## Phase 5 — User Story 3 · Forecast next month (P2)

**Goal** Explain the next month's estimated spending, net change and closing balance using three complete months and expected salary.

**Independent test** Follow [Quickstart C](quickstart.md#c-forecast) using manually entered expenses. Verify $1,500 estimated spending, +$500 net change and $1,650 closing cash. Lower next salary to $200 and verify a $150 shortfall without changing actual cash.

### Tests first

- [X] T039 [P] [US3] Cover all six US3 examples in `tests/forecast.test.mjs` with fixed calendar inputs, partial salary, extra income, missing and explicit zero values, overspending, large cent sums, rounding boundaries, leap February and year rollover.
- [X] T040 [P] [US3] Add database cases in `tests/forecast-history.test.mjs` for owner-only expectations, revision changes, stale versions, backdating, deletion, history predating the opening, empty covered months and incomplete periods. Verify no income or budget mutation.
- [X] T041 [P] [US3] Test `setExpectation` and forecast snapshot responses in `tests/auth/forecast.py` with two sessions. Cover omitted inputs, denied writes, changed periods, live corrections, filter independence, source month labels and shortfall text.

### Implementation

- [X] T042 [US3] Add the expectation table, RLS, versioned owner command, replay and revision updates in `supabase/migrations/20261229000800_salary_expectations.sql`. Apply [data-model.md](data-model.md#stored-records) for `salary_expectations.household_id`, `salary_expectations.month`, `salary_expectations.amount_cents` and `salary_expectations.version`.
- [X] T043 [US3] Extend the authorized snapshot in `supabase/migrations/20261229000900_forecast_inputs.sql` with [history coverage](data-model.md#read-models), three complete household months, current actuals and both salary expectations. Keep the forecast independent of selected month and budgets. Apply locally and regenerate `src/lib/supabase/database.types.ts`.
- [X] T044 [US3] Implement the [six forecast outputs](data-model.md#forecast) as a pure function in `src/lib/cash-flow/forecast.ts` using exact integer arithmetic, one rounding step, distinct missing reasons and zero floors only for remaining salary and spending.
- [X] T045 [US3] Integrate projections and expected salary commands in `src/lib/supabase/cash-flow.ts`, `src/app/account/snapshot/route.ts` and `src/app/account/write/route.ts`. Preserve independent known results and serialize cents exactly. Derive dates from the household clock.
- [X] T046 [US3] Add the owner editor and member-readable breakdown in `src/app/account/forecast.tsx` and mount it in `src/app/account/page.tsx`. Show estimate labels, source amounts, missing input guidance and shortfall text. Register the live check in `package.json` and run Quickstart C.

**Checkpoint** Recalculate on edits and local month changes. Verify missing history never produces a misleading zero estimate. No PDF import is required.

## Phase 6 — Cross-cutting verification and release

**Goal** Demonstrate that all three stories work together and record remaining release risks.

- [X] T047 [P] Extend `tests/auth/accessibility.py` for account, PDF review and forecast. Run [Quickstart D](quickstart.md#d-accessibility-and-acceptance) by keyboard at 320 CSS pixels and desktop width. Resolve WCAG 2.2 AA failures including focus, announcements, text alternatives and reflow.
- [X] T048 [P] Extend `tests/auth/authorization.mjs` with two households sharing transaction details. Exercise every new read and write, direct RPC access, unverified identities, switched sessions and removal mid-review. Verify no unauthorized data, cache reuse or sensitive logging.
- [X] T049 Rehearse [upgrade and recovery](plan.md#rollout-and-recovery) on fresh and populated disposable databases, including the previous app and restoration. Run `npm run check`, `npm run test:live` and the technical checks in `specs/002-household-cash-flow/quickstart.md`. Verify imported expenses affect the average once when their month enters the forecast window. Record migration comparisons, production worker checks, refresh latency, accessibility results and gaps in `specs/002-household-cash-flow/release.md`.
- [X] T050 Update `docs/architecture.md` and `README.md` with verified routes, permissions, PDF limits, refresh behavior, forecast assumptions, local commands and remaining release conditions. Keep the demo and feature 001 release status separate.
- [ ] T051 Observe five first-time volunteers on synthetic data and record only anonymous SC-004 outcomes in `specs/002-household-cash-flow/release.md`. Require four unaided successes within three minutes for salary entry and explanation of all three figures. Keep release pending for missing observations or failed criteria. Never count automation as a participant.

## Dependencies and execution order

```text
Setup T001–T002 → Shared prerequisites T003–T008 → US1 T009–T024
                                                     ├─ US2 T025–T038 ─┐
                                                     └─ US3 T039–T046 ─┴─ T047–T051
```

Work in numbered order by default. Finish the preceding prerequisites before
starting a parallel group. US2 and US3 each depend on US1. Their story tests,
parser and forecast logic can proceed separately. Coordinate database changes
in migration order and serialize regeneration of `src/lib/supabase/database.types.ts`
and changes to `package.json` and `src/app/account/page.tsx`. In isolated
development, US3 can run directly on US1. Reapply the full ordered migration
set on a fresh database before integrating both stories.

### Parallel examples

| Stage | Tasks that can run together | Join point |
| --- | --- | --- |
| Setup | T001 and T002 | Before T003 |
| Shared prerequisites | T003, T004 and T005 | Before T006 |
| US1 | T009–T012, then T017 and T018 after T016 | Before T013 and T019 respectively |
| US2 | T025–T027, then T035 and T036 after T034 | Before T028 and T037 respectively |
| US3 | T039–T041 | Before T042 |
| Verification | T047 and T048 | Before T049 |

### Requirements and exit evidence

| Scope | Requirements | Tasks | Evidence |
| --- | --- | --- | --- |
| Permissions, validation and accessibility | FR-001, FR-005, FR-013 | T001–T008, T047–T051 | SC-003 isolation and SC-004 accessibility and comprehension |
| Statement and shared cash | FR-002, FR-003, FR-004 | T009–T024 | SC-001 exact balances and five-second updates, SC-003 permission checks |
| Reviewed imports | FR-006, FR-007, FR-008, FR-009 | T025–T038 | SC-002 counts and safe retries, SC-003 private previews |
| Forecast | FR-010, FR-011, FR-012 | T039–T046 | SC-001 projections, SC-004 explanation of cash versus forecast |

## Implementation strategy

1. Deliver the manual statement first. Validate through T024 before adding document processing or projections.
2. Demonstrate PDF review with synthetic files and forecasting with manual history. Then verify imported expenses enter the three-month average once.
3. Recheck the combined application and resolve failed gates before release. Preserve the existing [001 trial](../001-family-budget/usability.md) and its scorecard.
