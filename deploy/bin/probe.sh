#!/usr/bin/env bash
# 004 T027 / contracts/operations.md#probesh. Every five minutes: the public
# health endpoint, certificate expiry and disk use. Pings Healthchecks.io with
# success, or /fail with a short reason. If this server dies the pings stop,
# and Healthchecks.io alerts after its grace period.
set -uo pipefail
ROOT="${SPENDGUARD_ROOT:-/opt/spendguard}"
# shellcheck source=/dev/null
. "$ROOT/probe.env" # DOMAIN, PROBE_PING_URL
CERT_MIN_DAYS="${CERT_MIN_DAYS:-14}"
DISK_MAX_PERCENT="${DISK_MAX_PERCENT:-80}"

problems=()
health="$(curl -fsS --max-time 10 -o /dev/null -w '%{http_code}' "https://$DOMAIN/health" 2>/dev/null)"
[ "$health" = 200 ] || problems+=("health ${health:-unreachable}")

expiry="$(echo | openssl s_client -connect "$DOMAIN:443" -servername "$DOMAIN" 2>/dev/null |
  openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
if [ -z "$expiry" ]; then
  problems+=("cert unreadable")
else
  days=$((($(date -d "$expiry" +%s) - $(date +%s)) / 86400))
  [ "$days" -ge "$CERT_MIN_DAYS" ] || problems+=("cert ${days}d")
fi

disk="$(df --output=pcent / | tail -1 | tr -dc 0-9)"
[ "$disk" -le "$DISK_MAX_PERCENT" ] || problems+=("disk ${disk}%")

if [ ${#problems[@]} -eq 0 ]; then
  curl -fsS --max-time 10 --retry 3 -o /dev/null "$PROBE_PING_URL"
else
  reason="$(IFS=', '; echo "${problems[*]}")"
  echo "probe: $reason"
  curl -fsS --max-time 10 --retry 3 -o /dev/null --data-raw "$reason" "$PROBE_PING_URL/fail"
  exit 1
fi
