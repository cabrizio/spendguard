# Validate goal vaults and household isolation

[Plan](plan.md) · [Data model](data-model.md) · [Vaults](contracts/vaults.md) · [Access](contracts/access.md)

## Check the plan now

```sh
SPECIFY_FEATURE_DIRECTORY=specs/003-vaults-household-isolation \
  .specify/scripts/bash/check-prerequisites.sh --require-spec --json
```

Expect the 003 directory with research, data model, both contracts and this
guide. After `$speckit-tasks`, rerun with `--require-tasks --include-tasks`.

## Fast checks after implementation

`npm run check` runs lint, types, PGlite tests and the build. Focus with:

| Command | Expect |
| --- | --- |
| `node --test tests/vault-ledger.test.mjs` | Every [progress row](data-model.md#vault-progress) and the US1 and US3 figures to the cent. Holdings never negative under concurrent moves. Replays record one move. |
| `node --test tests/vault-access.test.mjs` | The [permission table](data-model.md#authorization-and-writes) for owner, creator, other member, stranger, former member and unverified account |
| `node --test tests/cash-ledger.test.mjs tests/cash-*.test.mjs` | All 002 scenarios unchanged for households without vaults. New cases: a vault purchase leaves the account total and forecast mean unchanged but counts in category totals. |
| `node --test tests/isolation/*.test.mjs` | Completeness passes: every route, server action, function and grant appears in the manifest. Denial passes for all four personas. Deleting one manifest entry makes completeness fail. |
| `node --test tests/access-security.test.mjs` | Step-up expiry, five-attempt lockout and request limit. Session check. Invitation throttle. Ownership transfer and leave. Outbox rows written in the same transaction and rolled back with it. |

Compare `cash_snapshot`, `monthly_category_totals` and forecast outputs for a
populated 002 fixture before and after the 003 migrations. They must be
identical.

## Local setup

Follow the [002 local setup](../002-household-cash-flow/quickstart.md#local-setup-after-implementation)
with synthetic users and Mailpit on port 54324. Confirm `pg_cron` and `pg_net`
are enabled locally (`npm run db:check` reports them) and set
`SECURITY_ALERT_TO=ops@example.test`. Create Maple (Sam owner, Alex member)
and Birch (Riley owner). Add Alex to Birch for the dual-member checks. Use a
fresh fixture per scenario. Start Maple at an account total of $2,584.95 on
April 20 by fixing the local date as in 002.

## A. Vaults (US1, US3)

1. Create Summer holiday ($1,200, July 31) and move $300 in. Expect an account
   total of $2,284.95, $300.00 saved in vaults, $2,584.95 combined, 25%, and a
   $300.00 suggestion. The statement row is "Transfer to Summer holiday".
   April income and spending are unchanged.
2. As Alex create New sofa ($800, no date) and move $150 in. Expect 18% and no
   suggestion. Create New car with a $5,000 starting amount. Expect 41% and no
   statement entry.
3. Move $100 out as Sam. As Alex try to move out of Summer holiday and see the
   explanation. Try to move $2,500 in and see `exceeds_account`. Replay a
   move after dropping the response and verify one move.
4. Fill Summer holiday to $1,200 and see "Goal reached". Pay $1,150 flights
   from it. The account is unchanged, the vault holds $50 and July Travel rises
   by $1,150. A $60 purchase from it is rejected. Delete the flights and verify
   the vault returns to $1,200.
5. Close a vault with $50 once with each disposition, in separate fixtures:
   "Return" adds $50 to the account and "Keep outside" leaves it unchanged.
   Reopen as owner.
6. In two profiles, move money in at the same time so the total would exceed
   the account. One succeeds and the other gets 409. Time the second
   profile's refresh after each confirmed change. It must be at most five
   seconds.

## B. Isolation (US2)

1. Run `npm run test:isolation` (added to `npm run test:live`). It drives every
   manifest entry through the app routes and the direct Data API with real
   Maple IDs as Riley, as removed Alex, as an unverified user and as dual-member
   Alex mixing Maple and Birch. Expect responses identical to a random ID and no
   change in Maple's revision or row counts.
2. With Alex on Maple in two profiles, remove Alex. Both lose access and
   private content within five seconds, an open vault form is discarded and a
   late submission fails with no figures.
3. As Alex switch from Maple to Birch with a vault form open. No Maple data
   remains, and the "Paid from" select lists only Birch vaults.
4. Open an invitation as the wrong address, after expiry and after use. Each
   shows the same message without the household name.

## C. Access controls and alerts (US4)

1. As Sam remove a member without a recent code. Expect a code email in Mailpit,
   then success after entering it. Repeat within ten minutes without a code.
   Try five wrong codes and expect the code to expire.
2. Offer ownership to Alex, accept as Alex and verify the roles have swapped. As
   Alex, try to leave as owner and see `owner_must_transfer`.
3. Sign out of other devices from one profile. The other profile is denied
   within one minute, including a direct Data API call with its saved token.
4. Check Mailpit within five minutes for join, leave, remove and transfer
   emails, plus one misuse email after three failed invitation uses. None
   contains amounts or links. Stop the app server immediately after a removal.
   The email still arrives, which proves the database outbox path.
5. Script 20 denied requests in ten minutes as Riley. Expect one operator email
   to `ops@example.test` and responses unchanged from a nonexistent ID.
6. Make five failed invitation attempts and expect a 15-minute block with a
   retry time.

## D. Accessibility and acceptance

Extend `npm run test:accessibility` to `/vaults`, the vault detail, the close
dialog, the step-up dialog and the access activity list. Check keyboard-only
use and 320 CSS pixel layout, with no axe-core WCAG 2.2 AA violations. Time
first vault creation plus first move with five synthetic participants for
SC-001 (under one minute) and an owner finding the last join for SC-007
(under 30 seconds). Record observations separately, as 001 does.
