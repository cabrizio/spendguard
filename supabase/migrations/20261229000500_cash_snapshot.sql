-- STABLE keeps authorization, revision and all ledger reads on the calling
-- statement's snapshot. A hidden household returns NULL, never a zero balance
-- or an unchanged result. Only the authenticated caller's RLS policies apply.
create function public.cash_snapshot(target uuid, query jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  owner uuid;
  local_today date;
  revision_text text;
  effective date;
  initial integer;
  opening_version integer;
  known jsonb := query->'known';
  selection jsonb;
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  month_start date;
  period_end date;
  page_number integer;
  skip_rows bigint;
  before_opening boolean;
  result jsonb;
begin
  select h.owner_id, (statement_timestamp() at time zone h.time_zone)::date,
         s.revision::text, o.effective_on, coalesce(o.amount_cents, 0), coalesce(o.version, 0)
    into owner, local_today, revision_text, effective, initial, opening_version
    from public.households h
    join public.cash_state s on s.household_id = h.id
    left join public.account_openings o on o.household_id = h.id
    where h.id = target;
  if not found then return null; end if;

  if jsonb_typeof(query) is distinct from 'object' then
    raise exception 'Invalid query' using errcode = 'PT400';
  end if;
  if known is not null then
    if jsonb_typeof(known) <> 'object'
      or not known ?& array['pageUserId','household','revision','today']
      or jsonb_typeof(known->'pageUserId') <> 'string' or known->>'pageUserId' !~* uuid_pattern
      or jsonb_typeof(known->'household') <> 'string' or known->>'household' !~* uuid_pattern
      or jsonb_typeof(known->'revision') <> 'string' or known->>'revision' !~ '^(0|[1-9][0-9]{0,18})$'
      or jsonb_typeof(known->'today') <> 'string' or known->>'today' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Invalid validator' using errcode = 'PT400';
    end if;
    perform (known->>'today')::date, (known->>'revision')::bigint;
  end if;

  -- Validate both selections even if the previous one belongs to another view.
  foreach selection in array array[
    query - 'known', known - array['pageUserId','household','revision','today']
  ] loop
    continue when selection is null;
    if selection->>'view' = 'summary' and selection - 'view' = '{}'::jsonb then
      continue;
    end if;
    if selection->>'view' is distinct from 'statement'
      or selection - array['view','month','page'] <> '{}'::jsonb
      or (selection ? 'month' and (jsonb_typeof(selection->'month') <> 'string'
          or selection->>'month' !~ '^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$'))
      or (selection ? 'page' and (jsonb_typeof(selection->'page') <> 'number'
          or selection->>'page' !~ '^[1-9][0-9]{0,7}$')) then
      raise exception 'Invalid selection' using errcode = 'PT400';
    end if;
  end loop;

  if query->>'view' = 'statement' then
    month_start := coalesce(((query->>'month') || '-01')::date,
                            date_trunc('month', local_today::timestamp)::date);
    if month_start > local_today then
      raise exception 'Future statement' using errcode = 'PT400';
    end if;
    period_end := least((month_start + interval '1 month')::date, local_today + 1);
    before_opening := effective is not null and effective >= period_end;
    page_number := coalesce((query->>'page')::integer, 1);
    skip_rows := (page_number - 1) * 25::bigint;
  end if;

  -- Polls that still match the exact authorized view never scan either ledger.
  if known = (query - 'known') || jsonb_build_object(
      'pageUserId', actor, 'household', target, 'revision', revision_text, 'today', local_today) then
    return jsonb_build_object('unchanged', true);
  end if;

  -- Inline the union so the aggregate can omit detail columns and the window
  -- can use the selected month's date range. Only posted activity counts.
  with activity as not materialized (
    select received_on as posted, save_order, id, version, created_by, kind,
           amount_cents::numeric as change, description, null::text as payee, null::text as category
      from public.income_payments
      where household_id = target and received_on between coalesce(effective, date '0001-01-01') and local_today
    union all
    select spent_on, save_order, id, version, created_by, 'expense',
           -amount_cents::numeric, null, payee, category::text
      from public.expenses
      where household_id = target and spent_on between coalesce(effective, date '0001-01-01') and local_today
  ), dated as not materialized (
    select *, posted >= month_start and posted < period_end as in_period from activity
  ), totals as (
    select coalesce(effective, min(posted)) as cash_start,
           initial + coalesce(sum(change), 0) as cash,
           initial + coalesce(sum(change) filter (where posted < month_start), 0) as carried,
           coalesce(sum(change) filter (where kind = 'salary' and in_period), 0) as salary,
           coalesce(sum(change) filter (where kind = 'extra' and in_period), 0) as extra,
           coalesce(sum(-change) filter (where kind = 'expense' and in_period), 0) as expenses
      from dated
  ), page as (
    -- The 26th row signals continuation and is excluded from the JSON array.
    select *, sum(change) over sequence as cumulative, row_number() over sequence as position
      from dated where in_period
      window sequence as (order by posted, save_order rows between unbounded preceding and current row)
      order by posted, save_order
      limit 26 offset skip_rows
  )
  select jsonb_build_object(
      'household', target, 'today', local_today, 'revision', revision_text, 'cashCents', cash::text,
      'opening', jsonb_build_object('date', cash_start, 'cents', initial::text,
        'assumed', effective is null, 'version', opening_version)
    ) || case when month_start is null then '{}'::jsonb else (
      select jsonb_build_object('statement', jsonb_build_object(
        'month', to_char(month_start, 'YYYY-MM'), 'page', page_number, 'hasMore', count(*) > 25,
        'beforeOpening', before_opening,
        'start', case when before_opening then null
                      when cash_start < period_end then greatest(month_start, cash_start)
                      else month_start end,
        'end', period_end - 1,
        'openingCents', case when not before_opening then carried::text end,
        'salaryCents', salary::text, 'extraCents', extra::text, 'incomeCents', (salary + extra)::text,
        'expensesCents', expenses::text,
        'closingCents', case when not before_opening then (carried + salary + extra - expenses)::text end,
        'rows', coalesce(jsonb_agg(
          jsonb_build_object(
            'id', id, 'version', version, 'date', posted, 'kind', kind,
            'author', case when created_by = actor then 'you' when created_by = owner then 'owner'
              else 'member ' || left(encode(sha256(convert_to(target::text || ':' || created_by::text, 'UTF8')), 'hex'), 8) end,
            'canEdit', actor = owner or actor = created_by,
            'changeCents', change::text, 'runningCents', (carried + cumulative)::text
          ) || case when kind = 'expense' then jsonb_build_object('payee', payee, 'category', category)
                    else jsonb_build_object('description', description) end
          order by position
        ) filter (where position <= skip_rows + 25), '[]'::jsonb)
      )) from page
    ) end into result
    from totals;
  return result;
exception when data_exception then
  raise exception 'Invalid snapshot query' using errcode = 'PT400';
end;
$$;

revoke all on function public.cash_snapshot(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.cash_snapshot(uuid,jsonb) to authenticated;
