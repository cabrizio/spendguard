// 004 T021 / FR-010. Map Supabase Auth's answer to a sign-in link request.
// Only rate limits and outages are visible to the person. Everything else,
// including 422 signup_disabled for an unapproved address in the hosted
// project, gets the same 204 and confirmation as a sent link, so the form
// never reveals which addresses have accounts.
type AuthError = { status?: number; code?: string } | null | undefined;

export function signInStatus(error: AuthError) {
  if (!error) return 204;
  if (error.status === 429 || !error.status || error.status >= 500) return 503;
  return 204;
}
