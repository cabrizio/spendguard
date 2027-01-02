-- Spec 003: one declared currency per household, fixed at creation.
-- Amounts stay integer cents in that currency; no ledger table changes.
-- The constant default backfills existing households as USD without a table
-- rewrite, and an app build that omits the column still creates USD
-- households.
--
-- Recovery: never drop the column or type once a EUR household exists,
-- because its amounts would silently read as USD. Before that, the reverse is:
--   drop trigger keep_household_currency on public.households;
--   drop function private.keep_household_currency();
--   alter table public.households drop column currency;
--   drop type public.household_currency;
create type public.household_currency as enum ('USD', 'EUR');

alter table public.households
  add column currency public.household_currency not null default 'USD';

-- Authenticated users have no update grant on households. The trigger also
-- covers the service role and security-definer code.
create schema if not exists private;
create function private.keep_household_currency() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.currency is distinct from old.currency then
    raise exception 'Household currency cannot change' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.keep_household_currency() from public, anon, authenticated;
create trigger keep_household_currency before update of currency
on public.households for each row execute function private.keep_household_currency();
