#!/usr/bin/env bash
set -euo pipefail
bash scripts/cloud-postgres.sh
# BusyBox wget in the Auth container routes its loopback probe through
# the managed proxy. Require checks through the local gateway instead.
export SUPABASE_INTERNAL_IMAGE_REGISTRY=ghcr.io
npm run db:start -- --ignore-health-check >/dev/null
npm run db:check
