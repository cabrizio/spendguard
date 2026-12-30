-- STABLE keeps the opening, revision and both balances on one snapshot.
create function public.preview_opening(target uuid, command jsonb)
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
    ) activity;

  return jsonb_build_object('currentCents', current_total::text, 'proposedCents', proposed_total::text,
    'version', opening_version, 'revision', current_revision::text, 'today', local_today);
exception when data_exception then
  raise exception 'Invalid opening' using errcode = 'PT400';
end;
$$;

-- Validate the wire shape before casting and canonicalize equivalent commands
-- before hashing. No mutable ledger state is consulted during normalization.
create function private.normalize_cash_write(action text, command jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  date_pattern constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
  required text[];
  allowed text[];
  note text;
begin
  case action
    when 'setOpening' then required := array['requestId','date','cents','expectedVersion','revision','today'];
    when 'createIncome' then required := array['requestId','id','date','kind','cents'];
    when 'updateIncome' then required := array['requestId','id','date','kind','cents','expectedVersion'];
    when 'deleteIncome' then required := array['requestId','id','expectedVersion'];
    else raise exception 'Invalid command' using errcode = 'PT400';
  end case;
  allowed := required;
  if action in ('createIncome','updateIncome') then
    allowed := array_append(allowed, 'description');
  end if;
  if jsonb_typeof(command) is distinct from 'object' or not command ?& required
    or command - allowed <> '{}'::jsonb
    or jsonb_typeof(command->'requestId') <> 'string' or command->>'requestId' !~* uuid_pattern then
    raise exception 'Invalid command' using errcode = 'PT400';
  end if;
  command := command || jsonb_build_object('requestId', (command->>'requestId')::uuid);

  if action <> 'createIncome' then
    if jsonb_typeof(command->'expectedVersion') <> 'number'
      or command->>'expectedVersion' !~ '^(0|[1-9][0-9]{0,9})$'
      or (action <> 'setOpening' and command->>'expectedVersion' = '0') then
      raise exception 'Invalid version' using errcode = 'PT400';
    end if;
    perform (command->>'expectedVersion')::integer;
  end if;
  if action <> 'deleteIncome' then
    if jsonb_typeof(command->'date') <> 'string' or command->>'date' !~ date_pattern
      or jsonb_typeof(command->'cents') <> 'string' or command->>'cents' !~ '^(0|-?[1-9][0-9]{0,8})$' then
      raise exception 'Invalid entry' using errcode = 'PT400';
    end if;
    perform (command->>'date')::date;
  end if;

  if action = 'setOpening' then
    if jsonb_typeof(command->'today') <> 'string' or command->>'today' !~ date_pattern
      or jsonb_typeof(command->'revision') <> 'string'
      or command->>'revision' !~ '^(0|[1-9][0-9]{0,18})$' then
      raise exception 'Invalid review' using errcode = 'PT400';
    end if;
    perform (command->>'today')::date, (command->>'revision')::bigint;
  else
    if jsonb_typeof(command->'id') <> 'string' or command->>'id' !~* uuid_pattern then
      raise exception 'Invalid payment' using errcode = 'PT400';
    end if;
    command := command || jsonb_build_object('id', (command->>'id')::uuid);
    if action <> 'deleteIncome' then
      if jsonb_typeof(command->'kind') <> 'string' or command->>'kind' not in ('salary','extra')
        or (command->>'cents')::integer <= 0
        or (command ? 'description' and jsonb_typeof(command->'description') <> 'string') then
        raise exception 'Invalid payment' using errcode = 'PT400';
      end if;
      note := nullif(regexp_replace(command->>'description', '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
      if char_length(note) > 80 then
        raise exception 'Invalid description' using errcode = 'PT400';
      end if;
      command := command || jsonb_build_object('description', note);
    end if;
  end if;
  return command;
exception when data_exception then
  raise exception 'Invalid command' using errcode = 'PT400';
end;
$$;

create function private.write_cash(target uuid, action text, command jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  request uuid;
  entry_key uuid;
  expected integer;
  new_version integer;
  receipt jsonb;
  is_owner boolean;
  local_today date;
  current_revision bigint;
begin
  -- Household RLS checks verified membership. Only the owner may confirm.
  select h.owner_id = auth.uid() into is_owner from public.households h where h.id = target;
  if not found or (action = 'setOpening' and not is_owner) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  command := private.normalize_cash_write(action, command);
  request := (command->>'requestId')::uuid;
  -- Locks and rechecks membership before replay, even for a deleted payment.
  receipt := private.cash_replay(target, request, action, command);
  if receipt is not null then
    return jsonb_build_object('requestId', request) || receipt;
  end if;

  expected := (command->>'expectedVersion')::integer;
  if action = 'setOpening' then
    entry_key := target;
    select (statement_timestamp() at time zone h.time_zone)::date, s.revision
      into local_today, current_revision
      from public.households h join public.cash_state s on s.household_id = h.id
      where h.id = target and h.owner_id = auth.uid();
    if not found then
      raise exception 'Access denied' using errcode = '42501';
    end if;
    if current_revision <> (command->>'revision')::bigint or local_today <> (command->>'today')::date then
      raise exception 'Stale review' using errcode = 'PT409';
    end if;
    if expected = 0 then
      insert into public.account_openings(household_id, effective_on, amount_cents)
        values (target, (command->>'date')::date, (command->>'cents')::integer)
        returning version into new_version;
    else
      update public.account_openings
        set effective_on = (command->>'date')::date, amount_cents = (command->>'cents')::integer
        where household_id = target and version = expected
        returning version into new_version;
    end if;
  else
    entry_key := (command->>'id')::uuid;
    if action <> 'createIncome' and not is_owner and exists (
      select from public.income_payments
        where household_id = target and id = entry_key and created_by <> auth.uid()
    ) then
      raise exception 'Access denied' using errcode = '42501';
    end if;
    case action
      when 'createIncome' then
        insert into public.income_payments(id, household_id, received_on, kind, amount_cents, description)
          values (entry_key, target, (command->>'date')::date, command->>'kind',
                  (command->>'cents')::integer, command->>'description')
          returning version into new_version;
      when 'updateIncome' then
        update public.income_payments
          set received_on = (command->>'date')::date, kind = command->>'kind',
              amount_cents = (command->>'cents')::integer, description = command->>'description'
          where household_id = target and id = entry_key and version = expected
          returning version into new_version;
      when 'deleteIncome' then
        delete from public.income_payments
          where household_id = target and id = entry_key and version = expected;
    end case;
  end if;
  if not found then
    raise exception 'Stale version' using errcode = 'PT409';
  end if;
  receipt := jsonb_build_object('key', entry_key, 'version', new_version);
  perform private.record_cash_request(target, request, action, command, receipt);
  return jsonb_build_object('requestId', request) || receipt;
exception
  when unique_violation then
    raise exception 'Entry conflict' using errcode = 'PT409';
  when check_violation or data_exception then
    raise exception 'Invalid entry' using errcode = 'PT400';
end;
$$;

revoke all on function private.normalize_cash_write(text,jsonb), private.write_cash(uuid,text,jsonb)
  from public, anon, authenticated;
grant execute on function private.normalize_cash_write(text,jsonb), private.write_cash(uuid,text,jsonb)
  to spendguard_cash_writer;

-- Expose only fixed actions under the restricted writer role.
create function public.set_opening(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_cash(target, 'setOpening', command);
$$;
create function public.create_income(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_cash(target, 'createIncome', command);
$$;
create function public.update_income(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_cash(target, 'updateIncome', command);
$$;
create function public.delete_income(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_cash(target, 'deleteIncome', command);
$$;

grant create on schema public to spendguard_cash_writer;
alter function public.set_opening(uuid,jsonb) owner to spendguard_cash_writer;
alter function public.create_income(uuid,jsonb) owner to spendguard_cash_writer;
alter function public.update_income(uuid,jsonb) owner to spendguard_cash_writer;
alter function public.delete_income(uuid,jsonb) owner to spendguard_cash_writer;
revoke create on schema public from spendguard_cash_writer;

revoke all on function public.preview_opening(uuid,jsonb), public.set_opening(uuid,jsonb),
  public.create_income(uuid,jsonb), public.update_income(uuid,jsonb), public.delete_income(uuid,jsonb)
  from public, anon, authenticated;
grant execute on function public.preview_opening(uuid,jsonb), public.set_opening(uuid,jsonb),
  public.create_income(uuid,jsonb), public.update_income(uuid,jsonb), public.delete_income(uuid,jsonb)
  to authenticated;
