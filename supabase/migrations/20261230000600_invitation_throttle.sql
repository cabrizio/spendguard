-- 003 T033: invitation limits and the failure log (spec FR-013).
-- Failures must persist, so the new redemption returns a status instead of
-- raising. The old exception-based function is withdrawn from clients: it
-- could not record failures and would bypass the throttle.

create table private.invitation_failures (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  household_id uuid references public.households on delete cascade,
  reason text not null check (reason in
    ('malformed', 'unknown', 'expired', 'revoked', 'used', 'wrong_address')),
  failed_at timestamptz not null default clock_timestamp()
);
create index invitation_failures_by_user on private.invitation_failures(user_id, failed_at);
create index invitation_failures_by_household on private.invitation_failures(household_id, failed_at)
  where household_id is not null;
alter table private.invitation_failures enable row level security;
revoke all on private.invitation_failures from public, anon, authenticated;

-- When the caller may try again, or null if they are not blocked.
create function private.invitation_retry_at(actor uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select max(f.failed_at) + interval '15 minutes'
  from private.invitation_failures f
  where f.user_id = actor and f.failed_at > clock_timestamp() - interval '15 minutes'
  having count(*) >= 5;
$$;
revoke all on function private.invitation_retry_at(uuid) from public, anon, authenticated;

create function private.fail_invitation(actor uuid, home uuid, why text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.invitation_failures(user_id, household_id, reason) values (actor, home, why);
  return jsonb_build_object('status', 'failed');
end;
$$;
revoke all on function private.fail_invitation(uuid,uuid,text) from public, anon, authenticated;

-- Every failure reason returns the same body. Only "blocked" differs, and
-- it depends on the caller's own history, never on the household.
create function public.redeem_invitation_v2(token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  retry timestamptz;
  invitation private.invitations;
  address text;
  verified boolean;
begin
  if actor is null or not private.session_active() then
    return jsonb_build_object('status', 'failed');
  end if;
  retry := private.invitation_retry_at(actor);
  if retry is not null then
    return jsonb_build_object('status', 'blocked', 'retryAt', retry);
  end if;
  if token is null or token !~ '^[0-9a-f]{64}$' then
    return private.fail_invitation(actor, null, 'malformed');
  end if;
  select * into invitation from private.invitations i
    where i.token_digest = encode(sha256(convert_to(token, 'UTF8')), 'hex');
  if not found then
    return private.fail_invitation(actor, null, 'unknown');
  end if;
  -- Lock the household, then recheck every condition under the lock.
  perform 1 from public.households h where h.id = invitation.household_id for update;
  select * into invitation from private.invitations i where i.id = invitation.id;
  select lower(u.email), u.email_confirmed_at is not null into address, verified
    from auth.users u where u.id = actor;
  if invitation.revoked_at is not null then
    return private.fail_invitation(actor, invitation.household_id, 'revoked');
  elsif invitation.consumed_at is not null then
    return private.fail_invitation(actor, invitation.household_id, 'used');
  elsif invitation.expires_at <= clock_timestamp() then
    return private.fail_invitation(actor, invitation.household_id, 'expired');
  elsif not verified or address is distinct from invitation.recipient
     or exists (select from public.households h where h.id = invitation.household_id and h.owner_id = actor)
     or exists (select from public.household_members m
                where m.household_id = invitation.household_id and m.user_id = actor) then
    return private.fail_invitation(actor, invitation.household_id, 'wrong_address');
  end if;
  update private.invitations set consumed_at = clock_timestamp() where id = invitation.id;
  insert into public.household_members(household_id, user_id) values (invitation.household_id, actor);
  return jsonb_build_object('status', 'joined', 'household', invitation.household_id);
end;
$$;

-- For tokens the app rejects before calling the database.
create function public.record_invitation_failure() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    insert into private.invitation_failures(user_id, reason) values (auth.uid(), 'malformed');
  end if;
end;
$$;

revoke all on function public.redeem_invitation_v2(text), public.record_invitation_failure()
  from public, anon, authenticated;
grant execute on function public.redeem_invitation_v2(text), public.record_invitation_failure()
  to authenticated;
revoke execute on function public.redeem_invitation(text) from authenticated;

-- 10 invitations per household per rolling 24 hours (was 20 per hour).
create or replace function public.issue_invitation(target uuid, recipient text, token_digest text)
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
    and i.created_at>issued-interval '24 hours') >= 10 then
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
