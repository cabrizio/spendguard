#!/usr/bin/env bash
# 004 T025 / contracts/operations.md#deploysh-tag. Blue/green deploy of one
# release on this server. Usage: deploy.sh <tag> | deploy.sh --rollback
# Exit codes: 0 deployed, 1 failed (old color still serving), 64 bad usage,
# 75 another deployment is running.
set -euo pipefail

ROOT="${SPENDGUARD_ROOT:-/opt/spendguard}"
STATE="$ROOT/state"
DRAIN_SECONDS="${DRAIN_SECONDS:-15}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-90}"
KEEP=5
# Upstream addresses per color. Tests override them; production uses the
# Compose service names on the internal network.
UPSTREAM_BLUE="${UPSTREAM_BLUE:-app-blue:3000}"
UPSTREAM_GREEN="${UPSTREAM_GREEN:-app-green:3000}"

log() { printf 'deploy: %s\n' "$*"; }
fail() { log "FAILED: $*"; exit 1; }

mkdir -p "$STATE"
exec 9>"$STATE/deploy.lock"
if ! flock -n 9; then
  log "another deployment is running"
  exit 75
fi

touch "$STATE/releases" "$STATE/colors.env"
[ -f "$STATE/upstream.caddy" ] || printf 'respond "SpendGuard is starting" 503\n' >"$STATE/upstream.caddy"

files=(-f "$ROOT/compose.yaml")
[ -f "$ROOT/compose.override.yaml" ] && files+=(-f "$ROOT/compose.override.yaml")
compose() {
  docker compose --project-directory "$ROOT" "${files[@]}" \
    --env-file "$ROOT/server.env" --env-file "$STATE/colors.env" "$@"
}

case "${1:-}" in
  --rollback)
    tag="$(sed -n 2p "$STATE/releases")"
    [ -n "$tag" ] || fail "no previous release to roll back to"
    log "rolling back to $tag"
    ;;
  v*) tag="$1" ;;
  *)
    echo "usage: deploy.sh <tag> | deploy.sh --rollback" >&2
    exit 64
    ;;
esac
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || {
  echo "deploy: not a release tag: $tag" >&2
  exit 64
}

active="$(cat "$STATE/active" 2>/dev/null || echo none)"
if [ "$active" = blue ]; then idle=green; else idle=blue; fi
upstream_var="UPSTREAM_${idle^^}"
upstream="${!upstream_var}"

# 1. Point the idle color at the new tag, keeping the active one unchanged.
cp "$STATE/colors.env" "$STATE/colors.env.previous"
grep -v "^${idle^^}_TAG=" "$STATE/colors.env.previous" >"$STATE/colors.env" || true
echo "${idle^^}_TAG=$tag" >>"$STATE/colors.env"
restore_colors() { mv "$STATE/colors.env.previous" "$STATE/colors.env"; }

if [ "${SPENDGUARD_SKIP_PULL:-0}" != 1 ]; then
  compose pull --quiet "app-$idle" || { restore_colors; fail "pull $tag"; }
fi

# 2. Start the idle color and wait for readiness from inside its container.
compose up -d --no-deps --force-recreate "app-$idle" || {
  restore_colors
  fail "start app-$idle"
}
probe="fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(async r=>{const b=await r.json();process.exit(r.ok&&b.release===process.argv[1]?0:1)},()=>process.exit(1))"
ready=0
for _ in $(seq 1 "$HEALTH_TIMEOUT"); do
  if compose exec -T "app-$idle" node -e "$probe" "$tag" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [ "$ready" != 1 ]; then
  compose stop "app-$idle" >/dev/null 2>&1 || true
  restore_colors
  fail "app-$idle did not report $tag ready within ${HEALTH_TIMEOUT}s"
fi
log "app-$idle is ready with $tag"

# 3. Switch Caddy to the idle color and confirm through the public proxy.
cp "$STATE/upstream.caddy" "$STATE/upstream.caddy.previous"
printf 'reverse_proxy %s\n' "$upstream" >"$STATE/upstream.caddy"
reload_caddy() {
  if compose ps --status running --services | grep -qx caddy; then
    compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
  else
    compose up -d caddy
  fi
}
domain="$(sed -n 's/^DOMAIN=//p' "$ROOT/server.env")"
https_port="${HTTPS_PORT:-443}"
verify() {
  local body
  for _ in $(seq 1 20); do
    body="$(curl -fsS --max-time 5 ${VERIFY_INSECURE:+-k} \
      --resolve "$domain:$https_port:127.0.0.1" \
      "https://$domain:$https_port/health" 2>/dev/null)" &&
      grep -q "\"release\":\"$tag\"" <<<"$body" && return 0
    sleep 1
  done
  return 1
}
if ! reload_caddy >/dev/null || ! verify; then
  # Rewrite in place: Caddy bind-mounts this file, so its inode must not change.
  cat "$STATE/upstream.caddy.previous" >"$STATE/upstream.caddy"
  reload_caddy >/dev/null 2>&1 || true
  compose stop "app-$idle" >/dev/null 2>&1 || true
  restore_colors
  fail "the proxy did not serve $tag; kept the previous color"
fi
rm -f "$STATE/upstream.caddy.previous" "$STATE/colors.env.previous"
log "the proxy serves $tag from app-$idle"

# 4. Let in-flight requests finish, then stop the old color.
if [ "$active" != none ]; then
  sleep "$DRAIN_SECONDS"
  compose stop "app-$active" >/dev/null
fi
echo "$idle" >"$STATE/active"
cp "$STATE/releases" "$STATE/releases.previous"
{ echo "$tag"; grep -vx "$tag" "$STATE/releases.previous" || true; } | head -n "$KEEP" >"$STATE/releases.new"
mv "$STATE/releases.new" "$STATE/releases"

# 5. Remove images only for releases that just dropped out of the last five.
image="$(sed -n 's/^IMAGE=//p' "$ROOT/server.env")"
image="${image:-ghcr.io/cabrizio/spendguard}"
while read -r old; do
  [ -n "$old" ] && ! grep -qx "$old" "$STATE/releases" &&
    docker image rm "$image:$old" >/dev/null 2>&1 || true
done <"$STATE/releases.previous"
rm -f "$STATE/releases.previous"
log "deployed $tag on $idle"
