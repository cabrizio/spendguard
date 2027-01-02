# Implementation plan — Goal vaults and household isolation

**Spec Kit branch** `003-vaults-household-isolation` · **Date** 2026-12-30 · [Specification](spec.md)

## Summary

Add goal vaults as a second, derived ledger beside the 002 account. Moving
money in is a transfer out of the account. Purchases can be paid from a vault
without touching the account total. Harden household isolation with composite
foreign keys, a database-enforced live-session check and an entry-point
manifest that drives denial tests for every read and write. Add owner step-up
codes, ownership transfer, leaving, access activity, durable security emails
through a database outbox, operator denial alerts and invitation throttling.

The [clarifications](spec.md#clarifications) govern money movement, vault
permissions, multi-household membership, starting amounts, step-up, alerts and
throttling. Out of scope: bank transfers, interest, recurring contributions,
MFA or passkeys, and deleting households.

## Technical Context

| Area | Decision |
| --- | --- |
| Language and platform | Node 24, strict TypeScript 5.9, Next.js 16 App Router, React 19, responsive desktop and mobile web |
| Dependencies | Existing Tailwind 4, shadcn/ui, Supabase Auth and PostgREST, Zod 4.6.7. Supabase `pg_cron`, `pg_net` and Vault extensions for outbox delivery ([research §7](research.md#7-durable-security-emails-through-a-database-outbox)). No new npm packages. |
| Storage | Supabase PostgreSQL 17 with RLS and additive migrations. Private schema for security records. |
| Testing | Node test runner with PGlite (auth double gains `auth.sessions` and JWT claims), local Supabase with independent sessions, Python Playwright, axe-core, Mailpit |
| Performance | Vault and account figures refresh within five seconds via the 002 two-second poll. Removal and session revocation take effect on the next request. Security emails arrive within five minutes. The session check adds one primary-key lookup per request. |
| Scale | 20 open vaults per household, 25-row history pages, 50-entry activity pages, 10 invitations per day |
| Constraints | Principle I privacy (no amounts, tokens, codes or links in logs, activity or alerts), exact cents, no private shared cache, no elevated credentials in request handlers, WCAG 2.2 AA at 320 CSS pixels |

No open technical questions remain. [Research](research.md) resolves each
design choice. Hosted `pg_cron`/`pg_net` availability and local Mailpit
reachability are verified in the first slice, with a documented fallback.

## Constitution Check

[Constitution v1.0.0](../../.specify/memory/constitution.md).

| Principle | Before research | After design |
| --- | --- | --- |
| I. Household privacy | Pass. Reuse verified sessions, household RLS and denial tests. | Pass. Composite FKs block cross-household links. A live-session check covers revoked tokens. A manifest-driven isolation suite covers every entry point. Activity, outbox and denial logs hold no financial data. Elevated mail credentials stay in the database. |
| II. Reproducible balances | Pass. Integer cents, derived totals. | Pass. Holdings and the account are derived from rows under one save order. Worked progress examples. Holdings ≥ 0 and the account cap are checked under the household lock. 002 totals are unchanged without vaults. |
| III. Shared control | Pass. Owner and creator boundaries, confirmations. | Pass. The permission table is enforced in SQL. Close requires an explicit disposition. Step-up covers access changes. Ownership is transferred, never lost. Retries replay. |
| IV. Accessible by default | Pass. | Pass. Text equivalents for bars and goal states. Dialogs return focus. Axe and keyboard checks are extended. |
| V. Specify and verify | Pass. Four prioritized, clarified stories. | Pass. The traceability table below covers FR-001–FR-019 and SC-001–SC-009. Permission and balance changes have regression tests. |

**Recorded amendment.** FR-006 changes 002 FR-004 (account total) and FR-011
(forecast mean) for purchases paid from a vault. Update the 002 contract and
add the new cases to the 002 tests in the same slice. No constitution exception.

## Project Structure

### Documentation (this feature)

- Phase 0 — [Research and alternatives](research.md)
- Phase 1 — [Data model](data-model.md), [vault interface](contracts/vaults.md),
  [access interface](contracts/access.md) and [validation guide](quickstart.md)
- Phase 2 — [Implementation tasks](tasks.md)

### Source Code (repository root)

```text
src/
  proxy.ts                         protect /vaults
  app/
    vaults/
      page.tsx                     list, detail, close and move dialogs
      snapshot/route.ts            conditional polling read
      write/route.ts               vault commands
    account/snapshot/route.ts      saved and combined totals, transfer rows
    expenses/                      "Paid from" select and purchase commands
    invitations/                   Household access: activity, step-up, transfer, leave
      action/route.ts              new actions, step-up enforcement
    auth/session/route.ts          signOutOthers
    households/                    savings summary, ownership offer banner
  lib/
    cash-flow/vaults.ts            bigint progress and suggestion math
    security/guard.ts              guardHousehold(), denial recording, request kinds
    mail.ts                        shared mailer (from invitations/action/delivery.ts)
    supabase/                      adapters and regenerated database.types.ts
supabase/migrations/               split refined in tasks.md
  20261230000100_session_guard.sql      session_active, restrictive policy, denial log
  20261230000200_goal_vaults.sql        tables, composite keys, writer role, triggers
  20261230000300_vault_writes.sql       vault commands
  20261230000400_vault_reads.sql        amended cash_snapshot, vault snapshot
  20261230000500_security_outbox.sql    outbox, pg_cron and pg_net delivery, operator alerts
  20261230000600_invitation_throttle.sql  failure log, redeem_invitation_v2, daily limit
  20261230000700_vault_purchases.sql    paid-from-vault, close and reopen, forecast exclusion
  20261230000800_access_controls.sql    activity, step-up, transfer, leave, owner alerts
tests/
  vault-*.test.mjs, access-security.test.mjs
  isolation/                       entry-point manifest, completeness and denial suites
  auth/                            vaults.py, access.py, isolation.mjs (live)
```

**Structure decision.** Same single Next.js app and Supabase project as
[the architecture](../../docs/architecture.md). Update that document's
invitation and verification sections when US4 ships.

## Delivery sequence and traceability

| Slice | Requirements | Design and exit evidence |
| --- | --- | --- |
| 0 · Isolation foundation | FR-009, FR-010, FR-011, FR-014 | Ship first, before any vault table. Session guard, `guardHousehold()` on all existing routes, entry-point manifest, and completeness and denial suites over the 001/002 surface. Verify `pg_cron`/`pg_net`. Fix any gap found before continuing. Exit: [B1](quickstart.md#b-isolation-us2) green for SC-003. |
| US1 · P1 · Vault ledger | FR-001, FR-002, FR-003, FR-004, FR-005, FR-008 | Tables with composite FKs, writer role, commands, amended `cash_snapshot`, and manifest entries for each new function. Tests first from the US1 figures. Exit: [A1–A3, A6](quickstart.md#a-vaults-us1-us3) for SC-001, SC-002 and SC-006. |
| US1 · P1 · Vault screens | FR-004, FR-019 | `/vaults`, savings region on shared screens, polling. Exit: A1–A3 in the browser and the five-second refresh. |
| US2 · P1 · Lifecycle isolation | FR-011, FR-012, FR-013 | Removal and switch behavior on vault screens. Throttling via `redeem_invitation_v2`. Exit: [B2–B4](quickstart.md#b-isolation-us2), [C6](quickstart.md#c-access-controls-and-alerts-us4), SC-005. |
| US3 · P2 · Pay and close | FR-006, FR-007 | Expense commands with a vault, triggers on legacy paths, forecast amendment, close dispositions. Update the 002 contract and tests. Exit: A4–A5 and the unchanged 002 suite. |
| US4 · P2 · Access controls | FR-015, FR-016, FR-017, FR-018 | Activity, step-up, transfer, leave, sign-out of other devices, outbox delivery and operator alerts. Exit: [C1–C5](quickstart.md#c-access-controls-and-alerts-us4) for SC-004, SC-007 and SC-008. |
| All journeys | FR-019 | [D](quickstart.md#d-accessibility-and-acceptance) for SC-009. Moderated timing for SC-001 and SC-007. |

Add new live suites to `npm run test:live`. Each migration adds its functions
to the manifest in the same change, or completeness fails.

## Rollout and recovery

1. On a populated disposable database, capture 002 snapshots, category totals,
   forecasts and grants. Apply the migrations, regenerate types and compare. They
   must be identical for households without vaults. Repeat on a fresh database.
   Run the previous app build against the new schema. Legacy expense paths must
   work, and the session guard must not break live sessions.
2. Run `npm run check`, `npm run test:live` and this [guide](quickstart.md).
   Inspect logs, activity rows, outbox params and denial rows for amounts,
   payees, tokens, codes and links. Record gaps before release.
3. Back up and verify restoration. Deploy slice 0 alone and watch denial and
   session metrics for a day. Then deploy the vault migrations, enable the
   screens in delivery order, and finally enable the outbox cron. Store mail
   secrets in Supabase Vault before enabling it.
4. On an access leak, revoke the affected function grants and disable the
   route via `guardHousehold()`. On a balance error, suspend vault writes by
   revoking writer grants. Vault rows are additive, so the previous app still
   works. On mail failure, pause the cron job. Rows wait in the outbox, which
   drains on resume. Repair forward and repeat the affected checks before
   reopening.

## Complexity Tracking

No constitution violations. Two deliberate additions are noted for review.

| Addition | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| Database outbox with `pg_cron`/`pg_net` | Security emails must arrive even if the request or app process fails (SC-008) | `after()` is best-effort per the Next 16 docs. A Next cron route needs an elevated credential in the app. |
| Entry-point manifest with catalog completeness | FR-014 requires untested entry points to fail release | Per-feature hand-written tests drift and miss new routes |
