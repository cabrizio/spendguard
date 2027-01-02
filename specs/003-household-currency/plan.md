# Implementation plan — Household currency (USD and EUR)

**Spec Kit branch** `003-household-currency` · **Date** 2026-12-31 · [Specification](spec.md)

## Summary

Store one fixed currency per household, USD or EUR, and make every money
display, input and PDF review follow it. Ledger arithmetic, RPCs and wire
formats stay in integer cents and do not change. A single pure money module
replaces the USD-only formatter. The PDF reader takes the household currency,
detects the document currency, reads European amounts and day-first dates,
and flags foreign-currency rows. Existing households become USD with no
change to any figure.

The [clarifications](spec.md#clarifications) govern format and scope:
European-style EUR display and input, English statement layouts only,
currency fixed at creation, foreign rows flagged, and space grouping
accepted in PDFs only.

## Technical Context

| Area | Decision |
| --- | --- |
| Language and platform | Node 24, strict TypeScript 5.9, Next.js 16 App Router, React 19. Before writing code, read the relevant guide in `node_modules/next/dist/docs/` as required by [AGENTS.md](../../AGENTS.md). |
| Dependencies | No new packages. Reuse Zod 4.6.7 and the pinned PDF.js worker. Formatting avoids `Intl` ([research 3](research.md#3-one-pure-money-module-for-formatting-and-input)). |
| Storage | One additive migration: an enum, a defaulted column and an immutability trigger ([data model](data-model.md)). No ledger, RPC or snapshot change. |
| Testing | Node test runner with PGlite fresh and populated migrations, parser unit tests on cells and WinAnsi PDF fixtures, local Supabase with Python Playwright, axe-core, and manual VoiceOver and NVDA checks |
| Performance | No new queries: `currency` is added to household selects that already run. Parser cost is unchanged within the 002 limits (500 rows, 50 pages, 30 s). |
| Scope | USD and EUR, two minor digits each. English Date, Description, Debit and Credit statements, and English-labeled receipts. The demo stays USD. |
| Constraints | Verified membership and RLS unchanged. Exact cents, no conversion, no fallback to USD on a failed read. WCAG 2.2 AA at 320 CSS pixels. |

## Constitution Check

[Constitution v1.0.0](../../.specify/memory/constitution.md).

| Principle | Before research | After design |
| --- | --- | --- |
| I. Household privacy | Pass. No new data leaves the household. | Pass. Currency is read through the existing RLS. The invitation email adds only a currency code, never the household name ([research 6](research.md#6-tell-invitees-the-currency-without-exposing-the-household)). PDF rules from 002 are unchanged. |
| II. Reproducible balances | Pass. This makes "one declared currency per household" explicit. | Pass. Cents and caps are unchanged. The currency cannot change after creation. Imports are re-checked against the household currency on the server. A worked EUR example is in the [data model](data-model.md#worked-example-eur). |
| III. Shared control | Pass. Only the owner chooses the currency, at creation. | Pass. Currency is shown in text on every money surface. Cross-currency files are rejected with both codes named. Foreign rows need an explicit confirmation. |
| IV. Accessible by default | Pass. Currency is conveyed in text, not only as a symbol. | Pass, pending manual evidence. The radio group, hints, no-wrap amounts and screen reader checks have a documented fallback ([research 8](research.md#8-accessibility-of-european-amounts)). |
| V. Specify and verify | Pass. Two clarified P1 stories with examples. | Pass. Traceability below. Balance-affecting code (formatting and parsing) gets regression tests against today's USD output. |

No exceptions requested.

## Project Structure

### Documentation (this feature)

- Phase 0 — [Research and alternatives](research.md)
- Phase 1 — [Data model](data-model.md), [currency contract](contracts/currency.md),
  [PDF review changes](contracts/pdf-review.md) and [validation guide](quickstart.md)
- Phase 2 — `tasks.md` (from `$speckit-tasks`)

### Source Code (repository root)

```text
supabase/migrations/
  20261231000100_household_currency.sql   enum, column, immutability trigger
src/
  lib/
    money.ts                    new: format, parse, prefill, labels
    budget.ts                   money() and spendingStatus delegate to money.ts
    cash-flow/
      input.ts                  parseCashAmount takes the currency
      pdf-layouts.ts            currency detection, EUR amounts and dates, foreign rows
      pdf-reader.ts             pass currency, new rejection messages
      import.ts                 importCommand gains currency
    supabase/
      ledger.ts                 select and validate currency
      database.types.ts         regenerated
  components/
    household-currency.tsx      new: context provider and useMoney()
    account-total.tsx, account-summary.tsx
  app/
    households/                 currency choice, list badge, settings line
    budget/, expenses/          labels, input parsing, prefill
    account/                    statement code, dialogs, editors
    account/import/             layout hint, foreign-row confirmation
    account/import/confirm/     currency re-check before confirm_import
    invitations/                owner page line, email text
tests/
  money.test.mjs                new: USD parity and EUR rules
  currency.test.mjs             new: migration, default, immutability
  pdf-review.test.mjs           EUR, mixed, unlabeled and foreign fixtures
  fixtures/cash-flow/generate.mjs   WinAnsi text, EUR documents
  auth/                         EUR journeys in households, budget, account and PDF review
```

## Delivery sequence and traceability

| Slice | Requirements | Design and exit evidence |
| --- | --- | --- |
| Foundation · schema | FR-001, FR-006 | Migration, regenerated types, `currency.test.mjs`. Populated-database totals are identical before and after. The previous app works against the new schema ([E](quickstart.md#e-rollout-check)). |
| Foundation · money module | FR-003, FR-004, FR-005 | `money.ts` with USD output identical to `money()` across the range, before any UI change. Then route every call through it with USD still the only option. Existing tests stay green. |
| US1 · P1 · EUR households | FR-001 to FR-006, FR-011 | Currency choice, loaders, context, labels, input and prefill. Run [A](quickstart.md#a-eur-household-end-to-end) and [C](quickstart.md#c-usd-regression) for SC-001 and SC-002. |
| US2 · P1 · EUR PDFs | FR-007 to FR-010 | Parser changes driven by cell-level tests first, then WinAnsi fixtures, foreign-row UI and the confirm re-check. Run [B](quickstart.md#b-eur-pdf-review) for SC-003 and SC-004. Depends only on the foundation slices, not on US1 UI. |
| All journeys | FR-011, SC-005 | Run [D](quickstart.md#d-accessibility) and a five-tester check that each tester can create a EUR household and enter 25,05 €. |

Begin each slice with failing tests. Keep `formatMoney` and
`parseMoneyInput` free of React and Supabase so the parser, routes and pages
share them. Scope browser assertions that match `$` to named regions so EUR
pages do not mask USD regressions.

## Rollout and recovery

1. Apply the migration to a populated disposable database. Compare
   household, budget, cash and statement totals before and after. Run the
   previous app build against it. Regenerate types and run `npm run check`
   and the [validation guide](quickstart.md).
2. Deploy the migration first. It is compatible with the running app because
   of the `USD` default. Then deploy the app. EUR is available as soon as
   the creation form offers it.
3. **Recovery.** If EUR formatting or parsing is wrong, hide the EUR option
   in the creation form (one-line change), leaving existing EUR households
   readable, and fix forward. Never drop the column or enum once a EUR
   household exists, because that would silently turn its amounts into USD.
   If no EUR household exists yet, a down migration may drop the trigger,
   column and type. If a cross-currency import is ever saved, suspend
   imports, identify the rows by source claim and repair with the owner.
