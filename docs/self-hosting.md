# Run SpendGuard yourself

Each merge to `main` publishes one container image for x86 and ARM servers:
`ghcr.io/cabrizio/spendguard:v<major>.<minor>.<n>`, also tagged
`sha-<commit>`. There is no `latest` tag, so you always choose a release.
The same image runs anywhere. All settings are read when it starts.
The hosted SpendGuard instance uses exactly this image. For the full contract
see [runtime contract](../specs/004-hosted-deployment/contracts/runtime.md).

You need a container runtime, a Supabase project, a domain with HTTPS in
front of the container, and a [Resend](https://resend.com) account with that
domain verified. SpendGuard stores no data in the container.

## 1. Prepare the Supabase project

1. Create a project in the region where your households' data should live.
2. Apply the migrations from this repository at the release's commit:
   `npx supabase link --project-ref <ref>` then `npx supabase db push --linked`
   (without `--linked` the CLI targets a local stack).
3. **Authentication → URL configuration**: set the site URL to your public
   address, and allow only `https://<your-domain>/auth/callback` as a redirect.
4. **Authentication → Emails → SMTP**: send through Resend's SMTP service with
   a sender on your domain. The built-in sender is for testing only.
5. **Authentication → Providers → Email**: keep it on with email confirmation.
   To allow only addresses you approve, turn off **Allow new users to sign up**
   and add people with **Add user → Send invitation**. Remove access with
   **Ban user**, which keeps their household data. Set `SIGNUP_MODE=approved`
   so invitations to unapproved addresses are refused with a clear message.
6. **Security emails** (member changes, step-up codes, misuse alerts) are sent
   from the database by `pg_cron` and `pg_net`. In the SQL editor, store these
   in Supabase Vault with `select vault.create_secret('<value>', '<name>');`:

   | Name | Value |
   | --- | --- |
   | `mail_provider` | `resend` |
   | `mail_endpoint` | `https://api.resend.com/emails` |
   | `mail_api_key` | your Resend API key |
   | `mail_from` | the same sender as `MAIL_FROM` |
   | `security_alert_to` | the operator's address for misuse alerts |
   | `step_up_key` | the same long random value as `STEP_UP_SECRET` |

## 2. Settings

Create `app.env` next to your compose file, readable only by you:

| Setting | Required | Example |
| --- | --- | --- |
| `SUPABASE_URL` | yes | `https://abcdefghijklmnop.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | yes | `sb_publishable_…` (never a secret key) |
| `APP_ORIGIN` | yes | `https://budget.example.com` (no path) |
| `MAIL_FROM` | yes | `SpendGuard <noreply@budget.example.com>` |
| `RESEND_API_KEY` | yes | `re_…` |
| `STEP_UP_SECRET` | yes | 32+ random characters, equal to Vault `step_up_key` |
| `SIGNUP_MODE` | no | `open` (default) or `approved` |
| `PORT` | no | `3000` |

Generate the step-up secret with `openssl rand -hex 32`. If a setting is
missing or malformed the container exits with code 64 and names the setting
without printing its value. Old `NEXT_PUBLIC_SUPABASE_*` names are reported as
renamed.

## 3. Run it

With [the example compose file](../deploy/examples/compose.self-host.yaml):

```sh
TAG=v0.1.12 docker compose -f compose.self-host.yaml up -d
curl -s http://127.0.0.1:3000/health
# {"status":"ready","database":"ok","release":"v0.1.12"}
```

Or with plain Docker:

```sh
docker run -d --name spendguard --env-file app.env \
  --read-only --tmpfs /tmp --user 1000:1000 --init \
  -p 127.0.0.1:3000:3000 ghcr.io/cabrizio/spendguard:v0.1.12
```

Put an HTTPS reverse proxy in front (Caddy, nginx or your platform's load
balancer). Forward the `Host` header, never cache responses, and keep query
strings out of access logs: `/auth/callback?code=…` carries a sign-in code.

| Endpoint | Use |
| --- | --- |
| `GET /up` | Liveness. Never touches the database. |
| `GET /health` | Readiness. 503 when the database is unreachable. |

To upgrade, apply the new release's migrations first, then start the new tag.
Each release works with the schema of the release before it.

## Other platforms

The image needs only the settings above and outbound HTTPS. For example, on
Google Cloud Run: deploy the image from GHCR (or a copy in Artifact Registry),
set the settings as environment variables or Secret Manager references, set
`APP_ORIGIN` to the service or custom-domain URL, use `/health` as the startup
probe and allow at least 512 MiB of memory. Azure Container Apps and AWS App
Runner work the same way. These notes are guidance; the maintained deployment
is the Google Cloud setup in [the runbook](runbook.md).
