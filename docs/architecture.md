# SpendGuard architecture

## Boundaries and current state

The application is a single Next.js App Router deployment with a Supabase project
per environment. This keeps authorization close to the data and avoids maintaining
a separate API server. The initial route is a static sample with interactive React
state. It never authenticates, stores personal information or calls Supabase.
The database migration and client factories are scaffolding for the private flow.

```mermaid
flowchart LR
  A[Browser] --> D[Sample dashboard in memory]
  A -->|Planned private pages| N[Next.js server]
  N -->|User session| S[Supabase Auth]
  N -->|User JWT| R[PostgREST]
  R --> P[(Postgres with RLS)]
```

- **UI.** Server components own future authenticated reads. Client components
  handle forms and filters. Keep Tailwind tokens in src/app/globals.css and
  shadcn components in src/components/ui. Self-host fonts. Keep demo state
  separate from private routes even when configuration or a query fails.
- **Session.** Use the browser factory for sign-in and the SSR factory for
  route handlers. Return the response that received the refreshed cookies.
  Before private routes launch, implement session refresh in Next.js proxy,
  verify identity with Supabase Auth and mark responses private and uncached.
  Validate request origins and all mutation inputs. Use only a publishable key
  plus the caller's session. A hidden button provides no authorization.
- **Data.** The Supabase Data API applies PostgreSQL grants and row-level
  security (RLS) even for direct calls. See the [schema](../specs/001-family-budget/data-model.md).
  The migration is the source of truth. Regenerate database types when the
  authenticated data layer is introduced. Use separate projects for local,
  staging and production. Keep elevated access out of request handlers.
- **Operations.** Run migrations against a disposable local stack first, take
  a backup before production changes and use a reviewed forward repair or
  restore to a separate database after failure. Track error class, request ID
  and latency only. Never log request bodies, raw database errors or auth cookies.

## Planned monthly read and write path

1. Verify the session. Resolve household membership on every request.
   Return a generic unavailable response for unknown or inaccessible IDs.
2. Select the local calendar month in the household's IANA time zone. Use
   date-only bounds [month start, next month start). Fetch all category totals
   with an invoker-rights aggregate independent of paginated detail results.
   Order details by date descending and ID for stable pagination.
3. Accept decimal strings and convert to integer cents without multiplication of
   decimal floats. Use bigint sums and serialize as strings if unsafe in JS.
   Display currency with Intl. Clamp progress bars only. Preserve negative balances.
4. Insert with a stable client-generated UUID. On duplicate compare the
   authorized stored record with the intended payload before reporting success.
   Use an atomic version check for edits. Show conflict or retry states, then
   refetch affected months after confirmation. A timeout does not imply failure.
5. For invitations, add a restricted transaction that checks owner, verified
   recipient, expiry, revocation and single use. Store only a token digest.
   Commit membership and consumption together. Test concurrent redemption.
   Until that work lands, application roles have no membership write grants.

## Verification

Run the fast migration and policy suite with PGlite for each change. Its auth
schema is a test double. Also run the migration on local Supabase and exercise
real authenticated Data API requests before shipping private pages. Test UI
states at narrow and wide sizes, by keyboard, and with failed saves. Release
criteria live in the [MVP specification](../specs/001-family-budget/spec.md).
