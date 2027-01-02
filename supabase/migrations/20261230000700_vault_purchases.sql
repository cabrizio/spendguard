-- 003 T040: pay purchases from a vault, close and reopen vaults.
-- A purchase paid from a vault keeps its expense row and category budget but
-- draws on the vault, not the account (spec FR-005, FR-006, FR-007).

alter table public.expenses add column goal_vault_id uuid;
alter table public.expenses add constraint expenses_goal_vault_fkey
  foreign key (household_id, goal_vault_id) references public.goal_vaults(household_id, id);
create index expenses_by_goal_vault on public.expenses(household_id, goal_vault_id)
  where goal_vault_id is not null;

-- Only the vault writer may set or change the link. Clients and the legacy
-- expense writer keep their existing column grants, which exclude it.
grant insert(id, household_id, spent_on, category, payee, amount_cents, goal_vault_id),
  update(spent_on, category, payee, amount_cents, goal_vault_id, version)
  on public.expenses to spendguard_vault_writer;
create policy vault_edit_expense on public.expenses for update to spendguard_vault_writer
  using (household_id in (select id from public.households
    where owner_id = (select auth.uid()) or expenses.created_by = (select auth.uid())));

create or replace view public.goal_vault_holdings with (security_invoker = true) as
select v.household_id, v.id as goal_vault_id,
  v.starting_cents::bigint
    + coalesce((select sum(case when m.direction = 'in' then m.amount_cents else -m.amount_cents end)
        from public.goal_vault_moves m
        where m.household_id = v.household_id and m.goal_vault_id = v.id), 0)
    - coalesce((select sum(e.amount_cents) from public.expenses e
        where e.household_id = v.household_id and e.goal_vault_id = v.id), 0) as holding_cents
from public.goal_vaults v;

create or replace view public.household_accounts with (security_invoker = true) as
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
        where e.household_id = home.id and e.goal_vault_id is null
          and e.spent_on between home.start and home.today), 0)
    + coalesce((select sum(case when m.direction = 'in' then -m.amount_cents else m.amount_cents end)
        from public.goal_vault_moves m
        where m.household_id = home.id and m.kind <> 'closing_released'
          and m.moved_on between home.start and home.today), 0) as account_cents
from home;

-- Every path, including the legacy expense functions: a purchase linked to a
-- closed vault cannot be deleted, unlinked or change amount, and no vault may
-- go below zero. Date, payee and category stay editable.
create function private.guard_vault_purchase() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  vault uuid;
  holding bigint;
  previous bigint;
begin
  if tg_op in ('UPDATE', 'DELETE') and old.goal_vault_id is not null
     and (tg_op = 'DELETE' or new.goal_vault_id is distinct from old.goal_vault_id
          or new.amount_cents <> old.amount_cents)
     and exists (select from public.goal_vaults v where v.household_id = old.household_id
                 and v.id = old.goal_vault_id and v.status = 'closed') then
    raise exception 'vault_closed' using errcode = 'PT409', detail = '';
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.goal_vault_id is not null
     and (tg_op = 'INSERT' or new.goal_vault_id is distinct from old.goal_vault_id
          or new.amount_cents <> old.amount_cents)
     and exists (select from public.goal_vaults v where v.household_id = new.household_id
                 and v.id = new.goal_vault_id and v.status = 'closed') then
    raise exception 'vault_closed' using errcode = 'PT409', detail = '';
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.goal_vault_id is not null then
    select holding_cents into holding from public.goal_vault_holdings
      where household_id = new.household_id and goal_vault_id = new.goal_vault_id;
    if holding < 0 then
      previous := holding + new.amount_cents
        - case when tg_op = 'UPDATE' and old.goal_vault_id is not distinct from new.goal_vault_id
               then old.amount_cents else 0 end;
      raise exception 'exceeds_holding' using errcode = 'PT409', detail = greatest(previous, 0)::text;
    end if;
  end if;
  return null;
end;
$$;
revoke all on function private.guard_vault_purchase() from public, anon, authenticated;
create constraint trigger guard_vault_purchase after insert or update or delete on public.expenses
  for each row execute function private.guard_vault_purchase();

-- Purchases with an optional vault, with request replay like other commands.
create function private.write_purchase(target uuid, action text, command jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  household_owner uuid;
  request uuid;
  receipt jsonb;
  vault public.goal_vaults;
  existing public.expenses;
  entry uuid;
  new_version integer;
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  payee text;
  required text[] := array['requestId','id','date','category','payee','amountCents'];
begin
  select h.owner_id into household_owner from public.households h where h.id = target;
  if not found then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if action = 'updatePurchase' then
    required := array_append(required, 'expectedVersion');
  end if;
  if jsonb_typeof(command) is distinct from 'object'
    or not command ?& required
    or command - array['requestId','id','date','category','payee','amountCents','vault','expectedVersion'] <> '{}'::jsonb
    or (action = 'createPurchase' and command ? 'expectedVersion')
    or command->>'requestId' !~* uuid_pattern or command->>'id' !~* uuid_pattern
    or (command ? 'vault' and jsonb_typeof(command->'vault') <> 'null' and command->>'vault' !~* uuid_pattern)
    or command->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or command->>'amountCents' !~ '^[1-9][0-9]{0,8}$'
    or command->>'category' not in ('Housing','Groceries','Transport','Leisure','Other')
    or (command ? 'expectedVersion' and (jsonb_typeof(command->'expectedVersion') <> 'number'
        or command->>'expectedVersion' !~ '^[1-9][0-9]{0,9}$')) then
    raise exception 'Invalid purchase' using errcode = 'PT400';
  end if;
  payee := regexp_replace(command->>'payee', '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if char_length(payee) not between 1 and 80 then
    raise exception 'Invalid purchase' using errcode = 'PT400';
  end if;
  command := command || jsonb_build_object('payee', payee, 'requestId', (command->>'requestId')::uuid,
    'id', (command->>'id')::uuid);
  request := (command->>'requestId')::uuid;
  receipt := private.cash_replay(target, request, action, command);
  if receipt is not null then
    return jsonb_build_object('requestId', request) || receipt;
  end if;
  entry := (command->>'id')::uuid;

  if action = 'updatePurchase' then
    select * into existing from public.expenses e where e.household_id = target and e.id = entry;
    if not found then
      raise exception 'Stale version' using errcode = 'PT409';
    end if;
    if not (actor = household_owner or actor = existing.created_by) then
      raise exception 'Access denied' using errcode = '42501';
    end if;
  end if;
  -- Linking, unlinking or changing which vault pays needs withdrawal rights.
  if (command->>'vault') is distinct from existing.goal_vault_id::text
     and (command->>'vault' is not null or existing.goal_vault_id is not null) then
    for vault in select * from public.goal_vaults v where v.household_id = target
        and v.id in ((command->>'vault')::uuid, existing.goal_vault_id) loop
      if not (actor = household_owner or actor = vault.created_by) then
        raise exception 'Access denied' using errcode = '42501';
      end if;
    end loop;
    if command->>'vault' is not null and not exists (select from public.goal_vaults v
        where v.household_id = target and v.id = (command->>'vault')::uuid) then
      raise exception 'Vault unavailable' using errcode = 'PT409';
    end if;
  end if;

  if action = 'createPurchase' then
    insert into public.expenses(id, household_id, spent_on, category, payee, amount_cents, goal_vault_id)
      values (entry, target, (command->>'date')::date, (command->>'category')::public.budget_category,
        payee, (command->>'amountCents')::integer, (command->>'vault')::uuid)
      returning version into new_version;
  else
    update public.expenses e set spent_on = (command->>'date')::date,
        category = (command->>'category')::public.budget_category, payee = command->>'payee',
        amount_cents = (command->>'amountCents')::integer, goal_vault_id = (command->>'vault')::uuid,
        version = e.version + 1
      where e.household_id = target and e.id = entry
        and e.version = (command->>'expectedVersion')::integer
      returning version into new_version;
    if not found then
      raise exception 'Stale version' using errcode = 'PT409';
    end if;
  end if;
  receipt := jsonb_build_object('key', entry, 'version', new_version);
  perform private.record_cash_request(target, request, action, command, receipt);
  return jsonb_build_object('requestId', request) || receipt;
exception
  when unique_violation then
    raise exception 'Entry conflict' using errcode = 'PT409';
  when check_violation or data_exception or invalid_text_representation then
    raise exception 'Invalid purchase' using errcode = 'PT400';
end;
$$;

-- Close (returning or releasing the remainder) and reopen.
create function private.write_vault_lifecycle(target uuid, action text, command jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  household_owner uuid;
  request uuid;
  receipt jsonb;
  vault public.goal_vaults;
  holding bigint;
  new_version integer;
begin
  select h.owner_id into household_owner from public.households h where h.id = target;
  if not found then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  command := private.normalize_vault_write(action, command);
  request := (command->>'requestId')::uuid;
  receipt := private.cash_replay(target, request, action, command);
  if receipt is not null then
    return jsonb_build_object('requestId', request) || receipt;
  end if;
  select * into vault from public.goal_vaults v
    where v.household_id = target and v.id = (command->>'vault')::uuid;
  if not found or vault.version <> (command->>'expectedVersion')::integer then
    raise exception 'Stale version' using errcode = 'PT409';
  end if;
  if action = 'closeVault' then
    if not (actor = household_owner or actor = vault.created_by) then
      raise exception 'Access denied' using errcode = '42501';
    end if;
    if vault.status <> 'open' then
      perform private.vault_conflict('vault_closed');
    end if;
    holding := private.goal_vault_holding(target, vault.id);
    -- The closer reviewed an amount. If it changed, review again.
    if holding <> (command->>'holdingCents')::bigint then
      raise exception 'Stale review' using errcode = 'PT409';
    end if;
    if holding > 0 then
      insert into public.goal_vault_moves(id, household_id, goal_vault_id, direction, kind, moved_on, amount_cents)
        values (gen_random_uuid(), target, vault.id, 'out',
          'closing_' || (command->>'disposition'), (statement_timestamp() at time zone
            (select time_zone from public.households where id = target))::date, holding);
    end if;
    update public.goal_vaults v set status = 'closed', closed_at = clock_timestamp(), closed_by = actor,
        close_disposition = command->>'disposition'
      where v.household_id = target and v.id = vault.id returning version into new_version;
  else
    if actor <> household_owner then
      raise exception 'Access denied' using errcode = '42501';
    end if;
    if vault.status <> 'closed' then
      raise exception 'Stale version' using errcode = 'PT409';
    end if;
    if (select count(*) from public.goal_vaults v where v.household_id = target and v.status = 'open') >= 20 then
      perform private.vault_conflict('limit_reached');
    end if;
    update public.goal_vaults v set status = 'open', closed_at = null, closed_by = null
      where v.household_id = target and v.id = vault.id returning version into new_version;
  end if;
  receipt := jsonb_build_object('key', vault.id, 'version', new_version);
  perform private.record_cash_request(target, request, action, command, receipt);
  return jsonb_build_object('requestId', request) || receipt;
exception
  when unique_violation then
    raise exception 'name_taken' using errcode = 'PT409', detail = '';
end;
$$;

revoke all on function private.write_purchase(uuid,text,jsonb), private.write_vault_lifecycle(uuid,text,jsonb)
  from public, anon, authenticated;
grant execute on function private.write_purchase(uuid,text,jsonb), private.write_vault_lifecycle(uuid,text,jsonb)
  to spendguard_vault_writer;

create function public.create_purchase(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_purchase(target, 'createPurchase', command);
$$;
create function public.update_purchase(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_purchase(target, 'updatePurchase', command);
$$;
create function public.close_goal_vault(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_vault_lifecycle(target, 'closeVault', command);
$$;
create function public.reopen_goal_vault(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_vault_lifecycle(target, 'reopenVault', command);
$$;
grant create on schema public to spendguard_vault_writer;
alter function public.create_purchase(uuid,jsonb) owner to spendguard_vault_writer;
alter function public.update_purchase(uuid,jsonb) owner to spendguard_vault_writer;
alter function public.close_goal_vault(uuid,jsonb) owner to spendguard_vault_writer;
alter function public.reopen_goal_vault(uuid,jsonb) owner to spendguard_vault_writer;
revoke create on schema public from spendguard_vault_writer;
revoke all on function public.create_purchase(uuid,jsonb), public.update_purchase(uuid,jsonb),
  public.close_goal_vault(uuid,jsonb), public.reopen_goal_vault(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.create_purchase(uuid,jsonb), public.update_purchase(uuid,jsonb),
  public.close_goal_vault(uuid,jsonb), public.reopen_goal_vault(uuid,jsonb) to authenticated;

-- Reads: the account and statement skip vault purchases, vault history shows them.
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
          and goal_vault_id is null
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
      where household_id = target and goal_vault_id is null
        and spent_on between coalesce(effective, date '0001-01-01') and local_today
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
    -- 003: purchases paid from a goal vault never draw on the account, so
    -- they stay out of history, the three-month mean and current spending.
    select jsonb_build_object(
      'historyStart', least(effective,
        (select min(e.spent_on) from public.expenses e where e.household_id = target and e.goal_vault_id is null),
        (select min(i.received_on) from public.income_payments i where i.household_id = target)),
      'months', (
        select jsonb_agg(jsonb_build_object('month', to_char(s.first_day, 'YYYY-MM'),
          'expensesCents', (select coalesce(sum(e.amount_cents), 0)::text from public.expenses e
            where e.household_id = target and e.goal_vault_id is null and e.spent_on >= s.first_day
              and e.spent_on < (s.first_day + interval '1 month')::date))
          order by s.first_day)
        from generate_series(3, 1, -1) as g(back),
          lateral (select (current_start - make_interval(months => g.back))::date as first_day) s),
      'current', jsonb_build_object('month', to_char(current_start, 'YYYY-MM'),
        'salaryCents', (select coalesce(sum(i.amount_cents), 0)::text from public.income_payments i
          where i.household_id = target and i.kind = 'salary'
            and i.received_on between current_start and local_today),
        'expensesCents', (select coalesce(sum(e.amount_cents), 0)::text from public.expenses e
          where e.household_id = target and e.goal_vault_id is null and e.spent_on between current_start and local_today)),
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

create or replace function public.vault_snapshot(target uuid, query jsonb)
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
      union all
      -- 003 US3: purchases paid from this vault reduce it without a transfer.
      -- They are edited from the expense list, never from the vault.
      select 1, e.spent_on, e.save_order, e.id, e.version, e.created_by, 'purchase', 'out',
             -e.amount_cents::numeric, e.payee, null, false
        from public.expenses e
        where e.household_id = target and e.goal_vault_id = selected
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
            select from public.goal_vault_moves m where m.household_id = target and m.goal_vault_id = v.id)
            and not exists (select from public.expenses e
              where e.household_id = target and e.goal_vault_id = v.id))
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
