# PDF review contract — currency changes

[Base contract (002)](../../002-household-cash-flow/contracts/pdf-review.md) · [Data model](../data-model.md#document-currency-browser-only) · [Requirements FR-007 to FR-010](../spec.md#functional-requirements)

Everything in the 002 contract still applies. This file lists only what changes.

## Local review

- `readPdf(file, kind, { id, name, currency }, today, cancel)` and
  `parsePdfLayout({ kind, today, pages, currency })` take the household
  currency. The name is only used in the mismatch message.
- Before selection, describe the layout for the active currency:
  - USD: "A USD statement with Date, Description, Debit and Credit columns,
    e.g. 04/01/2024 · 1,234.56."
  - EUR: "A EUR statement with Date, Description, Debit and Credit columns,
    e.g. 01.04.2024 · 1.234,56."
  - Receipts: "A receipt with a Total paid (or Total) line, in EUR" (or USD).

### Currency detection

1. Collect currency markers (ISO codes `USD EUR GBP CAD AUD NZD JPY CHF INR
   CNY` and symbols `$ € £ ¥ ₹`) from titles, summaries and the Debit and
   Credit amounts, never from description cells. For receipts, use the
   title, header and summary lines (merchant, date, subtotal, tax, VAT,
   change) and the currency attached to the paid-total amount. Item lines
   do not count.
2. No marker → reject: "This document doesn't state a currency."
3. More than one distinct marker → reject: "This document mixes currencies."
4. One marker different from the household's → reject: "This document is in
   EUR. Olive uses USD." (codes and household name filled in).
5. Markers in description cells, a different currency on a receipt item
   line, or a second amount in another currency on the paid-total line
   (e.g. `Total paid 25,05 € / USD 27.10`) set `foreign: true` on that row.

### EUR amounts

| Text in Debit, Credit or Total paid | Result |
| --- | --- |
| `1.234,56` · `1 234,56` · `1 234,56` (U+00A0 / U+202F) · `1234,56` | 123456 cents, comma-decimal |
| `1,234.56` · `25.05` | 123456 / 2505 cents, dot-decimal |
| `25,05 €` · `€25,05` · `EUR 25,05` · `25,05 EUR` | 2505 cents |
| `1.234` · `1,234` (no decimals) | Issue "Check amount format", always, whatever the style of other amounts |
| Both styles in one document | Issue "Check amount format" on every amount |
| `1.234,567` (more than two decimals) | Issue "Enter a valid amount" |

USD keeps the 002 rules: dot-decimal only, with `$` optional.

### Dates

| Text | USD document | EUR document |
| --- | --- | --- |
| `2024-04-01` | April 1 | April 1 |
| `01.04.2024` | Issue "Enter an unambiguous date" | April 1 |
| `13/04/2024` | Issue (no month 13) | April 13 |
| `04/13/2024` | April 13 | Issue (no month 13) |
| `04/05/2024` | Issue (ambiguous) | Issue (ambiguous) |

### Receipt labels

Paid total: `Total paid`, `Amount paid`, `Grand total`, `Total`. Excluded
lines: `Subtotal`, `Tax`, `VAT`, `Change`. The merchant line skips lines with
any currency code. EUR receipts may write the euro sign on every line.

### Foreign-currency rows

The row shows the issue "Foreign currency transaction", for example
"Card payment New York USD 10.00, rate 1.08". It starts unselected. Selecting
it requires ticking "Amount is in EUR" next to the amount. The reviewer may
also correct the amount. Skipping is always allowed. The selected count and net
effect include it only after confirmation.

## POST /account/matches

Unchanged. Candidates carry cents only. Matches are scoped to one household,
and therefore to one currency.

## POST /account/import/confirm

Adds `currency: "USD" | "EUR"` to the command (`importCommand` in
`src/lib/cash-flow/import.ts`). After the existing session and Zod checks,
the route reads the household's currency:

- Mismatch → 409 `{ "error": "conflict", "code": "currency" }`. The review shows "This review no
  longer matches the household's currency. Start a new review." and
  discards the preview.
- Match → call `confirm_import` exactly as in 002. The RPC payload does not
  include `currency`.

A replay with the same `requestId` and payload behaves as in 002.
