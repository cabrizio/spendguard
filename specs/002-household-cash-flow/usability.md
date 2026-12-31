# Cash flow trial · Moderator guide

**Goal** — Observe whether five people using SpendGuard for the first time
can enter next month's expected salary and explain today's cash, budget
remaining and the projected closing cash. [SC-004](spec.md#measurable-outcomes)
needs at least four successes from five attempts, each unaided and within
three minutes. This trial is separate from the [MVP trial](../001-family-budget/usability.md)
and its scorecard.

## Before the session

1. Start local Supabase and `npm run dev:local` as in the
   [README](../../README.md#local-supabase). Use Python 3.9+ with `venv` and
   `pip`. Keep the terminal and Mailpit private. Use only synthetic local
   data and accounts.
2. Run `npm run trial:cash -- --check` to rehearse headlessly. It creates a
   household, saves an expected salary itself and verifies the result. It
   never writes to the scorecard.
3. Recruit five distinct first-time users. People who built or tested
   SpendGuard do not qualify. Ask for consent and explain that the product is
   being tested, that they can stop at any time and that all data is
   fictional. Collect no identifying information, screenshots or recordings.
4. For **each person**, run `npm run trial:cash` before showing them the
   browser. It creates a new local account and a Maple household in UTC and
   opens its Households page in a fresh window. Wait for the ready message.
   The terminal then prints the expected answers for you alone. Avoid
   sessions that cross midnight UTC or the end of a month. Keep the terminal
   running.

The household has three complete months of spending ($1,200, $1,500 and
$1,800), a $500 opening balance on the 1st, this month's Market $25.05,
Salary $2,000, Extra income $150 and Bus $40, $700 of limits and a $2,000
salary expectation for this month. Next month's expectation is unset.

## Give the same task to each person

Show only the ready Households page. Read the task aloud and leave it in
view. Replace _next month_ with the month name, for example January 2027.

> You are the household owner. You expect $2,000 of take-home salary next
> month. Enter that in SpendGuard. Then tell me how much money is in the
> account today, how much is left in this month's budget, and how much the
> forecast says will be in the account at the end of next month.

Start a stopwatch when they can begin. Allow their usual input method. Do
not point to controls, name a page or give hints. Stop when they have given
all three amounts or give up. Count the first answer for each amount. If
they need help, mark the attempt as assisted even if they later finish.

Correct answers are $2,584.95 for today's cash, $634.95 for budget remaining
and $1,650.00 at the end of next month. An amount counts as explained only if
the participant gives it and attributes it correctly, for example not
calling the closing estimate today's balance.

## Verify and record

After stopping the timer, press Enter in the terminal. The script reads the
household again, checks that next month's expectation is $2,000.00 and that
no entries changed, then closes the browser. A technical interruption is
inconclusive. Resolve it and use a new first-time participant for that slot.
Keep completed attempts, including failures.

Replace one `null` in [trial-results.json](trial-results.json) with an object
containing exactly these fields. Never record names, emails, account IDs,
screenshots, financial details or session credentials.

| Field | What to record |
| --- | --- |
| `firstTime` | True only for a first use of SpendGuard. |
| `seconds` | Elapsed time in seconds, including fractions. |
| `unaided` | True only if no guidance was given. |
| `salaryCorrect` | True only if the script confirmed $2,000.00 for next month and an unchanged ledger. |
| `cashExplained` | True only if they reported $2,584.95 as today's cash. |
| `budgetExplained` | True only if they reported $634.95 as this month's remaining budget. |
| `closingExplained` | True only if they reported $1,650.00 as the estimate for the end of next month. |

Run `npm run trial:cash:score`. It exits nonzero for missing observations,
invalid data or fewer than four successes. A success needs every field true
and at most 180 seconds. A participant who gives up has failed. Record their
time and mark unfinished steps false. If the threshold is missed, review
the obstacles, fix them and repeat with a fresh cohort, keeping the earlier
results in version history. Then update [release.md](release.md#human-evidence-t051)
and mark T051 in [tasks.md](tasks.md).
