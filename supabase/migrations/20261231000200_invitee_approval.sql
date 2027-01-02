-- 004 FR-010 / data-model.md. With sign-up disabled in the hosted project, an
-- approved address is an Auth user the operator invited and hasn't banned.
-- Owners check an address before inviting it so they get a clear message
-- instead of an invitation nobody can accept. Enforcement stays in Supabase
-- Auth: an unapproved person can never create an account or sign in.
create function public.invitee_is_approved(target uuid, recipient text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  address text := lower(btrim(recipient));
begin
  -- Confirmed owner with a live session, as for every invitation command.
  perform private.lock_owned_household(target);
  return exists (
    select from auth.users u
    where lower(u.email) = address
      and (u.banned_until is null or u.banned_until <= now())
  );
end;
$$;
revoke all on function public.invitee_is_approved(uuid, text) from public, anon, authenticated;
grant execute on function public.invitee_is_approved(uuid, text) to authenticated;
