# Household currency contract

[Data model](../data-model.md) · [Requirements FR-001 to FR-006, FR-011](../spec.md#functional-requirements)

## Create a household

The `createHousehold` server action in `src/app/households/actions.ts` accepts
a new form field `currency`, which must be `USD` or `EUR`.

- The form shows a required radio group, "Currency", with USD selected by
  default and the hint "All members use this currency for every amount.
  It can't be changed later."
- Validate the value against `Constants.public.Enums.household_currency`
  before inserting. Reject anything else with "Choose USD or EUR."
- Insert `{ id, name, time_zone, currency }`. The idempotent retry path
  matches on all four fields, so a retry with a different currency is
  "Reload the form and try again." and never a silent success.
- A direct Data API insert without `currency` creates a USD household.
  A direct `update` by an owner or member fails with `42501`, because
  authenticated users have no update grant. Any other path that updates
  `currency` (the service role or security-definer code) fails with `23514`
  from the trigger.

## Load the currency

Every loader that already selects the household row adds `currency`:
`loadLedger` (budget, expenses), the households page, the account and import
pages and the owner's invitations page. Parse it with a Zod enum. On failure
treat the household as unavailable, the same as a failed read today.

Client components get the currency from a `HouseholdCurrency` context set
once per page next to `AccountTotal`. Server components call `formatMoney`
directly. The static demo (`src/app/page.tsx`) stays USD and does not use the
context.

## Money module — `src/lib/money.ts`

Pure functions. No `Intl`, no floating point.

| Function | Contract |
| --- | --- |
| `formatMoney(cents, currency, { sign?, wholeUnits? })` | `cents` is `string \| number \| bigint`. `sign: "always"` adds `+` to positive values. `wholeUnits: "drop-zero"` omits `.00` / `,00`. USD output is byte-identical to today's `money()`. |
| `parseMoneyInput(text, currency, { allowNegative?, allowZero? })` | Returns `{ cents }` or `{ error: "format" \| "decimal-separator" \| "precision" \| "range" }`. Trims whitespace. EUR `25.05` returns `decimal-separator`. |
| `moneyInputValue(cents, currency)` | Prefill for edit forms: USD `25.05`, EUR `25,05`. No grouping. |
| `canonicalAmount(cents)` | `"1234.56"` for the expense and limit routes, which keep `parseExpense` and `parseLimit`. |
| `currencyLabel(currency)` | `"USD"` or `"EUR"` for field labels such as "Amount (EUR)". |

Error hints, shown with the existing invalid-field pattern:

| Error | EUR text | USD text |
| --- | --- | --- |
| `decimal-separator` | Use a comma for cents, e.g. 25,05. | n/a |
| `format` | Enter an amount like 1.234,56. | The field's existing spec 001/002 message |
| `precision` | Use at most two decimal places. | The field's existing spec 001/002 message |
| `range` | Enter 0,01 € to 9.999.999,99 € (0 € for limits; -9.999.999,99 € for an opening balance). | The field's existing spec 001/002 message |

`moneyHint(error, currency, rules)` returns these texts. USD keeps one
message per field, exactly as today, because USD input rules do not change.

Replace every `money(` call and every "(USD)" label in `src/app` and
`src/components` except the demo. `spendingStatus` takes the currency and uses
`wholeUnits: "drop-zero"` instead of stripping `.00`.

## Where the currency appears

| Surface | Requirement |
| --- | --- |
| Household list | Each household shows its code (e.g. "Olive · EUR"). |
| Household, budget, expenses headers | "Owner · Europe/Rome · EUR", next to the existing role and time zone. |
| Account total | Amount plus "EUR" in the "As of" line, so the code is in text as well as the symbol. |
| Statement | Replace the fixed "· USD" (`statement.tsx`) with the household code. |
| Money fields | "Amount (EUR)", "Groceries limit (EUR)". |
| Active household panel (`/households`) | Shows "Currency · EUR (fixed)" next to the time zone. No control to change it. |
| Owner's invitations page | "Invitees join a EUR household." |
| Invitation email | "You've been invited to join a shared household budget in euros (EUR) on SpendGuard." No household name. |

## Wire rules (unchanged)

Write routes keep their existing bodies, cent strings and canonical decimals.
No route accepts a currency except import confirmation
([PDF review](pdf-review.md#post-accountimportconfirm)).
