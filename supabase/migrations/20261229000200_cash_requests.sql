-- Successful commands only. Keep the receipt small even if a future RPC
-- accidentally passes an entire result row to the recorder.
create table private.cash_requests (
  household_id uuid not null references public.households on delete cascade,
  actor_id uuid not null references auth.users,
  request_id uuid not null,
  operation text not null check (operation in (
    'setOpening', 'setExpectation', 'createIncome', 'updateIncome', 'deleteIncome', 'confirmImport'
  )),
  command_digest bytea not null check (octet_length(command_digest) = 32),
  result jsonb not null,
  primary key (household_id, actor_id, request_id),
  check (jsonb_typeof(result) = 'object' and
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
      and case when operation = 'deleteIncome' then result->'version' = 'null'::jsonb
          else jsonb_typeof(result->'version') = 'number' and result->>'version' ~ '^[1-9][0-9]{0,9}$' end
    end)
);
alter table private.cash_requests enable row level security;
revoke all on private.cash_requests from public, anon, authenticated;
grant select, insert on private.cash_requests to spendguard_cash_writer;
create policy read_own_receipts on private.cash_requests for select to spendguard_cash_writer
  using (actor_id = (select auth.uid()) and household_id in (select id from public.households));
create policy record_own_receipts on private.cash_requests for insert to spendguard_cash_writer
  with check (actor_id = (select auth.uid()) and household_id in (select id from public.households));

-- RPCs pass validated, normalized fields including entry keys and expected
-- versions. JSONB canonicalizes object keys but preserves selection order.
create function private.cash_digest(target uuid, request uuid, action text, command jsonb)
returns bytea language sql stable security invoker set search_path = '' as $$
  select sha256(convert_to(jsonb_build_array(target, auth.uid(), request, action, command)::text,'UTF8'));
$$;

-- Call at the start of the transaction, before checking mutable versions.
-- A NULL receipt means the caller holds the lock and can attempt a new write.
create function private.cash_replay(target uuid, request uuid, action text, command jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  receipt private.cash_requests;
begin
  if not private.lock_cash_household(target) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if request is null or action is null or jsonb_typeof(command) is distinct from 'object' then
    raise exception 'Invalid command' using errcode = 'PT400';
  end if;
  select * into receipt from private.cash_requests r
    where r.household_id = target and r.actor_id = auth.uid() and r.request_id = request;
  if not found then return null; end if;
  if receipt.operation <> action or
     receipt.command_digest <> private.cash_digest(target, request, action, command) then
    raise exception 'Request conflict' using errcode = 'PT409';
  end if;
  return receipt.result;
end;
$$;

-- Record only after a successful write, in the same transaction. A duplicate
-- here must abort the write, never replace the original receipt.
create function private.record_cash_request(target uuid, request uuid, action text, command jsonb, outcome jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if private.cash_replay(target, request, action, command) is not null then
    raise exception 'Request conflict' using errcode = 'PT409';
  end if;
  insert into private.cash_requests(household_id, actor_id, request_id, operation, command_digest, result)
    values (target, auth.uid(), request, action, private.cash_digest(target, request, action, command), outcome);
end;
$$;

revoke all on function private.cash_digest(uuid,uuid,text,jsonb),
  private.cash_replay(uuid,uuid,text,jsonb),
  private.record_cash_request(uuid,uuid,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function private.cash_digest(uuid,uuid,text,jsonb),
  private.cash_replay(uuid,uuid,text,jsonb),
  private.record_cash_request(uuid,uuid,text,jsonb,jsonb) to spendguard_cash_writer;
