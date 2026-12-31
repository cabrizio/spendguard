# Goal vault interface contract

[Plan](../plan.md) · [Data model](../data-model.md) · [Access](access.md) · [002 account contract](../../002-household-cash-flow/contracts/account.md)

These are proposed interfaces for the existing Next.js app. Every route follows
the 002 [session and wire rules](../../002-household-cash-flow/contracts/account.md#session-and-wire-rules)
and [error outcomes](../../002-household-cash-flow/contracts/account.md#error-outcomes-for-all-account-routes).
That means same-origin JSON POST, `pageUserId` precondition, verified email,
`Cache-Control: private, no-store`, cents as decimal strings, no amounts in
URLs and the same 403 for missing and inaccessible records. All routes go
through `guardHousehold()` ([research §8](../research.md#8-record-denials-at-the-app-boundary)).

## Screen behavior

- Add `/vaults?household=<uuid>` to the proxy's protected pages and the
  household navigation. Show the account total, saved in vaults and both
  together in one named "Savings" region. Beside "Account total" on
  `/households`, `/expenses` and `/account`, add saved in vaults and both
  together once anything is saved (`savedCents` is not zero). Until then the
  002 total shows unchanged.
- List open vaults with name, category, holding, target, percent as text and a
  bar, still to save, target date and suggested monthly amount. Collapse closed
  goals below them. "Goal reached" and "Target date passed" appear as text.
- Vault detail `/vaults?household=<uuid>&vault=<uuid>` shows the history in date
  and save order: starting amount, moves, purchases paid from it and any
  closing move, each with author, direction, amount and holding after it.
  Paginate 25 rows after computing balances, as 002 does.
- Show "Move in" to every member. Show "Move out", "Pay from vault", edit and
  close only where the snapshot's `can` flags allow. If an action is hidden,
  say who can perform it.
- The expense editor gains an optional "Paid from" select. It offers only
  vaults where `can.payFrom` is true, plus "Account". It shows the vault
  holding and explains that the account total will not change.
- The close dialog requires choosing "Return $X to the account" or "Keep $X
  outside SpendGuard". Neither is preselected. Cancelling changes nothing.
- Deleting a move or a vault opens a confirmation that states the effect on the
  vault and the account. "Cancel" is the default focus and changes nothing.
  Only "Delete" sends the command.
- While a vault is closed, purchases paid from it show amount, "Paid from" and
  delete as unavailable, with the reason and a note that the owner can reopen
  the vault.
- Accessibility follows the 002 rules. Name every region and field, return
  focus after dialogs, announce confirmed changes once, stack rows at 320 CSS
  pixels, and give every bar a text equivalent.

## POST /vaults/snapshot

Send `pageUserId`, `household`, optional `vault` and `page`, and for a
conditional read `known` with the previous scope, `revision` and `today`.
Return 204 when the view is authorized and unchanged, otherwise 200.

| Field | Contents |
| --- | --- |
| `household, today, revision` | As in `/account/snapshot`. Same revision counter. |
| `accountCents, savedCents, combinedCents` | Signed account total today, Σ open holdings, their sum |
| `openCount, openLimit` | Open vaults and the limit of 20 |
| `vaults[]` | `id, version, name, category, status, targetCents, targetOn, startingCents, holdingCents, percent, stillToSaveCents, suggestedMonthlyCents, reached, targetPassed, createdBy` (alias), `can{moveIn, moveOut, payFrom, edit, close, reopen, delete}` |
| `detail` | Only with `vault`. `page, hasMore, rows[]` with `kind` (`starting`, `move`, `purchase`, `closing`), `id, version, disposition` (closing rows only, `returned` or `released`, from the move's own kind), `date, author, direction, amountCents, holdingAfterCents, note or payee, canEdit` |

An unknown, closed-and-hidden or other-household `vault` returns the same 403
as an inaccessible household.

## POST /vaults/write

Every command takes `pageUserId`, `household`, `action` and `requestId`. Creates
take a client `id`. Updates and deletions take `expectedVersion`.

| Action | Inputs | Rules |
| --- | --- | --- |
| `createVault` | `id, name, category, targetCents`, optional `targetOn`, `startingCents` | Any member. 409 `name_taken` or `limit_reached`. |
| `updateVault` | `vault, expectedVersion`, any of `name, category, targetCents, targetOn, startingCents` | Owner or creator. A starting amount may not drop the holding below zero. |
| `moveIn` | `id, vault, date, amountCents`, optional `note` | Any member, open vault. 409 `exceeds_account` with `accountCents`. |
| `moveOut` | `id, vault, date, amountCents`, optional `note` | Owner or creator. 409 `exceeds_holding` with `holdingCents`. |
| `updateMove` | `move, expectedVersion, date, amountCents, note` | Author or owner, within the same limits |
| `deleteMove` | `move, expectedVersion` | Author or owner. Rejected if the holding would fall below zero. |
| `closeVault` | `vault, expectedVersion, disposition` (`returned` or `released`), `holdingCents` as reviewed | Owner or creator. 409 if the holding changed since review. |
| `reopenVault` | `vault, expectedVersion` | Owner. 409 `name_taken` if the name is in use. |
| `deleteVault` | `vault, expectedVersion` | Owner or creator, and only if the vault has no moves or purchases |

Success returns 200 with `requestId`, `key` and `version`, and the client
immediately requests a fresh snapshot. Replays follow 002. A 409 carries only a
safe `reason` code and, where listed, the one figure needed to explain it.

## Expense commands (amends /expenses/write)

Add `createPurchase` and `updatePurchase` actions with the existing fields plus
optional `vault`. They map to new jsonb functions with request replay. The
existing actions and RPC signatures keep working and cannot set a vault.

| Case | Result |
| --- | --- |
| `vault` set, holding enough, caller may pay from it | Saved. The vault falls, the account total does not change. |
| Amount exceeds the holding | 409 `exceeds_holding` with `holdingCents`. The UI offers lowering the amount, paying from the account or a move in. |
| Vault from another household | Same 403 as an inaccessible household |
| Vault closed (linking, unlinking, deleting or changing the amount) | 409 `vault_closed`. Other fields save normally. |
| Changing `vault` to null | The vault rises and the account falls, in one transaction |

## Account snapshot (amends /account/snapshot)

Add `savedCents` and `combinedCents`, only when the selection includes the
literal `"vaults": true` (summary or statement). The 003 server loader always
sends it. Without it the snapshot keeps the exact 002 shape, so builds before
003 stay a safe rollback target, as 002 did with `"forecast": true`. Any other
`vaults` value is a 400, and a validator must carry the same selection.
Statement rows gain `kind: "transfer"`
with `vaultName`, and expense rows paid from a vault are omitted from the
statement (they appear in the vault history and the expense list). The
forecast's history start, source months and current-month actual spending
exclude vault purchases. Budget and category endpoints are unchanged.
