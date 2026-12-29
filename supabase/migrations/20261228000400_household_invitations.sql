-- No invitation table or Auth directory access through the Data API.
create schema if not exists private;
create table private.invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households on delete cascade,
  recipient text not null,
  token_digest text unique not null check (token_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  revoked_at timestamptz,
  check (consumed_at is null or revoked_at is null)
);
create index invitations_by_household on private.invitations(household_id, created_at);
alter table private.invitations enable row level security;
revoke all on private.invitations from public, anon, authenticated;

-- Serialize membership changes, including redemption, on the same parent row.
-- No operation accepts an owner identity from the client.
create function private.lock_owned_household(target uuid) returns void
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.households h join auth.users u on u.id=h.owner_id
    where h.id=target and h.owner_id=auth.uid() and u.email_confirmed_at is not null
    for update of h;
  if not found then
    raise exception 'Access denied' using errcode='42501';
  end if;
end;
$$;
revoke all on function private.lock_owned_household(uuid) from public, anon, authenticated;

create function public.issue_invitation(target uuid, recipient text, token_digest text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  address text := lower(btrim(recipient));
  issued timestamptz;
  invitation uuid;
begin
  perform private.lock_owned_household(target);
  issued := clock_timestamp();
  if address is null or length(address)>254 or address !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or exists (select from auth.users u where lower(u.email)=address and
      (u.id=auth.uid() or exists (select from public.household_members m
        where m.household_id=target and m.user_id=u.id))) then
    raise exception 'Invalid recipient' using errcode='PT400';
  end if;
  if (select count(*) from private.invitations i where i.household_id=target
    and i.created_at>issued-interval '1 hour') >= 20 then
    raise exception 'Please try later' using errcode='PT429';
  end if;
  update private.invitations i set revoked_at=issued
    where i.household_id=target and i.recipient=address
      and i.consumed_at is null and i.revoked_at is null and i.expires_at>issued;
  insert into private.invitations(household_id,recipient,token_digest,created_at,expires_at)
    values (target,address,token_digest,issued,issued+interval '48 hours')
    returning id into invitation;
  return invitation;
end;
$$;

create function public.redeem_invitation(token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  home uuid;
  invitation uuid;
  actor uuid := auth.uid();
begin
  -- Locate the parent first, then recheck every condition after taking the lock.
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

create function public.revoke_invitation(target uuid, invitation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_owned_household(target);
  update private.invitations i set revoked_at=clock_timestamp()
    where i.household_id=target and i.id=invitation_id
      and i.revoked_at is null and i.consumed_at is null and i.expires_at>clock_timestamp();
  if not found then raise exception 'Invitation unavailable' using errcode='PT409'; end if;
end;
$$;

create function public.remove_member(target uuid, member_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_owned_household(target);
  delete from public.household_members where household_id=target and user_id=member_id;
  if not found then raise exception 'Member unavailable' using errcode='PT409'; end if;
  update private.invitations i set revoked_at=clock_timestamp()
    where i.household_id=target and i.recipient=(select lower(email) from auth.users where id=member_id)
      and i.revoked_at is null and i.consumed_at is null;
end;
$$;

-- Return only the selected household's current members and actionable invites.
create function public.household_access(target uuid)
returns table(kind text,entry_id uuid,email text,expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select from public.households h join auth.users u on u.id=h.owner_id
    where h.id=target and h.owner_id=auth.uid() and u.email_confirmed_at is not null) then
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

revoke all on function public.issue_invitation(uuid,text,text),public.redeem_invitation(text),
  public.revoke_invitation(uuid,uuid),public.remove_member(uuid,uuid),public.household_access(uuid)
  from public,anon;
grant execute on function public.issue_invitation(uuid,text,text),public.redeem_invitation(text),
  public.revoke_invitation(uuid,uuid),public.remove_member(uuid,uuid),public.household_access(uuid)
  to authenticated;
