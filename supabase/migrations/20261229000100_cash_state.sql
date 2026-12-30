-- Like the expense writer, this role inherits caller RLS and owns no tables.
-- A database reset may leave the cluster role in place.
do $$
begin
  if not exists (select from pg_roles where rolname = 'spendguard_cash_writer') then
    create role spendguard_cash_writer nologin nobypassrls;
  elsif exists (
    select from pg_roles where rolname = 'spendguard_cash_writer'
      and (rolsuper or rolbypassrls or rolcanlogin or not rolinherit
           or rolcreaterole or rolcreatedb or rolreplication)
  ) or pg_has_role('authenticated', 'spendguard_cash_writer', 'MEMBER')
    or pg_has_role('anon', 'spendguard_cash_writer', 'MEMBER') then
    raise exception 'Unexpected privileges on the cash writer role';
  end if;
end;
$$;
grant authenticated to spendguard_cash_writer;
grant spendguard_cash_writer to current_user;
grant usage on schema private to spendguard_cash_writer, spendguard_expense_writer;

-- Only these helpers need elevated access to Auth or household row locks.
create function private.cash_verified() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select from auth.users
    where id = auth.uid() and email_confirmed_at is not null);
$$;
revoke all on function private.cash_verified() from public, anon, authenticated;
grant execute on function private.cash_verified() to authenticated;

-- Existing budget, expense and new ledger policies all use household visibility.
create policy verified_household_access on public.households as restrictive
  to authenticated using ((select private.cash_verified()));

create function private.lock_cash_household(target uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  perform 1 from public.households h
    where h.id = target and private.cash_verified() and
      (h.owner_id = actor or exists (select from public.household_members m
        where m.household_id = target and m.user_id = actor))
    for update of h;
  if not found then return false; end if;

  -- A removal can commit while the first statement waits. Use a new snapshot.
  return private.cash_verified() and exists (
    select from public.households h where h.id = target and
      (h.owner_id = actor or exists (select from public.household_members m
        where m.household_id = target and m.user_id = actor))
  );
end;
$$;
revoke all on function private.lock_cash_household(uuid) from public, anon, authenticated;
grant execute on function private.lock_cash_household(uuid)
  to spendguard_cash_writer, spendguard_expense_writer;

create table public.cash_state (
  household_id uuid primary key references public.households on delete cascade,
  last_order bigint not null default 0 check (last_order >= 0),
  revision bigint not null default 0 check (revision >= 0)
);
alter table public.cash_state enable row level security;
revoke all on public.cash_state from public, anon, authenticated;
grant select on public.cash_state to authenticated;
grant insert(household_id), update(last_order, revision)
  on public.cash_state to spendguard_cash_writer;
create policy read_cash_state on public.cash_state for select to authenticated
  using (household_id in (select id from public.households));
create policy initialize_cash_state on public.cash_state for insert to spendguard_cash_writer
  with check (last_order = 0 and revision = 0);
create policy advance_cash_state on public.cash_state for update to spendguard_cash_writer
  using (household_id in (select id from public.households));

create function private.initialize_cash_state() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.cash_state(household_id) values (new.id);
  return null;
end;
$$;
create trigger initialize_cash_state after insert on public.households
  for each row execute function private.initialize_cash_state();

-- Install the household trigger before taking the expense table lock. No
-- expense triggers that change versions or revisions fire during backfill.
alter table public.expenses add column save_order bigint;
with ranked as (
  select id, row_number() over (partition by household_id order by created_at, id) as position
  from public.expenses
)
update public.expenses e set save_order = ranked.position from ranked where ranked.id = e.id;
alter table public.expenses alter column save_order set not null,
  add check (save_order > 0), add unique (household_id, save_order);
create index expenses_statement on public.expenses(household_id, spent_on, save_order);
insert into public.cash_state(household_id, last_order)
  select h.id, coalesce(max(e.save_order), 0)
  from public.households h left join public.expenses e on e.household_id = h.id
  group by h.id;

-- Shared by both ledgers. A matching create_expense retry can consume an
-- order number but only an actual insert will fire the revision trigger.
create function private.assign_cash_order() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.save_order is not null or not private.lock_cash_household(new.household_id) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  update public.cash_state set last_order = last_order + 1
    where household_id = new.household_id returning last_order into strict new.save_order;
  return new;
end;
$$;

create function private.advance_cash_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.cash_state set revision = revision + 1
    where household_id = case when tg_op = 'DELETE' then old.household_id else new.household_id end;
  if not found and pg_trigger_depth() = 1 then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  return null;
end;
$$;

revoke all on function private.initialize_cash_state(), private.assign_cash_order(),
  private.advance_cash_revision() from public, anon, authenticated;
grant create on schema private to spendguard_cash_writer;
alter function private.initialize_cash_state() owner to spendguard_cash_writer;
alter function private.assign_cash_order() owner to spendguard_cash_writer;
alter function private.advance_cash_revision() owner to spendguard_cash_writer;
revoke create on schema private from spendguard_cash_writer;

-- Neither client nor expense writer has INSERT or UPDATE grants on save_order.
create trigger assign_cash_order before insert on public.expenses
  for each row execute function private.assign_cash_order();
create trigger advance_cash_revision after insert or update or delete on public.expenses
  for each row execute function private.advance_cash_revision();

-- Retain the 001 signatures, definer role, ACLs and conflict semantics.
-- Acquire the parent before attempting to lock any child row.
create or replace function public.update_expense(
  target uuid, expense_id uuid, expected_version integer, purchase_date date,
  expense_category public.budget_category, merchant text, cents integer
) returns public.expenses
language plpgsql security definer set search_path = '' as $$
declare
  result public.expenses;
begin
  if not private.lock_cash_household(target) then
    raise exception 'Expense unavailable or changed. Reload before retrying.' using errcode = 'PT409';
  end if;
  update public.expenses e
  set spent_on = purchase_date, category = expense_category, payee = merchant,
      amount_cents = cents, version = e.version + 1
  where e.household_id = target and e.id = expense_id and e.version = expected_version
  returning * into result;
  if not found then
    raise exception 'Expense unavailable or changed. Reload before retrying.' using errcode = 'PT409';
  end if;
  return result;
end;
$$;

create or replace function public.delete_expense(target uuid, expense_id uuid, expected_version integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.lock_cash_household(target) then
    raise exception 'Expense unavailable or changed. Reload before retrying.' using errcode = 'PT409';
  end if;
  delete from public.expenses e
  where e.household_id = target and e.id = expense_id and e.version = expected_version;
  if not found then
    raise exception 'Expense unavailable or changed. Reload before retrying.' using errcode = 'PT409';
  end if;
end;
$$;
