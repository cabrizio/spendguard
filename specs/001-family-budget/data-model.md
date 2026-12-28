# Data model

| Table | Identity and relationships | Rules |
| --- | --- | --- |
| households | UUID, owner_id → auth.users | One owner, name, IANA time zone, USD implicit |
| household_members | household_id + user_id → auth.users | Additional adults only, unique per household |
| budgets | household_id + month + category | First day of month, limit_cents from 0 to 999999999 |
| expenses | UUID, household_id, created_by → auth.users | Calendar date, payee, category, positive amount_cents, creation timestamp |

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
| Direct membership changes | No | No | No |

New authenticated users may create households only for themselves. Only payee,
date, category and amount can change on an expense. Current migration enforces
the matrix, foreign keys, amounts, month and basic names. Before release add
verified time zone and future-date checks, versioned updates and owner-managed
invites (pending → consumed, revoked or expired) via restricted operations.
