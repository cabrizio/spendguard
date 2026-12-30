-- No row means an assumed opening. An explicit zero has a date and version.
create table public.account_openings (
  household_id uuid primary key references public.households on delete cascade,
  effective_on date not null,
  amount_cents integer not null check (amount_cents between -999999999 and 999999999),
  version integer not null default 1 check (version > 0)
);

create table public.income_payments (
  id uuid primary key,
  household_id uuid not null references public.households on delete cascade,
  received_on date not null,
  kind text not null check (kind in ('salary', 'extra')),
  amount_cents integer not null check (amount_cents between 1 and 999999999),
  description text check (char_length(description) <= 80),
  created_by uuid not null default auth.uid() references auth.users,
  created_at timestamptz not null default now(),
  save_order bigint not null check (save_order > 0),
  version integer not null default 1 check (version > 0),
  unique (household_id, save_order)
);
create index income_statement on public.income_payments(household_id, received_on, save_order);

alter table public.account_openings enable row level security;
alter table public.income_payments enable row level security;
revoke all on public.account_openings, public.income_payments from public, anon, authenticated;
grant select on public.account_openings, public.income_payments to authenticated;

-- The non-login writer inherits authenticated reads. Household RLS checks
-- verified identity and current membership, including for a former creator.
create policy read_openings on public.account_openings for select to authenticated
  using (household_id in (select id from public.households));
create policy read_income on public.income_payments for select to authenticated
  using (household_id in (select id from public.households));

grant insert(household_id, effective_on, amount_cents), update(effective_on, amount_cents)
  on public.account_openings to spendguard_cash_writer;
create policy insert_opening on public.account_openings for insert to spendguard_cash_writer
  with check (household_id in (select id from public.households where owner_id = (select auth.uid())));
create policy edit_opening on public.account_openings for update to spendguard_cash_writer
  using (household_id in (select id from public.households where owner_id = (select auth.uid())));

grant insert(id, household_id, received_on, kind, amount_cents, description),
  update(received_on, kind, amount_cents, description), delete
  on public.income_payments to spendguard_cash_writer;
create policy insert_income on public.income_payments for insert to spendguard_cash_writer
  with check (created_by = (select auth.uid()) and household_id in (select id from public.households));
create policy edit_income on public.income_payments for update to spendguard_cash_writer
  using (household_id in (select id from public.households
    where owner_id = (select auth.uid()) or income_payments.created_by = (select auth.uid())));
create policy delete_income on public.income_payments for delete to spendguard_cash_writer
  using (household_id in (select id from public.households
    where owner_id = (select auth.uid()) or income_payments.created_by = (select auth.uid())));

-- Write RPCs acquire the household lock before touching rows and compare
-- the expected version in the WHERE clause. Only this trigger advances it.
create function private.validate_cash_entry() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  entry_date date;
  local_today date;
begin
  select (statement_timestamp() at time zone h.time_zone)::date into local_today
    from public.households h where h.id = new.household_id;
  if not found then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  if tg_table_name = 'income_payments' then
    entry_date := new.received_on;
    new.description := nullif(regexp_replace(new.description,
      '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  else
    entry_date := new.effective_on;
  end if;
  if not isfinite(entry_date) or entry_date < date '0001-01-01' or entry_date > local_today then
    raise exception 'Invalid entry date' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;
revoke all on function private.validate_cash_entry() from public, anon, authenticated;

-- Cascaded AFTER DELETE events can run at trigger depth one, after both
-- parent and counter have gone. Distinguish that case from a missing or
-- inaccessible counter without giving the writer broader household access.
create function private.cash_parent_deleted(target uuid) returns boolean
language sql volatile security definer set search_path = '' as $$
  select not exists (select from public.households where id = target);
$$;
revoke all on function private.cash_parent_deleted(uuid) from public, anon, authenticated;
grant execute on function private.cash_parent_deleted(uuid) to spendguard_cash_writer;

-- CREATE OR REPLACE preserves the restricted trigger owner and grants from T006.
create or replace function private.advance_cash_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target uuid := case when tg_op = 'DELETE' then old.household_id else new.household_id end;
begin
  update public.cash_state set revision = revision + 1 where household_id = target;
  if not found then
    if tg_op = 'DELETE' and private.cash_parent_deleted(target) then
      return null;
    end if;
    raise exception 'Access denied' using errcode = '42501';
  end if;
  return null;
end;
$$;

-- Purchases and receipts draw from the same household counter. Changing an
-- opening affects the revision but never consumes a transaction position.
create trigger assign_cash_order before insert on public.income_payments
  for each row execute function private.assign_cash_order();
create trigger validate_cash_entry before insert or update on public.income_payments
  for each row execute function private.validate_cash_entry();
create trigger validate_cash_entry before insert or update on public.account_openings
  for each row execute function private.validate_cash_entry();
create trigger advance_cash_revision after insert or update or delete on public.income_payments
  for each row execute function private.advance_cash_revision();
create trigger advance_cash_revision after insert or update or delete on public.account_openings
  for each row execute function private.advance_cash_revision();
