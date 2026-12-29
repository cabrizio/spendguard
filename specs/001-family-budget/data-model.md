# Data model

| Table | Identity and relationships | Rules |
| --- | --- | --- |
| households | UUID, owner_id → auth.users | One owner, name, IANA time zone, USD implicit |
| household_members | household_id + user_id → auth.users | Additional adults only, unique per household |
| private.invitations | UUID, household_id, normalized recipient, unique token digest | Created and expiry timestamps, optional consumption or revocation time |
| budgets | household_id + month + category | First day of month, limit_cents from 0 to 999999999 |
| expenses | UUID, household_id, created_by → auth.users | Calendar date, payee, category, positive amount_cents, creation timestamp, version |

All household foreign keys cascade on household deletion. App roles cannot
delete a household. Removing membership leaves expense attribution intact.
The enum contains Housing, Groceries, Transport, Leisure and Other.

| Action | Owner | Member | Nonmember |
| --- | --- | --- | --- |
| Read household, budgets, expenses | Yes | Yes | No |
| Set limits | Yes | No | No |
| Record expense as self | Yes | Yes | No |
| Correct or delete expense | Any | Own | No |
| Read membership rows | Self only | Self only | None |
| List household access, invite, revoke or remove via functions | Yes | No | No |
| Direct membership changes | No | No | No |

New authenticated users may create households only for themselves. Only payee,
date, category and amount can change on an expense. The migrations enforce
the matrix, foreign keys, amounts, month, trimmed names and time zones.
The household_time_zones view exposes regional PostgreSQL zone names and UTC.
A trigger uses the same catalog for inserts and edits. The household_month
function returns one visible household’s local month start, cent totals as
decimal strings and whether any limits exist. It returns no rows for strangers.

An expense starts at version 1. Its purchase date must be finite and no later
than today in the household’s time zone. Updates require the current version
and increment it atomically. Deletion also requires the current version.
For a first-of-month date, monthly_category_totals includes all five categories.
A missing limit contributes zero and has_limit is false. monthly_totals sums
the same rows, preserving negative balances and returning exact cent strings.

Invitations are pending until consumed, revoked or 48 hours old. Issuing a
replacement revokes the previous pending invitation for that household and
address. Only the matching verified account can redeem a pending link.
Consumption and membership insertion are atomic. Deleting a membership
never resets a consumed invitation. No direct invitation table access is
granted to anonymous or authenticated roles.
