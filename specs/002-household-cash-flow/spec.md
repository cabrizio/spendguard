# Feature Specification — Household cash flow

**Feature** `002-household-cash-flow` · **Created** 2026-12-29 · **Status** Draft

**Input** Review bank statements and receipts, record salary and extra income,
see a running balance and forecast next month from recent spending.

A family wants to see its cash balance after each purchase and estimate how
much it will have at the end of next month. Members can review transactions
from statements and receipts before sharing them with the household.

## Clarifications

### Session 2026-12-29

- Q: Which PDFs should SpendGuard load? → A: Bank statements with transactions and receipts with purchase details.
- Q: What should the account total show? → A: A bank-style monthly statement with salary, extra income and a running balance that refreshes with every saved expense.
- Q: How should SpendGuard forecast next month? → A: Use expected salary and average actual spending from the last three complete months.

## User Scenarios & Testing

### User Story 1 — Track income and expenses on a monthly statement (P1)

Sam adds the month's salary and a freelance payment. Each time Sam or Alex
records an expense, the family can see what remains in the account alongside
the amount left in the monthly budget.

**Why this priority** The family can trace each change to a transaction
and see when money will carry over into the next month.

**Independent test** Enter an opening balance, two types of income and two
purchases by hand. Check the statement after each save, then open the next
month and verify the amount carried forward.

**Acceptance scenarios**

1. **Given** a $500.00 balance at the start of April 1 and a $700.00 April
   budget, **when** Sam saves the following entries in order, **then** show
   the updated account total after each save without a manual refresh.

   | Date | Entry | Money in | Money out | Running balance |
   | --- | --- | ---: | ---: | ---: |
   | April 1 | Market | | $25.05 | $474.95 |
   | April 5 | Salary | $2,000.00 | | $2,474.95 |
   | April 8 | Extra income from freelance work | $150.00 | | $2,624.95 |
   | April 10 | Bus | | $40.00 | $2,584.95 |

   April shows $2,150.00 in total income, $65.05 spent and $634.95 of
   budget remaining. A March 31 purchase is outside the opening balance date.
2. **Given** those entries, **when** Sam corrects the April 8 payment to
   $100.00, **then** the April 8 balance becomes $2,574.95 and the April 10
   balance becomes $2,534.95. Cancelling deletion keeps those figures.
   Confirming deletion leaves $2,434.95 on April 10. The budget is unchanged.
3. **Given** the original April entries and no later activity, **when** May
   begins, **then** May opens at $2,584.95 with zero monthly income and
   spending. Saving a $10.00 April 30 purchase updates April's closing balance,
   May's opening balance and today's total to $2,574.95.
4. **Given** no opening balance, **when** the first salary of $2,000.00 is
   recorded, **then** show $2,000.00 with a visible assumed $0.00 start.
   The owner can supply a dated opening balance later.
5. **Given** income already saved, **when** a lost confirmation causes a
   retry, **then** the household sees one payment. A distinct second payment
   for the same amount can still be recorded.
6. **Given** Sam owns Maple and Alex is a member, **when** Alex adds extra
   income, **then** both can see and correct it. Alex cannot change Sam's
   entries, set the opening balance or change salary expectations.

### User Story 2 — Review PDF bank statements and receipts (P1)

Sam loads a bank statement or a shop receipt, checks the proposed entries
and shares only those that belong to Maple.

**Why this priority** Reviewing a PDF saves typing. A purchase can appear
on a receipt and later on a bank statement, but should count only once.

**Independent test** Preview and cancel a synthetic receipt. Import it, then
load a statement containing the same purchase and check the proposed match.

**Acceptance scenarios**

1. **Given** a statement with a $2,000.00 payroll credit, a $25.05 Market
   debit already recorded by hand and a new $40.00 bus debit, **when** Sam
   previews the file, **then** all three rows appear with dates, descriptions,
   direction and amounts. Market is flagged as a possible match. Nothing is saved.
2. **Given** this preview, **when** Sam confirms payroll as salary, assigns
   Transport to the bus purchase and skips Market, **then** the account increases
   by $1,960.00 and the month's spending rises by $40.00. The import
   summary lists two saved entries and one skipped entry.
3. **Given** the same file on a second attempt, **when** Sam reviews it,
   **then** previously imported rows are identified and excluded. Cancelling,
   retrying the original confirmation or reloading cannot add another copy.
4. **Given** an unreadable amount or an unsupported credit, **when** Sam
   reviews the row, **then** explain the issue. Require a correction or skip
   for an unreadable amount. Exclude unsupported credits. If the document
   itself is unreadable, offer a new file or manual entry and save nothing.
5. **Given** a Market receipt dated April 1 showing a $23.00 subtotal,
   $2.05 tax and $25.05 paid, **when** Sam reviews the PDF, **then** show
   one proposed $25.05 purchase with the merchant and date. Selecting
   Groceries and confirming once reduces the account by $25.05.
6. **Given** this receipt and a statement listing the same debit, **when**
   Sam imports either one first, **then** the other flags a possible match
   and skips it by default. Reviewing both leaves one $25.05 purchase.
7. **Given** a $150.00 freelance credit, **when** Sam confirms it as extra
   income, **then** it increases the account and monthly income by $150.00
   and leaves the salary subtotal unchanged.

### User Story 3 — Forecast next month from recent spending (P2)

Sam and Alex want to know whether next month's expected salary will cover
a typical month's spending and how much cash they might have left.

**Why this priority** The family can assess affordability from its own history
even if it has never set a budget.

**Independent test** Enter three full months of expenses and expected salary.
Check the calculation, change a historical expense and advance the local date
to the start of the next month.

**Acceptance scenarios**

1. **Given** April 20, records from January 1 and spending of $1,200.00 in January, $1,500.00 in
   February and $1,800.00 in March, **when** Maple expects $2,000.00 salary
   in May, **then** show $1,500.00 estimated May spending and a +$500.00
   May net change. April spending and category limits never enter this average.
2. **Given** the original April statement in Story 1 and all $2,000.00 of
   expected April salary received, **when** the family checks the forecast
   above, **then** show $1,434.95 of estimated April spending still to come,
   a May opening estimate of $1,150.00 and a May 31 estimate of $1,650.00.
   The $150.00 of extra income is already in cash and never repeats automatically.
3. **Given** those figures, **when** May's expected salary falls to $200.00,
   **then** show a May net change of −$1,300.00 and a projected $150.00
   shortfall. Today's balance remains $2,584.95.
4. **Given** $2,000.00 of expected April salary and $1,200.00 received,
   **when** another $800.00 salary arrives, **then** cash rises by $800.00
   and salary still due falls to zero. The May opening estimate stays the
   same. A $50.00 extra payment increases that estimate by $50.00.
5. **Given** only two complete months of history, **when** a member opens
   the forecast, **then** identify the missing month and withhold the average.
   With three complete months but missing May salary, show average spending
   and request the salary estimate. A saved $0.00 is valid.
6. **Given** the original three months, **when** March spending is corrected
   up by $30.00, **then** May's estimated spending becomes $1,510.00.
   On May 1, use February, March and April to forecast June.

### Edge Cases

- A three-month total of $4,500.01 averages $1,500.00. A total of $4,500.02
  averages $1,500.01. Round the average once to the nearest cent.
- If this month's spending is $1,600.00 against a $1,500.00 average,
  remaining estimated spending is zero. Keep the full $1,600.00 in actual
  spending. Never add back the $100.00 overrun.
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
- **FR-002 (US1)** Only the owner can set or correct a starting balance and
  its effective date through today. Allow negative amounts. If unset, show
  an assumed $0.00 before the earliest entry. Preview the effect of a change
  before confirmation. Earlier entries remain available for historical spending.
- **FR-003 (US1)** Members can record multiple payments each month. Require
  Salary or Extra income, a date through today and a positive amount. Allow
  a short description of the source. Owners can edit or delete any entry.
  Other members can change only their own. Confirm deletions and allow cancellation.
- **FR-004 (US1)** Keep today's account total visible on the household,
  statement and expense screens. Start with the opening balance. From its
  effective date through today, inclusive, add all salary and extra income
  received and subtract all purchases. Show negative balances and the as-of date.
  After each confirmed addition, edit, deletion or import, refresh the
  displayed total immediately without requiring a page reload. Update other
  open views of that household within five seconds while online. Recheck
  access before showing updates. Filters and pagination never change totals.

  For each month show opening balance, salary, extra income, total income,
  expenses and closing balance through the last day or today, whichever is
  earlier. Carry each closing balance into the next month. If tracking starts
  mid-month, label the first statement with the actual start date. List
  entries by date, then original save order, with author, description, type,
  money in or out and balance after each entry. Backdated changes update every
  subsequent balance. Budget remaining still equals that month's limits minus
  all purchases for that month, independent of income.
- **FR-005 (all stories)** Use exact USD cents. Reject invalid dates, blank
  amounts, values above $9,999,999.99 in magnitude per entry and fractions of
  a cent. Do not round inputs. Refresh affected totals on confirmed changes
  and reload. Preserve valid drafts on recoverable failures, allow safe retries
  and reject stale edits.
- **FR-006 (US2)** A member can choose one text-based, unencrypted USD PDF.
  A bank statement proposes one entry per dated transaction with description
  and separate debit and credit columns. Ignore headers and balance summaries.
  A receipt proposes one expense using the merchant, purchase date and final
  amount paid including tax. Exclude individual items, subtotals and change.
  If no single paid total is clear, require the reviewer to supply or correct
  it before saving. Show supported formats before selection. Reject corrupt,
  locked, image-only or unsupported documents with a reason.
- **FR-007 (US2)** Show a private preview with source page, date, description,
  direction, amount and validation status per row. Let the reviewer select,
  correct or skip rows. Require a purchase category and payee for a debit
  and an explicit choice of Salary or Extra income for income credits.
  Skip transfers, refunds and future transactions. Apply the same rules as manual entry.
- **FR-008 (US2)** Exclude already imported source rows. Flag possible matches
  within the file and against household entries by date, type and amount,
  including receipts, manual entries and overlapping statements. Skip possible
  matches by default and require an explicit decision to record a distinct
  transaction. Show the selected count and net effect before confirmation.
- **FR-009 (US2)** Confirm selected entries together once or save none. Report
  saved and skipped counts. Concurrent confirmations of the same source rows
  cannot create duplicates. Apply normal author and correction rules to imports.
  Retain only confirmed entry details and the minimum information needed to
  recognize repeats. Discard the PDF and preview on completion or cancellation.
  Never send documents to third parties or expose raw text, bank identifiers,
  payees or amounts in logs or analytics.
- **FR-010 (US3)** Only the owner can set or revise a nonnegative expected
  take-home salary for each calendar month. Show it separately from received
  income. Expected salary creates no transactions. Do not assume extra income
  will recur or count it toward salary received.
- **FR-011 (US3)** In the household time zone, take the three consecutive
  calendar months immediately before the current month. Show their names,
  actual spending totals and arithmetic mean. Include every confirmed expense
  once across all categories, including imported purchases. Exclude income,
  budget limits and the current partial month. Divide the sum by three and
  round once to the nearest cent. Recalculate after relevant changes and
  when the month rolls over.

  | Displayed value | Calculation |
  | --- | --- |
  | Next month's estimated spending | Three-month average |
  | Next month's net change | Next month's expected salary − estimated spending |
  | Salary still due this month | This month's expected salary − salary received this month, minimum zero |
  | Remaining spending this month | Three-month average − actual spending this month, minimum zero |
  | Estimated opening total next month | Account total today + salary still due − remaining spending this month |
  | Estimated closing total next month | Estimated opening total + next month's net change |

  Show target dates and inputs. Label all estimates and describe negative
  closing balances as shortfalls. Forecasts never change actuals or budgets.
- **FR-012 (US3)** Count a month as fully tracked if household history starts
  on or before its first day and the month has ended. Use the earliest of
  the dated opening balance and first recorded transaction as the start of
  history. Count a fully tracked month with no expenses as $0.00. Identify
  any missing or partial month and withhold the average and dependent figures
  until all three are present. Never substitute an older month. Show the
  net change when next month's salary and the average are known. The opening
  estimate also needs this month's expected salary and current balance.
  Show closing cash only when both net change and opening estimate are
  available. Distinguish missing amounts from explicit zeros.
- **FR-013 (all stories)** Support every step by keyboard, with visible focus,
  labeled fields, text for amounts, errors and status, and no horizontal page
  scrolling at 320 CSS pixels. Meet WCAG 2.2 AA.

### Key Entities

- **Household account** — the shared starting amount and date, plus today's
  total derived from confirmed household activity.
- **Income payment** — salary or extra income with date, amount, author and
  optional description.
- **Monthly statement** — opening and closing balances, total income and
  spending, and the running balance after each confirmed transaction.
- **PDF review** — one person's temporary list of proposed transactions,
  issues, possible matches and decisions for one household.
- **Monthly salary expectation** — the owner's estimate of all take-home pay
  for a specified household month.
- **Forecast** — the three monthly spending totals, their average, salary
  expectations, projected net change and estimated opening and closing cash.

## Success Criteria

### Measurable Outcomes

- **SC-001** Every worked account, budget and forecast amount matches to the
  cent immediately after a confirmed save and after reload, changes of month,
  corrections, cancellations and retries. With two connected members, verify
  the second member sees each new total within five seconds without reloading.
- **SC-002** On a supported synthetic 20-row statement with 16 eligible new
  entries, two existing matches and two unsupported entries, all 20 rows are
  accounted for. Confirming only the 16 new entries twice adds exactly 16.
  Importing a receipt and its matching statement debit in either order adds
  exactly one expense by default. A rejected file or cancelled preview adds zero.
- **SC-003** In two households with overlapping transaction details, no
  unauthorized read or write succeeds, including removal during review.
  No member can see another person's private PDF preview.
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
- The first version covers one transaction per statement row and one purchase
  per receipt, with full calendar dates. Use synthetic documents in tests.
  Manual entry remains available for other formats.
- The first version uses the same three-month average to estimate the rest
  of this month's spending after deducting expenses already recorded. This
  allows a month-end estimate without predicting individual payment dates.
  Missing transactions can bias the estimate. A month with no purchases
  after tracking began is assumed to have zero spending.
- Separate accounts, bank connections, transfers, refunds, document storage,
  scanned images, payslips, automatic recurring deposits, currency conversion
  and financial advice are outside this first version.
