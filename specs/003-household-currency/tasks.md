---
description: "Implementation tasks for SpendGuard household currency (USD and EUR)"
---

# Tasks — 003 Household currency

[Specification](spec.md) · [Plan](plan.md) · [Research](research.md) · [Data model](data-model.md) · [Currency contract](contracts/currency.md) · [PDF contract](contracts/pdf-review.md) · [Quickstart](quickstart.md)

Task IDs are scoped to feature 003. Paths start at the repository root.
`[P]` marks independent work within the groups listed below. Start each
slice with failing tests, as the [plan](plan.md#delivery-sequence-and-traceability)
requires. Use synthetic data only. Never edit an applied migration. Keep the
public demo (`src/app/page.tsx`) in USD and independent of the money context.
Before touching Next.js code, read the relevant guide in
`node_modules/next/dist/docs/` as required by [AGENTS.md](../../AGENTS.md).

## Phase 1 — Setup

**Goal** Let the existing test harness produce EUR households and EUR PDFs.

- [ ] T001 [P] Add WinAnsi text encoding to `tests/fixtures/cash-flow/generate.mjs` so fixtures can draw `€` (byte `\200`) and U+00A0 (byte `\240`) with the standard font, keeping the ASCII-only guard for every other character ([research 7](research.md#7-generate-eur-fixtures-within-the-existing-pdf-writer)). Assert in `tests/pdf-review.test.mjs` that every existing USD fixture's bytes are unchanged.
- [ ] T002 [P] Add an optional `currency` argument (default `USD`) to the household helpers in `tests/database.mjs` and `tests/auth/cash-fixtures.mjs`, and add a EUR household, Olive, to the synthetic two-household setup. Existing callers must keep working unchanged.

**Checkpoint** `npm test` and `npm run test:cash-fixtures` pass with no behavior change.

## Phase 2 — Shared prerequisites

**Goal** Store the currency, share one money module and load the currency everywhere, while the app still only shows USD.

**⚠️** No user story work can start until this phase is complete.

### Tests first

- [ ] T003 [P] Write failing migration tests in `tests/currency.test.mjs`. Cover both a fresh database and a populated one (using the cutoff loader from 002 T001). Existing households must read as USD, with household, category, cash and statement totals identical before and after. An insert without a currency must give USD, and inserting `GBP` must fail with `22P02`. Direct updates by the owner and a member must fail with `42501` (no update grant); updates through a security-definer path and the service role must fail with `23514` from the trigger. Members must be able to read the currency through RLS. Apply [data-model.md](data-model.md#schema-change) for `public.household_currency`, `public.households.currency` and `private.keep_household_currency()`.
- [ ] T004 [P] Write failing tests in `tests/money.test.mjs`. `formatMoney` in USD must be byte-identical to the current `money()` in `src/lib/budget.ts` for negative, zero and positive values and for `bigint` sums above `Number.MAX_SAFE_INTEGER`. Check the EUR display and input examples from the [data-model.md value rules](data-model.md#value-rules), `sign: "always"` and `wholeUnits: "drop-zero"`. Check `parseMoneyInput` for every accepted and rejected example, each error code from the [contract](contracts/currency.md#money-module--srclibmoneyts), and the 9,999,999.99 range bound. Also cover `moneyInputValue` and `canonicalAmount`.

### Implementation

- [ ] T005 Create `supabase/migrations/20261231000100_household_currency.sql` with the enum, the defaulted column and the immutability trigger. Apply [data-model.md](data-model.md#schema-change) for `public.household_currency`, `public.households.currency` and `private.keep_household_currency()`. Revoke trigger function execution from `public`, `anon` and `authenticated`, following the existing migrations.
- [ ] T006 Apply migrations locally and regenerate `src/lib/supabase/database.types.ts` so that `Constants.public.Enums.household_currency` exists. Make T003 pass.
- [ ] T007 Implement `src/lib/money.ts` per the [money module contract](contracts/currency.md#money-module--srclibmoneyts) and [research 3](research.md#3-one-pure-money-module-for-formatting-and-input). Apply the [data-model.md value rules](data-model.md#value-rules) for USD and EUR display, accepted and rejected input, and the per-value range. It must be pure: no `Intl`, no floating point, no React or Supabase imports. Use U+00A0 before `€`, and take the negative sign from the current USD formatter. Make T004 pass.
- [ ] T008 Make `money()` and `spendingStatus()` in `src/lib/budget.ts` delegate to `formatMoney` with a `currency` argument. Replace the `.00` stripping with `wholeUnits: "drop-zero"`. Update callers and `tests/budget.test.mjs`, keeping the existing USD expectations.
- [ ] T009 [P] Give `parseCashAmount` in `src/lib/cash-flow/input.ts` a `currency` argument, built on `parseMoneyInput`, and keep `parseWireCents` unchanged. Add EUR cases for opening (signed), payment and expectation amounts to `tests/cash-input.test.mjs`.
- [ ] T010 [P] Create `src/components/household-currency.tsx` with a `HouseholdCurrency` provider and a `useMoney()` hook that returns `format`, `parse`, `inputValue` and `label` for the provided currency. Throw if it is used without a provider, and never default to USD ([data-model.md](data-model.md#household-currency), `Household currency.Read`).
- [ ] T011 Select `currency` with the household row and validate it with a Zod enum over `Constants.public.Enums.household_currency` in `src/lib/supabase/ledger.ts`, `src/app/households/page.tsx`, `src/app/account/page.tsx`, `src/app/account/import/page.tsx` and `src/app/invitations/page.tsx`. A failed or invalid read must give the existing unavailable state ([data-model.md](data-model.md#household-currency), `Household currency.Read`). Wrap each page's client tree in `HouseholdCurrency`.
- [ ] T012 Route every `money(` call and every hard-coded "(USD)" label in `src/app` and `src/components` (except `src/app/page.tsx`) through `formatMoney`, `useMoney()` or `currencyLabel` with the loaded currency. At this point only USD households exist, so output must not change.

**Checkpoint** `npm run check` and `npm run test:live` pass with identical USD output. The previous app build works against the migrated database ([Quickstart E](quickstart.md#e-rollout-check)).

## Phase 3 — User Story 1 · Create and run a household in EUR (P1, MVP)

**Goal** Owners can create EUR households, and every budget, expense, income, statement and forecast screen shows and accepts euros in European style.

**Independent test** Follow [Quickstart A](quickstart.md#a-eur-household-end-to-end). In Olive the running balances are 474,95 €, 2.474,95 € and 2.434,95 €, and the budget shows "634,95 € left". Typing `25.05` shows the comma hint. Maple (USD) is unchanged.

### Tests first

- [ ] T013 [P] [US1] Extend `tests/auth/households.py`:
  - USD is preselected, and the "can't be changed later" hint is announced.
  - Creating a EUR household shows "Olive · EUR" in the list and "Currency · EUR (fixed)" in the active household panel.
  - A retry with the same submission ID but a different currency is rejected.
  - An invalid currency value is rejected.
- [ ] T014 [P] [US1] Extend `tests/auth/budget.py` and `tests/auth/expenses.py` with EUR cases:
  - Field labels read "(EUR)".
  - `25,05`, `2.000,00` and `9.999.999,99` are accepted. `25.05`, `1 234,56` and `10.000.000,00` are rejected with the [contract hints](contracts/currency.md#money-module--srclibmoneyts), and the draft is kept.
  - Editing an expense prefills `25,05`.
  - Budget labels show `700 € left` and `634,95 € left`.
- [ ] T015 [P] [US1] Extend `tests/auth/account.py`:
  - Run spec scenarios US1-2 and US1-4 in Olive: running balances, totals, forecast `1.500,00 €` and `+500,00 €`, and `-1.300,00 €` after May salary drops.
  - A member of both Maple and Olive switching between them sees no `$` in Olive regions and no `€` in Maple regions.
  - The account total's "As of" line contains "EUR".

  The forecast checks (US1-4) need spec 002 US3 (002 T039–T046), which is not built yet. Until it is, skip them with that reason rather than deleting them.
- [ ] T016 [P] [US1] Extend `tests/auth/invitations.py`. The owner's invitations page must say "Invitees join a EUR household." The local mail capture must contain "in euros (EUR)" and not the household name.

### Implementation

- [ ] T017 [US1] Accept and validate `currency` in `createHousehold` in `src/app/households/actions.ts`. Insert it, and include it in the idempotent retry match so a retry with a different currency returns "Reload the form and try again." Apply [data-model.md](data-model.md#schema-change) for `public.households.currency`.
- [ ] T018 [US1] Add the required "Currency" radio group (USD default, EUR) with its hint to `src/app/households/create-form.tsx`. Disable it while the form is submitting, and preserve the choice on error.
- [ ] T019 [US1] Show the currency code:
  - in the household list and active household panel in `src/app/households/page.tsx`;
  - in the role and time zone lines in `src/app/budget/page.tsx` and `src/app/expenses/page.tsx`;
  - in `src/components/account-total.tsx` (the "As of" line) and `src/components/account-summary.tsx`.
- [ ] T020 [P] [US1] Update expense entry in `src/app/expenses/expense-editor.tsx` and `src/app/expenses/expense-list.tsx`:
  - labels via `useMoney().label`;
  - parse with `parseMoneyInput` and send `canonicalAmount` to `/expenses/write`;
  - prefill with `moneyInputValue`;
  - map each error code to its hint.
- [ ] T021 [P] [US1] Update `src/app/budget/limit-editor.tsx` the same way: label, parse, then send `canonicalAmount` to `saveLimit`. Pass the household currency to `spendingStatus` in `src/app/budget/page.tsx`.
- [ ] T022 [P] [US1] Update the account screens:
  - Replace the fixed "· USD" in `src/app/account/statement.tsx`.
  - Make `src/app/account/cash-dialog.tsx`, `src/app/account/opening-editor.tsx` and `src/app/account/income-editor.tsx` use currency-aware labels, `parseCashAmount(…, currency)`, prefill and formatting.
  - Once spec 002 US3 (002 T039–T046) has landed, format forecast figures with `sign: "always"` for net change wherever they are rendered. Until then, this item is blocked.
- [ ] T023 [P] [US1] Pass the household currency to `invitationMailer` in `src/app/invitations/action/delivery.ts` from `src/app/invitations/action/route.ts`, and use the [contract email text](contracts/currency.md#where-the-currency-appears). Add the owner-page line in `src/app/invitations/page.tsx`.
- [ ] T024 [US1] Keep EUR amounts from wrapping at 320 CSS pixels (U+00A0 plus the existing `wrap-anywhere` behavior on long totals). Scope any remaining `$`-matching assertions in `tests/auth/*.py` to named regions so EUR pages cannot mask USD regressions.
- [ ] T025 [US1] Run `npm run check` and `npm run test:live` against the local stack and fix regressions.

**Checkpoint** US1 works on its own: a EUR household can be run entirely by manual entry, and every USD journey and figure is unchanged (SC-001, SC-002).

## Phase 4 — User Story 2 · Import EUR bank statements and receipts (P1)

**Goal** EUR households can review and import EUR PDFs. Cross-currency files are rejected, and foreign-currency rows are flagged.

**Independent test** Follow [Quickstart B](quickstart.md#b-eur-pdf-review). The EUR statement import raises the account by 1.960,00 €. A EUR file in Maple and a USD file in Olive are both rejected, naming both currencies. The foreign row needs "Amount is in EUR". Confirming the 20-row statement twice adds exactly 16 rows.

Depends on Phase 2 only. It can run alongside Phase 3 except for T035, which uses `useMoney()` in the same patterns as T020.

### Tests first

- [ ] T026 [P] [US2] Add failing cell-level parser tests to `tests/pdf-review.test.mjs`:
  - every row of the [currency detection](contracts/pdf-review.md#currency-detection), [EUR amount](contracts/pdf-review.md#eur-amounts), [date](contracts/pdf-review.md#dates) and [receipt label](contracts/pdf-review.md#receipt-labels) rules, including U+202F grouping;
  - a mixed-style document;
  - a foreign card payment row;
  - local-language headers rejected as an unsupported layout.

  Assert that USD rows and `sourceToken` values are unchanged for every existing fixture. Update the existing rejection assertions in `tests/pdf-review.test.mjs` (the `foreign-statement` / `foreign-receipt` checks) from `unsupported-currency` to `currency-mismatch` for a USD household. Apply [data-model.md](data-model.md#document-currency-browser-only) for `Document currency.currency`, `Document currency.amountStyle` and `Document currency.dateOrder`, and [data-model.md](data-model.md#proposed-row-extended) for `Proposed row.foreign`.
- [ ] T027 [P] [US2] Rename the existing `foreign-statement` and `foreign-receipt` fixtures in `tests/fixtures/cash-flow/generate.mjs` to `eur-in-usd-statement` and `eur-in-usd-receipt`, and update every reference in `tests/pdf-review.test.mjs` and `tests/auth/pdf_review.py`, so "foreign" only means a foreign-currency row. Then add EUR fixtures and register them in `tests/import-fixtures.mjs`:
  - the US2-1 statement (payroll 2.000,00, Market 25,05, bus 40,00);
  - the US2-3 receipt (01.04.2024, 23,00 subtotal, 2,05 VAT, 25,05 paid, € on each line);
  - the foreign card payment statement;
  - a mixed-currency statement and an unlabeled statement;
  - a `Datum Buchungstext Soll Haben` statement;
  - the SC-003 20-row statement (16 eligible, 2 matches, 2 unsupported).
- [ ] T028 [P] [US2] Add `currency` cases to `tests/import-adapters.test.mjs`: required, `USD` or `EUR` only, and stripped from the RPC payload. Add contract cases to `tests/auth/import_contract.py`: a mismatched currency gets 409 `{ "code": "currency" }` with no rows saved, and a matching replay with the same `requestId` behaves as in 002.
- [ ] T029 [P] [US2] Extend `tests/auth/pdf_review.py` with spec scenarios US2-1 to US2-8 in Olive:
  - the layout hint before file selection;
  - cross-currency, mixed and unlabeled rejections, each saving nothing, with the existing `eur-in-usd-*` rejection checks updated to the new message;
  - foreign-row selection needing the "Amount is in EUR" confirmation, even after the amount is corrected;
  - the SC-003 statement confirmed twice adding exactly 16;
  - a receipt and the matching statement debit in either order adding one expense.

### Implementation

- [ ] T030 [US2] Add a `currency` parameter to `parsePdfLayout` in `src/lib/cash-flow/pdf-layouts.ts`. Replace the whole-text USD check with marker collection outside description cells, and reject with `missing-currency`, `mixed-currency` or `currency-mismatch` (carrying the document code). Apply [data-model.md](data-model.md#document-currency-browser-only) for `Document currency.currency`.
- [ ] T031 [US2] Implement EUR amount reading and per-document style selection, and currency-dependent date order, in `src/lib/cash-flow/pdf-layouts.ts`. Emit "Check amount format" and "Enter an unambiguous date" issues per the contract. Apply [data-model.md](data-model.md#document-currency-browser-only) for `Document currency.amountStyle` and `Document currency.dateOrder`.
- [ ] T032 [US2] In `src/lib/cash-flow/pdf-layouts.ts`:
  - Add `VAT` to the excluded receipt lines.
  - Make merchant detection skip lines containing any currency code.
  - Set `foreign` and the "Foreign currency transaction" issue on rows whose description, receipt item lines, or paid-total line (as a second amount) mention another currency.

  Apply [data-model.md](data-model.md#proposed-row-extended) for `Proposed row.foreign`. Make T026 pass.
- [ ] T033 [US2] Pass the household currency and name through `readPdf` in `src/lib/cash-flow/pdf-reader.ts`, and map the new error codes to the [contract messages](contracts/pdf-review.md#currency-detection) ("This document is in EUR. Olive uses USD.").
- [ ] T034 [US2] Add `currency` to `importCommand` in `src/lib/cash-flow/import.ts`. In `src/app/account/import/confirm/route.ts`, read the household's currency after the existing guard and return 409 `{ "code": "currency" }` on mismatch. Strip `currency` before calling `confirm_import` in `src/lib/supabase/cash-import.ts`. Make T028 pass.
- [ ] T035 [US2] Update `src/app/account/import/review.tsx`:
  - the layout hint per currency;
  - pass the currency to `readPdf` and the confirm command;
  - on a 409 currency response, discard the preview with the contract message;
  - format the effect with `useMoney()`.

  Update `src/app/account/import/entries.tsx`:
  - parse amount edits with `parseMoneyInput` and prefill with `moneyInputValue`;
  - show the foreign-row issue, start the row deselected, and require the "Amount is in EUR" (or USD) checkbox before it can be selected;
  - exclude an unconfirmed foreign row from the count and net effect.
- [ ] T036 [US2] Run `npm run fixtures:pdf`, `npm run test:pdf` and `npm run test:imports` and fix regressions.

**Checkpoint** US2 works with the Phase 2 foundation. Every existing USD fixture imports exactly as before (SC-002), and cross-currency loads are 100% rejected (SC-004).

## Phase 5 — Polish and verification

- [ ] T037 [P] Add Olive's household, budget, expenses, account and import pages to `tests/auth/accessibility.py`, including keyboard operation of the currency radio group and no horizontal scroll at 320 CSS pixels.
- [ ] T038 [P] Document the household currency, `src/lib/money.ts`, the `HouseholdCurrency` context and the import currency check in `docs/architecture.md`.
- [ ] T039 Run the manual VoiceOver (Safari) and NVDA (Firefox) checks from [Quickstart D](quickstart.md#d-accessibility) and record what each reads in `specs/003-household-currency/validation.md`. If either misreads `1.234,56 €`, apply the [research 8 fallback](research.md#8-accessibility-of-european-amounts) in `src/lib/money.ts` consumers and re-run T037.
- [ ] T040 Run [Quickstart E](quickstart.md#e-rollout-check) against a populated disposable database and record the before-and-after totals and the previous build's results in `specs/003-household-currency/validation.md`.
- [ ] T041 Run the five-tester SC-005 check (create a EUR household, enter 25,05 €, name the currency from the budget, statement and import screens) and record the results in `specs/003-household-currency/validation.md`.
- [ ] T042 Run `npm run check` and `npm run test:live` once more, and record any skipped checks and open risks in `specs/003-household-currency/validation.md`.

## Dependencies

```text
Setup T001–T002 → Shared prerequisites T003–T012 ─┬─ US1 T013–T025 ─┐
                                                  └─ US2 T026–T036 ─┴─ Polish T037–T042
```

- T005 needs T003 written. T006 needs T005. T007 needs T004. T008–T012 need T006 and T007.
- T011 and T012 touch many of the same page files. Do them in order, after T010.
- US1 and US2 depend only on Phase 2. Serialize edits to `src/app/account/page.tsx`, `package.json` and `src/lib/supabase/database.types.ts`.
- T035 follows the `useMoney()` patterns from T020. If the stories run in parallel, finish T020 first.
- T039–T042 need both stories complete.
- The forecast parts of T015 and T022 are blocked by spec 002 T039–T046. Every other part of US1 can ship without them.

### Parallel examples

| Stage | Tasks that can run together | Join point |
| --- | --- | --- |
| Setup | T001 and T002 | Before T003 |
| Shared prerequisites | T003 and T004, then T009 and T010 after T008 | Before T005 and T011 respectively |
| US1 | T013–T016, then T020–T023 after T019 | Before T017 and T024 respectively |
| US2 | T026–T029 | Before T030 |
| Stories | Phase 3 and Phase 4, staffed separately | Before T037 |
| Polish | T037 and T038 | Before T039 |

### Requirements and exit evidence

| Scope | Requirements | Tasks | Evidence |
| --- | --- | --- | --- |
| Stored, fixed currency | FR-001, FR-006 | T003, T005, T006, T011, T017, T018 | `tests/currency.test.mjs`, SC-002 totals unchanged |
| Display and input | FR-002, FR-003, FR-004, FR-005 | T004, T007–T010, T012, T019–T024 | `tests/money.test.mjs`, SC-001 EUR worked examples |
| PDF currency and EUR parsing | FR-007, FR-008, FR-010 | T026, T027, T030–T033, T035 | `tests/pdf-review.test.mjs`, SC-003 |
| Import rules and server check | FR-009 | T028, T029, T034, T036 | SC-003 counts, SC-004 rejections |
| Accessibility and comprehension | FR-011 | T037, T039, T041 | SC-005, screen reader notes |

## Implementation strategy

1. Land Phase 2 on its own: the migration plus the money module, with identical USD output. This is safe to deploy and gives the rollback point described in the [plan](plan.md#rollout-and-recovery).
2. **MVP:** deliver US1 so EUR households work by manual entry. Keep the EUR option out of the creation form until T025 passes.
3. Add US2 so EUR households can import PDFs. Verify cross-currency rejection before announcing EUR support.
4. Finish Phase 5 and record the evidence in `validation.md` before release.
