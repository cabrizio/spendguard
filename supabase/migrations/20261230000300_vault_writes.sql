-- 003 T020: vault commands. Each runs the 002 write sequence: lock the
-- household, check replay, validate, write, recheck holdings and the account,
-- and let the triggers advance the revision.

-- Receipts for vault commands share the 002 replay table.
alter table private.cash_requests drop constraint cash_requests_operation_check;
alter table private.cash_requests add constraint cash_requests_operation_check check (operation in (
  'setOpening', 'setExpectation', 'createIncome', 'updateIncome', 'deleteIncome', 'confirmImport',
  'createVault', 'updateVault', 'moveIn', 'moveOut', 'updateMove', 'deleteMove', 'deleteVault',
  'closeVault', 'reopenVault', 'createPurchase', 'updatePurchase'
));
alter table private.cash_requests drop constraint cash_requests_check;
alter table private.cash_requests add constraint cash_requests_check check (jsonb_typeof(result) = 'object' and
  case when operation = 'confirmImport' then
    result ?& array['saved','skipped'] and result - 'saved' - 'skipped' = '{}'::jsonb
    and jsonb_typeof(result->'saved') = 'number' and result->>'saved' ~ '^[1-9][0-9]{0,2}$'
    and jsonb_typeof(result->'skipped') = 'number' and result->>'skipped' ~ '^(0|[1-9][0-9]{0,2})$'
    and (result->>'saved')::numeric + (result->>'skipped')::numeric <= 500
  else
    result ?& array['key','version'] and result - 'key' - 'version' = '{}'::jsonb
    and jsonb_typeof(result->'key') = 'string'
    and case when operation = 'setExpectation' then result->>'key' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
        else result->>'key' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' end
    and case when operation in ('deleteIncome', 'deleteMove', 'deleteVault') then result->'version' = 'null'::jsonb
        else jsonb_typeof(result->'version') = 'number' and result->>'version' ~ '^[1-9][0-9]{0,9}$' end
  end);
grant select, insert on private.cash_requests to spendguard_vault_writer;
create policy read_own_vault_receipts on private.cash_requests for select to spendguard_vault_writer
  using (actor_id = (select auth.uid()) and household_id in (select id from public.households));
create policy record_own_vault_receipts on private.cash_requests for insert to spendguard_vault_writer
  with check (actor_id = (select auth.uid()) and household_id in (select id from public.households));
grant execute on function private.cash_digest(uuid,uuid,text,jsonb),
  private.cash_replay(uuid,uuid,text,jsonb),
  private.record_cash_request(uuid,uuid,text,jsonb,jsonb) to spendguard_vault_writer;

-- Validate the wire shape before casting and canonicalize before hashing.
create function private.normalize_vault_write(action text, command jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  date_pattern constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
  cents_pattern constant text := '^(0|[1-9][0-9]{0,8})$';
  required text[];
  optional text[] := '{}';
  field text;
  text_value text;
begin
  case action
    when 'createVault' then
      required := array['requestId','id','name','category','targetCents'];
      optional := array['targetOn','startingCents'];
    when 'updateVault' then
      required := array['requestId','vault','expectedVersion'];
      optional := array['name','category','targetCents','targetOn','startingCents'];
    when 'moveIn', 'moveOut' then
      required := array['requestId','id','vault','date','amountCents'];
      optional := array['note'];
    when 'updateMove' then
      required := array['requestId','move','expectedVersion','date','amountCents'];
      optional := array['note'];
    when 'deleteMove' then required := array['requestId','move','expectedVersion'];
    when 'deleteVault' then required := array['requestId','vault','expectedVersion'];
    when 'closeVault' then
      required := array['requestId','vault','expectedVersion','disposition','holdingCents'];
    when 'reopenVault' then required := array['requestId','vault','expectedVersion'];
    else raise exception 'Invalid command' using errcode = 'PT400';
  end case;
  if jsonb_typeof(command) is distinct from 'object' or not command ?& required
    or command - (required || optional) <> '{}'::jsonb then
    raise exception 'Invalid command' using errcode = 'PT400';
  end if;

  foreach field in array array['requestId','id','vault','move'] loop
    continue when not command ? field;
    if jsonb_typeof(command->field) <> 'string' or command->>field !~* uuid_pattern then
      raise exception 'Invalid command' using errcode = 'PT400';
    end if;
    command := command || jsonb_build_object(field, (command->>field)::uuid);
  end loop;
  if command ? 'expectedVersion' and (jsonb_typeof(command->'expectedVersion') <> 'number'
      or command->>'expectedVersion' !~ '^[1-9][0-9]{0,9}$') then
    raise exception 'Invalid version' using errcode = 'PT400';
  end if;
  perform (command->>'expectedVersion')::integer;

  foreach field in array array['targetCents','startingCents','amountCents','holdingCents'] loop
    continue when not command ? field;
    if jsonb_typeof(command->field) <> 'string' or command->>field !~ cents_pattern then
      raise exception 'Invalid amount' using errcode = 'PT400';
    end if;
  end loop;
  if (command ? 'targetCents' and command->>'targetCents' = '0')
    or (command ? 'amountCents' and command->>'amountCents' = '0') then
    raise exception 'Invalid amount' using errcode = 'PT400';
  end if;

  foreach field in array array['date','targetOn'] loop
    continue when not command ? field;
    if field = 'targetOn' and jsonb_typeof(command->field) = 'null' then continue; end if;
    if jsonb_typeof(command->field) <> 'string' or command->>field !~ date_pattern then
      raise exception 'Invalid date' using errcode = 'PT400';
    end if;
    perform (command->>field)::date;
  end loop;

  if command ? 'name' then
    text_value := regexp_replace(coalesce(command->>'name', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
    if jsonb_typeof(command->'name') <> 'string' or char_length(text_value) not between 1 and 60 then
      raise exception 'Invalid name' using errcode = 'PT400';
    end if;
    command := command || jsonb_build_object('name', text_value);
  end if;
  if command ? 'category' and (jsonb_typeof(command->'category') <> 'string'
      or command->>'category' not in ('holiday','home','car','emergency','education','other')) then
    raise exception 'Invalid category' using errcode = 'PT400';
  end if;
  if command ? 'note' then
    if jsonb_typeof(command->'note') not in ('string', 'null') then
      raise exception 'Invalid note' using errcode = 'PT400';
    end if;
    text_value := nullif(regexp_replace(coalesce(command->>'note', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
    if char_length(text_value) > 80 then
      raise exception 'Invalid note' using errcode = 'PT400';
    end if;
    command := command || jsonb_build_object('note', text_value);
  end if;
  if command ? 'disposition' and command->>'disposition' not in ('returned', 'released') then
    raise exception 'Invalid disposition' using errcode = 'PT400';
  end if;
  return command;
exception when data_exception then
  raise exception 'Invalid command' using errcode = 'PT400';
end;
$$;

-- Raise a safe reason code with at most one explanatory figure.
create function private.vault_conflict(reason text, figure numeric default null) returns void
language plpgsql volatile set search_path = '' as $$
begin
  raise exception '%', reason using errcode = 'PT409', detail = coalesce(figure::text, '');
end;
$$;

create function private.write_goal_vault(target uuid, action text, command jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  household_owner uuid;
  request uuid;
  receipt jsonb;
  vault public.goal_vaults;
  move public.goal_vault_moves;
  entry_key uuid;
  new_version integer;
  account_before numeric;
  account_after numeric;
  holding_before bigint;
  holding bigint;
  may_withdraw boolean;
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
  account_before := private.account_cents(target);

  -- Resolve the vault named by the command or by the move being changed.
  if command ? 'move' then
    select * into move from public.goal_vault_moves m
      where m.household_id = target and m.id = (command->>'move')::uuid;
    if not found then
      raise exception 'Move unavailable' using errcode = 'PT409';
    end if;
    select * into vault from public.goal_vaults v
      where v.household_id = target and v.id = move.goal_vault_id;
  elsif command ? 'vault' then
    select * into vault from public.goal_vaults v
      where v.household_id = target and v.id = (command->>'vault')::uuid;
    if not found then
      raise exception 'Vault unavailable' using errcode = 'PT409';
    end if;
  end if;
  may_withdraw := actor = household_owner or actor = vault.created_by;
  holding_before := private.goal_vault_holding(target, vault.id);

  case action
    when 'createVault' then
      if (select count(*) from public.goal_vaults v
          where v.household_id = target and v.status = 'open') >= 20 then
        perform private.vault_conflict('limit_reached');
      end if;
      entry_key := (command->>'id')::uuid;
      insert into public.goal_vaults(id, household_id, name, category, target_cents, target_on,
          starting_cents, starting_on)
        values (entry_key, target, command->>'name', (command->>'category')::public.goal_vault_category,
          (command->>'targetCents')::integer, (command->>'targetOn')::date,
          coalesce((command->>'startingCents')::integer, 0), current_date)
        returning version into new_version;

    when 'updateVault' then
      if not may_withdraw then
        raise exception 'Access denied' using errcode = '42501';
      end if;
      if vault.status <> 'open' then
        perform private.vault_conflict('vault_closed');
      end if;
      entry_key := vault.id;
      update public.goal_vaults v set
          name = coalesce(command->>'name', v.name),
          category = coalesce((command->>'category')::public.goal_vault_category, v.category),
          target_cents = coalesce((command->>'targetCents')::integer, v.target_cents),
          target_on = case when command ? 'targetOn' then (command->>'targetOn')::date else v.target_on end,
          starting_cents = coalesce((command->>'startingCents')::integer, v.starting_cents)
        where v.household_id = target and v.id = vault.id
          and v.version = (command->>'expectedVersion')::integer
        returning version into new_version;

    when 'moveIn', 'moveOut' then
      if vault.status <> 'open' then
        perform private.vault_conflict('vault_closed');
      end if;
      if action = 'moveOut' and not may_withdraw then
        raise exception 'Access denied' using errcode = '42501';
      end if;
      entry_key := (command->>'id')::uuid;
      insert into public.goal_vault_moves(id, household_id, goal_vault_id, direction, moved_on,
          amount_cents, note)
        values (entry_key, target, vault.id, case when action = 'moveIn' then 'in' else 'out' end,
          (command->>'date')::date, (command->>'amountCents')::integer, command->>'note')
        returning version into new_version;

    when 'updateMove', 'deleteMove' then
      if move.kind <> 'transfer' then
        perform private.vault_conflict('closing_move');
      end if;
      if vault.status <> 'open' then
        perform private.vault_conflict('vault_closed');
      end if;
      if not (actor = household_owner or actor = move.created_by)
         or (move.direction = 'out' and not may_withdraw) then
        raise exception 'Access denied' using errcode = '42501';
      end if;
      entry_key := move.id;
      if action = 'updateMove' then
        update public.goal_vault_moves m set moved_on = (command->>'date')::date,
            amount_cents = (command->>'amountCents')::integer, note = command->>'note'
          where m.household_id = target and m.id = move.id
            and m.version = (command->>'expectedVersion')::integer
          returning version into new_version;
      else
        delete from public.goal_vault_moves m
          where m.household_id = target and m.id = move.id
            and m.version = (command->>'expectedVersion')::integer;
      end if;

    when 'deleteVault' then
      if not may_withdraw then
        raise exception 'Access denied' using errcode = '42501';
      end if;
      if exists (select from public.goal_vault_moves m
          where m.household_id = target and m.goal_vault_id = vault.id) then
        perform private.vault_conflict('vault_has_moves');
      end if;
      entry_key := vault.id;
      delete from public.goal_vaults v
        where v.household_id = target and v.id = vault.id
          and v.version = (command->>'expectedVersion')::integer;
  end case;
  if not found then
    raise exception 'Stale version' using errcode = 'PT409';
  end if;

  -- Recheck the invariants on the committed state of this transaction.
  if action not in ('createVault', 'deleteVault') or command ? 'startingCents' then
    holding := private.goal_vault_holding(target, coalesce(vault.id, entry_key));
    if holding < 0 then
      perform private.vault_conflict('exceeds_holding', greatest(holding_before, 0));
    end if;
  end if;
  account_after := private.account_cents(target);
  if account_after < account_before and account_after < 0 then
    perform private.vault_conflict('exceeds_account', greatest(account_before, 0));
  end if;

  receipt := jsonb_build_object('key', entry_key,
    'version', case when action in ('deleteMove', 'deleteVault') then null else new_version end);
  perform private.record_cash_request(target, request, action, command, receipt);
  return jsonb_build_object('requestId', request) || receipt;
exception
  when unique_violation then
    if sqlerrm like '%goal_vaults_open_name%' then
      raise exception 'name_taken' using errcode = 'PT409', detail = '';
    end if;
    raise exception 'Entry conflict' using errcode = 'PT409';
  when check_violation or data_exception then
    raise exception 'Invalid entry' using errcode = 'PT400';
end;
$$;

revoke all on function private.normalize_vault_write(text,jsonb), private.vault_conflict(text,numeric),
  private.write_goal_vault(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function private.normalize_vault_write(text,jsonb), private.vault_conflict(text,numeric),
  private.write_goal_vault(uuid,text,jsonb) to spendguard_vault_writer;

-- Fixed public entry points under the restricted writer role.
create function public.create_goal_vault(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_goal_vault(target, 'createVault', command);
$$;
create function public.update_goal_vault(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_goal_vault(target, 'updateVault', command);
$$;
create function public.move_goal_vault(target uuid, command jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if command->>'direction' not in ('in', 'out') then
    raise exception 'Invalid command' using errcode = 'PT400';
  end if;
  return private.write_goal_vault(target,
    case when command->>'direction' = 'in' then 'moveIn' else 'moveOut' end, command - 'direction');
end;
$$;
create function public.update_goal_vault_move(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_goal_vault(target, 'updateMove', command);
$$;
create function public.delete_goal_vault_move(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_goal_vault(target, 'deleteMove', command);
$$;
create function public.delete_goal_vault(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_goal_vault(target, 'deleteVault', command);
$$;

grant create on schema public to spendguard_vault_writer;
alter function public.create_goal_vault(uuid,jsonb) owner to spendguard_vault_writer;
alter function public.update_goal_vault(uuid,jsonb) owner to spendguard_vault_writer;
alter function public.move_goal_vault(uuid,jsonb) owner to spendguard_vault_writer;
alter function public.update_goal_vault_move(uuid,jsonb) owner to spendguard_vault_writer;
alter function public.delete_goal_vault_move(uuid,jsonb) owner to spendguard_vault_writer;
alter function public.delete_goal_vault(uuid,jsonb) owner to spendguard_vault_writer;
revoke create on schema public from spendguard_vault_writer;

revoke all on function public.create_goal_vault(uuid,jsonb), public.update_goal_vault(uuid,jsonb),
  public.move_goal_vault(uuid,jsonb), public.update_goal_vault_move(uuid,jsonb),
  public.delete_goal_vault_move(uuid,jsonb), public.delete_goal_vault(uuid,jsonb)
  from public, anon, authenticated;
grant execute on function public.create_goal_vault(uuid,jsonb), public.update_goal_vault(uuid,jsonb),
  public.move_goal_vault(uuid,jsonb), public.update_goal_vault_move(uuid,jsonb),
  public.delete_goal_vault_move(uuid,jsonb), public.delete_goal_vault(uuid,jsonb)
  to authenticated;
