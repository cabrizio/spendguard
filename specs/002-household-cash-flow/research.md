# Household cash flow design decisions

[Plan](plan.md) · [Clarified requirements](spec.md#clarifications) · 2026-12-29

The [constitution](../../.specify/memory/constitution.md) and existing ledger
allow an additive design. The initial review found no exception needed. These
are design decisions to verify during implementation.

## 1. Preserve the expense ledger

**Decision.** Add a separate income table and combine its credits with expense
debits when reading a statement. Use an immutable household save order across
both types, assigned under a shared lock. Compute running balances before paging.

**Rationale.** [Existing policies](../../supabase/migrations/20261228000100_family_budget.sql)
and [ledger functions](../../supabase/migrations/20261228000300_expense_ledger.sql)
assume positive purchases, a category and a payee. Direct authenticated inserts
are covered by [access tests](../../tests/access.test.mjs). A trigger must cover
that path too. Existing creation timestamps can tie. Order legacy ties by UUID
and disclose that their true sequence cannot be recovered.

**Alternatives.** Negative expenses distort category spending. A second copy
of every purchase would require reconciliation after edits and deletions.

## 2. Derive a consistent, dated result

**Decision.** Read balances, statement rows and forecast inputs in a single
authorized SQL snapshot. Derive projections in a pure TypeScript function using
integer cents. Use the household's calendar for periods and today's cutoff.

**Rationale.** The [current loader](../../src/lib/supabase/ledger.ts) pages 25
details and the [Data API](../../supabase/config.jsonc) caps rows. A page sum
misses older entries. An opening balance can supersede prior cash activity
while those expenses still count for the historical average. See the
[two date boundaries](data-model.md#read-models).

**Alternatives.** Persisted balances require cascaded repairs on backdating.
Using budget limits or the partial month would violate the clarified forecast.

## 3. Refresh shared views without disclosing transactions

**Decision.** Poll a session-verified snapshot every two seconds with a
household revision and local date. Return immediately on no change. Fetch
immediately after a confirmed write and when a suspended view resumes.

**Rationale.** [Local startup](../../package.json) excludes Supabase Realtime.
The [server client](../../src/lib/supabase/server.ts) owns HTTP-only cookies.
A two-second cycle leaves three seconds for network and rendering within
SC-001. A balance comparison alone misses backdating and equal-value edits.
Measure the five-second bound with two browsers. Suspended tabs may throttle
timers, so hide stale values until the resume check succeeds.

**Alternatives.** Realtime would require another local service and a new
session delivery path. Refreshing the whole page on every tick interrupts
review. Next's [router refresh](https://nextjs.org/docs/app/api-reference/functions/use-router)
preserves unaffected state but still requires uncached server reads. Use it
only for related server-rendered sections when data changes.

## 4. Extract PDF text on the device

**Decision.** Use Mozilla [PDF.js](https://mozilla.github.io/pdf.js/api/).
The [6.5.438 distribution](https://registry.npmjs.org/pdfjs-dist/6.5.438)
supports Node 24 and is Apache-2.0 licensed. Review and pin the release at
implementation. Lazy-load it on file selection per the
[Next guide](https://nextjs.org/docs/app/guides/lazy-loading). Prepare the
matching versioned worker from the installed package before dev, dev:local
and build. Verify both development and production serve it from the same
origin. No external document processing or remote worker.

**Rationale.** Text positions let reviewers distinguish debit and credit
columns and the final amount paid. PDF text order alone is unreliable.
Use local bytes, text extraction only, a real worker and explicit cleanup.
Never run document actions, follow links or render extracted HTML. Treat
every proposed field as untrusted. See the [review contract](contracts/pdf-review.md).

**Alternatives.** Server uploads increase exposure and retention obligations.
OCR and arbitrary layouts exceed the text-only scope. A single pattern over
flattened text can silently turn a subtotal into a second purchase.

## 5. Separate retries from possible matches

**Decision.** Use a request ID for replay, immutable source tokens for repeat
PDF rows and date, direction and cents for reviewable matches. Serialize import
confirmation with other writes and [membership changes](../../supabase/migrations/20261228000400_household_invitations.sql).
Recheck permissions, matching decisions and versions in the transaction.

**Rationale.** A lost response must be safe to repeat after an edit or deletion.
The same retail purchase can appear in two different PDFs. Identical amounts
can also represent two legitimate transactions. A re-export or changed posting
date may defeat automatic matching, so show the complete proposed list before
saving. File tokens help prevent mistakes and never confer write authority.

**Alternatives.** A unique date and amount would block legitimate purchases.
A sequence of browser writes can leave a partly imported statement. A raw
document archive would retain unnecessary financial data.
