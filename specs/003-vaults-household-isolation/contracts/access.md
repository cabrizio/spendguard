# Household access and security interface contract

[Plan](../plan.md) · [Data model](../data-model.md) · [Vaults](vaults.md) · [Architecture: invitations](../../../docs/architecture.md#household-invitations)

These routes extend the existing `/invitations` page and `POST /invitations/action`.
The wire rules match the [vault contract](vaults.md): same-origin JSON,
verified session, `private, no-store`, safe error codes and no tokens, codes
or amounts in logs.

## Screen behavior

- Rename the page heading to "Household access". Keep the path. For the owner,
  show members, pending invitations, a pending ownership offer and an "Access
  activity" list (who, what, when), 50 entries at a time with "Show older".
  Every entry from the last 12 months is reachable. Show a
  "Leave household" action to members.
- Removing a member, revoking an invitation and offering ownership open a
  dialog. If no step-up grant is active, the dialog requests a code, shows
  where it was sent, accepts six digits and explains expiry, the attempts left
  and when another code can be requested. A wrong code keeps the dialog open.
  On success the original action runs once.
- An ownership offer appears to its recipient on `/households` with "Accept"
  and "Decline". Acceptance shows what changes before confirming.
- Account menu adds "Sign out of other devices" with a confirmation.

## POST /invitations/action (new and changed actions)

| Action | Inputs | Result |
| --- | --- | --- |
| `requestCode` | — | 204. Emails a code to the verified address. 429 with `retryAt` after 5 requests in an hour. |
| `verifyCode` | `code` (6 digits) | 204 and a 10-minute grant for this session. 409 `wrong_code` with `attemptsLeft`. 410 `expired` after 10 minutes or 5 failures. |
| `remove`, `revoke` (changed) | existing fields | 428 `step_up_required` without an active grant. Otherwise as today. |
| `offerOwnership` | `household, member` | Owner with an active grant. 204. One pending offer per household. |
| `cancelOwnership` | `household` | Owner. 204. |
| `acceptOwnership`, `declineOwnership` | `household` | Offered member. 204. Acceptance makes them owner and the previous owner a member. |
| `leave` | `household` | Member. 204. 409 `owner_must_transfer` for the owner. |
| `activity` | `household`, optional `before` cursor | Owner. 200 with up to 50 `events[]` of `kind, actor, subject, at`, newest first, and `next` while older events remain |
| `accept` (changed) | existing fields | Uses `redeem_invitation_v2`. 429 with `retryAt` after 5 failures in 15 minutes. All failure reasons return the same 409 body. |

The client never sends a grant, a role or an actor. The database checks the
grant with `private.require_step_up()` on the session in the caller's JWT.

## POST /auth/session (new action)

`signOutOthers` calls `auth.signOut({ scope: 'others' })` with the caller's
session. It then records `sessions_signed_out` in each household the caller
belongs to and deletes the caller's other step-up grants. The current session
continues. Other sessions fail the database `session_active` check on their
next request.

## Emails

Each message is plain text from a fixed template, sent from the configured
sender. It contains the household name, the event, the actor's and subject's
display email and the time in the household time zone. It never contains
amounts, payees, invitation links or codes, except the step-up email, which
contains only the code and its expiry.

| Template | Recipient | Trigger |
| --- | --- | --- |
| `step_up_code` | The requesting owner | `requestCode`. Sent synchronously by the app. |
| `member_joined`, `member_left`, `member_removed` | Owner | Same transaction as the change, via the outbox |
| `ownership_transferred` | Previous and new owner | Same transaction as the change, via the outbox |
| `invitation_misuse` | Owner | Third failure in an hour for that household. At most one per hour. |
| `operator_denials` | `SECURITY_ALERT_TO` | 20 denials by one person in 10 minutes. At most one per person per hour. Contains the user ID, request kinds and counts only. |

## Configuration

Add server-only `MAIL_FROM` (falls back to `INVITATION_FROM`) and
`SECURITY_ALERT_TO` to `.env.example`. Store the provider key, sender and
operator address for outbox delivery in Supabase Vault, the database secret
store. Never use the `NEXT_PUBLIC_` prefix for any of them.
