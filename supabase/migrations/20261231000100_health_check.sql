-- 004 data-model.md: readiness probe for /health. It proves PostgreSQL answers
-- a Data API call and keeps a free-tier project active. It reads no tables, so
-- callers learn nothing about any household.
create function public.health_check() returns boolean
language sql stable security invoker set search_path = '' as $$
  select true
$$;
revoke all on function public.health_check() from public, anon, authenticated;
grant execute on function public.health_check() to anon, authenticated;
