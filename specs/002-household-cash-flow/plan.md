# Implementation plan — Household cash flow

**Spec Kit branch** `002-household-cash-flow` · **Date** 2026-12-29 · [Specification](spec.md)

## Summary

Extend the signed-in SpendGuard app with a monthly account statement, local
review of PDF receipts and bank statements, and a next-month cash forecast.
Keep purchases in the existing ledger. Add confirmed income and owner settings,
derive balances in PostgreSQL and calculate forecasts from exact cent totals.
Show the account total alongside the monthly budget without changing its math.

The [clarifications](spec.md#clarifications) govern forecast behavior. The
first version supports one shared USD account per household. It excludes bank
connections, OCR, document storage, currency conversion and automatic deposits.

## Technical Context

| Area | Decision |
| --- | --- |
| Language and platform | Node 24, strict TypeScript 5.9, Next.js 16 App Router, React 19, responsive desktop and mobile web |
| Dependencies | Existing Tailwind 4, shadcn/ui, Supabase Auth and PostgREST. Use Zod 4.6.7 on the server to validate JSON inputs and RPC results. Add a reviewed, pinned PDF.js distribution only for local PDF selection. |
| Storage | Supabase PostgreSQL with RLS and additive migrations. Temporary PDF review stays in browser memory. |
| Testing | Node test runner, PGlite fresh and populated migrations, local Supabase with independent sessions, Python Playwright, axe-core and moderated usability checks |
| Performance | Update on save without manual reload. Other connected views must refresh within five seconds. Check with two sessions, 25-row pages and a ledger exceeding the 1,000-row API limit. |
| Scope | One selected household per view, one PDF per review, three complete calendar months per forecast. Start with the [proposed file limits](contracts/pdf-review.md#local-review). |
| Constraints | Verified identity and household membership, UTC or IANA local dates, exact cents, no private shared cache, no third-party document processing, WCAG 2.2 AA at 320 CSS pixels |

## Constitution Check

[Constitution v1.0.0](../../.specify/memory/constitution.md). Both checks
assess design readiness. Implementation evidence is still required.

| Principle | Before research | After design |
| --- | --- | --- |
| I. Household privacy | Pass. Reuse verified sessions and household RLS. | Pass. No uploaded files, scoped match data, least-privilege writes, denial and removal tests. |
| II. Reproducible balances | Pass. Preserve ledger and currency rules. | Pass. Exact sums, deterministic order, household periods, rounding and backdating examples, atomic retries. |
| III. Shared control | Pass. Retain owner and creator boundaries. | Pass. Opening preview, explicit review, confirmations, version checks, owner-only expectations and bounded refresh. |
| IV. Accessible by default | Pass. Keep all journeys keyboard operable. | Pass. Named regions, focus return, text states, narrow layout and automated plus manual checks. |
| V. Specify and verify | Pass. Three clarified stories with acceptance examples. | Pass. Traceability below covers all requirements. Generate and review tasks before implementing. |

No exceptions requested. Use synthetic data, versioned migrations and a
disposable local database before release.

## Project Structure

### Documentation (this feature)

- Phase 0 — [Research and alternatives](research.md)
- Phase 1 — [Data model](data-model.md), [account interface](contracts/account.md),
  [PDF review](contracts/pdf-review.md) and [validation guide](quickstart.md)
- Phase 2 — [Implementation tasks](tasks.md). The MVP's
  [task list](../001-family-budget/tasks.md) and release status remain separate.

### Source Code (repository root)

Proposed changes fit the [existing architecture](../../docs/architecture.md).

```text
src/
  proxy.ts                       protect account and review pages
  app/
    account/
      page.tsx                   statement, income, opening and forecast
      snapshot/route.ts          authorized polling and full reads
      write/route.ts             income and owner commands
      matches/route.ts           transient duplicate checks
      import/
        page.tsx                 client-only PDF review within a verified page
        confirm/route.ts         one import transaction
    households/                  account summary and entry point
    expenses/                    shared total and post-save refresh
  components/                    account total, refresh and accessible status
  lib/
    budget.ts                    reuse USD formatting and date validation
    cash-flow/                   exact forecasts, decimal inputs and PDF extraction
    supabase/                    server loader, RPC adapters and generated types
supabase/migrations/             ordered schema, policies, functions and grants
scripts/                         prepare the local PDF worker for dev and build
tests/
  *.test.mjs                     arithmetic, migration and permission checks
  fixtures/cash-flow/            synthetic statements and receipts
  auth/                          browser, authorization and race checks
```

Keep the existing static demo independent. Do not initialize a PDF worker
on other pages. Keep the existing monthly budget endpoints and use a
separate statement query so expense editing and budget paging remain compatible.

## Delivery sequence and traceability

| Slice | Requirements | Design and exit evidence |
| --- | --- | --- |
| US1 · P1 · Ledger | FR-001, FR-002, FR-003, FR-004, FR-005 | Prove access, upgrade, ordering and concurrency before building account reads and writes. Compare existing category and household totals before and after. |
| US1 · P1 · Shared screens | FR-004, FR-005, FR-013 | Add the account region and statement. Replace the expense editor's full document navigation with client navigation and a fresh authorized read. Run [A](quickstart.md#a-statement-corrections-and-sharing) for SC-001 and SC-003. |
| US2 · P1 · PDF review | FR-006, FR-007, FR-008, FR-009 | After ledger writes are stable, exercise local extraction and atomic confirmation with synthetic fixtures. Run [B](quickstart.md#b-pdf-review-and-races) for SC-002 and SC-003. |
| US3 · P2 · Forecast | FR-010, FR-011, FR-012 | Build from US1 snapshots independently of PDF import. Test history coverage, exact arithmetic and rollover with [C](quickstart.md#c-forecast) for SC-001. |
| All journeys | FR-001, FR-005, FR-013 | Extend the existing checks and run [D](quickstart.md#d-accessibility-and-acceptance) for SC-004. Document human observations separately. |

Begin each slice with failing expectations using the existing test harness.
Keep ledger and forecast arithmetic independent of UI formatting. Add new
live checks to `npm run test:live` and scope existing browser assertions to
named budget regions where tests currently count every amount or definition
on a page. Preserve the existing MVP trial task, scoring and result file.

## Rollout and recovery

1. Capture current totals and grants in a populated disposable database.
   Apply migrations in order, regenerate `src/lib/supabase/database.types.ts`,
   run the upgrade checks, then repeat against a fresh database. Test the
   previous app against the new schema, including direct expense inserts.
2. Run `npm run check` and the [live validation guide](quickstart.md).
   Measure two-session latency and worker behavior in the production build.
   Check logs for sensitive fields. Record any gaps before release.
3. Back up the target database and verify restoration separately. Deploy
   compatible database changes first, then enable account, PDF and forecast
   screens in delivery order. Keep the previous application build available.
4. On an access leak, incorrect balance or duplicate import, suspend affected
   writes and disable the affected UI. Revoke affected function grants if
   needed. Restore the prior compatible app, preserve committed income and
   source claims, compare totals and repair forward. For data corruption
   restore to a separate database and reconcile later writes before cutover.
   Repeat the affected checks before reopening.
