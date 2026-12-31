-- 003 T019: goal vaults and their moves (data-model "Vaults").
-- Composite keys make it impossible to link a move or purchase to a vault in
-- another household, whatever path writes it (research §3).

create type public.goal_vault_category as enum
  ('holiday', 'home', 'car', 'emergency', 'education', 'other');

-- Like the cash writer, this role inherits caller RLS and owns no tables.
do $$
begin
  if not exists (select from pg_roles where rolname = 'spendguard_vault_writer') then
    create role spendguard_vault_writer nologin nobypassrls;
  elsif exists (
    select from pg_roles where rolname = 'spendguard_vault_writer'
      and (rolsuper or rolbypassrls or rolcanlogin or not rolinherit
           or rolcreaterole or rolcreatedb or rolreplication)
  ) or pg_has_role('authenticated', 'spendguard_vault_writer', 'MEMBER')
    or pg_has_role('anon', 'spendguard_vault_writer', 'MEMBER') then
    raise exception 'Unexpected privileges on the vault writer role';
  end if;
end;
$$;
grant authenticated to spendguard_vault_writer;
grant spendguard_vault_writer to current_user;
grant usage on schema private to spendguard_vault_writer;
grant execute on function private.lock_cash_household(uuid) to spendguard_vault_writer;

-- Keys include the household, so reusing another household's record ID is
-- never a conflict that could reveal the record exists.
create table public.goal_vaults (
  id uuid not null,
  household_id uuid not null references public.households on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  category public.goal_vault_category not null,
  target_cents integer not null check (target_cents between 1 and 999999999),
  target_on date,
  starting_cents integer not null default 0 check (starting_cents between 0 and 999999999),
  starting_on date not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_by uuid not null default auth.uid() references auth.users,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references auth.users,
  -- Latest close, for display only. Account math reads each closing move's kind.
  close_disposition text check (close_disposition in ('returned', 'released')),
  version integer not null default 1 check (version > 0),
  primary key (household_id, id),
  check ((status = 'closed') = (closed_at is not null and closed_by is not null)),
  check (status = 'open' or close_disposition is not null)
);
create unique index goal_vaults_open_name on public.goal_vaults(household_id, lower(name))
  where status = 'open';

create table public.goal_vault_moves (
  id uuid not null,
  household_id uuid not null references public.households on delete cascade,
  goal_vault_id uuid not null,
  direction text not null check (direction in ('in', 'out')),
  kind text not null default 'transfer'
    check (kind in ('transfer', 'closing_returned', 'closing_released')),
  moved_on date not null,
  amount_cents integer not null check (amount_cents between 1 and 999999999),
  note text check (char_length(note) <= 80),
  created_by uuid not null default auth.uid() references auth.users,
  created_at timestamptz not null default now(),
  save_order bigint not null check (save_order > 0),
  version integer not null default 1 check (version > 0),
  primary key (household_id, id),
  unique (household_id, save_order),
  foreign key (household_id, goal_vault_id) references public.goal_vaults(household_id, id),
  check (kind = 'transfer' or direction = 'out')
);
create index goal_vault_moves_by_vault on public.goal_vault_moves(household_id, goal_vault_id, moved_on, save_order);
create index goal_vault_moves_statement on public.goal_vault_moves(household_id, moved_on, save_order);

alter table public.goal_vaults enable row level security;
alter table public.goal_vault_moves enable row level security;
revoke all on public.goal_vaults, public.goal_vault_moves from public, anon, authenticated;
grant select on public.goal_vaults, public.goal_vault_moves to authenticated;

create policy read_goal_vaults on public.goal_vaults for select to authenticated
  using (household_id in (select id from public.households));
create policy read_goal_vault_moves on public.goal_vault_moves for select to authenticated
  using (household_id in (select id from public.households));

-- Only the restricted writer changes rows. Commands enforce the full
-- permission table. RLS repeats the owner-or-author bar for every update.
grant insert(id, household_id, name, category, target_cents, target_on, starting_cents, starting_on),
  update(name, category, target_cents, target_on, starting_cents, status, closed_at, closed_by, close_disposition),
  delete on public.goal_vaults to spendguard_vault_writer;
grant insert(id, household_id, goal_vault_id, direction, kind, moved_on, amount_cents, note),
  update(moved_on, amount_cents, note), delete on public.goal_vault_moves to spendguard_vault_writer;

create policy insert_goal_vault on public.goal_vaults for insert to spendguard_vault_writer
  with check (created_by = (select auth.uid()) and household_id in (select id from public.households));
create policy edit_goal_vault on public.goal_vaults for update to spendguard_vault_writer
  using (household_id in (select id from public.households
    where owner_id = (select auth.uid()) or goal_vaults.created_by = (select auth.uid())));
create policy delete_goal_vault on public.goal_vaults for delete to spendguard_vault_writer
  using (household_id in (select id from public.households
    where owner_id = (select auth.uid()) or goal_vaults.created_by = (select auth.uid())));
create policy insert_goal_vault_move on public.goal_vault_moves for insert to spendguard_vault_writer
  with check (created_by = (select auth.uid()) and household_id in (select id from public.households));
create policy edit_goal_vault_move on public.goal_vault_moves for update to spendguard_vault_writer
  using (household_id in (select id from public.households
    where owner_id = (select auth.uid()) or goal_vault_moves.created_by = (select auth.uid())));
create policy delete_goal_vault_move on public.goal_vault_moves for delete to spendguard_vault_writer
  using (household_id in (select id from public.households
    where owner_id = (select auth.uid()) or goal_vault_moves.created_by = (select auth.uid())));

-- Trim names, check household-local dates and bump versions on every path.
create function private.validate_goal_vault() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  local_today date;
  opening date;
begin
  select (statement_timestamp() at time zone h.time_zone)::date, o.effective_on
    into local_today, opening
    from public.households h left join public.account_openings o on o.household_id = h.id
    where h.id = new.household_id;
  if not found then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if tg_table_name = 'goal_vaults' then
    new.name := regexp_replace(new.name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
    if tg_op = 'INSERT' then
      new.starting_on := local_today;
    end if;
    if new.target_on is not null and not isfinite(new.target_on) then
      raise exception 'Invalid target date' using errcode = '23514';
    end if;
    if new.target_on is not null and new.target_on <= local_today
       and (tg_op = 'INSERT' or new.target_on is distinct from old.target_on) then
      raise exception 'Invalid target date' using errcode = '23514';
    end if;
  else
    new.note := nullif(regexp_replace(new.note, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
    -- Moves fall within the account's cash start (an explicit opening date)
    -- and today. With an assumed start, the move itself is a posted entry.
    if not isfinite(new.moved_on) or new.moved_on > local_today
       or new.moved_on < coalesce(opening, date '0001-01-01') then
      raise exception 'Invalid move date' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;
revoke all on function private.validate_goal_vault() from public, anon, authenticated;

create trigger validate_goal_vault before insert or update on public.goal_vaults
  for each row execute function private.validate_goal_vault();
create trigger validate_goal_vault before insert or update on public.goal_vault_moves
  for each row execute function private.validate_goal_vault();
-- Moves share the household save order with purchases and income.
create trigger assign_cash_order before insert on public.goal_vault_moves
  for each row execute function private.assign_cash_order();
create trigger advance_cash_revision after insert or update or delete on public.goal_vaults
  for each row execute function private.advance_cash_revision();
create trigger advance_cash_revision after insert or update or delete on public.goal_vault_moves
  for each row execute function private.advance_cash_revision();

-- Holdings and the account total, derived from rows, as invoker-rights views
-- that both the reads and the writer use. RLS applies: callers only ever see
-- their own households.
create view public.goal_vault_holdings with (security_invoker = true) as
select v.household_id, v.id as goal_vault_id,
  v.starting_cents::bigint
    + coalesce((select sum(case when m.direction = 'in' then m.amount_cents else -m.amount_cents end)
        from public.goal_vault_moves m
        where m.household_id = v.household_id and m.goal_vault_id = v.id), 0) as holding_cents
from public.goal_vaults v;

-- Today's account total, matching cash_snapshot: opening plus income, minus
-- purchases, minus transfers into vaults, plus transfers back to the account.
create view public.household_accounts with (security_invoker = true) as
with home as (
  select h.id, (statement_timestamp() at time zone h.time_zone)::date as today,
         coalesce(o.effective_on, date '0001-01-01') as start,
         coalesce(o.amount_cents, 0) as initial
  from public.households h left join public.account_openings o on o.household_id = h.id
)
select home.id as household_id,
  home.initial
    + coalesce((select sum(amount_cents) from public.income_payments i
        where i.household_id = home.id and i.received_on between home.start and home.today), 0)
    - coalesce((select sum(amount_cents) from public.expenses e
        where e.household_id = home.id and e.spent_on between home.start and home.today), 0)
    + coalesce((select sum(case when m.direction = 'in' then -m.amount_cents else m.amount_cents end)
        from public.goal_vault_moves m
        where m.household_id = home.id and m.kind <> 'closing_released'
          and m.moved_on between home.start and home.today), 0) as account_cents
from home;

revoke all on public.goal_vault_holdings, public.household_accounts from public, anon, authenticated;
grant select on public.goal_vault_holdings, public.household_accounts to authenticated;

create function private.goal_vault_holding(target uuid, vault uuid) returns bigint
language sql stable security invoker set search_path = '' as $$
  select holding_cents from public.goal_vault_holdings
  where household_id = target and goal_vault_id = vault;
$$;
create function private.account_cents(target uuid) returns numeric
language sql stable security invoker set search_path = '' as $$
  select account_cents from public.household_accounts where household_id = target;
$$;

revoke all on function private.goal_vault_holding(uuid,uuid), private.account_cents(uuid)
  from public, anon, authenticated;
grant execute on function private.goal_vault_holding(uuid,uuid), private.account_cents(uuid)
  to spendguard_vault_writer;
