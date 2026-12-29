# Family budget MVP

**Status** Proposed product baseline · **Feature** 001-family-budget

A parent or partner wants to know how much the household can still spend this
month and record a purchase once so everyone sees the same result.

## User stories and acceptance scenarios

### US1 · P1 · Create a private household
After verifying an email address, Sam creates Maple with a name and a time zone.
Sam becomes owner and sees an empty current month with zero spent and a prompt
to set limits. Signing out hides all records. A stranger who knows Maple's ID
cannot list, read or change its records. A failed sign-in offers a retry without
revealing whether an email is registered.

### US2 · P1 · Plan the month
Sam sets April limits of $600 for groceries and $100 for transport. The total
is $700. Changing transport to $120 makes it $720 and leaves March unchanged.
An empty amount, a negative value or 1.234 is rejected inline. Zero is valid.
An unset category contributes zero and still permits spending.

### US3 · P1 · Record and review purchases
Given April's $700 plan, Sam records $25.05 for groceries on April 30. Remaining
is $674.95. Retrying the same submission creates one record. Editing it to $26
on May 1 restores April to $700 and increases May spending by $26. A confirmed
deletion reverses the charge. Cancel leaves it intact. On network failure, keep
the draft, mark it unsaved and offer retry. Never present an error as an empty list.

### US4 · P1 · Share safely
Sam invites Alex by email. Only the matching verified account can redeem the
single-use link within 48 hours. A second redemption, revoked link or expired
link fails without disclosing records. Alex can read budgets and record purchases
but cannot set limits, invite or remove anyone. Alex can correct only Alex's own
entries. Sam can correct all entries. After removal, Alex's next request is denied
and earlier purchases remain in the household ledger.

### US5 · P2 · Find overspending
When April groceries reach $610 of $600, show “$10 over” even if the household
has funds left. At $710 spent against $700 show “$10 over” for the household.
At zero limit never divide by zero. A member can filter the month's entries by
category, clear the filter and inspect each purchase date, creator and amount.

## Functional requirements

- FR01 (US1, US4) Authenticate by email, select one authorized household at a
  time, support multiple memberships and enforce the role matrix above on every request.
- FR02 (US2) Store one owner-editable limit per household, category and calendar
  month. Use USD for v1. Categories are Housing, Groceries, Transport, Leisure and Other.
  No carryover. Use the household time zone to choose today's date.
- FR03 (US3) Require category, trimmed payee (1–80 characters), date and a positive
  USD amount. Both limits and purchases are capped at $9,999,999.99 per value.
  Reject future purchase dates. A stale edit must trigger reload before overwrite.
- FR04 (US3, US5) Compute remaining as total limits minus all purchases in the
  selected month. Order newest dates first with stable ties. Refresh after a save
  and on reopening. No automatic realtime sync required.
- FR05 (US1–5) Provide loading, empty, denied and retry states. Separate the
  disposable demo from authenticated data. Never send finance data to analytics.

## Success criteria

1. Two test households with overlapping category names show zero cross-household
   records across all CRUD operations, including after revocation.
2. All worked balances match to the cent after reload, duplicate submissions and
   month changes, including leap day and the last day of the year.
3. At least four of five first-time testers can record a purchase and find the
   balance in under 60 seconds without guidance. Repeat core actions by keyboard
   and at 320px with no horizontal scrolling.

## Exclusions

Bank connections, transfers, income, recurring items, receipt uploads, currency
conversion, offline writes, personal hidden entries and automated advice are deferred.

## US1 authentication acceptance criteria (T005)

- Given a new or returning email, request a single-use link and
  open it in the requesting browser. Show the same instructions for both cases.
  Keep email and session tokens out of app URLs. An invalid or expired
  link allows retry.
- With no verified session, opening /households redirects to /auth. After
  verification, reload preserves access. Show only authorized household names,
  or an explicit empty state. A read failure must never display the empty state.
- Signing out of this browser immediately blocks the next private page request.
  Reject cross-origin sign-in and sign-out submissions. Keep the public demo
  independent of the session and usable without Supabase configuration.
- Household creation and switching belong to T006. Passwords, third-party
  identity providers and real email delivery from the local stack are excluded.

## US1 household acceptance criteria (T006)

- A verified user creates Maple with a trimmed name of 1–80 characters and a
  named IANA time zone or UTC. Reject whitespace-only names, numeric offsets and
  unknown zones without inserting a row. The creator becomes owner.
- Select the new household immediately. Display its role, time zone and current
  local calendar month. Show $0.00 spent and a prompt to set limits when empty.
  A $25.05 expense on the first day counts, one on the next month's first day
  does not. Limit editing belongs to T007.
- Switching between Maple and Cedar changes the active URL and summary together.
  Reload retains the selection. Missing, malformed and inaccessible selections
  return the same unavailable state without displaying another household's totals.
- A second account cannot see either household until membership is granted.
  A member sees only shared households and loses access on the next request
  after removal. Invitation controls are covered by T010.

## US2 monthly category limits (T007)

- From the active household, open its current local month. Show the household,
  period, saved USD total and all five categories. Navigate across months and
  years without copying limits. Reload keeps the selected month.
- The owner can set or edit one category at a time. Display “Not set” for an
  absent limit and $0.00 for an explicit zero. Reject blank, negative, non-decimal,
  over-cap and excess-precision inputs inline. Cancel or failed validation leaves
  the saved amount and total intact.
- Verify April groceries of $600 and transport of $100 total $700. Editing
  transport to $120 results in $720. March and a second household are unchanged.
- Members see the same saved limits without edit controls. Deny writes by
  nonowners and deny access to strangers and former members. Never expose a
  previous household's totals on an unavailable selection.
- Removing limits, copying a previous month and expense entry are outside T007.

## US3 ledger acceptance criteria (T008)

- Accept February 29 in a leap year. Reject invalid dates and purchases after
  today in the household’s time zone, including edits. Trim payees and reject
  blank values. Store integer cents.
- Repeating the same creation UUID and details as the same creator returns
  the existing purchase once. Conflicting reuse must never overwrite it.
- A new purchase starts at version 1. Two edits based on the same version
  cannot both succeed. Require a matching version for deletion too. A stale
  request must leave the ledger unchanged and tell the client to reload.
- For April 2024, verify $700 planned minus $25.05 spent leaves $674.95.
  Moving the expense to May restores April’s $700. With no May limits, a
  corrected $26 purchase leaves −$26 until deleted. Include unset categories.
- Check households, owners, creators, other members and former members under
  row-level security. Return no private data for an inaccessible household.
  Expense entry screens, confirmation and retry controls belong to T009.

## US3 private expense screens (T009)

- Open expenses from the selected household or budget. Keep the household
  and selected month visible. Use the household calendar for today. Show
  newest purchases first with a stable order and whole-month balances.
- Require a payee, category, valid date and positive USD amount. Preserve
  the draft after failure. Retrying after a lost response must create only
  one row. A stale change requires reloading before another edit.
- Owners may change any purchase. Members may change only their own. Confirm
  deletion and allow cancellation. Deny strangers without disclosing data.
- Verify April’s $674.95 remaining, move the purchase to May, verify April’s
  $700 and May’s −$26 after reload, then delete and confirm May returns to $0.
  Check keyboard controls and 320px layout. Filters remain part of T011.

## US4 invitation acceptance criteria (T010)

- Only a verified owner can invite, list pending recipients and members,
  revoke an invitation or remove a member. Confirm both destructive actions.
- Email a single-use link. Store only its digest in PostgreSQL. Match the
  verified account email case-insensitively. A replacement link invalidates
  the previous link. Expire exactly 48 hours after issuance.
- Race two redemptions. Exactly one succeeds and creates one membership.
  Unknown, wrong-account, revoked, expired and used links disclose no
  household information. Opening a link alone never grants access.
- Check removal with an active session. The former member loses access on
  the next request, earlier purchases remain, and the old link stays invalid.
  Use synthetic mail locally. Keep invitation secrets out of request URLs
  sent to the server, application logs and browser local storage.

## US5 spending review acceptance criteria (T011)

- With $600 for groceries and $100 for transport, $610 spent on groceries
  shows “$10 over” for Groceries and $90 left overall. Another $100 spent
  on transport shows “$10 over” for the household. Preserve cents.
- With a saved zero limit, spending $0.01 shows “$0.01 over” and a full
  progress bar. Zero spending leaves the bar empty. An unset category
  stays marked “Not set” and its purchases count toward household spending.
- Owners and members can filter and clear purchases on Budget and Expenses.
  Filtering applies before pagination. Keep monthly and category amounts
  unchanged across filters and pages. Show a distinct empty result.
- Keep the selected category on reload and month changes, resetting the
  page on month or filter changes. Reject invalid selections. Show purchase
  dates, amounts and authors without revealing private account details.

## Release verification (T012)

- Recheck authorization against the running local Supabase API using independent
  user sessions and two households with overlapping categories. Test direct
  reads and writes, totals, role boundaries and immediate access loss.
- Exercise core actions by keyboard at 320 CSS pixels. Check dialogs, focus
  return, validation, route announcements, horizontal overflow and applicable
  automated WCAG 2.2 A and AA rules. Record the scope and any manual gaps.
- Use isolated synthetic households for the five first-time participants.
  Count one unaided attempt per person. Only a correct purchase and correct
  balance in strictly less than 60 seconds count as a success. Report missing
  observations separately and keep the release pending until the trial passes.
