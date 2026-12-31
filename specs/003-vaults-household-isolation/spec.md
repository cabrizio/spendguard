# Feature Specification — Goal vaults and household isolation

**Feature** `003-vaults-household-isolation` · **Created** 2026-12-30 · **Status** Draft

**Input** Introduce vaults so a household can move money aside and plan for a
goal such as a holiday, new furniture or a car. Make sure every household is
completely isolated from every other household and strengthen security around
membership and invitations.

A family wants to save towards things that matter and see at a glance what is
left in the account. At the same time, every figure the family records must
stay inside its own household, even if someone outside guesses a record
reference, was removed last week or belongs to several households.

## Clarifications

### Session 2026-12-30

- Q: When money moves into a vault, what happens to the account total? → A: It
  leaves the account, like a transfer to a separate savings account. The
  account total falls and the statement shows a transfer to the vault.
- Q: Who can see vaults and move money out of them? → A: All vaults are shared
  with every member and any member can add money. Only the owner and the
  vault's creator can move money out, pay from it or close it.
- Q: Can a person belong to several households? → A: Yes, as today. Each
  household stays strictly isolated, including for people who belong to more
  than one and when they switch between them.
- Q: Can a new vault start with money already saved elsewhere? → A: Yes. The
  creator may enter an optional starting amount. It counts towards the vault
  but never touches the account total or statement.
- Q: How does an owner confirm their identity again before sensitive access
  changes? → A: With a one-time 6-digit code emailed to their verified address.
  A successful confirmation lasts 10 minutes.
- Q: Should the owner be emailed when access changes? → A: Yes, for key
  changes: a member joins, leaves or is removed, ownership is transferred or an
  invitation is repeatedly misused.
- Q: Should blocked cross-household attempts be recorded for operators? → A:
  Yes. Keep an operator-only log without financial detail and alert operators
  when one person is blocked 20 or more times in 10 minutes.
- Q: How should repeated failed invitation attempts be limited? → A: After 5
  failures within 15 minutes, block that person's invitation attempts for 15
  minutes.

## User Scenarios & Testing

The examples continue the Maple household from 002. Sam owns Maple, Alex is a
member and Riley owns a separate household, Birch. Today is April 20, Maple's
account total is $2,584.95 and Maple has no vaults.

### User Story 1 — Create a goal vault and move money into it (P1)

Sam creates a "Summer holiday" vault with a target and a date, then moves part
of the account into it. The family sees what is left in the account, what is
saved in vaults and how far they are from the goal.

**Why this priority** Saving towards a goal is the new value in this feature.
Every other vault action builds on creating a vault and moving money into it.

**Independent test** Create one vault with a target and date, move money in and
out, and check the vault progress, the account statement and the vault total
after each step.

**Acceptance scenarios**

1. **Given** Maple's $2,584.95 account total, **when** Sam creates "Summer
   holiday" in the Holiday category with a $1,200.00 target by July 31,
   **then** the vault shows $0.00 of $1,200.00 (0%) and the account still
   shows $2,584.95.
2. **Given** that vault, **when** Sam moves $300.00 into it on April 20,
   **then** show:

   | Figure | Value |
   | --- | ---: |
   | Account total | $2,284.95 |
   | Saved in vaults | $300.00 |
   | Account and vaults together | $2,584.95 |
   | Summer holiday | $300.00 of $1,200.00 (25%) |
   | Still to save | $900.00 |
   | Suggested monthly amount (May–July) | $300.00 |

   April's statement lists "Transfer to Summer holiday" with $300.00 money out
   and a $2,284.95 balance after it. April still shows $2,150.00 total income,
   $65.05 spent and $634.95 of budget remaining, because a transfer is neither
   income nor spending.
3. **Given** those figures, **when** Alex creates "New sofa" in Home &
   furniture with an $800.00 target and no date and moves $150.00 into it,
   **then** the account total becomes $2,134.95, saved in vaults becomes
   $450.00 and the sofa vault shows 18% with no suggested monthly amount.
4. **Given** the family already keeps $5,000.00 in a savings account outside
   SpendGuard, **when** Sam creates "New car" in Car with a $12,000.00 target
   and a $5,000.00 starting amount, **then** the vault shows $5,000.00 of
   $12,000.00 (41%) with "Starting amount" as its first history entry. Saved in
   vaults becomes $5,450.00, while the account total stays $2,134.95 and the
   statement gains no entry.
5. **Given** those figures, **when** Sam moves $100.00 out of Summer holiday,
   **then** it holds $200.00, saved in vaults becomes $5,350.00 and the account
   total becomes $2,234.95. The statement lists "Transfer from Summer holiday"
   as $100.00 money in. Each vault lists its moves by date with author,
   direction and balance after each move.
6. **Given** Alex is a member and Sam created Summer holiday, **when** Alex
   tries to move money out of it, **then** explain that only Sam, as owner and
   creator, can do that and change nothing. Alex can add money to it and can
   move money out of New sofa, which Alex created.
7. **Given** a $2,234.95 account total, **when** Sam tries to move $2,500.00
   into Summer holiday, **then** reject the move, explain that the account
   holds $2,234.95 and change nothing.
8. **Given** a move already saved, **when** a lost confirmation causes a
   retry, **then** the vault and statement show one move. A distinct second
   move of the same amount on the same day can still be recorded.

### User Story 2 — Keep every household completely isolated (P1)

Riley, a stranger to Maple, and Alex, after removal, must not be able to see,
infer or change anything in Maple, whatever references they hold or requests
they craft. A person who belongs to two households must never be able to mix
their records.

**Why this priority** Household privacy is the first principle of SpendGuard.
Vaults add new records and new money movements that must meet the same bar as
expenses and income, and the bar must be proven, not assumed.

**Independent test** With two households, a removed member and a person who
belongs to both, attempt every read and write available to a signed-in person
against the other household, using real record references taken from it.
Every attempt must be denied and leave both households unchanged.

**Acceptance scenarios**

1. **Given** Riley holds the reference of a Maple vault, vault move, expense,
   income entry, budget, statement, forecast, import match, member or
   invitation, **when** Riley requests it, **then** respond exactly as for a
   record that does not exist. Reveal no name, amount, count, date or member.
2. **Given** Riley is signed in to Birch, **when** Riley submits a Birch
   request that names a Maple record, such as moving money out of a Maple
   vault, paying a Birch purchase from a Maple vault or correcting a Maple
   entry, **then** reject the whole request and leave both households unchanged.
3. **Given** Alex is also a member of Birch, **when** Alex tries to move money
   from a Maple vault into Birch's account, pay a Birch purchase from a Maple
   vault or attach a Maple entry to a Birch import, **then** reject the whole
   request. Access to both households never permits records to cross between them.
4. **Given** Alex belongs to Maple and Birch, **when** Alex switches from
   Maple to Birch, **then** no Maple figure, vault, draft or live update
   remains on screen or is reused for Birch, and vault pickers list only
   Birch's open vaults.
5. **Given** Alex has Maple open on two devices, **when** Sam removes Alex,
   **then** Alex's next request on either device is denied, live updates stop
   within five seconds, any unsaved vault move or import preview is discarded
   and a late submission fails without revealing Maple's balances.
6. **Given** Alex is removed and later invited back, **when** Alex rejoins,
   **then** Alex sees Maple's current shared records, and Alex's earlier
   vault moves still show Alex as the author.
7. **Given** an account whose email address is not verified, **when** it
   requests any household data, **then** deny it exactly as for a record that
   does not exist. Sign-in, not the denied request, tells the person their
   email address needs verifying and how to do it.
8. **Given** an invitation for alex@example.com, **when** someone signed in
   with a different address opens the link, or anyone opens it after 48 hours,
   after revocation or after first use, **then** reject it without revealing
   the household's name, owner or members.

### User Story 3 — Pay from, reach and close a goal (P2)

When the holiday arrives, Sam pays for flights from the vault, sees the goal
marked as reached and closes the vault when it is no longer needed.

**Why this priority** Vaults are useful only if money set aside can be spent
for its purpose and the family can see when a goal is achieved. Moving money
in and out (US1) is enough for a first release.

**Independent test** Fill a vault to its target, record a purchase paid from
the vault, then close it and check the account figures and the vault history.

**Acceptance scenarios**

1. **Given** Summer holiday holds $1,200.00 of $1,200.00, **then** mark it
   "Goal reached" at 100%. Further moves remain allowed and show progress
   above 100%.
2. **Given** that vault, **when** Sam records a $1,150.00 flight purchase on
   July 2 in Travel paid from Summer holiday, **then** the vault holds $50.00,
   the account total is unchanged and July's Travel spending and budget use
   rise by $1,150.00. The expense list labels the purchase as paid from Summer
   holiday. The purchase appears in the vault history, not on the account
   statement.
3. **Given** $50.00 left, **when** Sam records a $60.00 purchase paid from the
   vault, **then** reject it, explain that the vault holds $50.00 and offer to
   lower the amount, pay it from the account instead or move $10.00 more into
   the vault first.
4. **Given** the flight purchase, **when** Sam deletes it, **then** return
   $1,150.00 to the vault and leave the account total unchanged. Changing it
   to be paid from the account instead returns $1,150.00 to the vault and
   reduces the account total by $1,150.00.
5. **Given** $50.00 left, **when** Sam closes Summer holiday and confirms
   that $50.00 will return to the account, **then** the account total rises by
   $50.00, the statement lists "Transfer from Summer holiday" and the vault
   moves to closed goals with its full history. Choosing to release the $50.00
   as money kept outside SpendGuard leaves the account total unchanged.
   Cancelling changes nothing. A closed vault accepts no moves and the owner
   can reopen it.

### User Story 4 — See and control who can access the household (P2)

Sam wants to know who joined, left or was removed, and to hand Maple to Alex
safely if Sam steps back. Alex wants to leave Maple without asking Sam.

**Why this priority** Isolation also depends on the owner being able to see and
correct access quickly. It extends the existing invitation flow rather than
replacing it.

**Independent test** Invite, accept, remove, leave and transfer ownership in a
test household and check the activity list and the permissions after each step.

**Acceptance scenarios**

1. **Given** Maple, **when** Sam opens household access, **then** list members,
   pending invitations and recent access activity: invitation sent, revoked,
   accepted or refused, member removed or left, ownership transferred and
   sign-out of all devices. Each entry shows who, what and when, and never
   shows amounts, payees or invitation links.
2. **Given** Alex is a member, **when** Alex leaves Maple and confirms,
   **then** Alex loses access immediately as in US2-5. Alex's entries and vault
   moves stay with Maple, and vaults Alex created can then be emptied or closed
   by the owner only.
3. **Given** Sam last confirmed their identity more than ten minutes ago,
   **when** Sam removes a member, revokes an invitation or transfers
   ownership, **then** email Sam a 6-digit code and apply the change only after
   Sam enters it. A wrong or expired code changes nothing. Within the next ten
   minutes, further such changes on that device need no new code.
4. **Given** Alex is a member, **when** Sam transfers ownership to Alex and
   both confirm, **then** Alex becomes the only owner and Sam becomes a member.
   The owner cannot leave without first transferring ownership.
5. **Given** a lost phone, **when** Sam chooses to sign out of all other
   devices, **then** every other session for Sam ends within one minute and
   must sign in again.
6. **Given** Sam owns Maple, **when** Alex joins, leaves or is removed,
   ownership is transferred or someone fails three times within an hour to use
   Maple invitations, **then** email Sam within five minutes saying what
   happened, who did it and when. A transfer also emails Alex. The email has no
   amounts and no link that grants access. A failed email never blocks or
   undoes the change.

### Edge Cases

- Purchases paid from the account can push its total below zero, as in 002.
  Vaults are never emptied automatically to cover a shortfall. Moves into a
  vault are blocked while they would exceed the account total.
- A move must be dated on or after the household's cash start from 002 and
  no later than today. Transfers count as posted entries when 002 finds the
  earliest entry for an assumed cash start. Starting amounts do not, because
  they never touch the account. A backdated move updates every later running
  balance on the statement.
- Suggested monthly amount divides what is still to save by the calendar
  months from next month through the target month, inclusive, rounded up to
  the cent. $1,000.00 over May–July suggests $333.34. A target in the current
  month suggests the whole remainder. A past target date shows "Target date
  passed" and suggests nothing until the date is changed.
- Progress percentages round down to a whole number, so 100% appears only once
  the target is reached. $150.00 of $800.00 shows 18%.
- A starting amount is not a transfer. Moving it out later is a transfer
  into the account, so record it only if the money really arrives there.
  Closing a vault can release the remainder outside SpendGuard instead.
- Lowering a target below the amount held marks the goal reached. Raising it
  reopens progress. Neither moves any money.
- Two members moving money at the same moment cannot together exceed the
  account total or a vault's holding. The second move is rejected and asks
  for a reload.
- A vault with moves cannot be deleted, only closed, so statements stay
  reproducible. A vault with no moves can be deleted after confirmation.
- Switching household or signing out discards any unsaved vault form.
- Errors, totals, pagination and live updates must not reveal whether a record
  exists in another household. A missing record and an inaccessible one take
  the same path: one authorized lookup whose empty result produces the denial.
  Neither path checks existence first, so neither returns earlier than the
  other.
- A failed read is visibly unavailable. A failed write leaves the last
  confirmed vault and account figures intact.

## Requirements

### Functional Requirements

#### Vaults

- **FR-001 (US1)** Any current member can create a vault with a name of 1–60
  characters, unique among the household's open vaults, a category (Holiday,
  Home & furniture, Car, Emergency fund, Education, Other), a positive target
  up to $9,999,999.99, an optional target date after today and an optional
  starting amount from $0.00 to $9,999,999.99 for money already saved outside
  SpendGuard. A household can have at most 20 open vaults. The starting amount
  is dated on creation, appears first in the vault history and never changes
  the account total or statement. The creator and the owner can correct it
  later, but not below what has since been moved out or paid from the vault.
- **FR-002 (US1)** Moving money into a vault is a transfer out of the account
  and moving money out of a vault is a transfer back into the account. Each
  move needs a positive amount in exact cents, a date as in the edge cases and
  an optional short note. Reject fractions of a cent, blank or zero amounts,
  moves in larger than the account total and moves out larger than the vault
  holds.
- **FR-003 (US1, US3)** Every vault is visible to all current members. Any
  member can move money in. Only the owner and the vault's creator can move
  money out, pay a purchase from it, edit its target or close it. Only the
  owner can reopen a closed vault. Members can correct or delete their own
  moves, and the owner can correct any, within the same limits. Deleting a
  move or a vault requires confirmation and can be cancelled without effect.
- **FR-004 (US1)** Show each vault's amount held, target, percentage, still
  to save, target date, suggested monthly amount and move history. Show the
  account total, saved in vaults and account and vaults together on the
  account, statement and vault screens. A vault's holding is its starting
  amount plus its moves in, minus its moves out and the purchases paid from it.
- **FR-005 (US1)** The account total from 002 subtracts transfers into vaults
  and adds transfers out of vaults. The monthly statement lists each transfer
  with its vault, author, money in or out and balance after it. Transfers never
  count as income or spending, never enter budgets and never enter the 002
  forecast average.
- **FR-006 (US3)** A purchase can be paid from one open vault of the same
  household, up to the amount it holds. It reduces the vault, not the account
  total, and counts in its category's monthly spending and budget like any
  purchase. It is excluded from the 002 three-month forecast average because
  it does not draw on the account. This amends 002 FR-004 and FR-011. Editing,
  deleting or changing how it is paid updates the vault and account together.
- **FR-007 (US3)** Closing a vault requires the closer to choose what happens
  to any remaining holding: return it to the account as a transfer, or release
  it as money kept outside SpendGuard, which leaves the account unchanged.
  Closed vaults keep their history, accept no moves and can be reopened by the
  owner if the name is still free. While a vault is closed, purchases paid
  from it cannot be deleted, unlinked or changed in amount. Their date, payee,
  category and description can still be corrected. Reopening the vault lifts
  the lock.
- **FR-008 (US1–US3)** Every vault change is all-or-nothing, safe to retry
  without duplication and rejected if based on stale figures. After a
  confirmed change, refresh affected figures immediately and update other open
  views of the household within five seconds while online.

#### Isolation and access

- **FR-009 (US2)** Every household-owned record, including vaults, vault moves
  and access activity, belongs to exactly one household. Every read and change
  checks on the server that the signed-in, verified person is a current member
  of that household at the time of the request, for every entry point.
- **FR-010 (US2)** A request that refers to records from more than one
  household, or to a household the person cannot access, is rejected as a
  whole. This applies even when the person belongs to every household named.
  Denials for strangers, former members and unverified accounts are
  indistinguishable from requests for records that do not exist. Guidance to
  verify an email address is given only at sign-in. Record each
  denial in an operator-only security log with the person, the kind of request
  and the time, but no amounts, payees, names of other households or record
  contents. Keep it for 90 days. Alert operators within five minutes when one
  person is denied 20 or more times in 10 minutes. Logging never changes what
  the requester sees, and households cannot read this log.
- **FR-011 (US2)** A person can belong to several households and choose which
  one is active. Every request identifies its household and is checked against
  it. Switching household discards the previous household's figures, drafts,
  previews and live updates. No private response is cached or shared across
  people or households.
- **FR-012 (US2)** Removing or leaving a member revokes access on the next
  request, stops live updates within five seconds and invalidates any pending
  previews, drafts or retries held for that person.
- **FR-013 (US2)** Invitations stay single-use, bound to the recipient's
  verified email address and valid for 48 hours. Limit each household to 10
  invitations a day. After five failed attempts within 15 minutes to use an
  invalid, expired, revoked, used or wrong-address invitation, refuse that
  person's invitation attempts, including valid ones, for 15 minutes and say
  when they can retry. Never reveal household details to someone the
  invitation does not admit.
- **FR-014 (US2)** Maintain an automated isolation suite that, for every entry
  point that reads or changes household data, proves denial for a stranger, a
  former member, an unverified account and a member of another household who
  names records from both, using real record references. Adding an entry point
  without these checks fails release verification.
- **FR-015 (US4)** Record access activity per household: invitations sent,
  revoked, accepted or refused, members joined, removed or left, ownership
  transferred and sign-out of all devices. Show it to the owner for at least
  12 months, newest first, 50 entries at a time, with older entries reachable
  page by page. Nobody can change or delete it. Store no amounts, payees, tokens
  or invitation links in it or in logs. Email the owner within five minutes
  when a member joins, leaves or is removed, when ownership is transferred
  (also emailing the new owner) and after three failed attempts within an
  hour to use the household's invitations. Send at most one misuse email per
  household per hour.
- **FR-016 (US4)** A member can leave a household after confirmation. The
  owner can transfer ownership to a current member after both confirm, and
  cannot leave until they do. A household always has exactly one owner.
- **FR-017 (US4)** Removing a member, revoking an invitation and transferring
  ownership require the owner to have confirmed their identity on that device
  within the last ten minutes. Confirmation uses a single-use 6-digit code sent
  to the owner's verified email address. A code expires after ten minutes or
  five wrong entries, a new code replaces any earlier one and at most five
  codes can be requested per hour. Codes never appear in logs or activity.
- **FR-018 (US4)** Anyone can sign out of all their other devices. Those
  sessions end within one minute.
- **FR-019 (all stories)** All new screens and dialogs work by keyboard and at
  320 CSS pixels, give controls accessible names and convey progress, goal
  status and warnings in text as well as with color or charts.

### Key Entities

- **Vault** A named savings goal of one household with category, target,
  optional target date, optional starting amount, creator, status (open,
  closed) and derived holding.
- **Vault move** A dated, authored transfer between the account and one vault
  with direction, an amount in cents and an optional note. A purchase paid
  from a vault reduces the holding without a transfer.
- **Household membership** A person's role in one household (owner or member)
  from joining until removal or leaving. A person can hold memberships in
  several households.
- **Security denial** An operator-only, append-only record of a blocked request
  with person, request kind and time, kept for 90 days.
- **Access activity** An append-only record of an access change in one
  household with actor, subject, action and time, without financial detail.

## Success Criteria

### Measurable Outcomes

- **SC-001** A member can create a vault and make the first move in under one
  minute on first attempt in usability testing.
- **SC-002** After any sequence of moves, purchases, edits, deletions and
  retries in the test suite, each vault equals its starting amount plus its
  moves in, minus its moves out and purchases, to the cent. The account total
  plus all holdings equals the 002 account total with vault purchases counted
  as spending, plus all starting amounts, minus amounts released outside
  SpendGuard on closing.
- **SC-003** 100% of entry points that read or change household data have
  passing stranger, former-member, unverified-account and cross-household
  checks, with zero cross-household disclosures.
- **SC-004** A scripted probe of 20 denied requests in 10 minutes raises an
  operator alert within five minutes, and its responses match those for
  records that do not exist.
- **SC-005** A removed member loses access on their next request and stops
  receiving updates within five seconds in 100% of test runs.
- **SC-006** 100 repeated submissions of the same move or vault purchase
  record exactly one change.
- **SC-007** An owner can find who last joined or left the household within
  30 seconds using the access activity list.
- **SC-008** Access-change emails reach the owner's mailbox within five minutes
  in 100% of test runs, and none contains an amount or an access link.
- **SC-009** All vault and access tasks pass keyboard-only and 320-pixel checks
  with no WCAG 2.2 AA failures.

## Assumptions

- Vaults track money within SpendGuard. No money moves between real bank
  accounts and no bank connection is added. Transfers found in imported bank
  statements are still skipped as in 002 and are not matched to vault moves.
- Vaults use the household's USD currency and the exact-cent rules from 002.
  Vaults earn no interest and have no automatic recurring contributions.
- Vault purchases count in monthly category budgets. Planned goal spending is
  not otherwise forecast.
- The existing email sign-in, email verification and invitation flow are
  kept. Multi-factor authentication, passkeys and single sign-on are out of
  scope and can follow in a later feature.
- Access activity starts when this feature ships. Earlier membership changes
  are not reconstructed.
- Deleting a household is out of scope.
