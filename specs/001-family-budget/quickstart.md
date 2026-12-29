# Verification walkthrough

From the repository root use Node 24, run `npm ci`, then `npm run check`.
This requires no hosted project. The policy tests create a new PGlite database
with test roles, apply the migrations in order and discard it after the run.

1. Run `npm run dev -- --hostname 127.0.0.1 --port 3000` and open the root route.
2. Confirm June starts with $1,183.50 available. Choose **Add expense**, enter
   a sample payee, and verify 0.001 is rejected. Change it to 1.11 and submit.
3. Expect $1,182.39 left and $484.51 in Groceries. Expand **View all** to see
   rent. Refresh to restore the initial state. Repeat by keyboard and at 320px.
4. For local Supabase follow the [README](../../README.md). Run `npm run db:check`
   to verify Auth and the database. The sample UI stays isolated.

For T005, stop the demo server and use `npm run dev:local` with Supabase
running. In a second terminal run `npm run test:auth`. Expect private navigation
to require email verification, login to survive reload, and sign-out to revoke
access in that browser. See [spec.md](spec.md) for all acceptance scenarios.

For T006, apply pending local migrations, then run `npm run test:households`
against the same local server. Confirm two households can be created, a
switched household persists across reload and an unrelated account cannot
access either URL. The database tests also cover membership and revocation.

For T007 run `npm run test:budget` against the local stack. Check that the
owner can save zero, that invalid amounts leave the confirmed total intact,
and that changing April transport from $100 to $120 moves the April total
from $700 to $720 without changing March. The second account starts without
access and gains read-only access through a local test membership.

For T008 apply pending migrations and run `npm run test:ledger` against
local Supabase. Two identical creates should return the same purchase.
Exactly one competing edit should succeed. A stale deletion must fail,
and deleting the current version should restore zero spending. Run
`npm test` for leap days, household time zones, moves between months,
access revocation and totals over 1,001 purchases.

For T009 run `npm run test:expenses` against local Supabase and the local
Next.js server. Check that a lost response and retry leave one $25.05
purchase in April. Move it to May and change it to $26. Reload both months
to verify $700 and −$26 remaining respectively. Check the stale edit in
another tab, cancel deletion, then confirm deletion and verify $0 in May.
The test also checks direct write requests, owner and member controls,
keyboard entry at 320px and a balance spanning two pages.

For T010 apply pending local migrations, then run `npm run test:invitations`
with the same local server. Confirm exactly one concurrent redemption works,
and revocation and acceptance cannot both succeed. Test the emailed link
through sign-in, reject a revoked link, accept the replacement and record a
purchase. Confirm removal blocks the member on reload and preserves the
purchase for the owner. Run `npm test` for the 48-hour boundary, email
matching, replacement and database permission checks.

For T011 run `npm run test:spending` with the local server. Confirm $610
in groceries appears as $10 over a $600 limit on both filtered pages.
Adding $100 for transport takes the household $10 over its $700 budget.
Check the one-cent overrun against a saved zero, spending without a limit,
filtering as a member, clearing an empty category and switching months.

For T012 use `npm run test:live` against the same local setup. Review the
[release record](release.md) and [moderator guide](usability.md). Rehearse
with `npm run trial -- --check`. Keep automated observations separate from
the five first-time participants. Run `npm run check:release` for the
combined verification including the human scorecard.
