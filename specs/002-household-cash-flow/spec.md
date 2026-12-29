# Feature Specification — Household cash flow

**Feature** `002-household-cash-flow` · **Created** 2026-12-29 · **Status** Draft

**Input** Load a PDF, add salary, show the account total and calculate a forecast for next month.

A family wants to see how much money it has today and whether next month's
plans will leave enough to cover expenses. A statement can save them typing,
but they decide which entries become part of the shared household history.

## User Scenarios & Testing

### User Story 1 — Record salary and see the account total (P1)

Sam sets a starting balance for Maple and records a paycheck when it arrives.
Alex can see both the money in the account and how much of the monthly budget
is left. The two numbers answer different questions.

**Why this priority** The family can track actual cash even without a statement
or any future plans.

**Independent test** Use a household with an existing purchase and enter the
opening balance and salary by hand. Reopen the household and check both totals.

**Acceptance scenarios**

1. **Given** a $500.00 opening balance at the start of April 1, a $700.00 April
   budget and an April 1 purchase of $25.05, **when** Sam records $2,000.00
   take-home pay received April 5, **then** the account total is $2,474.95 and
   April's remaining budget is $674.95. A March 31 purchase has no effect on
   either figure.
2. **Given** those entries, **when** Sam corrects the pay to $1,950.00,
   **then** the account shows $2,424.95. Cancelling deletion keeps that total.
   Confirming deletion leaves $474.95. The April budget stays unchanged.
3. **Given** no opening balance, **when** a member views Maple, **then** the
   account says “Opening balance needed” and the existing budget still works.
   An explicit opening balance of $0.00 is valid.
4. **Given** a payment already saved, **when** a lost confirmation causes a
   retry, **then** the household sees one payment. A second distinct paycheck
   for the same amount can still be recorded.
5. **Given** Sam owns Maple and Alex is a member, **when** Alex adds a
   paycheck, **then** both can see and correct it. Alex cannot change Sam's
   paycheck, set the opening balance or change the salary expectations.

### User Story 2 — Review a PDF statement before importing (P1)

Sam loads a bank statement, checks proposed transactions and shares only the
entries that belong to Maple.

**Why this priority** Reviewing the statement reduces retyping and protects
the family from a duplicate paycheck or a misread purchase.

**Independent test** Start with a synthetic statement and a manually entered
purchase. Preview, cancel, then import selected rows and repeat the import.

**Acceptance scenarios**

1. **Given** a statement with a $2,000.00 payroll credit, a $25.05 Market
   debit already recorded by hand and a new $40.00 bus debit, **when** Sam
   previews the file, **then** all three rows appear with dates, descriptions,
   direction and amounts. Market is flagged as a possible match. Nothing is saved.
2. **Given** this preview, **when** Sam confirms payroll as salary, assigns
   Transport to the bus purchase and skips Market, **then** the account increases
   by $1,960.00 and the month's spending rises by $40.00. The receipt for the
   import lists two saved entries and one skipped entry.
3. **Given** the same file on a second attempt, **when** Sam reviews it,
   **then** previously imported rows are identified and excluded. Cancelling,
   retrying the original confirmation or reloading cannot add another copy.
4. **Given** an unreadable amount or an unsupported credit, **when** Sam
   reviews the row, **then** explain the issue. Require a correction or skip
   for an unreadable amount. Exclude unsupported credits. If the document
   itself is unreadable, offer a new file or manual entry and save nothing.

### User Story 3 — See next month's forecast (P2)

Sam and Alex want to know whether their next plan would put the household
below zero and which assumptions they could change.

**Why this priority** The estimate helps the family adjust a budget before
committing to it. Actual balances remain usable without a forecast.

**Independent test** Use a fixed household date, known account total, salary
expectations and two monthly plans. Change one input and verify the calculation
without importing a file.

**Acceptance scenarios**

1. **Given** April 20, $2,474.95 on hand, all April pay received and $674.95
   still budgeted to spend, **when** Maple expects $2,000.00 in May and sets
   $1,600.00 of May limits, **then** show a May opening estimate of $1,800.00,
   a May net change of +$400.00 and an estimated May 31 total of $2,200.00.
2. **Given** the same starting figures, **when** the owner raises May's limits
   to $4,000.00, **then** show a projected $200.00 shortfall in text. Today's
   account total and April budget remain unchanged.
3. **Given** $600 of groceries and $100 of transport planned for April,
   **when** actual spending is $610 and $20 respectively, **then** forecast
   $0 further groceries and $80 further transport. The $10 grocery overrun
   has already reduced cash and cannot reduce transport's allowance.
4. **Given** a missing May salary estimate or no May plan, **when** a member
   views the forecast, **then** identify the missing inputs and withhold the
   closing estimate. An explicitly saved zero salary and zero spending plan
   produce a valid $0.00 net change.
5. **Given** $2,000.00 expected this month and $1,200.00 received, **when**
   another $800.00 arrives, **then** today's account rises by $800.00 and
   expected pay still due falls from $800.00 to zero. Next month's opening
   estimate stays the same. A further $50.00 raises that estimate by $50.00.

### Edge Cases

- A household's local December 31 forecasts January of the next year. On
  January 1 it forecasts February, ending on the 29th in a leap year.
  Browsing a past budget or filtering purchases cannot move the forecast.
- Moving an expense across the opening date changes whether it counts in
  the account. Moving it between later months changes those budgets while
  leaving today's account total unchanged. Recalculate after confirmation.
- Two legitimate purchases may have the same date, payee and amount. Show
  both, let the reviewer confirm each distinct purchase and preserve that
  distinction when the statement is loaded again.
- If someone changes household, signs out or loses access during review,
  discard the private preview. A late submission for an inaccessible household
  must fail without revealing its balance.
- A failed read is visibly unavailable. A failed write leaves confirmed figures
  intact. Resolve an uncertain save before repeating it. If two people edit
  the same entry, the second must reload before replacing the first change.

## Requirements

### Functional Requirements

- **FR-001 (all stories)** Only verified, current household members can read
  shared entries, totals and forecasts. Check access on every read and change.
  Deny strangers and removed members even with a known record reference.
  Identify the household, USD currency and relevant dates throughout.
- **FR-002 (US1)** Only the owner can set or correct one opening balance
  and its effective date, no later than today. Show the effect on the total
  before confirming a correction. Allow a negative starting amount. Keep
  earlier history available for budgets.
- **FR-003 (US1)** Members can add take-home salary received, with a payment
  date through today and a positive amount. Show a dated history with author
  and amount. Owners can edit or delete any payment. Other members can
  edit or delete only their own.
  Require confirmation before deleting and allow cancellation.
- **FR-004 (US1)** Account total equals the opening balance plus received
  salary minus purchases from the opening date through today, inclusive.
  Include all household entries regardless of author, filter or page. Show
  the as-of date and negative balances. Keep monthly budget remaining equal
  to that month's limits minus purchases, independent of income.
- **FR-005 (all stories)** Use exact USD cents. Reject invalid dates, blank
  amounts, values above $9,999,999.99 in magnitude per entry and fractions of
  a cent. Do not round inputs. Refresh affected totals on confirmed changes
  and reload. Preserve valid drafts on recoverable failures, allow safe retries
  and reject stale edits.
- **FR-006 (US2)** A member can choose one text-based, unencrypted USD bank
  statement PDF with dated transaction descriptions and separate debit and
  credit columns. Show the supported format before selection. Reject corrupt,
  locked, image-only, unsupported or ambiguous documents with a reason.
  Exclude headers and balance summaries from transactions.
- **FR-007 (US2)** Show a private preview with source page, date, description,
  direction, amount and validation status per row. Let the reviewer select,
  correct or skip rows. Require a purchase category and payee for a debit
  and explicit salary confirmation for a payroll credit. Skip other credits,
  transfers and future transactions. Apply the same rules as manual entry.
- **FR-008 (US2)** Exclude already imported source rows. Flag possible matches
  within the file and against household entries by date, type and amount,
  including overlapping statements. Default these to skipped and require an
  explicit decision to record a distinct transaction. Show the selected count
  and net effect before confirmation.
- **FR-009 (US2)** Confirm selected entries together once or save none. Report
  saved and skipped counts. Concurrent confirmations of the same source rows
  cannot create duplicates. Apply normal author and correction rules to imports.
  Retain only confirmed entry details and the minimum information needed to
  recognize repeats. Discard the PDF and preview on completion or cancellation.
  Never send documents to third parties or expose raw text, bank identifiers,
  payees or amounts in logs or analytics.
- **FR-010 (US3)** Only the owner can enter or revise the household's expected
  take-home salary for each month. Allow zero and reject negatives. Expected pay never creates
  a payment. For this month, subtract all salary already received this month
  from the expectation and use zero if the difference is negative.
- **FR-011 (US3)** Show a breakdown for the next calendar month in the
  household time zone. Recalculate when inputs or the local month change.

  | Displayed value | Calculation |
  | --- | --- |
  | Remaining planned spending this month | For each category, subtract spending from its limit, floor at zero, then add the results |
  | Estimated opening total next month | Account total today + expected pay still due this month − remaining planned spending this month |
  | Net change next month | Next month's expected salary − next month's total category limits |
  | Estimated closing total next month | Estimated opening total + next month's net change |

  Show the target dates and amounts used. Label estimates clearly. Explain
  a negative closing balance as a shortfall. Never create ledger entries or
  carry unused limits into a new month's budget.
- **FR-012 (US3)** Require one opening balance for the household. For both
  this month and next month, require a salary expectation and at least one
  saved category limit. For a partially set plan, list unset
  categories and disclose that they contribute zero. Distinguish missing
  inputs from explicit zeros and direct the owner to the missing fields.
- **FR-013 (all stories)** Support every step by keyboard, with visible focus,
  labeled fields, text for amounts, errors and status, and no horizontal page
  scrolling at 320 CSS pixels. Meet WCAG 2.2 AA.

### Key Entities

- **Household account** — the shared starting amount and date, plus today's
  total derived from confirmed household activity.
- **Salary payment** — a dated receipt with an amount and author. A household
  can receive several payments in a month.
- **Statement review** — one person's temporary list of proposed transactions,
  issues, possible matches and decisions for one household.
- **Monthly salary expectation** — the owner's estimate of all take-home pay
  for a specified household month.
- **Forecast** — a dated estimate based on the account, monthly expectations,
  actual activity and [existing category budgets](../001-family-budget/spec.md).

## Success Criteria

### Measurable Outcomes

- **SC-001** Every worked account, budget and forecast amount matches to the
  cent after reload, changes of month, corrections, cancellations and retries.
- **SC-002** On a supported synthetic 20-row statement with 16 eligible new
  entries, two existing matches and two unsupported entries, all 20 rows are
  accounted for. Confirming only the 16 new entries twice adds exactly 16.
  A rejected file or cancelled preview adds zero.
- **SC-003** In two households with overlapping transaction details, no
  unauthorized read or write succeeds, including removal during review.
  No member can see another person's unconfirmed statement.
- **SC-004** At least four of five first-time testers can enter a salary and
  correctly explain the difference between cash today, budget remaining and
  the estimated closing total within three minutes without guidance. Verify
  all three journeys with a keyboard and at 320 CSS pixels.

## Assumptions

This draft extends the [family budget MVP](../001-family-budget/spec.md).
It depends on verified household access, local calendar dates, the existing
five spending categories and the shared purchase history. The demo and the
[MVP release trial](../001-family-budget/usability.md) remain separate.

- One household tracks one shared USD account. The starting amount represents
  cash immediately before activity on the chosen date. Explain before saving
  that all current household members can see confirmed income and spending.
- The PDF is a bank statement. For the first version, support a statement
  with one transaction per row, full calendar dates and separate USD debit
  and credit columns. Use synthetic examples only. Manual entry remains
  available for other documents.
- The forecast assumes the household will spend its remaining category
  allowances and receive its expected pay. Its accuracy depends on complete
  entries and realistic limits. It estimates month-end cash and cannot
  predict a shortfall on a specific day.
- Separate accounts, bank connections, transfers, refunds, document storage,
  scanned images, payslips, automatic recurring deposits, currency conversion
  and financial advice are outside this first version.
