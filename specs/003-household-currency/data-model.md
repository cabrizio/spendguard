# Household currency data model

[Plan](plan.md) · [Research](research.md) · [Requirements](spec.md#requirements)

## Schema change

Migration `supabase/migrations/20270102000100_household_currency.sql`.

| Object | Definition | Notes |
| --- | --- | --- |
| `public.household_currency` | enum `('USD', 'EUR')` | Order is display order. Adding a value later is an additive migration. |
| `public.households.currency` | `household_currency not null default 'USD'` | Constant default: existing rows become USD without a table rewrite. Readable by members through the existing `visible_households` policy. |
| `private.keep_household_currency()` | `before update of currency` trigger | Raises `23514` "Household currency cannot change" when `new.currency is distinct from old.currency`. Covers security-definer code and the service role. |

No ledger table, RPC signature or snapshot changes. Amounts stay integer
cents in the household's currency ([research 2](research.md#2-keep-cents-and-the-wire-format-currency-free)).
Regenerate `src/lib/supabase/database.types.ts` so `Constants.public.Enums.household_currency`
is the single list used by TypeScript.

## Entities

### Household currency

- One value per household, chosen at creation. USD when omitted.
- **Lifecycle** Set on insert; never changes. Deleting the household removes it.
- **Validation** Enum value only. Insert with any other value fails with `22P02`.
- **Read** Every page that shows or accepts money loads `currency` with the
  household row and validates it against the enum. A missing or unknown
  value makes the page's money regions unavailable. It never defaults to USD
  in the client.

### Document currency (browser only)

Derived while reading a PDF; never stored or sent.

| Field | Rule |
| --- | --- |
| `currency` | The one currency stated in titles, summaries and Debit, Credit or paid-total amounts. Missing or more than one → reject the document. Different from the household → reject with both codes. |
| `amountStyle` | EUR only: `comma-decimal` (`1.234,56`, `1 234,56`) or `dot-decimal` (`1,234.56`), chosen from unambiguous amounts. Both present → `mixed`, and every amount gets an issue. USD is always `dot-decimal`. |
| `dateOrder` | EUR: day-first for `/` and `.` dates. USD: month-first for `/` dates. ISO is always accepted. |

### Proposed row (extended)

Adds one field to the rows returned by `parsePdfLayout`:

| Field | Rule |
| --- | --- |
| `foreign` | `true` when a description cell, a receipt item line, or a second amount on the receipt's paid-total line contains a currency code or symbol other than the document currency. The row gets the issue "Foreign currency transaction", starts deselected and needs an explicit "Amount is in EUR" (or USD) confirmation before it can be selected. Editing the amount keeps the confirmation requirement. |

`sourceToken` is unchanged: household, file digest and position.

## Value rules

| Currency | Display | Typed input accepted | Rejected input (with hint) |
| --- | --- | --- | --- |
| USD | `$1,234.56`, `-$1,300.00`, `+$500.00`, `$700 left` | `1234.56`, `25` (digits and a decimal point only, as in specs 001 and 002) | `1,234.56` and everything else specs 001 and 002 reject, with their existing messages |
| EUR | `1.234,56 €`, `-1.300,00 €`, `+500,00 €`, `700 € left` | `1234,56`, `1.234,56`, `25,05`, `25` | `25.05`, `1 234,56`, `1.23,45`, more than two decimals |

- The space before `€` is U+00A0 so amounts do not wrap.
- The negative sign matches whatever character the USD formatter uses.
- Both currencies: magnitude at most 9,999,999.99 per entry, no rounding.

## Worked example (EUR)

Opening 500,00 € on 2024-04-01, April budget 700,00 €:

| Entry | Cents change | Running cents | Shown |
| --- | ---: | ---: | --- |
| Opening | | 50000 | 500,00 € |
| Market | -2505 | 47495 | 474,95 € |
| Salary | +200000 | 247495 | 2.474,95 € |
| Bus | -4000 | 243495 | 2.434,95 € |

Budget remaining is `70000 - 6505 = 63495`, shown as `634,95 € left`. The
same cent sequence in a USD household shows `$2,434.95`. The arithmetic is
identical and only the formatting differs.
