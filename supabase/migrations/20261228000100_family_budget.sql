create type public.budget_category as enum ('Housing','Groceries','Transport','Leisure','Other');

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  owner_id uuid not null default auth.uid() references auth.users,
  time_zone text not null default 'UTC' check (length(time_zone) between 1 and 80)
);
create index households_owner on public.households(owner_id);

-- Ownership is intrinsic. Additional members will enter through verified invites.
create table public.household_members (
  household_id uuid not null references public.households on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  primary key (household_id, user_id)
);
create index members_by_user on public.household_members(user_id);

create table public.budgets (
  household_id uuid not null references public.households on delete cascade,
  month date not null check (extract(day from month) = 1),
  category public.budget_category not null,
  limit_cents integer not null check (limit_cents between 0 and 999999999),
  primary key (household_id, month, category)
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  created_by uuid not null default auth.uid() references auth.users,
  spent_on date not null,
  category public.budget_category not null,
  payee text not null check (length(btrim(payee)) between 1 and 80),
  amount_cents integer not null check (amount_cents between 1 and 999999999),
  created_at timestamptz not null default now()
);
create index expenses_by_date on public.expenses(household_id, spent_on desc, id);

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.budgets enable row level security;
alter table public.expenses enable row level security;

revoke all on public.households, public.household_members, public.budgets, public.expenses
  from public, anon, authenticated;
grant select, insert on public.households to authenticated;
grant select on public.household_members to authenticated;
grant select, insert, update, delete on public.budgets to authenticated;
grant select, insert, delete, update(spent_on, category, payee, amount_cents)
  on public.expenses to authenticated;

create policy own_membership on public.household_members for select to authenticated
  using (user_id = (select auth.uid()));
create policy visible_households on public.households for select to authenticated
  using (owner_id = (select auth.uid()) or id in (select household_id from public.household_members));
create policy create_household on public.households for insert to authenticated
  with check (owner_id = (select auth.uid()));

-- Subqueries inherit household RLS, including immediate membership revocation.
create policy read_budgets on public.budgets for select to authenticated
  using (household_id in (select id from public.households));
create policy manage_budgets on public.budgets for all to authenticated
  using (household_id in (select id from public.households where owner_id = (select auth.uid())));

create policy read_expenses on public.expenses for select to authenticated
  using (household_id in (select id from public.households));
create policy add_expense on public.expenses for insert to authenticated
  with check (created_by = (select auth.uid()) and household_id in (select id from public.households));
create policy edit_expense on public.expenses for update to authenticated
  using (household_id in (select id from public.households
    where owner_id = (select auth.uid()) or expenses.created_by = (select auth.uid())));
create policy delete_expense on public.expenses for delete to authenticated
  using (household_id in (select id from public.households
    where owner_id = (select auth.uid()) or expenses.created_by = (select auth.uid())));
