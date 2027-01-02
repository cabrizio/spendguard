# Feature Specification — Household currency (USD and EUR)

**Feature** `003-household-currency` · **Created** 2026-12-31 · **Status** Draft

**Input** Today SpendGuard supports only USD. Add EUR as well, and make sure
loading and importing PDFs supports the new currency.

A family in the euro area wants to budget, track cash and import its bank
statements and receipts in euros. Each household keeps exactly one declared
currency, and every amount it shows, accepts or imports is in that currency.

## Clarifications

### Session 2026-12-31

- Q: How should EUR amounts be displayed and typed? → A: European style. Show
  `1.234,56 €` and accept a comma as the decimal separator when typing. USD
  keeps `$1,234.56`.
- Q: Which PDF statement layouts must EUR import support? → A: The existing
  English layout only (Date, Description, Debit, Credit), with euro amounts
  written in either `1,234.56` or `1.234,56` style. Local-language layouts
  are a later spec.
- Q: Can the owner change a household's currency after creation? → A: Never.
  The currency is fixed at creation. A family that picked the wrong one
  creates a new household.
- Q: What happens when a EUR statement row also mentions a foreign amount
  (e.g. a card payment abroad)? → A: Flag that row with a "Foreign currency
  transaction" issue. The reviewer must correct or skip it; the rest of the
  document imports normally.
- Q: Are space-grouped EUR amounts such as `1 234,56 €` accepted? → A: In
  imported EUR PDFs only (normal or narrow space). Typed input keeps dot
  grouping or no grouping.

## User Scenarios & Testing

### User Story 1 — Create and run a household in EUR (P1)

Giulia creates a household called Olive and chooses EUR. Giulia and Marco
set monthly limits, record purchases and income, and read the statement
and forecast in euros.

**Why this priority** EUR families can only use SpendGuard if every budget,
expense, income and balance screen works in euros.

**Independent test** Create a EUR household, set a limit, record two
purchases and a salary, then check every screen that shows money. Create a
USD household with the same entries and confirm its figures are unchanged.

**Acceptance scenarios**

1. **Given** Giulia is creating a household, **when** Giulia reaches the
   currency choice, **then** offer USD and EUR with USD preselected, and
   explain that the currency applies to all members and all amounts and
   cannot be changed later. After saving, Olive is listed with EUR next to
   its name.
2. **Given** a 500,00 € opening balance on April 1 and a 700,00 € April budget
   in Olive, **when** Giulia saves the following entries in order, **then**
   every amount appears in euros and the running balance updates after each save.

   | Date | Entry | Money in | Money out | Running balance |
   | --- | --- | ---: | ---: | ---: |
   | April 1 | Market | | 25,05 € | 474,95 € |
   | April 5 | Salary | 2.000,00 € | | 2.474,95 € |
   | April 10 | Bus | | 40,00 € | 2.434,95 € |

   April shows 2.000,00 € total income, 65,05 € spent and 634,95 € of budget
   remaining.
3. **Given** Olive in EUR, **when** Marco types an amount in any money field,
   **then** label the field "Amount (EUR)", accept `25,05`, `2000,00` and
   `2.000,00`, and reject `25.05` with a hint to use a comma for cents. Reject
   values above 9.999.999,99 € or fractions of a cent with the same rules as USD.
4. **Given** three complete months of EUR spending of 1.200,00 €, 1.500,00 €
   and 1.800,00 € and 2.000,00 € expected May salary, **when** a member opens
   the forecast, **then** show 1.500,00 € estimated spending and a +500,00 €
   May net change. If May salary falls to 200,00 €, show -1.300,00 €.
5. **Given** Sam belongs to Maple (USD) and Olive (EUR), **when** Sam switches
   between them, **then** the active household's currency is visible on the
   household, budget, expense, statement and forecast screens, and no USD
   amount ever appears in Olive or vice versa.
6. **Given** a household that existed before this feature, **when** any member
   opens it, **then** it is shown as USD with every figure identical to
   before, to the cent.
7. **Given** Olive in EUR, **when** Giulia opens the household settings,
   **then** the currency is shown but offers no way to change it.

### User Story 2 — Import EUR bank statements and receipts (P1)

Giulia loads a euro bank statement or a shop receipt, reviews the proposed
entries and confirms those that belong to Olive.

**Why this priority** PDF review is the fastest way to record activity. EUR
households would otherwise have to type every transaction by hand.

**Independent test** Preview and import a synthetic EUR statement and a
synthetic EUR receipt into a EUR household. Try the same files in a USD
household and a USD statement in the EUR household; both must be rejected
with nothing saved.

**Acceptance scenarios**

1. **Given** a EUR statement with a 2.000,00 € payroll credit, a 25,05 € Market
   debit already recorded by hand and a new 40,00 € bus debit, **when** Giulia
   previews it in Olive, **then** all three rows appear with dates,
   descriptions, direction and euro amounts. Market is flagged as a possible
   match. Nothing is saved.
2. **Given** that preview, **when** Giulia confirms payroll as salary, assigns
   Transport to the bus purchase and skips Market, **then** the account rises
   by 1.960,00 €, spending rises by 40,00 € and the summary lists two saved
   entries and one skipped.
3. **Given** a EUR receipt dated 01.04.2024 with a 23,00 € subtotal, 2,05 € VAT
   and 25,05 € paid, **when** Giulia reviews it, **then** propose one 25,05 €
   purchase dated April 1 with the merchant, excluding subtotal and VAT lines.
4. **Given** a EUR statement or receipt, **when** a member of a USD household
   loads it, **then** reject it before preview with a message naming both
   currencies (the document is in EUR, the household uses USD). The same
   applies to a USD document in a EUR household. Nothing is saved.
5. **Given** a document whose own currency is missing or mixed (no currency
   stated, or Debit and Credit amounts in more than one currency), **when** a
   member loads it, **then** reject it with a reason and offer a new file or
   manual entry.
6. **Given** a EUR statement with the English Date, Description, Debit and
   Credit columns, **when** its amounts are written as `1.234,56`,
   `1 234,56` or `1,234.56`, **then** each is read exactly as 1.234,56 €.
7. **Given** a EUR statement with local-language column headers (e.g. Datum,
   Buchungstext, Soll, Haben), **when** Giulia loads it, **then** reject it as
   an unsupported layout, describe the supported layout and offer manual entry.
8. **Given** a EUR statement with a 9,26 € debit whose description reads
   "Card payment New York USD 10.00, rate 1.08", **when** Giulia previews it,
   **then** show the row with a "Foreign currency transaction" issue and
   deselect it. To import it, Giulia must tick "Amount is in EUR" (after
   correcting the amount if needed) and select it; otherwise it stays
   skipped. The other rows preview and import as normal.

### Edge Cases

- Dates in EUR documents: ISO dates (2024-04-01) and dotted day-first dates
  (01.04.2024) are read directly. Slashed dates are read day-first in EUR
  documents and month-first in USD documents, and are flagged for the
  reviewer whenever day and month could be swapped (e.g. 04/05/2024).
- Document amounts in EUR files: `1.234,56`, `1 234,56` (normal or narrow
  space), `1234,56` and `25,05` are 1.234,56 €, 1.234,56 €, 1.234,56 € and
  25,05 €. `1,234.56` and `25.05` are also read
  when the document consistently uses that style. An amount whose separator
  is ambiguous, such as `1.234` or `1,234` with no decimals, or a document
  that mixes both styles, is flagged for correction rather than guessed.
  More than two decimal places is invalid.
- The euro sign or EUR code may appear before or after the amount, with or
  without a space (`€25,05`, `25,05 €`, `EUR 25,05`). This is accepted in
  EUR documents only.
- Typed EUR input: a dot is only accepted as a thousands separator in groups
  of three digits (`1.234,56`). Any other dot, and space grouping such as
  `1 234,56`, is rejected with a hint, never silently reinterpreted.
- A foreign currency code or symbol inside a statement row's description,
  on a receipt item line, or as a second amount on the receipt's paid-total
  line, flags that row; it never rejects the document on its own. The
  currency stated in titles, summaries and the Debit, Credit or paid-total
  amounts decides the document currency.
- Duplicate detection and repeat-import protection work the same in EUR
  households. Matches are never proposed across households or currencies.
- An invitation shows the household's currency before acceptance, so a new
  member knows which currency they will be entering.
- A failed read of the household's currency makes money screens visibly
  unavailable. Never fall back to showing amounts as USD.

## Requirements

### Functional Requirements

- **FR-001 (US1)** Each household has exactly one declared currency, USD or
  EUR, chosen by the owner at creation with USD as the default. The currency
  cannot be changed afterwards by anyone. Every household that exists before
  this feature is USD.
- **FR-002 (US1)** Show the active household's currency on household,
  budget, expense, account, statement, import and forecast screens and in
  the household list, household settings and invitations. Label every money
  field with the currency code.
- **FR-003 (US1)** Store and calculate all amounts in exact cents of the
  household currency. Apply the same limits as USD: two decimal places, a
  maximum magnitude of 9,999,999.99 units per value, no rounding of inputs.
  Budget, statement and forecast rules from specs 001 and 002 are unchanged;
  only the currency in which amounts are shown and accepted differs.
- **FR-004 (US1)** Format EUR amounts in European style everywhere: dot as
  thousands separator, comma as decimal separator, euro sign after the
  amount with a space (`1.234,56 €`). Apply it to negative values
  (`-1.300,00 €`), signed changes (`+500,00 €`), budget "left" and "over"
  labels and forecast shortfalls. Budget labels drop zero cents as USD does
  today (`700 € left`, `634,95 € left`). USD formatting is unchanged.
- **FR-005 (US1)** In EUR households, accept a comma as the decimal separator
  and a dot only as a thousands separator in money input, as described in
  Edge Cases. Reject other forms with a specific hint and preserve the draft.
- **FR-006 (US1)** Never convert, mix or total amounts across currencies.
  A household's figures never include amounts from another household.
- **FR-007 (US2)** Detect the currency of each loaded PDF from the currency
  codes and symbols in its headers, summaries and Debit and Credit amounts.
  Accept a document only when that is exactly one currency and it matches the
  household's currency. Otherwise reject it before preview, give a reason that
  names the document and household currencies where known, and save nothing.
  A different currency mentioned only inside a row flags that row as a
  "Foreign currency transaction" that is deselected by default, as described
  in Edge Cases. It can be selected only after the reviewer explicitly
  confirms that the amount shown is in the household currency. Correcting
  the amount does not replace that confirmation.
- **FR-008 (US2)** Support the existing English statement layout (Date,
  Description, Debit, Credit) and receipt layout for EUR documents, with
  English receipt labels (Total paid, Amount paid, Grand total, Total,
  Subtotal, and Tax or VAT). Read
  euro amounts in `1.234,56`, `1 234,56` or `1,234.56` style, with the euro sign
  or EUR code before or after the amount, and read dates as described in
  Edge Cases. Treat any amount or date that cannot be read unambiguously as
  a row issue that the reviewer must correct or skip. Reject other layouts.
- **FR-009 (US2)** Apply the existing PDF rules from spec 002 (FR-006 to
  FR-009) unchanged to EUR documents: supported formats shown before
  selection, private preview, required categories and income types,
  duplicate and repeat detection, all-or-nothing confirmation, and no
  retention of the document or exposure of its contents in logs.
- **FR-010 (US2)** Before file selection, describe the supported layout
  for the active household's currency, including an example amount and date.
- **FR-011 (all stories)** All new choices, labels and messages work by
  keyboard, at 320 CSS pixels and meet WCAG 2.2 AA. Convey the currency in
  text, not by symbol alone, where it is the only cue (e.g. "Amount (EUR)").

### Key Entities

- **Household currency** — the single currency (USD or EUR) fixed when a
  household is created; applies to all of its budgets, expenses, income,
  balances, forecasts and imports.
- **Document currency** — the currency a loaded PDF states, used only to
  decide whether the document may be reviewed in the active household.

## Success Criteria

### Measurable Outcomes

- **SC-001** Every worked example from specs 001 and 002, repeated in a EUR
  household with euro amounts, matches to the cent after save, reload,
  correction, month change and retry, and is displayed in European style.
- **SC-002** All existing USD households show identical figures before and
  after the release, and every existing USD PDF fixture imports with the
  same rows and totals. Rejected fixtures stay rejected, though the message
  may now name both currencies.
- **SC-003** On a synthetic 20-row EUR statement with 16 eligible new rows,
  two existing matches and two unsupported rows, all 20 rows are accounted
  for and confirming the 16 twice adds exactly 16. A EUR receipt and its
  matching statement debit, imported in either order, add one expense.
- **SC-004** 100% of cross-currency loads (EUR into USD, USD into EUR,
  mixed and unlabeled documents) are rejected before preview with nothing
  saved. Every row that mentions a foreign currency is flagged and none is
  saved without an explicit currency confirmation and selection.
- **SC-005** At least four of five first-time testers can create a EUR
  household, enter 25,05 € without help, and correctly state which currency
  the household uses from the budget, statement and import screens.

## Assumptions

This draft extends the [family budget MVP](../001-family-budget/spec.md) and
[household cash flow](../002-household-cash-flow/spec.md), whose rules apply
unchanged except where this spec names a currency. It amends their "USD only"
statements.

- Only USD and EUR are added now. Both use two decimal places, so the
  existing cent-based limits and rounding rules apply to both.
- One currency per household, as required by the constitution. Families
  with accounts in both currencies use two households.
- The interface language, month names and date display stay in English.
  Only EUR number formatting follows European conventions. Translation is
  out of scope.
- The demo and sample sessions remain USD.
- Currency conversion, exchange rates, multi-currency households, changing
  a household's currency, local-language statement layouts, reading the
  original amount of foreign transactions, and currencies other than USD and
  EUR are out of scope. Foreign transactions are flagged for the reviewer.
- Tests use synthetic EUR documents only.
