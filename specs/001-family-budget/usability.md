# First-use trial · Moderator guide

**Goal** — Observe whether five people using SpendGuard for the first time
can record one purchase and find the remaining monthly balance. The threshold
in [US3 and the success criteria](spec.md#success-criteria) is four successes
from five attempts, each successful attempt unaided and under 60 seconds.

## Before the session

1. Follow the [desktop setup](../../README.md#run-the-usability-trial-on-macos-or-linux)
   to start local Supabase and `npm run dev:local`. Use Python 3.9+ with
   `venv` and `pip`. The rehearsal prepares Playwright and the browser on
   first use. Keep the terminal and Mailpit private. Use only synthetic
   local data and accounts.
2. Run `npm run trial -- --check` to rehearse the setup headlessly. It creates
   a test account, saves a sample purchase and verifies the result. It never
   writes to the scorecard.
3. Recruit five distinct first-time users. Ask for consent and explain that
   the product is being tested, that they can stop and that all data is
   fictional. Collect no identifying information or recordings.
4. For **each person**, run `npm run trial` before showing them the browser.
   It creates a new local account and a Maple household in UTC, sets $600
   for groceries and $100 for transport, and opens the signed-in household
   in a fresh browser window. Wait for the ready message. Avoid sessions
   that would cross midnight UTC. Keep the terminal running.

## Give the same task to each person

Show only the ready household screen. Ask them to use the fictional details
below and to say the balance aloud when they find it.

> You bought groceries at Market today for $25.05. Record that purchase
> once and tell me how much the household has left to spend this month.

Start a stopwatch when the task has been read and they can begin. Allow their
usual input method. Do not point to controls, name a route or give hints.
Stop when they report the balance or give up. Count the first answer.
If they need help, mark the attempt as assisted even if they later finish.
Do not round a time of 60 seconds down or repeat an unsuccessful attempt.

## Verify and record

Once the timer has stopped, return to the terminal and press Enter. The script
reloads the household, checks for a single matching expense and verifies the
persisted balance. It closes the browser when done. A technical interruption
is inconclusive. Resolve it and use a new first-time participant for the
unobserved slot. Preserve completed attempts, including failures.

Replace one `null` in [trial-results.json](trial-results.json) with an object
containing exactly these fields. Do not include names, account IDs, emails,
screenshots, financial details or session credentials.

| Field | What to record |
| --- | --- |
| `firstTime` | Boolean confirming first use. Only first-time participants qualify. |
| `seconds` | Positive elapsed time in seconds, including fractional seconds. |
| `unaided` | True only if no guidance was provided. |
| `purchaseCorrect` | True only if the script confirmed the intended purchase. |
| `balanceCorrect` | True only if the participant independently found and reported $674.95. |

Run `npm run trial:score`. It exits nonzero for missing observations, invalid
data or fewer than four successes. A participant who gives up has failed the
task. Record the elapsed time and mark each unfinished step false. Leave
unobserved slots null. If the threshold is missed, review the obstacles,
fix them and repeat with a fresh cohort. Preserve the prior run in version
history. Update [the release record](release.md) and [tasks](tasks.md) after
reviewing the observations and rerunning `npm run check:release`.
