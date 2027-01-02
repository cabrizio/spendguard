# Validate household currency

[Plan](plan.md) · [Currency contract](contracts/currency.md) · [PDF review changes](contracts/pdf-review.md)

## Check the plan

```sh
SPECIFY_FEATURE_DIRECTORY=specs/003-household-currency \
  .specify/scripts/bash/check-prerequisites.sh --require-spec --require-tasks --include-tasks --json
```

Expect the 003 directory with research, data model, contracts, quickstart and tasks.

## Unit and migration checks

Run `npm test`. Expect, in addition to every existing test still passing:

- **Migration** (fresh and populated PGlite): existing households read as
  USD and every category, cash and statement total matches the snapshot
  taken before the migration. Inserting without `currency` gives USD.
  Inserting `GBP` fails. Updating `currency` fails for the owner, a member
  and a security-definer path.
- **Money module**: `formatMoney` matches today's `money()` for USD over
  the full range, including sums above `Number.MAX_SAFE_INTEGER`. Expect
  the EUR outputs in the [value rules](data-model.md#value-rules).
  `parseMoneyInput` accepts and rejects each example there and never
  returns fractional cents.
- **PDF parser** (`npm run test:pdf`): every existing USD fixture produces
  the same rows and source tokens as before. New EUR fixtures cover each
  row of the amount and date tables in the
  [PDF contract](contracts/pdf-review.md#eur-amounts), plus a foreign card
  payment row, a mixed-currency document, an unlabeled document and the
  20-row SC-003 statement.

## A. EUR household end to end

Start the local stack (`npm run db:start`, `npm run dev:local`).

1. Create Olive with EUR. Confirm the hint says the currency can't change
   and the list shows "Olive · EUR".
2. Repeat [spec scenario US1-2](spec.md#user-story-1--create-and-run-a-household-in-eur-p1):
   opening 500,00 €, April limit 700,00 €, then Market 25,05 €, salary
   2.000,00 € and bus 40,00 €. Expect running balances 474,95 €, 2.474,95 €
   and 2.434,95 €, and the budget label "634,95 € left".
3. Type `25.05` in the expense amount and expect the comma hint, with the
   draft kept. Type `9.999.999,99` and expect it to be accepted. Type
   `10.000.000,00` and expect the range error.
4. Edit the Market expense and expect the field to be prefilled with `25,05`.
5. Open the forecast with the three-month history from US1-4. Expect
   1.500,00 € and +500,00 €. Set May salary to 200,00 € and expect -1.300,00 €.
6. With a member who belongs to both Maple (USD) and Olive, switch between
   them. No `$` appears in Olive and no `€` in Maple.
7. Open Olive's settings and confirm the currency is shown with no control.

Covers SC-001 and SC-005 preparation.

## B. EUR PDF review

Generate fixtures with `npm run fixtures:pdf`.

1. In Olive, preview the EUR statement fixture. Expect payroll, Market (a
   possible match) and bus, in euros. Confirm payroll as salary and bus as
   Transport, and skip Market. The account rises by 1.960,00 €.
2. Preview the EUR receipt (01.04.2024, 23,00 € subtotal, 2,05 € VAT,
   25,05 € paid). Expect one 25,05 € purchase.
3. Preview the foreign-card-payment fixture. That row is unselected with
   "Foreign currency transaction". Selecting it requires "Amount is in EUR".
4. Load the EUR statement in Maple, then the USD statement in Olive. Both
   are rejected naming both currencies, and nothing is saved.
5. Load the mixed and unlabeled fixtures. Both are rejected before preview.
6. Load the 20-row statement and confirm the 16 eligible rows twice. Exactly
   16 are added (SC-003).
7. Start a review in Olive, then replay the confirmation request with
   `currency: "USD"`. Expect 409 and no change (SC-004).

## C. USD regression

Run `npm run test:live`. Every existing journey and its worked USD figures
must pass unchanged (SC-002).

## D. Accessibility

Run `npm run test:accessibility` with EUR households added to the pages
it scans. Then check these manually:

- The currency radio group works with the keyboard, and its hint is announced.
- At 320 CSS pixels, `2.434,95 €` never wraps between the amount and `€`.
- VoiceOver (Safari) and NVDA (Firefox) read `1.234,56 €` as an amount in
  euros. Record what each one says. If either misreads it, apply the fallback
  in [research 8](research.md#8-accessibility-of-european-amounts) and test again.

## E. Rollout check

Against a populated disposable database, run the previous app build after
applying the migration. Create a household and an expense, and import a USD
PDF. All succeed, and the new household is USD.
