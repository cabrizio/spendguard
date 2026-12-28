-- Existing expenses start at revision one. App users cannot set the revision,
-- creator or creation time, even through a direct Data API insert.
alter table public.expenses add column version integer not null default 1 check (version > 0);
revoke insert, delete, update(spent_on, category, payee, amount_cents)
  on public.expenses from authenticated;
grant insert(id, household_id, spent_on, category, payee, amount_cents)
  on public.expenses to authenticated;

create function public.validate_expense() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  local_today date;
begin
  select (statement_timestamp() at time zone h.time_zone)::date into local_today
  from public.households h where h.id = new.household_id;

  -- Inaccessible households are rejected by the existing row-level policy.
  if not isfinite(new.spent_on) or new.spent_on > local_today then
    raise exception 'Invalid purchase date' using errcode = '23514';
  end if;
  new.payee := regexp_replace(new.payee, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  return new;
end;
$$;
revoke all on function public.validate_expense() from public, anon, authenticated;
create trigger validate_expense before insert or update on public.expenses
  for each row execute function public.validate_expense();

-- The primary key serializes concurrent submissions. A conflicting UUID is a
-- success only when it represents this caller's identical, unedited purchase.
create function public.create_expense(
  target uuid, expense_id uuid, purchase_date date,
  expense_category public.budget_category, merchant text, cents integer
) returns public.expenses
language plpgsql security invoker set search_path = '' as $$
declare
  result public.expenses;
begin
  insert into public.expenses (household_id, id, spent_on, category, payee, amount_cents)
  values (target, expense_id, purchase_date, expense_category, merchant, cents)
  on conflict (id) do nothing returning * into result;
  if not found then
    select * into result from public.expenses e
    where e.id = expense_id and e.household_id = target and e.created_by = auth.uid()
      and e.version = 1 and e.spent_on = purchase_date and e.category = expense_category
      and e.payee = regexp_replace(merchant, '^[[:space:]]+|[[:space:]]+$', '', 'g')
      and e.amount_cents = cents;
    if not found then
      raise exception 'Expense conflict. Reload before retrying.' using errcode = 'PT409';
    end if;
  end if;
  return result;
end;
$$;

-- Only these two functions may change existing rows. Their owner inherits
-- authenticated policies and reads auth.uid() from the caller's JWT. It has
-- neither login nor RLS bypass, and owns no tables.
-- Cluster roles can survive a local database reset.
do $$
begin
  if not exists (select from pg_roles where rolname = 'spendguard_expense_writer') then
    create role spendguard_expense_writer nologin nobypassrls;
  elsif exists (
    select from pg_roles where rolname = 'spendguard_expense_writer'
      and (rolsuper or rolbypassrls or rolcanlogin or not rolinherit)
  ) or pg_has_role('authenticated', 'spendguard_expense_writer', 'MEMBER')
    or pg_has_role('anon', 'spendguard_expense_writer', 'MEMBER') then
    raise exception 'Unexpected privileges on the expense writer role';
  end if;
end;
$$;
grant authenticated to spendguard_expense_writer;
grant spendguard_expense_writer to current_user;
grant update(spent_on, category, payee, amount_cents, version), delete
  on public.expenses to spendguard_expense_writer;

create function public.update_expense(
  target uuid, expense_id uuid, expected_version integer, purchase_date date,
  expense_category public.budget_category, merchant text, cents integer
) returns public.expenses
language plpgsql security definer set search_path = '' as $$
declare
  result public.expenses;
begin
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

create function public.delete_expense(target uuid, expense_id uuid, expected_version integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.expenses e
  where e.household_id = target and e.id = expense_id and e.version = expected_version;
  if not found then
    raise exception 'Expense unavailable or changed. Reload before retrying.' using errcode = 'PT409';
  end if;
end;
$$;

grant create on schema public to spendguard_expense_writer;
alter function public.update_expense(uuid,uuid,integer,date,public.budget_category,text,integer)
  owner to spendguard_expense_writer;
alter function public.delete_expense(uuid,uuid,integer) owner to spendguard_expense_writer;
revoke create on schema public from spendguard_expense_writer;

-- Generate every category, including categories with spending but no limit.
-- Sum before pagination and keep signed cent totals exact across JSON clients.
create function public.monthly_category_totals(target uuid, period_start date)
returns table (category public.budget_category, planned_cents text,
               spent_cents text, remaining_cents text, has_limit boolean)
language sql stable security invoker set search_path = '' as $$
  with spending as (
    select e.category, sum(e.amount_cents) as spent
    from public.expenses e
    where e.household_id = target and e.spent_on >= period_start
      and e.spent_on < period_start + interval '1 month'
    group by e.category
  )
  select c.category, coalesce(b.limit_cents,0)::text, coalesce(s.spent,0)::text,
         (coalesce(b.limit_cents,0) - coalesce(s.spent,0))::text, b.limit_cents is not null
  from public.households h
  cross join unnest(enum_range(null::public.budget_category)) c(category)
  left join spending s on s.category = c.category
  left join public.budgets b on b.household_id = h.id and b.month = period_start
    and b.category = c.category
  where h.id = target and extract(day from period_start) = 1
  order by c.category;
$$;

create function public.monthly_totals(target uuid, period_start date)
returns table (month_start text, spent_cents text, planned_cents text,
               remaining_cents text, has_limits boolean)
language sql stable security invoker set search_path = '' as $$
  select to_char(period_start, 'YYYY-MM-DD'), sum(c.spent_cents::bigint)::text,
         sum(c.planned_cents::bigint)::text, sum(c.remaining_cents::bigint)::text,
         bool_or(c.has_limit)
  from public.monthly_category_totals(target, period_start) c
  having count(*) > 0;
$$;

-- Keep the existing current-month response shape for the household screen.
create or replace function public.household_month(target uuid)
returns table (month_start text, spent_cents text, planned_cents text, has_limits boolean)
language sql stable security invoker set search_path = '' as $$
  select m.month_start, m.spent_cents, m.planned_cents, m.has_limits
  from public.households h
  cross join lateral public.monthly_totals(
    h.id, date_trunc('month', statement_timestamp() at time zone h.time_zone)::date
  ) m
  where h.id = target;
$$;

revoke all on function
  public.create_expense(uuid,uuid,date,public.budget_category,text,integer),
  public.update_expense(uuid,uuid,integer,date,public.budget_category,text,integer),
  public.delete_expense(uuid,uuid,integer),
  public.monthly_category_totals(uuid,date), public.monthly_totals(uuid,date)
from public, anon;
grant execute on function
  public.create_expense(uuid,uuid,date,public.budget_category,text,integer),
  public.update_expense(uuid,uuid,integer,date,public.budget_category,text,integer),
  public.delete_expense(uuid,uuid,integer),
  public.monthly_category_totals(uuid,date), public.monthly_totals(uuid,date)
to authenticated;
