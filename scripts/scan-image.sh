#!/usr/bin/env bash
# 004 T014 / SC-007: fail if an image's filesystem, history or default
# environment holds a secret or a local settings file. Prints only file paths
# and pattern names, never a matched value.
set -euo pipefail
image="${1:?usage: scripts/scan-image.sh <image>}"
work="$(mktemp -d)"
container=""
cleanup() {
  [ -n "$container" ] && docker rm -f "$container" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

container="$(docker create "$image")"
mkdir "$work/fs"
docker export "$container" | tar -x -C "$work/fs" --exclude='proc/*' --exclude='sys/*' --exclude='dev/*' 2>/dev/null || true

failed=0
report() { echo "image scan: $1"; failed=1; }

# Key shapes. Placeholders such as `sb_publishable_` alone don't match.
patterns=(
  "supabase-secret-key=sb_secret_[A-Za-z0-9_-]{16,}"
  "supabase-publishable-key=sb_publishable_[A-Za-z0-9_-]{16,}"
  "supabase-legacy-jwt=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.eyJ"
  "resend-key=re_[A-Za-z0-9]{8}_[A-Za-z0-9]{16,}"
  "private-key=-----BEGIN ([A-Z]+ )?PRIVATE KEY-----"
  "local-step-up-key=spendguard-local-step-up-key"
)
app="$work/fs/app"
for entry in "${patterns[@]}"; do
  name="${entry%%=*}"
  regex="${entry#*=}"
  while IFS= read -r file; do
    report "$name in ${file#"$work/fs"}"
  done < <(grep -rIlE -- "$regex" "$app" 2>/dev/null || true)
done

while IFS= read -r file; do
  report "settings file ${file#"$work/fs"}"
done < <(find "$app" -name '.env*' -not -name '.env.example' 2>/dev/null)

# Build arguments and ENV lines are kept in the image history and config.
history="$(docker history --no-trunc --format '{{.CreatedBy}}' "$image")"
config="$(docker image inspect --format '{{json .Config.Env}}' "$image")"
for entry in "${patterns[@]}"; do
  name="${entry%%=*}"
  regex="${entry#*=}"
  if grep -qE -- "$regex" <<<"$history$config"; then report "$name in image history or config"; fi
done
for setting in SUPABASE_URL SUPABASE_PUBLISHABLE_KEY APP_ORIGIN MAIL_FROM INVITATION_FROM RESEND_API_KEY STEP_UP_SECRET NEXT_PUBLIC_; do
  if grep -q "\"$setting" <<<"$config"; then report "default value for $setting in image config"; fi
done

if [ "$failed" -ne 0 ]; then
  echo "image scan: FAILED for $image"
  exit 1
fi
echo "image scan: no secrets or settings found in $image"
