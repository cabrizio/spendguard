-- 003 isolation foundation (T010). Household access now also requires a live
-- Auth session, so "sign out of other devices" ends access on the next request
-- instead of when the access token expires. See research §5 and §8.

-- True only when the caller's JWT names one of their own sessions that Auth
-- still holds and that has not passed its hard expiry.
create function private.session_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'session_id', '') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    and exists (
      select from auth.sessions s
      where s.id = (auth.jwt() ->> 'session_id')::uuid
        and s.user_id = auth.uid()
        and (s.not_after is null or s.not_after > clock_timestamp())
    );
$$;
revoke all on function private.session_active() from public, anon, authenticated;
grant execute on function private.session_active() to authenticated;

-- Every household policy, lock helper and ledger function already calls this
-- check. Requiring a live session here covers all of them, including direct
-- Data API requests that never pass through the app.
create or replace function private.cash_verified() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select from auth.users
    where id = auth.uid() and email_confirmed_at is not null)
    and private.session_active();
$$;

-- Membership rows are visible to their own user. Apply the same identity bar.
create policy verified_membership_access on public.household_members as restrictive
  to authenticated using ((select private.cash_verified()));

create or replace function private.lock_owned_household(target uuid) returns void
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.households h join auth.users u on u.id=h.owner_id
    where h.id=target and h.owner_id=auth.uid() and u.email_confirmed_at is not null
      and private.session_active()
    for update of h;
  if not found then
    raise exception 'Access denied' using errcode='42501';
  end if;
end;
$$;

create or replace function public.redeem_invitation(token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  home uuid;
  invitation uuid;
  actor uuid := auth.uid();
begin
  if not private.session_active() then
    raise exception 'Invitation unavailable' using errcode='PT409';
  end if;
  select i.household_id,i.id into home,invitation from private.invitations i
    where i.token_digest=encode(sha256(convert_to(token,'UTF8')),'hex');
  perform 1 from public.households where id=home and owner_id<>actor for update;
  if found then
    update private.invitations i set consumed_at=clock_timestamp()
      from auth.users u
      where i.id=invitation and i.household_id=home
        and u.id=actor and u.email_confirmed_at is not null and lower(u.email)=i.recipient
        and i.revoked_at is null and i.consumed_at is null and i.expires_at>clock_timestamp();
    if found then
      insert into public.household_members(household_id,user_id) values(home,actor)
        on conflict do nothing;
      if found then return home; end if;
    end if;
  end if;
  raise exception 'Invitation unavailable' using errcode='PT409';
end;
$$;

create or replace function public.household_access(target uuid)
returns table(kind text,entry_id uuid,email text,expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select from public.households h join auth.users u on u.id=h.owner_id
    where h.id=target and h.owner_id=auth.uid() and u.email_confirmed_at is not null)
    or not private.session_active() then
    raise exception 'Access denied' using errcode='42501';
  end if;
  return query
    select 'member'::text,m.user_id,u.email::text,null::timestamptz
      from public.household_members m join auth.users u on u.id=m.user_id where m.household_id=target
    union all
    select 'pending'::text,i.id,i.recipient,i.expires_at from private.invitations i
      where i.household_id=target and i.revoked_at is null and i.consumed_at is null
        and i.expires_at>statement_timestamp()
    order by 1,3;
end;
$$;

-- Operator-only log of denied requests. No household, record ID or payload:
-- only who, which kind of request and when. Households cannot read it.
create table private.security_denials (
  id bigint generated always as identity primary key,
  actor_id uuid not null references auth.users on delete cascade,
  request_kind text not null check (request_kind ~ '^[a-z][a-z0-9._/-]{0,63}$'),
  occurred_at timestamptz not null default clock_timestamp()
);
create index security_denials_by_actor on private.security_denials(actor_id, occurred_at);
create index security_denials_by_time on private.security_denials(occurred_at);
alter table private.security_denials enable row level security;
revoke all on private.security_denials from public, anon, authenticated;

-- Called by the app after it has already computed the denied response.
-- Never raises for a valid caller, so recording cannot change what they see.
-- At most 600 rows per person per minute keep a flood from filling the table.
create function public.record_denial(kind text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or kind is null or kind !~ '^[a-z][a-z0-9._/-]{0,63}$' then
    return;
  end if;
  if (select count(*) from private.security_denials d
      where d.actor_id = actor and d.occurred_at > clock_timestamp() - interval '1 minute') >= 600 then
    return;
  end if;
  insert into private.security_denials(actor_id, request_kind) values (actor, kind);
  delete from private.security_denials d where d.occurred_at < clock_timestamp() - interval '90 days';
exception when foreign_key_violation then
  return;
end;
$$;
revoke all on function public.record_denial(text) from public, anon, authenticated;
grant execute on function public.record_denial(text) to authenticated;
