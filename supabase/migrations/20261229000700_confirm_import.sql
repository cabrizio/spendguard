-- The writer inherits authenticated expense inserts and household RLS.
-- One RPC transaction covers every source, entry, counter and receipt.
create function public.confirm_import(target uuid, command jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  fields constant text[] := array['requestId','today','revision','candidateCount','rows'];
  common constant text[] := array['id','sourceToken','date','cents','kind','distinct'];
  request uuid;
  receipt jsonb;
  selected jsonb := command->'rows';
  total integer;
  item jsonb;
  keys jsonb;
  review jsonb;
  unique_tokens integer;
begin
  if not exists (select from public.households where id = target) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if jsonb_typeof(command) is distinct from 'object' or not command ?& fields or command - fields <> '{}'::jsonb
    or jsonb_typeof(command->'requestId') <> 'string'
    or command->>'requestId' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or jsonb_typeof(command->'revision') <> 'string' or command->>'revision' !~ '^(0|[1-9][0-9]{0,18})$'
    or jsonb_typeof(command->'today') <> 'string' or command->>'today' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or jsonb_typeof(command->'candidateCount') <> 'number' or command->>'candidateCount' !~ '^[1-9][0-9]{0,2}$'
    or jsonb_typeof(selected) <> 'array' then
    raise exception 'Invalid import' using errcode = 'PT400';
  end if;
  request := (command->>'requestId')::uuid;
  total := (command->>'candidateCount')::integer;
  perform (command->>'today')::date, (command->>'revision')::bigint;
  if total > 500 or jsonb_array_length(selected) not between 1 and total then
    raise exception 'Invalid row count' using errcode = 'PT400';
  end if;

  -- Lock and reauthorize before replay. JSONB preserves source order in the digest.
  receipt := private.cash_replay(target, request, 'confirmImport', command);
  if receipt is not null then
    return receipt || jsonb_build_object('requestId', request);
  end if;

  for item in select value from jsonb_array_elements(selected) loop
    if jsonb_typeof(item) <> 'object' or not item ?& common
      or jsonb_typeof(item->'distinct') <> 'boolean' or jsonb_typeof(item->'kind') <> 'string' then
      raise exception 'Invalid row' using errcode = 'PT400';
    end if;
    if item->>'kind' = 'expense' then
      if item - common - 'payee' - 'category' <> '{}'::jsonb
        or jsonb_typeof(item->'category') is distinct from 'string'
        or jsonb_typeof(item->'payee') is distinct from 'string'
        or char_length(regexp_replace(item->>'payee','^[[:space:]]+|[[:space:]]+$','','g')) not between 1 and 80 then
        raise exception 'Invalid expense' using errcode = 'PT400';
      end if;
      perform (item->>'category')::public.budget_category;
    elsif item->>'kind' in ('salary','extra') then
      if item - common - 'description' <> '{}'::jsonb
        or (item ? 'description' and (jsonb_typeof(item->'description') <> 'string'
          or char_length(regexp_replace(item->>'description','^[[:space:]]+|[[:space:]]+$','','g')) > 80)) then
        raise exception 'Invalid payment' using errcode = 'PT400';
      end if;
    else
      raise exception 'Invalid classification' using errcode = 'PT400';
    end if;
  end loop;

  -- Reuse the preview's key validation and compare against both ledgers and
  -- all other selections under the household lock, before inserting anything.
  select count(distinct r->>'sourceToken'), jsonb_agg(jsonb_build_object(
    'rowId', r->'id', 'sourceToken', r->'sourceToken', 'date', r->'date', 'cents', r->'cents',
    'direction', case when r->>'kind' = 'expense' then 'debit' else 'credit' end
  ) order by pos) into unique_tokens, keys from jsonb_array_elements(selected) with ordinality as rows(r,pos);
  if unique_tokens <> jsonb_array_length(selected) then
    raise exception 'Repeated source' using errcode = 'PT400';
  end if;
  review := public.import_matches(target, jsonb_build_object('candidates', keys));
  if review->'today' <> command->'today' or review->'revision' <> command->'revision' then
    raise exception 'Review expired' using errcode = 'PT409';
  end if;
  if exists (select from jsonb_array_elements(selected) r where r->>'date' > review->>'today') then
    raise exception 'Future entry' using errcode = 'PT400';
  end if;
  if exists (
    select from jsonb_array_elements(review->'results') with ordinality as matches(m,pos)
    where m->>'status' = 'imported' or
      (m->>'status' = 'possible' and selected->(pos::int - 1)->'distinct' <> 'true'::jsonb)
  ) then
    raise exception 'Review matches' using errcode = 'PT409';
  end if;

  for item in select value from jsonb_array_elements(selected) loop
    insert into private.import_sources(household_id, source_token, entry_kind, entry_id)
      values (target, item->>'sourceToken', item->>'kind', (item->>'id')::uuid);
    if item->>'kind' = 'expense' then
      insert into public.expenses(id, household_id, spent_on, category, payee, amount_cents)
        values ((item->>'id')::uuid, target, (item->>'date')::date,
          (item->>'category')::public.budget_category, item->>'payee', (item->>'cents')::integer);
    else
      insert into public.income_payments(id, household_id, received_on, kind, description, amount_cents)
        values ((item->>'id')::uuid, target, (item->>'date')::date,
          item->>'kind', item->>'description', (item->>'cents')::integer);
    end if;
  end loop;
  receipt := jsonb_build_object('saved', unique_tokens, 'skipped', total - unique_tokens);
  perform private.record_cash_request(target, request, 'confirmImport', command, receipt);
  return receipt || jsonb_build_object('requestId', request);
exception
  when unique_violation then raise exception 'Import conflict' using errcode = 'PT409';
  when check_violation or data_exception then raise exception 'Invalid import' using errcode = 'PT400';
end;
$$;

grant create on schema public to spendguard_cash_writer;
alter function public.confirm_import(uuid,jsonb) owner to spendguard_cash_writer;
revoke create on schema public from spendguard_cash_writer;
revoke all on function public.confirm_import(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.confirm_import(uuid,jsonb) to authenticated;
