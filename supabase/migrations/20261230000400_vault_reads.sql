-- 003 T021: vault reads. The account snapshot and the opening preview now
-- count transfers to and from vaults, and vault_snapshot serves /vaults.

create or replace function public.preview_opening(target uuid, command jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  local_today date;
  current_start date;
  proposed_start date;
  opening_cents integer;
  opening_version integer;
  current_revision bigint;
  current_total numeric;
  proposed_total numeric;
begin
  select (statement_timestamp() at time zone h.time_zone)::date,
         o.effective_on, coalesce(o.amount_cents, 0), coalesce(o.version, 0), s.revision
    into local_today, current_start, opening_cents, opening_version, current_revision
    from public.households h
    join public.cash_state s on s.household_id = h.id
    left join public.account_openings o on o.household_id = h.id
    where h.id = target and h.owner_id = auth.uid();
  if not found then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  if jsonb_typeof(command) is distinct from 'object'
    or jsonb_typeof(command->'date') is distinct from 'string'
    or jsonb_typeof(command->'cents') is distinct from 'string'
    or command - 'date' - 'cents' <> '{}'::jsonb
    or command->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or command->>'cents' !~ '^(0|-?[1-9][0-9]{0,8})$' then
    raise exception 'Invalid opening' using errcode = 'PT400';
  end if;
  proposed_start := (command->>'date')::date;
  if proposed_start > local_today then
    raise exception 'Invalid opening' using errcode = 'PT400';
  end if;

  -- Without an explicit opening every posted entry contributes to current cash.
  select opening_cents + coalesce(sum(change) filter (where posted >= current_start or current_start is null), 0),
         (command->>'cents')::integer + coalesce(sum(change) filter (where posted >= proposed_start), 0)
    into current_total, proposed_total
    from (
      select received_on as posted, amount_cents::numeric as change
        from public.income_payments where household_id = target and received_on <= local_today
      union all
      select spent_on, -amount_cents::numeric
        from public.expenses where household_id = target and spent_on <= local_today
      union all
      select moved_on, case when direction = 'in' then -amount_cents else amount_cents end::numeric
        from public.goal_vault_moves
        where household_id = target and kind <> 'closing_released' and moved_on <= local_today
    ) activity;

  return jsonb_build_object('currentCents', current_total::text, 'proposedCents', proposed_total::text,
    'version', opening_version, 'revision', current_revision::text, 'today', local_today);
exception when data_exception then
  raise exception 'Invalid opening' using errcode = 'PT400';
end;
$$;


create or replace function public.cash_snapshot(target uuid, query jsonb)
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
  current_start date;
  forecast jsonb;
  saved numeric;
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
    -- 003: only the literal "vaults": true adds savedCents and combinedCents,
    -- so builds before 003 keep the exact 002 shape for households without
    -- vaults and stay a safe rollback target.
    if selection ? 'vaults' and selection->'vaults' <> 'true'::jsonb then
      raise exception 'Invalid selection' using errcode = 'PT400';
    end if;
    if selection->>'view' = 'summary' and selection - array['view','vaults'] = '{}'::jsonb then
      continue;
    end if;
    if selection->>'view' is distinct from 'statement'
      or selection - array['view','month','page','forecast','vaults'] <> '{}'::jsonb
      -- Only the literal true opts in. Absence keeps the pre-US3 statement.
      or (selection ? 'forecast' and selection->'forecast' <> 'true'::jsonb)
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

  if query->'vaults' = 'true'::jsonb then
    select coalesce(sum(b.holding_cents), 0) into saved
      from public.goal_vaults v join public.goal_vault_holdings b
        on b.household_id = v.household_id and b.goal_vault_id = v.id
      where v.household_id = target and v.status = 'open';
  end if;

  -- Inline the union so the aggregate can omit detail columns and the window
  -- can use the selected month's date range. Only posted activity counts.
  with activity as not materialized (
    select received_on as posted, save_order, id, version, created_by, kind,
           amount_cents::numeric as change, description, null::text as payee, null::text as category,
           null::text as vault_name, null::text as direction
      from public.income_payments
      where household_id = target and received_on between coalesce(effective, date '0001-01-01') and local_today
    union all
    select spent_on, save_order, id, version, created_by, 'expense',
           -amount_cents::numeric, null, payee, category::text, null, null
      from public.expenses
      where household_id = target and spent_on between coalesce(effective, date '0001-01-01') and local_today
    union all
    -- 003: a move into a vault leaves the account and a move out returns to
    -- it. A released close never touches the account.
    select m.moved_on, m.save_order, m.id, m.version, m.created_by, 'transfer',
           case when m.direction = 'in' then -m.amount_cents else m.amount_cents end::numeric,
           m.note, null, null, v.name, m.direction
      from public.goal_vault_moves m
      join public.goal_vaults v on v.household_id = m.household_id and v.id = m.goal_vault_id
      where m.household_id = target and m.kind <> 'closing_released'
        and m.moved_on between coalesce(effective, date '0001-01-01') and local_today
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
    ) || case when query->'vaults' = 'true'::jsonb then jsonb_build_object(
      'savedCents', saved::text, 'combinedCents', (cash + saved)::text) else '{}'::jsonb end
      || case when month_start is null then '{}'::jsonb else (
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
                    when kind = 'transfer' then jsonb_build_object('vaultName', vault_name,
                      'direction', direction, 'description', description)
                    else jsonb_build_object('description', description) end
          order by position
        ) filter (where position <= skip_rows + 25), '[]'::jsonb)
      )) from page
    ) end into result
    from totals;

  if month_start is not null and query->'forecast' = 'true'::jsonb then
    current_start := date_trunc('month', local_today::timestamp)::date;
    -- Purchases before an explicit opening still count toward history.
    select jsonb_build_object(
      'historyStart', least(effective,
        (select min(e.spent_on) from public.expenses e where e.household_id = target),
        (select min(i.received_on) from public.income_payments i where i.household_id = target)),
      'months', (
        select jsonb_agg(jsonb_build_object('month', to_char(s.first_day, 'YYYY-MM'),
          'expensesCents', (select coalesce(sum(e.amount_cents), 0)::text from public.expenses e
            where e.household_id = target and e.spent_on >= s.first_day
              and e.spent_on < (s.first_day + interval '1 month')::date))
          order by s.first_day)
        from generate_series(3, 1, -1) as g(back),
          lateral (select (current_start - make_interval(months => g.back))::date as first_day) s),
      'current', jsonb_build_object('month', to_char(current_start, 'YYYY-MM'),
        'salaryCents', (select coalesce(sum(i.amount_cents), 0)::text from public.income_payments i
          where i.household_id = target and i.kind = 'salary'
            and i.received_on between current_start and local_today),
        'expensesCents', (select coalesce(sum(e.amount_cents), 0)::text from public.expenses e
          where e.household_id = target and e.spent_on between current_start and local_today)),
      'expectations', (
        select jsonb_object_agg(s.slot, jsonb_build_object('month', to_char(s.first_day, 'YYYY-MM'),
          'cents', x.amount_cents::text, 'version', coalesce(x.version, 0)))
        from (values ('current', current_start),
                     ('next', (current_start + interval '1 month')::date)) as s(slot, first_day)
        left join public.salary_expectations x on x.household_id = target and x.month = s.first_day)
    ) into forecast;
    result := result || jsonb_build_object('forecast', forecast);
  end if;
  return result;
exception when data_exception then
  raise exception 'Invalid snapshot query' using errcode = 'PT400';
end;
$$;


create function public.vault_snapshot(target uuid, query jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  owner uuid;
  local_today date;
  revision_text text;
  known jsonb := query->'known';
  selection jsonb;
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  selected uuid;
  page_number integer;
  skip_rows bigint;
  account numeric;
  saved numeric;
  vault public.goal_vaults;
  detail jsonb;
  result jsonb;
begin
  select h.owner_id, (statement_timestamp() at time zone h.time_zone)::date, s.revision::text
    into owner, local_today, revision_text
    from public.households h join public.cash_state s on s.household_id = h.id
    where h.id = target;
  if not found then return null; end if;

  if jsonb_typeof(query) is distinct from 'object' then
    raise exception 'Invalid query' using errcode = 'PT400';
  end if;
  if known is not null and (jsonb_typeof(known) <> 'object'
      or not known ?& array['pageUserId','household','revision','today']
      or jsonb_typeof(known->'revision') <> 'string' or known->>'revision' !~ '^(0|[1-9][0-9]{0,18})$'
      or jsonb_typeof(known->'today') <> 'string' or known->>'today' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
    raise exception 'Invalid validator' using errcode = 'PT400';
  end if;
  foreach selection in array array[
    query - 'known', known - array['pageUserId','household','revision','today']
  ] loop
    continue when selection is null;
    if selection - array['vault','page'] <> '{}'::jsonb
      or (selection ? 'vault' and (jsonb_typeof(selection->'vault') <> 'string'
          or selection->>'vault' !~* uuid_pattern))
      or (selection ? 'page' and (not selection ? 'vault' or jsonb_typeof(selection->'page') <> 'number'
          or selection->>'page' !~ '^[1-9][0-9]{0,7}$')) then
      raise exception 'Invalid selection' using errcode = 'PT400';
    end if;
  end loop;

  if known = (query - 'known') || jsonb_build_object(
      'pageUserId', actor, 'household', target, 'revision', revision_text, 'today', local_today) then
    return jsonb_build_object('unchanged', true);
  end if;

  if query ? 'vault' then
    selected := (query->>'vault')::uuid;
    select * into vault from public.goal_vaults v where v.household_id = target and v.id = selected;
    -- An unknown or foreign vault looks exactly like an inaccessible household.
    if not found then return null; end if;
    page_number := coalesce((query->>'page')::integer, 1);
    skip_rows := (page_number - 1) * 25::bigint;
  end if;

  select account_cents into account from public.household_accounts where household_id = target;
  select coalesce(sum(b.holding_cents), 0) into saved
    from public.goal_vaults v join public.goal_vault_holdings b
      on b.household_id = v.household_id and b.goal_vault_id = v.id
    where v.household_id = target and v.status = 'open';

  if selected is not null then
    with history as (
      select 0 as rank, vault.starting_on as dated, 0::bigint as save_order, vault.id as id,
             vault.version as version, vault.created_by as created_by, 'starting'::text as kind,
             'in'::text as direction, vault.starting_cents::numeric as change, null::text as note,
             null::text as disposition, false as editable
        where vault.starting_cents > 0
      union all
      select 1, m.moved_on, m.save_order, m.id, m.version, m.created_by,
             case when m.kind = 'transfer' then 'move' else 'closing' end, m.direction,
             case when m.direction = 'in' then m.amount_cents else -m.amount_cents end::numeric, m.note,
             case m.kind when 'closing_returned' then 'returned' when 'closing_released' then 'released' end,
             m.kind = 'transfer' and vault.status = 'open'
               and (actor = owner or actor = m.created_by)
               and (m.direction = 'in' or actor = owner or actor = vault.created_by)
        from public.goal_vault_moves m
        where m.household_id = target and m.goal_vault_id = selected
    ), page as (
      select *, sum(change) over sequence as holding_after, row_number() over sequence as position
        from history
        window sequence as (order by rank, dated, save_order rows between unbounded preceding and current row)
        order by rank, dated, save_order
        limit 26 offset skip_rows
    )
    select jsonb_build_object('vault', selected, 'page', page_number, 'hasMore', count(*) > 25,
        'rows', coalesce(jsonb_agg(jsonb_build_object(
          'kind', kind, 'id', id, 'version', version, 'date', dated, 'direction', direction,
          'amountCents', abs(change)::text, 'holdingAfterCents', holding_after::text,
          'note', note, 'disposition', disposition, 'canEdit', editable,
          'author', case when created_by = actor then 'you' when created_by = owner then 'owner'
            else 'member ' || left(encode(sha256(convert_to(target::text || ':' || created_by::text, 'UTF8')), 'hex'), 8) end
        ) order by position) filter (where position <= skip_rows + 25), '[]'::jsonb))
      into detail from page;
  end if;

  select jsonb_build_object(
      'household', target, 'today', local_today, 'revision', revision_text,
      'accountCents', account::text, 'savedCents', saved::text, 'combinedCents', (account + saved)::text,
      'openCount', count(*) filter (where v.status = 'open'), 'openLimit', 20,
      'vaults', coalesce(jsonb_agg(jsonb_build_object(
        'id', v.id, 'version', v.version, 'name', v.name, 'category', v.category,
        'status', v.status, 'targetCents', v.target_cents::text, 'targetOn', v.target_on,
        'startingCents', v.starting_cents::text, 'startingOn', v.starting_on,
        'holdingCents', b.holding_cents::text,
        'closeDisposition', v.close_disposition,
        'createdBy', case when v.created_by = actor then 'you' when v.created_by = owner then 'owner'
          else 'member ' || left(encode(sha256(convert_to(target::text || ':' || v.created_by::text, 'UTF8')), 'hex'), 8) end,
        'can', jsonb_build_object(
          'moveIn', v.status = 'open',
          'moveOut', v.status = 'open' and (actor = owner or actor = v.created_by),
          'payFrom', v.status = 'open' and (actor = owner or actor = v.created_by),
          'edit', v.status = 'open' and (actor = owner or actor = v.created_by),
          'close', v.status = 'open' and (actor = owner or actor = v.created_by),
          'reopen', v.status = 'closed' and actor = owner,
          'delete', (actor = owner or actor = v.created_by) and not exists (
            select from public.goal_vault_moves m where m.household_id = target and m.goal_vault_id = v.id))
      ) order by v.status desc, lower(v.name), v.id), '[]'::jsonb)
    ) || case when detail is null then '{}'::jsonb else jsonb_build_object('detail', detail) end
    into result
    from public.goal_vaults v join public.goal_vault_holdings b
      on b.household_id = v.household_id and b.goal_vault_id = v.id
    where v.household_id = target;
  return result;
exception when data_exception then
  raise exception 'Invalid vault query' using errcode = 'PT400';
end;
$$;

revoke all on function public.vault_snapshot(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.vault_snapshot(uuid,jsonb) to authenticated;
