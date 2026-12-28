# SpendGuard Constitution

## Core principles

### I. Household privacy
Every financial row belongs to one household. Require verified identity and database
row-level security for every read and write. Test denial for strangers and former
members, even with valid object IDs. Never ship privileged keys to clients, cache
private responses across users, or log amounts, payees, tokens or invitation links.

### II. Reproducible balances
Use integer minor units, one declared currency per household and calendar dates for
expenses. Reject excess precision. Derive totals from the ledger. Document month
boundaries, rounding and overspending behavior with worked examples and tests.
A failed save must leave the last confirmed balance intact.

### III. Shared control
Make the active household, period and effect of each change clear. Only owners
manage access. Require confirmation for destructive actions and make retry behavior
explicit. Never substitute sample records for a failed production query.

### IV. Accessible by default
Core tasks must work by keyboard and at 320 CSS pixels. Target WCAG 2.2 AA.
Give controls accessible names, support visible focus and convey status in text
alongside charts and color. Label all sample sessions and their persistence limits.

### V. Specify and verify
Before changing behavior, record a prioritized user story, measurable acceptance
examples and exclusions in specs/. Map them to a plan and tasks. Changes to
permissions or balances require regression tests. Run lint, strict type checks,
tests and a production build. Document skipped checks and risks in review.

## Delivery and governance

Use versioned migrations for schema changes. Include a recovery approach, seed
only synthetic data and exercise migrations in a disposable database before release.
Review each plan against these principles and record exceptions with rationale,
owner and expiry. This constitution governs conflicting implementation guidance.
Amend by reviewed change with impact on active specs, templates and tests recorded.
Increment major for incompatible changes, minor for new rules and patch for wording.

**Version** 1.0.0 · **Ratified** 2026-12-28 · **Last amended** 2026-12-28
