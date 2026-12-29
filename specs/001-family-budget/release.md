# T012 release verification

**Decision — Pending.** The automated checks passed. No first-time participant
observations are available. The [trial](usability.md) must pass before release.

## Local verification · 2026-12-29 UTC

The checks ran on the T012 changes over `86b85d1` with Node 24.22.3,
Chromium 156, Python Playwright 1.62, axe-core 4.14.1 and the running local
Supabase services. The live suites used synthetic accounts and Mailpit.
No hosted project or real email delivery was involved.

| Check | Outcome |
| --- | --- |
| `npm run spec:check` | Passed. The MVP specification, plan and task list are present. |
| `npm run check` | Passed lint, type checking, 24 Node tests and the production build. |
| `npm run test:authorization` | Passed. Independent signed-in sessions could not read or modify each other’s households, limits or expenses. An invited member could add purchases and could not change limits or another user’s purchase. Removal blocked subsequent reads and writes in the same session and preserved prior spending. |
| `npm run test:live` | Passed local service checks and all nine API and browser suites, including authorization, authentication, households, budgets, ledger concurrency, expense retries, invitation races, spending and accessibility. |
| `npm run test:accessibility` | Passed keyboard navigation, focus and reflow checks. All 30 automated scans finished with zero violations and zero incomplete results for the selected WCAG rules. |
| `npm run trial -- --check` | Passed synthetic setup and verification of a saved purchase after reload. |
| `npm run trial:score` | Pending. Zero of five attempts observed. The command returned a nonzero status as designed. |

## Accessibility findings and verification

- Shared page titles made sign-in and private routes hard to distinguish.
  Each now has a descriptive title. The walkthrough checks route changes.
- Saving a limit lost keyboard focus. Saving and canceling now restore the
  category button. Expense validation focuses and describes the invalid field.
- Switching to deletion confirmation lost the active control. Focus now lands
  on Cancel. Escape restores the original editor trigger.
- The demo artwork overlapped the balance text region, preventing automated
  contrast evaluation. The illustration now occupies a separate region.
  Form borders and keyboard focus outlines have stronger contrast.

The keyboard walkthrough used Tab, Enter, Escape and text input at 320 CSS
pixels. It covered the demo, email sign-in, household creation, limit editing,
expense validation, saving, filtering, correction, deletion, invitations and
logout. It checked the document and open dialogs for horizontal overflow.
The 15 screen states were scanned at both 320 and 1280 CSS pixels with axe
rules tagged for WCAG A and AA through 2.2. These checks cover Chromium.
Human screen-reader evaluation and cross-browser verification remain outside
the automated evidence. No full WCAG conformance claim is made.

## Human evidence

The [anonymous scorecard](trial-results.json) contains five empty slots.
The moderator must observe five first-time users. At least four must save
the right purchase and find the correct balance without guidance in less
than 60 seconds. Automated timings and synthetic rehearsals are excluded.
Keep T012 open until the results and any required fixes are recorded.
