# Data model — Hosted deployment

This feature adds no household data. It adds two database functions and a
few operational records that live outside the database. Spec entities are
listed in [spec.md](spec.md#key-entities).

## Database changes

Both functions follow the existing pattern: `set search_path = ''`, explicit
grants and denial tests in the PGlite suite.

### `public.health_check() returns boolean`

- `language sql stable security invoker`, body `select true`.
- `grant execute` to `anon` and `authenticated`. Revoke from `public`.
- Reads no tables. Used by `/health` to prove the database answers and to
  keep the free project active.

### `public.invitee_is_approved(target uuid, recipient text) returns boolean`

- `language plpgsql security definer`, volatile because the ownership check
  locks the household row.
- Raises `42501` unless `auth.uid()` is a confirmed owner of household
  `target`, through the existing `private.lock_owned_household` check.
- Returns `true` when `auth.users` has a row with `lower(email) =
  lower(recipient)` and `banned_until` is null or in the past.
- `grant execute` to `authenticated` only.
- Has no separate rate limit in this version. Only approved owners can call
  it, which is an accepted risk ([R4](research.md#r4--approved-addresses-only-fr-010)).

Tests: stranger and former member get `42501`; owner gets `true` for an
existing user, `false` for an unknown or banned address; member who isn't
an owner gets `42501`.

## Operational records

| Record | Where it lives | Fields | Rules |
| --- | --- | --- | --- |
| Release | GHCR image + GitHub release | version `vMAJOR.MINOR.PATCH`, commit SHA, build time, changelog | Immutable. Image labels carry version and revision. |
| Environment settings | `/opt/spendguard/app.env` on the server, mode 0600, owner `deploy` | see [runtime contract](contracts/runtime.md#settings) | Never in the image or repository. Rotated per runbook. |
| Deployment state | `/opt/spendguard/state/` | `active` (blue or green), `current` tag, `previous` tags (last five), lock file | Written only by `deploy.sh` under `flock`. |
| Deployment record | GitHub Actions run | approver, tag, rehearsal result, backup snapshot ID, migration list, health and smoke result | Retained by GitHub for 90 days. |
| Backup snapshot | restic repository in a Cloud Storage bucket (`europe-west3`) | snapshot ID, time, tags `daily` or `pre-migration`, files `roles.sql`, `schema.sql`, `data.sql`, `manifest.json` | Encrypted. Keep 14 daily and 4 weekly. |
| Backup manifest | inside each snapshot | Postgres version, per-table row counts, SHA-256 per household of `household_id:total_cents` sorted by ID | Contains no amounts, names or emails. |
| Restore check result | Healthchecks.io ping + journal | snapshot ID, counts match, digests match, duration | A mismatch pings `/fail`. |
| Approved address | Supabase Auth user | email, invited at, confirmed at, banned until | Managed in the dashboard. Ban, never delete. |

## State transitions

**Deployment**: `requested → approved → rehearsed → backed-up → migrated →
switched → smoke-passed`. Any failure before `migrated` leaves production
untouched. A failure after `migrated` rolls the app back to `previous`.
Expand-then-contract keeps the previous app compatible with the new schema.

**Approved address**: `invited → confirmed → banned`. A banned address can be
unbanned. Deletion is a separate, manual data-removal decision.
