# Family budget delivery tasks

## Foundation

- [x] T001 Initialize Spec Kit and ratify the constitution in .specify/memory.
- [x] T002 Scaffold Next.js, Tailwind and shadcn/ui under src/app and src/components.
- [x] T003 Add the sample dashboard, amount parser and tests in tests/budget.test.mjs.
- [x] T004 Add Supabase configuration, client factories, migration and access tests in tests/access.test.mjs.

## Private household and planning

- [x] T005 [US1] Test sign-in, logout and denied access in tests/auth before adding src/proxy.ts and src/app/auth.
- [x] T006 [US1] Validate zones, generate database types and build creation and switching in src/app/households. Test two users and two households.
- [x] T007 [US2] Add monthly owner limit forms in src/app/budget. Verify zero, excess precision, role denial and month isolation.

## Ledger and sharing

- [x] T008 [US3] Add date validation, version checks and monthly totals in supabase/migrations. Test leap years, duplicate IDs and stale writes.
- [x] T009 [US3] Implement private purchase entry, edits, confirmed deletion and retry in src/app/expenses. Verify monthly balances after reload.
- [x] T010 [US4] Test redemption races, revocation and expiry before adding invitation operations in supabase/migrations and src/app/invitations.
- [x] T011 [US5] Add category filters and overrun text to src/app/budget. Test zero limits and paginated totals.

## Release

- [ ] T012 Run live authorization tests, accessibility checks and the five-person usability trial from spec.md. Record outcomes and resolve failures before release.
  - [x] Run live two-household authorization and regression checks.
  - [x] Check keyboard access and reflow, fix findings and record [results](release.md).
  - [x] Prepare and rehearse the [moderated usability trial](usability.md).
  - [ ] Observe five first-time participants, score their attempts and address any failures before release.
