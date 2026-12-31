# Account and forecast interface contract

[Plan](../plan.md) · [Data model](../data-model.md) · [PDF review](pdf-review.md)

These are proposed interfaces for the existing Next.js app. Paths are relative
to the app origin. Private responses, including errors, use
`Cache-Control: private, no-store`. Never put amounts, descriptions or PDF
contents in URLs.

## Screen behavior

- Keep a named “Account total” region with household and local as-of date on
  `/households`, `/expenses` and `/account`. Keep “Budget remaining” distinct.
  Link to `/account?household=<uuid>&month=YYYY-MM&page=1`. A missing month
  defaults to the current local month. Show today's cash even on an earlier
  statement. Keep the existing purchase list order and filters on Expenses.
- On Account, show period navigation, opening, salary, extra income, total
  income, expenses, closing and dated entries with running balances. Use
  existing author aliases. Provide income entry, edit and confirmed delete,
  existing purchase controls, PDF review and the next-month forecast.
  Owner-only controls cover previewing and setting the opening and entering
  monthly salary expectations. Explain who sees confirmed entries before save.
- Forecast labels name the three source months, target month and closing date.
  Show known outputs independently, explain missing inputs, and describe
  negative closing cash as a shortfall. Never imply that estimates are posted.
- Give regions and fields accessible names, use visible keyboard focus, move
  focus to invalid fields, return focus after dialogs, and announce confirmed
  changes once in text. Use labeled stacked rows at 320 CSS pixels. Keep
  draft, empty, loading, saving, stale, unavailable and denied states distinct.

## Session and wire rules

Add exact page matches for `/account` and `/account/import` to `src/proxy.ts`.
Use `requireUser` for server pages. Each JSON endpoint handles its own session
errors without redirecting. Require same-origin POST and JSON. Retain the
`routeClient` response cookies and headers. Verify `auth.getUser()` and
confirmed email, then enforce membership under the caller's JWT on every call.
Bind requests to the signed-in user and household that opened the view.
Include the page's original user ID as a session precondition on account
requests. Reject if it differs from the verified caller, even if both users
belong to the same household. This prevents a stale tab posting as a new user.
Discard responses for a previous scope, request generation or older revision.

Dates use `YYYY-MM-DD`, months `YYYY-MM`, IDs UUIDs and versions integers.
Monetary fields are signed decimal strings of integer cents, e.g. `"258495"`.
Validate original decimal inputs before conversion, reject fractional cents
and enforce bounds again in the database. Do not send an actor or role to
authorize a command. Reject unknown operations and unexpected fields.

## POST /account/snapshot

Send `pageUserId`, `household` and `view` (`summary` or `statement`). Only
statements accept `month` and `page`. They default to the household’s current
month and page 1. Reject invalid selections.

For a conditional read, set `known` to the previous request’s `pageUserId`,
`household`, `view` and any explicit `month` and `page`, plus the returned
`revision` and `today`. A changed selection requires a full read, including
when switching between default and explicit values.

Call `cash_snapshot` once after checking access. Return a bodyless 204 only
for an authorized unchanged view. Return 200 on first read or change.
Forecast fields follow in US3.

| Field | Contents |
| --- | --- |
| `household, today, revision` | Authorized scope, local date and monotonic change number as a string |
| `savedCents, combinedCents` | 003 amendment, only with `"vaults": true` in the selection: holdings of open goal vaults, and the account total plus those holdings. Forecast inputs also exclude purchases paid from a vault. |
| `cashCents, opening` | Signed cash today and starting date, cents, version, assumed flag |
| `statement` | For statement view, month, page, hasMore, period bounds, opening, salary, extra, income, expenses and closing in cents, plus rows |
| `statement.rows[]` | Kind, ID, version, date, author label, description or payee, category if applicable, signed change, running cents and edit permission |
| `statement.rows[]` (003) | Kind `transfer` rows add `vaultName` and `direction`. Moving money into a vault is money out of the account and moving it out is money in. Transfers never count as income or spending. See [003 vault contract](../../003-vaults-household-isolation/contracts/vaults.md#account-snapshot-amends-accountsnapshot). |
| `forecast` | For statement view, target period, source months with coverage and cents, expectations with versions, current actuals, all six [outputs](../data-model.md#forecast) and missing reasons |

Use the same loader for initial rendering. On confirmed writes request a fresh
snapshot immediately, preserving the saved month and applicable category when
navigating from expense edits. Refresh related uncached server sections on
change. Poll every two seconds with one active request per view. Recheck on
local date rollover, reconnect, focus and page restoration. On access loss
clear private content and abort review. If refresh fails, mark the last
confirmed value stale, disable submission until reverified and offer retry.
Hide suspended content until authorized again. Preserve drafts only within the
same verified scope and do not silently replace their version on refresh.

## POST /account/write

Every command takes `pageUserId`, `household` and `action`. Mutations also
take a stable `requestId`. New entries use a stable `id`. All share the
[transaction rules](../data-model.md#authorization-and-writes).

| Action | Required inputs | Result |
| --- | --- | --- |
| `previewOpening` | date, cents | 200 with current and proposed total, version, revision and today. No save. |
| `setOpening` | reviewed date and cents, expectedVersion, revision, today | Owner confirmation of the reviewed change |
| `setExpectation` | month, cents, expectedVersion | Owner saves a month's expected take-home salary, including zero |
| `createIncome` | id, date, kind (salary or extra), cents, optional description | Receipt recorded as self |
| `updateIncome` | same fields plus expectedVersion | Correct an existing payment |
| `deleteIncome` | id, expectedVersion | Remove after confirmation |

Map preview to an authorized read and mutations to restricted database
functions. An owner’s preview returns `currentCents`, `proposedCents`, `version`,
`revision` and `today`. Send that version as `expectedVersion` on confirmation.
Successful mutations return 200 with `requestId`, `key` and `version`. The key
is the household UUID for an opening, `YYYY-MM` for an expectation and the
payment UUID for income. Deletion
returns a null version. Check replay before testing stale versions. Retry only
an unchanged command using its original ID. A changed opening preview needs
fresh confirmation. Existing `/expenses/write` retains its 204 success response.

## Error outcomes for all account routes

| Status | UI response |
| --- | --- |
| 400 / 413 / 415 | Identify invalid fields, excessive size or unsupported format. Save nothing. |
| 401 | Clear private data and request sign-in. |
| 403 | Deny wrong origin, scope or permission. Conceal missing versus inaccessible household. |
| 409 | Conflict, changed match, stale preview or version. Reload and review before a new decision. |
| 503 or lost response | Show unavailable or outcome unknown. Recheck access and replay the identical pending command before allowing a replacement. |

Return only safe error codes and field or row references. Keep credentials,
values, raw database errors and payloads out of logs, analytics and caches.
