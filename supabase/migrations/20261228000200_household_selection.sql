-- One catalog for the selector and writes, including direct Data API requests.
create view public.household_time_zones with (security_invoker = true) as
select name from pg_catalog.pg_timezone_names
where name = 'UTC' or name ~ '^(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)/';

revoke all on public.household_time_zones from public, anon, authenticated;
grant select on public.household_time_zones to authenticated;

create function public.validate_household() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.name := regexp_replace(new.name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if not exists (select from public.household_time_zones where name = new.time_zone) then
    raise exception 'Invalid household time zone' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_household() from public, anon, authenticated;
create trigger validate_household before insert or update of name, time_zone
on public.households for each row execute function public.validate_household();

-- No visible household means no result. Aggregate before API pagination and
-- send cents as decimal strings to preserve the entire PostgreSQL bigint sum.
create function public.household_month(target uuid)
returns table (month_start text, spent_cents text, planned_cents text, has_limits boolean)
language sql stable security invoker set search_path = '' as $$
  with period as (
    select id, date_trunc('month', now() at time zone time_zone)::date as first_day
    from public.households where id = target
  )
  select to_char(p.first_day, 'YYYY-MM-DD'),
    (select coalesce(sum(e.amount_cents), 0)::text from public.expenses e
     where e.household_id = p.id and e.spent_on >= p.first_day
       and e.spent_on < p.first_day + interval '1 month'),
    limits.total, limits.configured
  from period p
  cross join lateral (
    select coalesce(sum(b.limit_cents), 0)::text as total, count(*) > 0 as configured
    from public.budgets b where b.household_id = p.id and b.month = p.first_day
  ) limits;
$$;
revoke all on function public.household_month(uuid) from public, anon, authenticated;
grant execute on function public.household_month(uuid) to authenticated;
