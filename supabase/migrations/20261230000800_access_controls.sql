-- 003 T047: owner step-up, access activity, ownership transfer, leaving,
-- sign-out of other devices and owner alerts (spec US4, FR-015–FR-018).

-- Append-only activity per household. No amounts, tokens or links.
create table private.access_events (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households on delete cascade,
  kind text not null check (kind in ('invitation_sent', 'invitation_revoked', 'invitation_accepted',
    'invitation_refused', 'member_removed', 'member_left', 'ownership_offered',
    'ownership_transferred', 'sessions_signed_out')),
  actor_id uuid references auth.users on delete set null,
  subject_user_id uuid references auth.users on delete set null,
  subject_email text check (subject_email is null or kind like 'invitation_%'),
  occurred_at timestamptz not null default clock_timestamp()
);
create index access_events_by_household on private.access_events(household_id, id desc);
alter table private.access_events enable row level security;
revoke all on private.access_events from public, anon, authenticated;

create table private.ownership_offers (
  household_id uuid primary key references public.households on delete cascade,
  offered_to uuid not null references auth.users on delete cascade,
  offered_by uuid not null references auth.users on delete cascade,
  expires_at timestamptz not null
);
create table private.step_up_challenges (
  session_id uuid primary key,
  user_id uuid not null references auth.users on delete cascade,
  salt text not null check (salt ~ '^[0-9a-f]{32}$'),
  code_digest text not null check (code_digest ~ '^[0-9a-f]{64}$'),
  attempts integer not null default 0 check (attempts between 0 and 5),
  expires_at timestamptz not null
);
create table private.step_up_requests (
  user_id uuid not null references auth.users on delete cascade,
  requested_at timestamptz not null default clock_timestamp()
);
create index step_up_requests_by_user on private.step_up_requests(user_id, requested_at);
create table private.step_up_grants (
  session_id uuid primary key,
  user_id uuid not null references auth.users on delete cascade,
  expires_at timestamptz not null
);
alter table private.ownership_offers enable row level security;
alter table private.step_up_challenges enable row level security;
alter table private.step_up_requests enable row level security;
alter table private.step_up_grants enable row level security;
revoke all on private.ownership_offers, private.step_up_challenges, private.step_up_requests,
  private.step_up_grants from public, anon, authenticated;

create function private.current_session() returns uuid
language sql stable security definer set search_path = '' as $$
  select case when private.session_active() then (auth.jwt() ->> 'session_id')::uuid end;
$$;
revoke all on function private.current_session() from public, anon, authenticated;

create function private.log_access(home uuid, what text, actor uuid, subject uuid, email text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into private.access_events(household_id, kind, actor_id, subject_user_id, subject_email)
    values (home, what, actor, subject, email);
  delete from private.access_events e
    where e.household_id = home and e.occurred_at < clock_timestamp() - interval '13 months';
end;
$$;
revoke all on function private.log_access(uuid,text,uuid,uuid,text) from public, anon, authenticated;

-- Email the owner (and others) in the same transaction as the change.
create function private.alert_owner(home uuid, what text, actor uuid, subject uuid, extra uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  h public.households;
  params jsonb;
begin
  select * into h from public.households where id = home;
  params := jsonb_build_object('householdName', h.name, 'timeZone', h.time_zone,
    'actorId', actor, 'subjectId', subject, 'at', clock_timestamp());
  perform private.enqueue_mail(what, h.owner_id, home, params);
  if extra is not null and extra <> h.owner_id then
    perform private.enqueue_mail(what, extra, home, params);
  end if;
end;
$$;
revoke all on function private.alert_owner(uuid,text,uuid,uuid,uuid) from public, anon, authenticated;

-- The step-up key lives in Supabase Vault and in the app's server-only
-- STEP_UP_SECRET. Clients never see it, so they cannot mint a digest for a
-- code they chose. Without a key, step-up fails closed.
create function private.step_up_key() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  key text;
begin
  if not exists (select from pg_namespace where nspname = 'vault') then
    return null;
  end if;
  execute $sql$select decrypted_secret from vault.decrypted_secrets where name = 'step_up_key' limit 1$sql$
    into key;
  return nullif(key, '');
end;
$$;
revoke all on function private.step_up_key() from public, anon, authenticated;

create function public.request_step_up(salt text, digest text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  session uuid := private.current_session();
  oldest timestamptz;
begin
  if session is null or not private.cash_verified() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if salt !~ '^[0-9a-f]{32}$' or digest !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid challenge' using errcode = 'PT400';
  end if;
  select min(requested_at) into oldest from (
    select requested_at from private.step_up_requests r
    where r.user_id = actor and r.requested_at > clock_timestamp() - interval '1 hour'
    order by requested_at desc limit 5) recent having count(*) >= 5;
  if oldest is not null then
    return jsonb_build_object('status', 'limited', 'retryAt', oldest + interval '1 hour');
  end if;
  insert into private.step_up_requests(user_id) values (actor);
  delete from private.step_up_requests r where r.requested_at < clock_timestamp() - interval '1 day';
  insert into private.step_up_challenges(session_id, user_id, salt, code_digest, attempts, expires_at)
    values (session, actor, salt, digest, 0, clock_timestamp() + interval '10 minutes')
    on conflict (session_id) do update set user_id = excluded.user_id, salt = excluded.salt,
      code_digest = excluded.code_digest, attempts = 0, expires_at = excluded.expires_at;
  return jsonb_build_object('status', 'sent');
end;
$$;

create function public.verify_step_up(code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  session uuid := private.current_session();
  challenge private.step_up_challenges;
  key text := private.step_up_key();
  expected text;
begin
  if session is null or not private.cash_verified() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  select * into challenge from private.step_up_challenges c
    where c.session_id = session and c.user_id = actor for update;
  if not found or challenge.expires_at <= clock_timestamp() or key is null then
    delete from private.step_up_challenges c where c.session_id = session;
    return jsonb_build_object('status', 'expired');
  end if;
  expected := encode(sha256(convert_to(key || challenge.salt || coalesce(code, ''), 'UTF8')), 'hex');
  if code is null or code !~ '^[0-9]{6}$' or expected <> challenge.code_digest then
    if challenge.attempts + 1 >= 5 then
      delete from private.step_up_challenges c where c.session_id = session;
      return jsonb_build_object('status', 'expired');
    end if;
    update private.step_up_challenges c set attempts = c.attempts + 1 where c.session_id = session;
    return jsonb_build_object('status', 'wrong', 'attemptsLeft', 4 - challenge.attempts);
  end if;
  delete from private.step_up_challenges c where c.session_id = session;
  insert into private.step_up_grants(session_id, user_id, expires_at)
    values (session, actor, clock_timestamp() + interval '10 minutes')
    on conflict (session_id) do update set user_id = excluded.user_id, expires_at = excluded.expires_at;
  return jsonb_build_object('status', 'verified');
end;
$$;

create function private.require_step_up() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select from private.step_up_grants g
      where g.session_id = private.current_session() and g.user_id = auth.uid()
        and g.expires_at > clock_timestamp()) then
    raise exception 'step_up_required' using errcode = 'PT428';
  end if;
end;
$$;
revoke all on function private.require_step_up() from public, anon, authenticated;

-- Invitations: log every change, require step-up to revoke or remove.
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
  perform private.log_access(target, 'invitation_sent', auth.uid(), null, address);
  return invitation;
end;
$$;

create or replace function public.revoke_invitation(target uuid, invitation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  address text;
begin
  perform private.lock_owned_household(target);
  perform private.require_step_up();
  update private.invitations i set revoked_at=clock_timestamp()
    where i.household_id=target and i.id=invitation_id
      and i.revoked_at is null and i.consumed_at is null and i.expires_at>clock_timestamp()
    returning recipient into address;
  if not found then raise exception 'Invitation unavailable' using errcode='PT409'; end if;
  perform private.log_access(target, 'invitation_revoked', auth.uid(), null, address);
end;
$$;

-- When the invitation email cannot be delivered, the issuing request undoes
-- its own invitation within two minutes, without a step-up code.
create function public.cancel_undelivered_invitation(target uuid, invitation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_owned_household(target);
  update private.invitations i set revoked_at=clock_timestamp()
    where i.household_id=target and i.id=invitation_id and i.consumed_at is null
      and i.revoked_at is null and i.created_at > clock_timestamp() - interval '2 minutes';
  if not found then raise exception 'Invitation unavailable' using errcode='PT409'; end if;
end;
$$;

create or replace function public.remove_member(target uuid, member_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_owned_household(target);
  perform private.require_step_up();
  delete from public.household_members where household_id=target and user_id=member_id;
  if not found then raise exception 'Member unavailable' using errcode='PT409'; end if;
  update private.invitations i set revoked_at=clock_timestamp()
    where i.household_id=target and i.recipient=(select lower(email) from auth.users where id=member_id)
      and i.revoked_at is null and i.consumed_at is null;
  delete from private.ownership_offers o where o.household_id = target and o.offered_to = member_id;
  perform private.log_access(target, 'member_removed', auth.uid(), member_id);
  perform private.alert_owner(target, 'member_removed', auth.uid(), member_id);
end;
$$;

-- Failures: three for one household in an hour alert its owner once an hour.
create or replace function private.fail_invitation(actor uuid, home uuid, why text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.invitation_failures(user_id, household_id, reason) values (actor, home, why);
  if home is not null
     and (select count(*) from private.invitation_failures f
          where f.household_id = home and f.failed_at > clock_timestamp() - interval '1 hour') >= 3
     and not exists (select from private.mail_outbox o where o.kind = 'invitation_misuse'
          and o.household_id = home and o.created_at > clock_timestamp() - interval '1 hour') then
    perform private.alert_owner(home, 'invitation_misuse', null, null);
  end if;
  return jsonb_build_object('status', 'failed');
end;
$$;

-- Joining logs and alerts. Wrap the 003 redemption so the logic stays in one place.
create function private.after_join(home uuid, actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.log_access(home, 'invitation_accepted', actor, actor,
    (select lower(email) from auth.users where id = actor));
  perform private.alert_owner(home, 'member_joined', actor, actor);
end;
$$;
revoke all on function private.after_join(uuid,uuid) from public, anon, authenticated;

create or replace function public.redeem_invitation_v2(token text) returns jsonb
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
  perform private.after_join(invitation.household_id, actor);
  return jsonb_build_object('status', 'joined', 'household', invitation.household_id);
end;
$$;

-- The recipient chose "Not now". Logged only for the right, verified address.
create function public.refuse_invitation(token text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  invitation private.invitations;
begin
  if not private.session_active() or token !~ '^[0-9a-f]{64}$' then return; end if;
  select * into invitation from private.invitations i
    where i.token_digest = encode(sha256(convert_to(token, 'UTF8')), 'hex')
      and i.consumed_at is null and i.revoked_at is null and i.expires_at > clock_timestamp()
      and i.recipient = (select lower(u.email) from auth.users u
                         where u.id = auth.uid() and u.email_confirmed_at is not null);
  if found then
    perform private.log_access(invitation.household_id, 'invitation_refused', auth.uid(), auth.uid(),
      invitation.recipient);
  end if;
end;
$$;

-- Members leave by themselves. The owner must transfer ownership first.
create function public.leave_household(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if not private.cash_verified() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  perform 1 from public.households h where h.id = target for update;
  if exists (select from public.households h where h.id = target and h.owner_id = actor) then
    raise exception 'owner_must_transfer' using errcode = 'PT409';
  end if;
  delete from public.household_members m where m.household_id = target and m.user_id = actor;
  if not found then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  delete from private.ownership_offers o where o.household_id = target and o.offered_to = actor;
  perform private.log_access(target, 'member_left', actor, actor);
  perform private.alert_owner(target, 'member_left', actor, actor);
end;
$$;

create function public.offer_ownership(target uuid, member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_owned_household(target);
  perform private.require_step_up();
  if not exists (select from public.household_members m where m.household_id = target and m.user_id = member) then
    raise exception 'Member unavailable' using errcode = 'PT409';
  end if;
  insert into private.ownership_offers(household_id, offered_to, offered_by, expires_at)
    values (target, member, auth.uid(), clock_timestamp() + interval '48 hours')
    on conflict (household_id) do update set offered_to = excluded.offered_to,
      offered_by = excluded.offered_by, expires_at = excluded.expires_at;
  perform private.log_access(target, 'ownership_offered', auth.uid(), member);
end;
$$;

create function public.cancel_ownership(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_owned_household(target);
  delete from private.ownership_offers o where o.household_id = target;
end;
$$;

create function public.decline_ownership(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.cash_verified() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  delete from private.ownership_offers o where o.household_id = target and o.offered_to = auth.uid();
  if not found then
    raise exception 'Offer unavailable' using errcode = 'PT409';
  end if;
end;
$$;

-- Swap owner and member rows under the household lock. Exactly one owner.
create function public.accept_ownership(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  previous uuid;
begin
  if not private.cash_verified() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  select h.owner_id into previous from public.households h where h.id = target for update;
  if not exists (select from private.ownership_offers o where o.household_id = target
      and o.offered_to = actor and o.offered_by = previous and o.expires_at > clock_timestamp())
     or not exists (select from public.household_members m
      where m.household_id = target and m.user_id = actor) then
    raise exception 'Offer unavailable' using errcode = 'PT409';
  end if;
  delete from public.household_members m where m.household_id = target and m.user_id = actor;
  update public.households set owner_id = actor where id = target;
  insert into public.household_members(household_id, user_id) values (target, previous);
  delete from private.ownership_offers o where o.household_id = target;
  delete from private.step_up_grants g where g.user_id = previous;
  perform private.log_access(target, 'ownership_transferred', previous, actor);
  perform private.alert_owner(target, 'ownership_transferred', previous, actor, previous);
end;
$$;

-- The owner's activity list, 50 at a time, newest first, with a cursor.
create function public.household_activity(target uuid, before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  events jsonb;
  oldest bigint;
begin
  if not exists (select from public.households h join auth.users u on u.id = h.owner_id
      where h.id = target and h.owner_id = actor and u.email_confirmed_at is not null)
     or not private.session_active() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  with page as (
    select e.* from private.access_events e
    where e.household_id = target and (before is null or e.id < before)
    order by e.id desc limit 51
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'kind', p.kind, 'at', p.occurred_at,
      'actor', case when p.actor_id = actor then 'you' else (select u.email from auth.users u where u.id = p.actor_id) end,
      'subject', coalesce(p.subject_email,
        case when p.subject_user_id = actor then 'you'
             else (select u.email from auth.users u where u.id = p.subject_user_id) end)
    ) order by p.id desc) filter (where rn <= 50), '[]'::jsonb),
    min(p.id) filter (where rn <= 50) * (count(*) > 50)::int
    into events, oldest
    from (select *, row_number() over (order by id desc) rn from page) p;
  return jsonb_build_object('events', events, 'next', nullif(oldest, 0),
    'offer', (select jsonb_build_object('email', u.email, 'expiresAt', o.expires_at)
      from private.ownership_offers o join auth.users u on u.id = o.offered_to
      where o.household_id = target and o.expires_at > clock_timestamp()));
end;
$$;

-- After Auth ends the caller's other sessions: log it in each of their
-- households and drop step-up grants held by those sessions.
create function public.record_sessions_signed_out() returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  home uuid;
begin
  if not private.cash_verified() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  delete from private.step_up_grants g where g.user_id = actor
    and g.session_id is distinct from private.current_session();
  for home in select h.id from public.households h where h.owner_id = actor
      union select m.household_id from public.household_members m where m.user_id = actor loop
    perform private.log_access(home, 'sessions_signed_out', actor, actor);
  end loop;
end;
$$;

-- Ownership offers awaiting the caller, for the households banner.
create function public.my_ownership_offers() returns table(household_id uuid, household_name text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.household_id, h.name, o.expires_at from private.ownership_offers o
    join public.households h on h.id = o.household_id
  where o.offered_to = auth.uid() and o.expires_at > clock_timestamp() and private.cash_verified();
$$;

revoke all on function public.request_step_up(text,text), public.verify_step_up(text),
  public.cancel_undelivered_invitation(uuid,uuid), public.refuse_invitation(text),
  public.leave_household(uuid), public.offer_ownership(uuid,uuid), public.cancel_ownership(uuid),
  public.decline_ownership(uuid), public.accept_ownership(uuid), public.household_activity(uuid,bigint),
  public.record_sessions_signed_out(), public.my_ownership_offers() from public, anon, authenticated;
grant execute on function public.request_step_up(text,text), public.verify_step_up(text),
  public.cancel_undelivered_invitation(uuid,uuid), public.refuse_invitation(text),
  public.leave_household(uuid), public.offer_ownership(uuid,uuid), public.cancel_ownership(uuid),
  public.decline_ownership(uuid), public.accept_ownership(uuid), public.household_activity(uuid,bigint),
  public.record_sessions_signed_out(), public.my_ownership_offers() to authenticated;
