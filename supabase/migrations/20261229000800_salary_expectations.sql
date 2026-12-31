-- Owner estimates of take-home salary per household month. Absence means
-- unknown and an explicit zero is a saved estimate. Nothing here posts income.
create table public.salary_expectations (
  household_id uuid not null references public.households on delete cascade,
  month date not null check (isfinite(month) and month >= date '0001-01-01'
    and extract(day from month) = 1),
  amount_cents integer not null check (amount_cents between 0 and 999999999),
  version integer not null default 1 check (version > 0),
  primary key (household_id, month)
);

alter table public.salary_expectations enable row level security;
revoke all on public.salary_expectations from public, anon, authenticated;
grant select on public.salary_expectations to authenticated;
-- Household RLS checks verified identity and current membership.
create policy read_expectations on public.salary_expectations for select to authenticated
  using (household_id in (select id from public.households));

grant insert(household_id, month, amount_cents), update(amount_cents)
  on public.salary_expectations to spendguard_cash_writer;
create policy insert_expectation on public.salary_expectations for insert to spendguard_cash_writer
  with check (household_id in (select id from public.households where owner_id = (select auth.uid())));
create policy edit_expectation on public.salary_expectations for update to spendguard_cash_writer
  using (household_id in (select id from public.households where owner_id = (select auth.uid())));

-- Only this trigger advances the version. Writes compare it in the WHERE clause.
create function private.version_expectation() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.version := old.version + 1;
  return new;
end;
$$;
revoke all on function private.version_expectation() from public, anon, authenticated;
create trigger version_expectation before update on public.salary_expectations
  for each row execute function private.version_expectation();
-- Forecast readers poll by revision, so every saved estimate advances it.
create trigger advance_cash_revision after insert or update or delete on public.salary_expectations
  for each row execute function private.advance_cash_revision();

-- Validate and canonicalize before replay so equivalent retries share a digest.
create function private.write_expectation(target uuid, command jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  required constant text[] := array['requestId','month','cents','expectedVersion'];
  request uuid;
  target_month date;
  expected integer;
  new_version integer;
  receipt jsonb;
begin
  -- Household RLS checks verified membership. Only the owner may estimate.
  if not exists (select from public.households h where h.id = target and h.owner_id = auth.uid()) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if jsonb_typeof(command) is distinct from 'object' or not command ?& required
    or command - required <> '{}'::jsonb
    or jsonb_typeof(command->'requestId') <> 'string'
    or command->>'requestId' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or jsonb_typeof(command->'month') <> 'string'
    or command->>'month' !~ '^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$'
    or jsonb_typeof(command->'cents') <> 'string'
    or command->>'cents' !~ '^(0|[1-9][0-9]{0,8})$'
    or jsonb_typeof(command->'expectedVersion') <> 'number'
    or command->>'expectedVersion' !~ '^(0|[1-9][0-9]{0,9})$' then
    raise exception 'Invalid expectation' using errcode = 'PT400';
  end if;
  request := (command->>'requestId')::uuid;
  target_month := (command->>'month' || '-01')::date;
  expected := (command->>'expectedVersion')::integer;
  command := command || jsonb_build_object('requestId', request);

  -- Locks and rechecks membership before replay and version checks.
  receipt := private.cash_replay(target, request, 'setExpectation', command);
  if receipt is not null then
    return jsonb_build_object('requestId', request) || receipt;
  end if;

  if expected = 0 then
    insert into public.salary_expectations(household_id, month, amount_cents)
      values (target, target_month, (command->>'cents')::integer)
      returning version into new_version;
  else
    update public.salary_expectations set amount_cents = (command->>'cents')::integer
      where household_id = target and month = target_month and version = expected
      returning version into new_version;
  end if;
  if not found then
    raise exception 'Stale version' using errcode = 'PT409';
  end if;
  receipt := jsonb_build_object('key', command->>'month', 'version', new_version);
  perform private.record_cash_request(target, request, 'setExpectation', command, receipt);
  return jsonb_build_object('requestId', request) || receipt;
exception
  when unique_violation then
    raise exception 'Expectation conflict' using errcode = 'PT409';
  when check_violation or data_exception then
    raise exception 'Invalid expectation' using errcode = 'PT400';
end;
$$;
revoke all on function private.write_expectation(uuid,jsonb) from public, anon, authenticated;
grant execute on function private.write_expectation(uuid,jsonb) to spendguard_cash_writer;

create function public.set_expectation(target uuid, command jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select private.write_expectation(target, command);
$$;
grant create on schema public to spendguard_cash_writer;
alter function public.set_expectation(uuid,jsonb) owner to spendguard_cash_writer;
revoke create on schema public from spendguard_cash_writer;
revoke all on function public.set_expectation(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.set_expectation(uuid,jsonb) to authenticated;
