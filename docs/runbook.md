# SpendGuard operations runbook

Procedures for the hosted instance: one Google Compute Engine VM in Frankfurt
running Caddy and the SpendGuard image, with a Supabase Free project in
Frankfurt. Design and
rationale: [spec 004](../specs/004-hosted-deployment/plan.md). Server layout
and commands: [operations contract](../specs/004-hosted-deployment/contracts/operations.md).

Rules that apply to every procedure:

- Production data never leaves the EU and is never copied to a laptop.
- Secrets live only where the [secret inventory](#secret-inventory) says.
  Never paste one into a ticket, chat, commit or shell history.
- Rehearse every procedure on a throwaway server and a temporary Supabase
  project before using it in production, and record the timing.

## Provision a server

Target: under 60 minutes from an empty Google Cloud project to a working
address (SC-001). You need `gcloud` signed in as a project owner, an SSH key
for yourself and, for production, a domain. Until there is a domain, use
`<ip-with-dashes>.sslip.io` (the rehearsal uses `34-141-13-186.sslip.io`).

```sh
PROJECT=<project-id>   # the rehearsal uses gold-rope-111908
REGION=europe-west3
ZONE=europe-west3-a
```

1. **APIs**: `gcloud services enable compute.googleapis.com iap.googleapis.com iam.googleapis.com --project $PROJECT`
2. **Firewall**: delete the default world-open SSH and RDP rules, then allow
   web traffic and SSH from Identity-Aware Proxy only:

   ```sh
   gcloud compute firewall-rules delete default-allow-ssh default-allow-rdp --project $PROJECT --quiet
   gcloud compute firewall-rules create spendguard-web --project $PROJECT --network default \
     --direction INGRESS --action ALLOW --rules tcp:80,tcp:443,udp:443 \
     --source-ranges 0.0.0.0/0 --target-tags spendguard
   gcloud compute firewall-rules create spendguard-iap-ssh --project $PROJECT --network default \
     --direction INGRESS --action ALLOW --rules tcp:22 \
     --source-ranges 35.235.240.0/20 --target-tags spendguard
   ```

3. **Service account** that can only write logs and metrics (backup bucket
   access is added in *Back up and verify*):

   ```sh
   gcloud iam service-accounts create spendguard-vm --project $PROJECT --display-name "SpendGuard VM"
   SA=spendguard-vm@$PROJECT.iam.gserviceaccount.com
   for role in roles/logging.logWriter roles/monitoring.metricWriter; do
     gcloud projects add-iam-policy-binding $PROJECT --member "serviceAccount:$SA" --role $role --condition None
   done
   ```

4. **Static IP**:

   ```sh
   gcloud compute addresses create spendguard-ip --project $PROJECT --region $REGION --network-tier PREMIUM
   IP=$(gcloud compute addresses describe spendguard-ip --project $PROJECT --region $REGION --format='value(address)')
   ```

5. **Render the setup file** with your public key (public, not a secret):

   ```sh
   sed "s|__SSH_PUBLIC_KEY__|$(cat ~/.ssh/<your-key>.pub)|" deploy/cloud-init.yaml > /tmp/spendguard-user-data.yaml
   ```

6. **Create the VM**:

   ```sh
   gcloud compute instances create spendguard \
     --project $PROJECT --zone $ZONE --machine-type e2-small \
     --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud \
     --boot-disk-size 20GB --boot-disk-type pd-balanced \
     --address "$IP" --network-tier PREMIUM --tags spendguard \
     --service-account "$SA" --scopes cloud-platform \
     --shielded-secure-boot --shielded-vtpm --shielded-integrity-monitoring \
     --metadata enable-oslogin=FALSE,block-project-ssh-keys=TRUE \
     --metadata-from-file user-data=/tmp/spendguard-user-data.yaml \
     --deletion-protection
   ```

7. **Connect** through IAP. Add this to `~/.ssh/config`:

   ```
   Host spendguard
     User ops
     IdentityFile ~/.ssh/<your-key>
     ProxyCommand gcloud compute start-iap-tunnel spendguard 22 --listen-on-stdin --zone europe-west3-a --project <project-id>
   ```

   First boot takes about ten minutes. Until `sshd` is up, IAP reports
   `4003: failed to connect to backend`; wait and retry. Then check:
   - `ssh spendguard 'cloud-init status --wait'` ends with `status: done`.
   - `ssh spendguard 'sudo ufw status'` shows 80, 443 and 22 from `35.235.240.0/20` only.
   - `nc -vz -G 5 $IP 22` times out from your laptop.
8. **DNS**: for a real domain, add an A record pointing at `$IP`. With
   sslip.io there is nothing to do.
9. **Copy the server files** from a checkout of the release you will deploy:

   ```sh
   scp deploy/compose.yaml deploy/Caddyfile deploy/bin/*.sh deploy/systemd/* spendguard:/tmp/
   ssh spendguard
   sudo install -o deploy -g deploy -m 0644 /tmp/compose.yaml /tmp/Caddyfile /opt/spendguard/
   sudo install -d -o deploy -g deploy -m 0750 /opt/spendguard/bin
   sudo install -o deploy -g deploy -m 0755 /tmp/*.sh /opt/spendguard/bin/
   sudo install -m 0644 /tmp/spendguard-*.service /tmp/spendguard-*.timer /etc/systemd/system/
   ```

10. **Write the settings** as `ops`, each file owned by `deploy`, mode 0600.
    Pipe them into `cat` so values never reach shell history:
    `sudo -u deploy sh -c 'umask 077; cat > /opt/spendguard/<file>'`, paste,
    Enter, Ctrl-D.
    - `server.env`: `DOMAIN`, `ACME_EMAIL`, `IMAGE=ghcr.io/cabrizio/spendguard`
    - `app.env`: every setting in the
      [runtime contract](../specs/004-hosted-deployment/contracts/runtime.md#settings),
      with `SIGNUP_MODE=approved`. Never the Supabase secret key.
    - `probe.env`: `DOMAIN`, `PROBE_PING_URL` (Healthchecks.io check
      `spendguard-probe`, period 5 min, grace 10 min)
11. **Registry access** (only while the GHCR package is private): as `deploy`,
    `docker login ghcr.io -u <github-user>` with a token limited to
    `read:packages`.
12. **Start the probe**: `sudo systemctl daemon-reload && sudo systemctl enable --now spendguard-probe.timer`.
13. **Deploy** the first release through the pipeline (*Deploy a release*,
    added with T040). Only during a rehearsal may you run
    `sudo -u deploy /opt/spendguard/bin/deploy.sh <tag>` by hand.
14. Check `https://<domain>/health` reports the release, HTTP redirects to
    HTTPS and the certificate is valid. Healthchecks.io shows the probe.

To delete a server later: `gcloud compute instances update spendguard --zone $ZONE --project $PROJECT --no-deletion-protection`, then delete it.

## Create the Supabase project

1. **Project**: Supabase dashboard → New project, region **Central EU
   (Frankfurt)**, Free plan. Store the database password in the password
   manager only.
2. **Schema**: production migrations run only from the release pipeline.
   For a rehearsal project: `npx supabase link --project-ref <ref>` then
   `npx supabase db push --linked`. Without `--linked` (or `--db-url`) this CLI
   version targets the local stack.
3. **Email sending**: in Resend, create the domain in the EU region and add
   its SPF, DKIM and DMARC records. Create two API keys: one for the app and
   the database outbox, one for Supabase SMTP.
4. **Authentication → URL configuration**: site URL `https://<domain>`;
   redirect URLs: exactly `https://<domain>/auth/callback`.
5. **Authentication → Sign In / Providers**: turn **off** "Allow new users to
   sign up". Keep Email enabled with "Confirm email" on.
6. **Authentication → Emails → SMTP settings**: host `smtp.resend.com`,
   port 465, user `resend`, password the SMTP API key, sender
   `noreply@<domain>`, name SpendGuard. Raise the hourly email limit to 30.
7. **Vault secrets** for the 003 security outbox. In the SQL editor, for each
   row run `select vault.create_secret('<value>', '<name>');`:

   | Name | Value |
   | --- | --- |
   | `mail_provider` | `resend` |
   | `mail_endpoint` | `https://api.resend.com/emails` |
   | `mail_api_key` | the app Resend key |
   | `mail_from` | the same sender as `MAIL_FROM` |
   | `security_alert_to` | your operator address |
   | `step_up_key` | the same value as `STEP_UP_SECRET` in `app.env` |

   Then clear the SQL editor tab. Saved snippets would keep the values.
8. **Check sign-up is off**:

   ```sh
   curl -s "https://<ref>.supabase.co/auth/v1/settings" \
     -H "apikey: <publishable key>" | jq .disable_signup   # true
   ```

## Approve and ban addresses

Only the operator approves addresses (FR-010). Approve your own address and
the smoke-test account first. Approve family addresses only after backups
are verified (Phase 5 checkpoint in the tasks).

**Approve**: Authentication → Users → **Add user → Send invitation**, enter
the address. Supabase emails an invitation link that confirms the address.
After that the person signs in normally from the SpendGuard sign-in page,
and owners can invite them to a household.

**Ban** (stop new sign-ins, keep their data): Authentication → Users → the
user → **Ban user**, duration "forever" or as needed. Their memberships and
entries stay until an owner removes them. **Unban** from the same menu.

**Never delete** a user to remove access. Deleting is a separate data-removal
decision: export what the person is owed, confirm with the household owners,
then delete.

**Check**: requesting a sign-in link for an unapproved address shows the
normal confirmation but sends nothing and creates no user. Inviting it to a
household shows "This address isn't approved for SpendGuard yet."

## Rotate secrets

After any suspected exposure, rotate immediately. Otherwise rotate yearly.
"Restart the app" means running the pipeline for the current release again,
which restarts with the new `app.env` without downtime.

| Secret | Lives in | Rotate |
| --- | --- | --- |
| Supabase publishable key | `app.env` | Supabase → API keys → create a new publishable key, update `app.env`, restart the app, delete the old key. |
| App Resend key | `app.env` `RESEND_API_KEY`, Vault `mail_api_key` | Create a new key, `vault.update_secret` the Vault entry, update `app.env`, restart, delete the old key. |
| SMTP Resend key | Supabase Auth SMTP settings | Create a new key, paste it into SMTP settings, send a test sign-in, delete the old key. |
| Step-up secret | `app.env` `STEP_UP_SECRET`, Vault `step_up_key` | `openssl rand -hex 32`, update Vault first, then `app.env` and restart. Codes issued in between stop working; owners request a new one. |
| Database `postgres` password | GitHub `production` environment `SUPABASE_DB_URL` | Supabase → Database → reset password, update the secret. Added with T039. |
| Service-role key | GitHub `production` environment | Supabase → API keys → roll the secret key, update the secret. Added with T037. |
| Backup role, restic password | `/opt/spendguard/backup.env` (root) | See *Back up and verify*, added with T035. |
| GHCR read token | `~deploy/.docker/config.json` | Create a new `read:packages` token, `docker login` again, revoke the old one. |
| Operator SSH key | cloud-init `ops` key, `~ops/.ssh/authorized_keys` | Add the new public key, connect with it, remove the old one. |
| CI deploy SSH key, Workload Identity provider | GitHub `production` environment, `~deploy/.ssh/authorized_keys` | Added with T039. No long-lived Google key exists to rotate. |
| Healthchecks.io ping URLs | `probe.env`, `backup.env` | Low sensitivity. Regenerate in Healthchecks.io if leaked. |

## Secret inventory

Nothing in the repository, the image or the server's shell history holds a
secret. The server holds only `app.env`, `probe.env` and `backup.env`, plus the
GHCR token. GitHub's `production` environment holds the database URL, the
service-role key and the CI access keys. The password manager holds the
database password, the Supabase secret key, the Resend account and the restic
password.
