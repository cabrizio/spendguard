-- 003 T031: durable security emails (research §7). Rows are written in the
-- same transaction as the event, so a failed or aborted request can never
-- skip an alert. A pg_cron job delivers them through pg_net, with the provider
-- key and addresses held in Supabase Vault, never in the app.

create table private.mail_outbox (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('member_joined', 'member_left', 'member_removed',
    'ownership_transferred', 'invitation_misuse', 'operator_denials')),
  recipient_user_id uuid references auth.users on delete cascade,
  operator boolean not null default false,
  household_id uuid references public.households on delete cascade,
  params jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object'),
  created_at timestamptz not null default clock_timestamp(),
  claimed_until timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 50),
  sent_at timestamptz,
  request_id bigint,
  -- Exactly one recipient, and only operator alerts go to the operator.
  check (operator = (recipient_user_id is null)),
  check (operator = (kind = 'operator_denials'))
);
create index mail_outbox_pending on private.mail_outbox(created_at) where sent_at is null;
create index mail_outbox_operator on private.mail_outbox((params->>'userId'), created_at)
  where kind = 'operator_denials';
alter table private.mail_outbox enable row level security;
revoke all on private.mail_outbox from public, anon, authenticated;

-- Params may hold only IDs, household names, kinds, counts and times. Keys
-- outside this list are rejected, so amounts, payees, tokens and links
-- cannot be stored by mistake.
create function private.enqueue_mail(kind text, recipient uuid, household uuid, params jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select from jsonb_object_keys(params) k
      where k not in ('householdName', 'actorId', 'subjectId', 'at', 'timeZone', 'userId', 'kinds', 'count')) then
    raise exception 'Unsafe mail parameters' using errcode = '22023';
  end if;
  insert into private.mail_outbox(kind, recipient_user_id, operator, household_id, params)
    values (kind, recipient, recipient is null, household, params);
end;
$$;
revoke all on function private.enqueue_mail(text,uuid,uuid,jsonb) from public, anon, authenticated;

-- Extend the 003 denial log: 20 denials by one person in 10 minutes enqueue
-- one operator alert, at most once per person per hour.
create or replace function public.record_denial(kind text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  recent jsonb;
  total integer;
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

  select coalesce(jsonb_object_agg(request_kind, n), '{}'::jsonb), coalesce(sum(n), 0)
    into recent, total
    from (select d.request_kind, count(*)::int n from private.security_denials d
          where d.actor_id = actor and d.occurred_at > clock_timestamp() - interval '10 minutes'
          group by d.request_kind) k;
  if total >= 20 and not exists (
      select from private.mail_outbox o
      where o.kind = 'operator_denials' and o.params->>'userId' = actor::text
        and o.created_at > clock_timestamp() - interval '1 hour') then
    perform private.enqueue_mail('operator_denials', null, null,
      jsonb_build_object('userId', actor, 'kinds', recent, 'count', total, 'at', clock_timestamp()));
  end if;
exception when foreign_key_violation then
  return;
end;
$$;

-- Fixed plain-text templates. Addresses are resolved at send time. No
-- template contains an amount, a payee, a token, a code or an access link.
create function private.render_mail(row_id bigint)
returns table(recipient text, subject text, body text)
language plpgsql stable security definer set search_path = '' as $$
declare
  m private.mail_outbox;
  zone text;
  local_time text;
  actor_email text;
  subject_email text;
  home text;
begin
  select * into m from private.mail_outbox where id = row_id;
  if not found then return; end if;
  home := coalesce(m.params->>'householdName', 'your household');
  zone := coalesce(m.params->>'timeZone', 'UTC');
  local_time := to_char(coalesce((m.params->>'at')::timestamptz, m.created_at) at time zone zone,
    'YYYY-MM-DD HH24:MI') || ' (' || zone || ')';
  select u.email into actor_email from auth.users u where u.id = (m.params->>'actorId')::uuid;
  select u.email into subject_email from auth.users u where u.id = (m.params->>'subjectId')::uuid;
  if m.operator then
    recipient := null; -- the operator address comes from Supabase Vault
  else
    select u.email into recipient from auth.users u where u.id = m.recipient_user_id;
  end if;
  case m.kind
    when 'member_joined' then
      subject := 'Someone joined ' || home;
      body := coalesce(subject_email, 'A new member') || ' joined ' || home || ' at ' || local_time || '.';
    when 'member_left' then
      subject := 'A member left ' || home;
      body := coalesce(subject_email, 'A member') || ' left ' || home || ' at ' || local_time || '.';
    when 'member_removed' then
      subject := 'A member was removed from ' || home;
      body := coalesce(actor_email, 'The owner') || ' removed ' || coalesce(subject_email, 'a member')
        || ' from ' || home || ' at ' || local_time || '.';
    when 'ownership_transferred' then
      subject := 'Ownership of ' || home || ' changed';
      body := coalesce(actor_email, 'The previous owner') || ' transferred ownership of ' || home
        || ' to ' || coalesce(subject_email, 'a member') || ' at ' || local_time || '.';
    when 'invitation_misuse' then
      subject := 'Repeated failed invitation attempts for ' || home;
      body := 'Someone failed three times within an hour to use an invitation to ' || home
        || ', most recently at ' || local_time || '. If this wasn''t expected, revoke pending invitations.';
    when 'operator_denials' then
      subject := 'SpendGuard security alert: repeated denied requests';
      body := 'User ' || (m.params->>'userId') || ' was denied ' || (m.params->>'count')
        || ' requests in 10 minutes, most recently at ' || local_time || '. Request kinds: '
        || (m.params->'kinds')::text || '.';
  end case;
  if not m.operator then
    body := body || E'\n\nIf you don''t recognise this change, open SpendGuard and review Household access.';
  end if;
  return next;
end;
$$;
revoke all on function private.render_mail(bigint) from public, anon, authenticated;

-- Claim due rows: never sent, older than 24 hours abandoned, quadratic
-- backoff between attempts, and a two-minute lease against double sends.
create function private.claim_mail(batch integer default 50)
returns setof private.mail_outbox
language sql volatile security definer set search_path = '' as $$
  update private.mail_outbox o set claimed_until = clock_timestamp() + interval '2 minutes',
      attempts = o.attempts + 1
  where o.id in (
    select p.id from private.mail_outbox p
    where p.sent_at is null and p.request_id is null
      and p.created_at > clock_timestamp() - interval '24 hours'
      and (p.claimed_until is null or p.claimed_until < clock_timestamp())
      and p.created_at + (p.attempts * p.attempts) * interval '30 seconds' <= clock_timestamp()
    order by p.created_at
    limit batch
    for update skip locked)
  returning o.*;
$$;
revoke all on function private.claim_mail(integer) from public, anon, authenticated;

-- Send through pg_net and reconcile earlier requests. Uses dynamic SQL so the
-- migration also applies where pg_net or Vault are absent (tests).
create function private.deliver_mail() returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  m private.mail_outbox;
  mail record;
  provider text;
  endpoint text;
  api_key text;
  sender text;
  operator_to text;
  recipient text;
  payload jsonb;
  headers jsonb;
  request bigint;
begin
  -- 1. Reconcile responses for requests sent earlier.
  execute $sql$
    update private.mail_outbox o set sent_at = clock_timestamp()
    from net._http_response r
    where o.request_id = r.id and o.sent_at is null and r.status_code between 200 and 299
  $sql$;
  execute $sql$
    update private.mail_outbox o set request_id = null, claimed_until = null
    from net._http_response r
    where o.request_id = r.id and o.sent_at is null
      and (r.status_code is null or r.status_code not between 200 and 299)
  $sql$;

  -- 2. Send newly due rows.
  execute $sql$
    select max(decrypted_secret) filter (where name = 'mail_provider'),
           max(decrypted_secret) filter (where name = 'mail_endpoint'),
           max(decrypted_secret) filter (where name = 'mail_api_key'),
           max(decrypted_secret) filter (where name = 'mail_from'),
           max(decrypted_secret) filter (where name = 'security_alert_to')
    from vault.decrypted_secrets
    where name in ('mail_provider','mail_endpoint','mail_api_key','mail_from','security_alert_to')
  $sql$ into provider, endpoint, api_key, sender, operator_to;
  if endpoint is null or provider not in ('mailpit', 'resend') then
    return;
  end if;
  for m in select * from private.claim_mail(50) loop
    select * into mail from private.render_mail(m.id);
    recipient := case when m.operator then operator_to else mail.recipient end;
    if recipient is null then
      update private.mail_outbox set sent_at = clock_timestamp() where id = m.id; -- nobody to tell
      continue;
    end if;
    if provider = 'mailpit' then
      payload := jsonb_build_object('From', jsonb_build_object('Name', 'SpendGuard', 'Email', coalesce(sender, 'noreply@example.test')),
        'To', jsonb_build_array(jsonb_build_object('Email', recipient)),
        'Subject', mail.subject, 'Text', mail.body);
      headers := jsonb_build_object('Content-Type', 'application/json');
    else
      payload := jsonb_build_object('from', sender, 'to', jsonb_build_array(recipient),
        'subject', mail.subject, 'text', mail.body);
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || api_key);
    end if;
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      into request using endpoint, payload, headers;
    update private.mail_outbox set request_id = request where id = m.id;
  end loop;
end;
$$;
revoke all on function private.deliver_mail() from public, anon, authenticated;

-- Install the extensions and the 30-second schedule only where available.
do $$
begin
  if exists (select from pg_available_extensions where name = 'pg_net')
     and exists (select from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_net;
    create extension if not exists pg_cron;
    perform cron.schedule('spendguard-mail-outbox', '30 seconds', 'select private.deliver_mail()');
  end if;
end;
$$;
