# Household currency design decisions

[Plan](plan.md) · [Clarified requirements](spec.md#clarifications) · 2026-12-31

The [constitution](../../.specify/memory/constitution.md) already requires
"one declared currency per household". Today that currency is implicit: no
column stores it and USD is hard-coded in formatting, labels and the PDF
reader. These decisions make it explicit without changing ledger arithmetic.

## 1. Store the currency on the household, fixed at creation

**Decision.** Add a `household_currency` enum (`USD`, `EUR`) and a
`households.currency` column, `not null default 'USD'`. A `before update`
trigger rejects any change to it. Creation sends the chosen value through the
existing direct insert.

**Rationale.** A constant default backfills every existing household as USD
without rewriting the table, and an older app build that omits the column
still creates USD households, so the schema can ship before the UI.
Authenticated users have no update grant on `households`
([family budget migration](../../supabase/migrations/20261228000100_family_budget.sql)),
but a trigger also covers security-definer functions and the service role.
An enum matches the existing `budget_category` pattern and appears in
generated `Constants`, so TypeScript and SQL share one list.

**Alternatives.** A text column with a check constraint works but is not
exported as a TypeScript union. A per-entry currency would allow mixing,
which the spec and constitution forbid. Allowing changes while empty was
rejected in clarification.

## 2. Keep cents and the wire format currency-free

**Decision.** Ledger tables, RPCs, snapshots and JSON amounts stay integer
cents with no currency field. The household ID determines the currency.
Browsers parse what people type in the household's style and send the
existing canonical form (`"1234.56"` to expense and limit writes, cent
strings to cash and import writes). Servers keep validating canonical input.

**Rationale.** USD and EUR both have two minor digits, so the
[exact-cent rules](../002-household-cash-flow/research.md) and the 9,999,999.99
cap carry over unchanged. Because the currency cannot change, there is no
window in which a stored amount could be read in the wrong currency. One
canonical wire form avoids teaching every route a second number syntax.
Every amount field already requires JavaScript (fetch or client-invoked
server actions), so client-side parsing loses no progressive enhancement.

**Alternatives.** Parsing localized strings on the server needs the currency
on every route and duplicates rules. Adding a currency to every row costs
storage and invites mismatches.

## 3. One pure money module for formatting and input

**Decision.** Replace the USD-only helpers in
[`budget.ts`](../../src/lib/budget.ts) with `src/lib/money.ts`:
`formatMoney(cents, currency, options)`, `parseMoneyInput(text, currency)`,
`moneyInputValue(cents, currency)` and `currencyLabel(currency)`. Keep the
manual `bigint` formatter instead of `Intl.NumberFormat`.

**Rationale.** Totals can exceed `Number.MAX_SAFE_INTEGER`, and ICU output
varies between runtimes (`de-DE` uses U+00A0 before `€`, some locales use
U+202F). A hand-written formatter gives byte-identical output on the server
and in the browser and keeps tests stable. EUR uses `.` grouping, `,`
decimals and U+00A0 before `€`. Negatives keep the sign style already used
for USD. The budget label's "drop zero cents" rule moves into the formatter
(`wholeUnits: "drop-zero"`), so it no longer depends on the `.00` suffix that
`spendingStatus` currently strips.

**Alternatives.** `Intl.NumberFormat` with string input is exact on Node 24
but varies by browser ICU. A formatting library adds a dependency for two
currencies.

## 4. Read EUR documents in the existing layouts

**Decision.** Pass the household currency into `parsePdfLayout`. Determine
the document currency from codes and symbols in text outside the
description column (titles, summaries) and on Debit, Credit and paid-total
amounts. Require exactly one, equal to the household's. Read EUR amounts in
`1.234,56`, `1 234,56` (space, U+00A0 or U+202F) and `1,234.56` style.
Choose one style per document; if both unambiguous styles appear, flag every
amount. Read `DD.MM.YYYY` directly and `DD/MM/YYYY` day-first with the
existing swap-ambiguity flag. A different currency inside a description, on a
receipt item line, or as a second amount on the paid-total line, sets
`foreign: true` on that row.

**Rationale.** The [current reader](../../src/lib/cash-flow/pdf-layouts.ts)
rejects the whole file if any non-USD code appears, which would block both
EUR documents and normal statements with card payments abroad. Keeping the
English Date, Description, Debit and Credit grid limits new risk to the
amount, date and currency parsing. Source tokens hash the household, file
digest and position only, so they need no change and stay unique per household.

**Alternatives.** Guessing the style per amount misreads `1.234`. Using
`Intl` parsing does not exist in browsers. Local-language headers were
deferred in clarification.

## 5. Check the currency again when an import is confirmed

**Decision.** Add `currency` to the import confirmation command. The confirm
route reads the household's currency and returns 409 before calling
`confirm_import` if they differ. The match query is unchanged.

**Rationale.** The preview runs in the browser. A tab left open across a
household switch or a crafted request must not save a parsed EUR file into a
USD household. Because the currency cannot change, a check in the route
before the RPC is enough. The existing RPC needs no change.

**Alternatives.** Changing `confirm_import` would replace a large audited
function for a check that cannot race.

## 6. Tell invitees the currency without exposing the household

**Decision.** Add the currency to the invitation email ("a shared household
budget in euros (EUR)"), and show it on the owner's invitations page. The
accept page stays as it is.

**Rationale.** The spec asks that invitees know the currency before they
join. The accept page currently shows nothing about the household, and the
email omits the name by design. One currency code is low-sensitivity and
needs no token-gated preview function. The owner issuing the invitation
can already read the household.

**Alternatives.** A preview RPC keyed by invitation token would also reveal
the household name and widen the unauthenticated surface.

## 7. Generate EUR fixtures within the existing PDF writer

**Decision.** Extend [`generate.mjs`](../../tests/fixtures/cash-flow/generate.mjs)
with WinAnsi encoding so `€` (byte `\200`) and U+00A0 (`\240`) can be drawn
with the standard font. Cover U+202F only in parser unit tests on cells.

**Rationale.** The generator accepts only printable ASCII. WinAnsi covers
both glyphs PDF.js must decode, without embedding a font or adding a
dependency. U+202F is not in WinAnsi. Its parsing is the same code path
as U+00A0 once the text has been extracted.

**Alternatives.** Embedding a TrueType font with a ToUnicode map makes
fixtures larger and harder to review.

## 8. Accessibility of European amounts

**Decision.** Render EUR amounts as plain text in the English page, label
inputs "Amount (EUR)", and keep the currency code next to totals where the
symbol is the only cue. Verify with VoiceOver and NVDA during
[validation](quickstart.md#d-accessibility). If either misreads `1.234,56 €`,
add a visually hidden English reading beside it rather than changing `lang`.

**Rationale.** Marking amounts `lang="de"` would switch the speech voice for
English users and is wrong for non-German readers. Screen reader behavior
can't be settled on paper, so this is a tested decision with a fallback.
