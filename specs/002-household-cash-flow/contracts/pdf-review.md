# PDF review and import contract

[Account interface](account.md) · [Requirements FR-006 through FR-009](../spec.md#functional-requirements)

## Local review

On `/account/import?household=<uuid>` verify the same membership as on Account.
Show the household, sharing notice, supported layouts and file limits before
selection. Accept one text-based, unencrypted USD PDF at a time. Proposed
initial safeguards are 10 MiB, 50 pages, 500 transaction rows and 30 seconds
of extraction time. Stop with a clear reason on excess. Never silently truncate.
Offer another file or manual entry. Measure these limits with synthetic fixtures
before shipping.

1. Choose statement or receipt. Read local bytes, validate file signature
   and parse in the pinned same-origin PDF.js worker. Reject password prompts
   and encryption metadata even with an empty password. Reject image-only,
   damaged, ambiguous-layout or unsupported-currency files. Cancel on worker
   failure. Extract positioned text, ignoring metadata, scripts and links.
2. **Statement.** Require date, description, debit and credit column headers.
   Group by page, line and column coordinates. Ignore repeated headers and
   balance summaries. One dated transaction occupies one row. Require exactly
   one positive debit or credit. Surface malformed candidate rows as issues.
   Reject an unrecognizable grid rather than guessing column direction.
3. **Receipt.** Propose one debit with merchant, date and final paid total
   including tax. Ignore item lines, change, subtotal and tax as separate
   purchases. If totals conflict or fields are missing, require a correction
   or skip. Support ISO dates and explicitly US-formatted dates with four-digit
   years. Flag ambiguous day/month readings for review. Validate decimal USD
   with optional correctly grouped thousands separators. Never round input.
4. Give each source row an opaque SHA-256 token over a versioned, unambiguous
   encoding of household ID, original file digest and stable source position
   (page and original row ordinal, or a single receipt marker). Compute before
   editing, filtering or sorting. Keep the token stable across retries.
   Discard bytes, metadata and raw extraction buffers after parsing. Destroy
   the loading task and worker on completion, failure and cancellation.
5. Show a keyboard-operable list with page, proposed date, description,
   direction, amount, issues and selection. Require explicit Salary or Extra
   income for credits. Require payee and category for expenses. Exclude
   transfers, refunds, future transactions and invalid selections. Show
   selected and skipped counts and the signed effect on today's cash,
   excluding pre-opening activity from that effect. Require confirmation.
6. Keep the review in memory only. Destroy it on completion, cancellation,
   loss of access, session change or household switch. Clear the file input.
   Suppress stale responses. A new review after reload must check previous
   imports again. Never upload the document or persist preview rows.

## POST /account/matches

Use the [session and error contract](account.md#session-and-wire-rules).
Send household and up to 500 candidate keys, each with a review-local row ID,
source token, date, direction and absolute cent string. No descriptions,
file names, page text or banking identifiers. Process keys transiently and
only within this household. Return 200 with household revision, local date,
opening date and a result per row.

| Result | Required behavior |
| --- | --- |
| Already imported | Exact token claimed. Show excluded and disable selection. |
| Possible match | Same date, debit/credit direction and amount as a manual or imported entry or another candidate. Default to skip. Require explicit “Record as distinct” for each exception. |
| Clear | Eligible after field validation and reviewer selection. |

Compare candidates within the current review locally too. Recheck after any
field change affecting matches, clear stale overrides and recheck when the
household revision changes. Same-date matching cannot identify every posting
date discrepancy. Keep the reviewer in control.

## POST /account/import/confirm

Submit household, requestId, reviewed revision and today, total candidate
count and selected rows in original order. Each selected row carries a stable
entry UUID, source token, date, positive cents, explicit distinct decision and
either expense payee/category or income kind/optional description. Send only
reviewed fields. Validate counts and bounds on the server and in the RPC.

In one database transaction lock and reauthorize the household. First check
for an exact replay of this actor's successful command. Otherwise check the
revision and local day, validate every row, reject duplicate source tokens
and recheck matches against saved and selected entries. A new conflict
requires review. Claim the unique household tokens and create all selected
entries as the caller, preserving source order. Any failure rolls back the
whole batch. No partial success or overwrite. Return 200 with requestId,
saved count and skipped count. A zero selection finishes locally without a
write. Never store skipped fields. Retry an uncertain result with the same
requestId and payload. On conflict return 409 and refresh match decisions.
After success refresh the shared account and affected monthly views.
