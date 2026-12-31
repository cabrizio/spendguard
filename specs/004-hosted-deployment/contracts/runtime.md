# Runtime contract — SpendGuard image

What a published image expects and exposes. Anyone running a release,
including the hosted instance, relies only on this contract.

## Image

- Name `ghcr.io/cabrizio/spendguard`, tags `v<semver>` and `sha-<commit>`.
  `latest` is not published, so every deployment names a release.
- Platforms `linux/amd64` and `linux/arm64` in one manifest.
- Runs as user `node` (UID 1000) and listens on `PORT` (default 3000) on
  `0.0.0.0`. Works with a read-only root filesystem and a tmpfs at `/tmp`.
- Labels `org.opencontainers.image.source`, `.revision`, `.version`, `.created`.
- Contains no `.env` files, keys, tokens or operations scripts.

## Settings

All are read at start-up. None are baked in at build time.

| Name | Required | Format | Purpose |
| --- | --- | --- | --- |
| `SUPABASE_URL` | yes | `https://<ref>.supabase.co`, or `http://127.0.0.1:54321` for the local stack | Auth and Data API |
| `SUPABASE_PUBLISHABLE_KEY` | yes | starts with `sb_publishable_` | Caller-scoped access under RLS |
| `APP_ORIGIN` | yes unless local | `https://host[:port]`, no path | Trusted origin, sign-in redirects, invitation links, secure cookies |
| `INVITATION_FROM` | yes unless local | `Name <address@domain>` | Invitation sender |
| `RESEND_API_KEY` | yes unless local | starts with `re_` | Invitation delivery |
| `SIGNUP_MODE` | no | `open` (default) or `approved` | `approved` enables the invitation approval check |
| `PORT` | no | 1–65535 | Listening port |

"Local" means `SUPABASE_URL` is the local stack address, matching the current
`delivery.ts` rule. The entrypoint stops with exit code 64 and one line per
problem, naming the setting but never its value, for example
`SUPABASE_PUBLISHABLE_KEY: must start with sb_publishable_`.

The service-role key and database passwords are never settings of this image.
Sign-in email is sent by Supabase Auth through the SMTP settings of the
Supabase project, not by the app.

## Endpoints

| Path | Use | Success | Failure | Notes |
| --- | --- | --- | --- | --- |
| `GET /up` | container liveness | `200 {"status":"up"}` | process not answering | Never touches the database. |
| `GET /health` | readiness, deploy gate, external probe | `200 {"status":"ready","database":"ok","release":"v1.2.0"}` | `503 {"status":"degraded","database":"unavailable","release":"v1.2.0"}` | Calls `health_check()` with a 2 s timeout. `Cache-Control: no-store`. Not behind the session proxy. No other fields. |

## Behavior changes in this feature

- `/auth/session` and `/invitations/action` accept a POST only when `Origin`
  equals `APP_ORIGIN` (or the request origin when `APP_ORIGIN` is unset), and
  sign-in links redirect to `APP_ORIGIN + "/auth/callback"`.
- Cookies are `secure` when `APP_ORIGIN` uses HTTPS.
- With `SIGNUP_MODE=approved`, inviting an address without an approved
  account returns `422`. The invitation form shows: "This address isn't
  approved for SpendGuard yet. Ask the operator to approve it, then invite
  again." Nothing is sent.
- A sign-in request for an unapproved address returns the same `204` and the
  same on-screen confirmation as an approved one.
