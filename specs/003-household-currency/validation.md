# Household currency validation

[Tasks](tasks.md) · [Quickstart](quickstart.md) · 2027-01-02

Results of the 003 verification tasks. Synthetic data only.

## Automated checks

Run on Node 24.5, against a local Supabase stack reset to this branch
(migrations through `20270102000100_household_currency.sql`) with
`npm run dev:local`.

| Check | Result |
| --- | --- |
| `npm run check` (lint, strict types, 204 unit tests after merging main, production build) | Pass |
| `tests/currency.test.mjs`: fresh and populated PGlite, USD default, `22P02` for GBP, `42501` for owner and member updates, `23514` for the service role and security-definer code, RLS reads | Pass (4 tests) |
| `tests/money.test.mjs`: USD byte parity with the previous `money()` over the range and beyond `Number.MAX_SAFE_INTEGER`, EUR format and input rules, 20,000-case USD input parity fuzz against `parseLimit` and `parseExpense` | Pass (10 tests) |
| `npm run test:pdf`: every pre-EUR fixture byte-identical (frozen SHA-256), USD rows unchanged, EUR amounts, dates, currency detection and foreign rows | Pass (40 tests) |
| `database.types.ts` regenerated with `supabase gen types --local --schema public` | Identical to the committed file |
| `npm run test:households` (EUR creation, list badge, forged currency, changed-currency retry) | Pass |
| `npm run test:currency` (US1-2 worked example, US1-3 input and prefill, US1-4 forecast, US1-5 switching, invitation email, EUR goal vaults) | Pass (6 tests) |
| `npm run test:imports` (import contract 409 `currency`, USD PDF review, EUR PDF review US2-1 to US2-8, SC-003, SC-004) | Pass (12 + 17 + 7 tests) |
| `npm run test:accessibility` (currency radio group by keyboard, axe WCAG 2.2 AA on five EUR pages at 1280 and 320 px, no euro amount wraps before its sign; after merging main, the vault journey runs in the EUR household) | Pass (76 scans) |
| `npm run test:live` (full sequence) | See [final run](#final-run) |

## Skipped or pending checks

- **T039 screen readers.** Not run. VoiceOver (Safari) and NVDA (Firefox)
  readings of `1.234,56 €` still need a person. If either misreads the
  amount, apply the [research 8 fallback](research.md#8-accessibility-of-european-amounts).
- **T040 previous build.** Only partly covered. The populated PGlite upgrade
  shows identical household, category, cash and statement figures, and the
  live fixtures create USD households without sending `currency`, as an older
  build does. The previous app build itself has not been run against the
  migrated database.
- **T041 five testers (SC-005).** Not run. It needs five first-time testers.

## Implementation notes

- **Migration version.** `20270102000100` instead of the planned
  `20261231000100`, which collides with `20261231000100_health_check` on
  the spec-004 branch.
- **USD input.** USD keeps the exact 001/002 input rules and messages, so
  `1,234.56` stays rejected. The data model listed it as accepted; that
  would have changed USD behavior (SC-002).
- **PDF amounts.** Any `d{1,3}[.,]d{3}` amount with no decimals is flagged
  "Check amount format", so `25,055` is ambiguous rather than "Enter a valid
  amount". The contract uses `1.234,567` as the too-precise example.
- **Fixtures.** The generator cannot draw parentheses, so the foreign
  receipt writes `Total paid 25,05 € / USD 27.10`.
- **Browser tests.** EUR journeys live in `tests/auth/currency.py` and
  `tests/auth/currency_pdf.py` rather than in each existing file. They reuse
  the 002 fixtures (`AccountFixture.currency`, `PdfReview`) and run in
  `npm run test:live`.
- **Merged main.** The branch now includes spec 002 US3, so the forecast
  parts of T015 and T022 were implemented instead of skipped.
- **Merged main again (goal vaults, PR #2).** Main gained goal vaults, the
  shared route guard and the shared mailer, all written for USD only. The
  merge keeps their behavior and adds the currency:
  - `confirmImport` now returns `PT409` with the body `{code: "currency"}`,
    which `guardHousehold()` already sends as 409
    `{"error":"conflict","code":"currency"}`. `src/app/account/request.ts`
    is main's re-export of the guard.
  - The invitation text moved to the `invitation` template in
    `src/lib/mail.ts`, which now takes the currency.
  - `/vaults` selects and validates the currency and provides
    `HouseholdCurrency`. Every vault amount, label, placeholder, prefill and
    409 explanation uses `useMoney()`. USD keeps the vault messages from
    main word for word; EUR uses the currency hints. The expense editor's
    "Paid from" list and the account total's saved figures do the same.
  - `tests/vault-upgrade.test.mjs` allows the inherited
    `households.currency` grant and checks existing households read as USD.
  - `tests/auth/currency.py` adds `EurVaults`, which reuses the vault
    fixture (`Vaults.currency`).

## Open risks

- Resolved: `test:accessibility` once failed in a full `test:live` run
  because it tabbed past the PDF row's Include control while the match check
  was still running. The journey now waits for the control to be enabled.
- Resolved: while re-running that suite, the final "Sign out" step failed
  1 time in 9 ("Keyboard focus indicator missing"). The test tabbed while
  "Not now" was replacing the document. It now waits for /households to load.
- The shared local database was reset to this branch. Other worktrees need
  `npx supabase db reset` (or `migration up`) before their own live runs.

## Final run

2027-01-02, after merging main (goal vaults, PR #2) into the branch and
resetting the local database to the merged migrations: `npm run check` passed
(204 unit tests), regenerated `database.types.ts` was identical, and
`npm run test:live` passed end to end (exit 0), including `test:isolation`,
`test:vaults-contract` (4), `test:vaults` (7), `test:access` (3),
`test:currency` (6), `test:accessibility` (76 scans),
`test:import-contract` (12), `test:pdf-review` (17) and
`test:currency-pdf` (7). No checks were skipped inside the automated run.

An earlier run in the same session failed once in `test:accessibility`: the
vault journey from main typed into "Target (USD)" while the browser was in
the EUR household. The journey now fills "Target (EUR)".
