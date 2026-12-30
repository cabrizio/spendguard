-- An imported row remains claimed even if its ledger entry is edited or
-- deleted. Only deleting the household removes its claims.
create table private.import_sources (
  household_id uuid not null references public.households on delete cascade,
  source_token text not null check (source_token ~ '^[0-9a-f]{64}$'),
  entry_kind text not null check (entry_kind in ('expense', 'salary', 'extra')),
  entry_id uuid not null,
  primary key (household_id, source_token)
);
alter table private.import_sources enable row level security;
revoke all on private.import_sources from public, anon, authenticated;
grant select(household_id, source_token), insert on private.import_sources to spendguard_cash_writer;
create policy read_import_sources on private.import_sources for select to spendguard_cash_writer
  using (household_id in (select id from public.households));
create policy claim_import_source on private.import_sources for insert to spendguard_cash_writer
  with check (household_id in (select id from public.households));

-- Only the restricted, RLS-bound role can read private claims. STABLE keeps
-- authorization, the household clock, revision and all matches on one snapshot.
create function public.import_matches(target uuid, query jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  fields constant text[] := array['rowId','sourceToken','date','direction','cents'];
  candidates jsonb := query->'candidates';
  context jsonb;
  results jsonb;
  unique_rows integer;
begin
  select jsonb_build_object(
      'revision', s.revision::text,
      'today', (statement_timestamp() at time zone h.time_zone)::date,
      'openingDate', o.effective_on)
    into context
    from public.households h
    join public.cash_state s on s.household_id = h.id
    left join public.account_openings o on o.household_id = h.id
    where h.id = target;
  if not found then
    raise exception 'Access denied' using errcode = '42501';
  end if;

  if jsonb_typeof(query) is distinct from 'object' or query - 'candidates' <> '{}'::jsonb
    or jsonb_typeof(candidates) is distinct from 'array' or jsonb_array_length(candidates) > 500 then
    raise exception 'Invalid match request' using errcode = 'PT400';
  end if;

  if exists (
    select from jsonb_array_elements(candidates) as item(k)
    where jsonb_typeof(k) <> 'object' or not k ?& fields or k - fields <> '{}'::jsonb
      or jsonb_typeof(k->'rowId') <> 'string'
      or k->>'rowId' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or jsonb_typeof(k->'sourceToken') <> 'string' or k->>'sourceToken' !~ '^[0-9a-f]{64}$'
      or jsonb_typeof(k->'date') <> 'string' or k->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or jsonb_typeof(k->'direction') <> 'string' or k->>'direction' not in ('debit','credit')
      or jsonb_typeof(k->'cents') <> 'string' or k->>'cents' !~ '^[1-9][0-9]{0,8}$'
  ) then
    raise exception 'Invalid match key' using errcode = 'PT400';
  end if;

  -- Match the full ledger, including activity before an explicit opening.
  -- Count peers before classifying exact claims so every other copy is flagged.
  with keys as (
    select pos, k->>'rowId' as row_id, k->>'sourceToken' as token,
           (k->>'date')::date as posted, k->>'direction' as direction,
           (k->>'cents')::integer as cents
      from jsonb_array_elements(candidates) with ordinality as item(k, pos)
  ), reviewed as (
    select *, count(*) over (partition by posted, direction, cents) as copies from keys
  )
  select count(distinct r.row_id::uuid),
         coalesce(jsonb_agg(jsonb_build_object('rowId', r.row_id, 'status', case
           when exists (select from private.import_sources
                        where household_id = target and source_token = r.token) then 'imported'
           when r.copies > 1 then 'possible'
           when r.direction = 'debit' and exists (
             select from public.expenses
             where household_id = target and spent_on = r.posted and amount_cents = r.cents
           ) then 'possible'
           when r.direction = 'credit' and exists (
             select from public.income_payments
             where household_id = target and received_on = r.posted and amount_cents = r.cents
           ) then 'possible'
           else 'clear' end) order by r.pos), '[]'::jsonb)
    into unique_rows, results
    from reviewed r;
  if unique_rows <> jsonb_array_length(candidates) then
    raise exception 'Duplicate row ID' using errcode = 'PT400';
  end if;
  return context || jsonb_build_object('results', results);
exception when data_exception then
  raise exception 'Invalid match request' using errcode = 'PT400';
end;
$$;

grant create on schema public to spendguard_cash_writer;
alter function public.import_matches(uuid,jsonb) owner to spendguard_cash_writer;
revoke create on schema public from spendguard_cash_writer;
revoke all on function public.import_matches(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.import_matches(uuid,jsonb) to authenticated;
